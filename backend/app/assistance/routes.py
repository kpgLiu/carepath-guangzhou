from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.auth.models import User
from app.auth.routes import Config, Database, public_identity, require_origin
from app.auth.security import record_audit, utc_now
from app.bookings.catalog import ensure_published_slot
from app.bookings.models import Booking
from app.bookings.schemas import BookingAction, BookingRequest, BookingView
from app.bookings.service import apply_action, new_booking, view
from app.catalog.models import Campus, CompanionProfile, Hospital
from app.errors import AppError

from .models import AssistanceNotice, AssistanceRead, AssistanceRequest as NeedRow
from .schemas import Board, Need, ReadAlerts, Register, Unread
from .service import active_site, board, describe, matching, register, volunteer

router = APIRouter(prefix="/assistance", tags=["Volunteer assistance"])
Account = Annotated[User, Depends(public_identity)]


@router.get("")
def assistance(db: Database, account: Account) -> Board:
    return board(db, account)


@router.get("/unread")
def unread(db: Database, account: Account) -> Unread:
    return Unread(unread=board(db, account, alerts_only=True).unread)


@router.post("/read", status_code=204)
def mark_read(data: ReadAlerts, request: Request, db: Database, settings: Config, account: Account) -> None:
    require_origin(request, settings, "public")
    visible = {item.id for item in board(db, account, alerts_only=True).alerts}
    ids = visible.intersection(data.ids)
    if ids:
        db.execute(insert(AssistanceRead).values([
            {"user_id": account.id, "alert_id": key} for key in ids
        ]).on_conflict_do_nothing())
        db.commit()


@router.post("", status_code=201)
def create_request(data: Register, request: Request, db: Database, settings: Config, account: Account) -> Need:
    require_origin(request, settings, "public")
    result = register(db, account, data)
    db.commit()
    return result


@router.post("/{request_id}/withdraw")
def withdraw(request_id: UUID, request: Request, db: Database, settings: Config, account: Account) -> Need:
    require_origin(request, settings, "public")
    row = db.scalar(select(NeedRow).where(
        NeedRow.id == request_id, NeedRow.patient_id == account.id,
    ).with_for_update())
    if row is None:
        raise AppError(404, "request_unavailable", "Request not found.")
    if row.withdrawn_at:
        return describe(row)
    if row.booking_id or row.starts_at <= utc_now():
        raise AppError(409, "request_unavailable", "This request is no longer pending.")
    row.withdrawn_at = utc_now()
    record_audit(db, "assistance.withdraw", actor_id=account.id, resource_id=row.id,
                 resource_type="assistance_requests")
    result = describe(row)
    db.commit()
    return result


@router.post("/{request_id}/claim")
def claim(request_id: UUID, request: Request, db: Database, settings: Config, account: Account) -> BookingView:
    require_origin(request, settings, "public")
    unavailable = AppError(409, "request_unavailable", "This request is not available.")
    patient_id = db.scalar(select(NeedRow.patient_id).where(NeedRow.id == request_id))
    if not patient_id or patient_id == account.id or "companion" not in account.roles:
        raise unavailable

    # All booking paths take participant locks in UUID order. This serializes
    # cross-campus overlaps, two claimants, and claims racing an account closure.
    parties = db.scalars(select(User.id).where(
        User.id.in_([patient_id, account.id]), User.email_verified_at.is_not(None),
        User.password_hash.is_not(None),
    ).order_by(User.id).with_for_update()).all()
    row = db.scalar(select(NeedRow).where(NeedRow.id == request_id).with_for_update())
    if len(parties) != 2 or not row:
        raise unavailable
    if row.booking_id:
        booking = db.get(Booking, row.booking_id)
        if booking and booking.companion_user_id == account.id:
            return view(db, booking, account)
        raise unavailable

    # Reviews may already hold the profile lock while checking the owner. Fail
    # closed during such an edit instead of waiting in the opposite lock order.
    locked = db.scalar(select(CompanionProfile.id).where(
        CompanionProfile.user_id == account.id,
    ).with_for_update(read=True, skip_locked=True))
    if not locked or not db.execute(active_site().where(
        Campus.id == row.campus_id, Hospital.id == row.hospital_id,
    ).with_for_update(read=True)).first():
        raise unavailable
    profile = volunteer(db, account.id)
    if not profile or not db.scalar(matching(*profile, account.id).where(NeedRow.id == request_id)):
        raise unavailable
    slot = ensure_published_slot(db, locked, row.campus_id, row.starts_at, row.ends_at)
    if slot.owner_id != account.id or slot.profile.service_type != "volunteer":
        raise unavailable

    # The patient's explicit consent only covers this exact, free appointment.
    data = BookingRequest(companion_id=locked, campus_id=row.campus_id, starts_at=row.starts_at,
                          ends_at=row.ends_at, support=row.support, request_key=uuid4(), volunteer_only=True)
    booking = new_booking(data, patient_id, slot)
    db.add(booking)
    db.flush()
    apply_action(db, booking, account, BookingAction(action="accept", expected_revision=booking.revision),
                 paid_enabled=False)
    row.booking_id = booking.id
    row.responded_at = utc_now()
    # apply_action notifies the patient. A successful claimant also gets a receipt.
    db.add(AssistanceNotice(recipient_id=account.id, kind="confirmed", booking_id=booking.id))
    record_audit(db, "assistance.claim", actor_id=account.id, resource_id=row.id,
                 resource_type="assistance_requests")
    result = view(db, booking, account)
    db.commit()
    return result
