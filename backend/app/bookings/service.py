import hashlib
import json
from datetime import UTC, timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.security import record_audit, utc_now
from app.bookings.catalog import BookableSlot
from app.bookings.models import Booking, BookingEvent
from app.bookings.schemas import BookingAction, BookingRequest, BookingView, OfferView
from app.catalog.models import CompanionProfile
from app.catalog.service import supported_tasks
from app.errors import AppError

REQUEST_STATES = {"requested", "offered"}
HELD_STATES = REQUEST_STATES | {"awaiting_deposit"}
SERVICE_STATES = {"confirmed", "in_progress"}
END_STATES = {"completed", "cancelled", "declined", "expired", "no_show"}


def request_signature(data: BookingRequest) -> str:
    snapshot = data.model_dump(mode="json")
    if not data.volunteer_only:
        # Keep the original signature for retries of pre-existing bookings.
        snapshot.pop("volunteer_only")
    snapshot.update(starts_at=data.starts_at.astimezone(UTC).isoformat(),
                    ends_at=data.ends_at.astimezone(UTC).isoformat())
    return hashlib.sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()


def new_booking(data: BookingRequest, patient_id: UUID, slot: BookableSlot) -> Booking:
    if slot.profile.service_type == "volunteer" and set(data.support).difference(supported_tasks(slot.profile.skills)):
        raise AppError(422, "invalid_support", "Choose a supported volunteer task.")
    return Booking(
        patient_id=patient_id, companion_user_id=slot.owner_id, companion_id=data.companion_id,
        campus_id=data.campus_id, request_key=data.request_key, request_hash=request_signature(data),
        status="requested", companion_name=slot.profile.display_name, campus_name=slot.campus_name,
        campus_address=slot.campus_address, meeting_point=slot.meeting_point, service_type=slot.profile.service_type,
        rate_cents=slot.profile.hourly_rate_cents, support=data.support, starts_at=data.starts_at, ends_at=data.ends_at,
        request_expires_at=min(data.starts_at, utc_now() + timedelta(hours=24)),
    )


def deadline(booking: Booking):
    return booking.ends_at + timedelta(minutes=30)


def participants_active(db: Session, booking: Booking) -> bool:
    patient = db.get(User, booking.patient_id)
    companion = db.get(User, booking.companion_user_id)
    return bool(
        patient and patient.email_verified_at and companion and companion.email_verified_at
        and "companion" in companion.roles and db.scalar(select(CompanionProfile.id).where(
            CompanionProfile.id == booking.companion_id,
            CompanionProfile.user_id == booking.companion_user_id,
        )) is not None
    )


def current_status(db: Session, booking: Booking) -> str:
    if booking.status in HELD_STATES and utc_now() >= booking.request_expires_at:
        return "expired"
    if booking.status in SERVICE_STATES and utc_now() >= deadline(booking):
        return "completed" if booking.status == "in_progress" else "no_show"
    if booking.status not in END_STATES and not participants_active(db, booking):
        return "cancelled"
    return booking.status


def is_patient(booking: Booking, account: User) -> bool:
    return booking.patient_id == account.id


def get_booking(db: Session, booking_id: UUID, account: User, *, locked: bool = False) -> Booking:
    query = select(Booking).where(Booking.id == booking_id, or_(
        Booking.patient_id == account.id, Booking.companion_user_id == account.id
    ))
    if locked:
        query = query.with_for_update().execution_options(populate_existing=True)
    booking = db.scalar(query)
    if booking is None:
        raise AppError(404, "booking_not_found", "The booking was not found.")
    return booking


def ensure_service_open(db: Session, booking: Booking) -> None:
    if current_status(db, booking) not in SERVICE_STATES:
        raise AppError(409, "booking_not_active", "This booking is not active.")


def view(db: Session, booking: Booking, account: User) -> BookingView:
    patient = is_patient(booking, account)
    status = current_status(db, booking)
    open_service = status in SERVICE_STATES
    your_contact = booking.patient_share_contact if patient else booking.companion_share_contact
    other_contact = booking.companion_share_contact if patient else booking.patient_share_contact
    offer = None
    if booking.proposed_by_id and status not in END_STATES:
        offer = OfferView(
            starts_at=booking.proposed_start or booking.starts_at,
            ends_at=booking.proposed_end or booking.ends_at,
            meeting_point=booking.proposed_meeting_point if open_service else None,
            proposed_by_you=booking.proposed_by_id == account.id,
        )
    return BookingView(
        id=booking.id, campus_id=booking.campus_id, campus_name=booking.campus_name,
        campus_address=booking.campus_address,
        companion_id=booking.companion_id, companion_name=booking.companion_name,
        role="patient" if patient else "companion", service_type=booking.service_type,
        support=booking.support, status=status, starts_at=booking.starts_at, ends_at=booking.ends_at,
        expires_at=booking.request_expires_at, deadline=deadline(booking),
        meeting_point=booking.meeting_point if open_service else None, chat_available=open_service,
        your_check_in=bool(booking.patient_check_in if patient else booking.companion_check_in),
        other_check_in=bool(booking.companion_check_in if patient else booking.patient_check_in),
        sharing_contact=open_service and your_contact, other_sharing_contact=open_service and other_contact,
        offer=offer, revision=booking.revision, terminal_reason=booking.terminal_reason,
        patient_rating=booking.patient_rating if patient else None,
    )


def emit(db: Session, booking: Booking, kind: str, actor_id: UUID | None) -> None:
    db.add(BookingEvent(booking_id=booking.id, actor_id=actor_id, kind=kind))


def clear_offer(booking: Booking) -> None:
    booking.proposed_by_id = None
    booking.proposed_start = None
    booking.proposed_end = None
    booking.proposed_meeting_point = None


def close_booking(booking: Booking, state: str, reason: str) -> None:
    booking.status = state
    booking.terminal_reason = reason
    booking.patient_share_contact = False
    booking.companion_share_contact = False
    clear_offer(booking)


def close_deposit(db: Session, booking: Booking) -> None:
    from app.payments.service import booking_cancelled

    if booking.service_type == "paid":
        booking_cancelled(db, booking)


def cancel_active_bookings(
    db: Session, condition, *, actor_id: UUID, reason: str,
) -> None:
    from app.assistance.service import notify_booking
    from app.passports.service import revoke_for_booking

    bookings = db.scalars(select(Booking).where(
        condition, Booking.status.not_in(END_STATES)
    ).order_by(Booking.id).with_for_update()).all()
    for booking in bookings:
        terminal = current_status(db, booking)
        close_booking(booking, terminal if terminal in END_STATES else "cancelled", reason)
        close_deposit(db, booking)
        revoke_for_booking(db, booking, actor_id)
        booking.revision += 1
        emit(db, booking, "booking", actor_id)
        notify_booking(db, booking, actor_id, booking.status)
        record_audit(db, "booking.offboard", actor_id=actor_id, resource_id=booking.id,
                     resource_type="bookings", reason=reason)


def validate_offer(booking: Booking, change: BookingAction) -> None:
    if not (change.starts_at or change.ends_at or change.meeting_point):
        raise AppError(422, "offer_empty", "Choose a new time or meeting point.")
    if bool(change.starts_at) != bool(change.ends_at):
        raise AppError(422, "offer_dates_required", "Provide both dates.")
    start = change.starts_at or booking.starts_at
    end = change.ends_at or booking.ends_at
    if change.starts_at and (start <= utc_now() or not 0 < (end - start).total_seconds() <= 8 * 60 * 60):
        raise AppError(422, "offer_dates_invalid", "Choose a future slot of up to eight hours.")
    if booking.service_type == "paid" and booking.status == "confirmed" and end - start != booking.ends_at - booking.starts_at:
        raise AppError(409, "deposit_duration_fixed", "The duration cannot change after the deposit is paid.")
    if change.meeting_point and not change.meeting_point.strip():
        raise AppError(422, "meeting_point_empty", "Enter a meeting point.")


def occupied(user_id, starts, ends):
    return and_(
        or_(Booking.companion_user_id == user_id, Booking.patient_id == user_id),
        Booking.starts_at < ends, Booking.ends_at > starts,
        or_(Booking.status.in_(SERVICE_STATES),
            and_(Booking.status == "awaiting_deposit", Booking.request_expires_at > utc_now())),
    )


def assert_slot_free(db: Session, booking: Booking, starts, ends) -> None:
    # Lock the same provider row across campus requests and reschedules.
    provider = db.scalar(select(User).where(User.id == booking.companion_user_id)
                         .with_for_update().execution_options(populate_existing=True))
    if provider is None or not provider.email_verified_at or "companion" not in provider.roles:
        raise AppError(409, "companion_unavailable", "This companion is unavailable.")
    conflict = db.scalar(select(Booking.id).where(
        Booking.id != booking.id,
        or_(occupied(booking.companion_user_id, starts, ends), occupied(booking.patient_id, starts, ends)),
    ).limit(1))
    if conflict:
        raise AppError(409, "slot_unavailable", "That slot was taken. Choose another time.")


def confirm(db: Session, booking: Booking) -> None:
    from app.bookings.catalog import ensure_published_slot
    from app.plans.service import create_booking_flow

    starts = booking.proposed_start or booking.starts_at
    ends = booking.proposed_end or booking.ends_at
    if booking.status in REQUEST_STATES or booking.proposed_start is not None:
        assert_slot_free(db, booking, starts, ends)
        slot = ensure_published_slot(db, booking.companion_id, booking.campus_id, starts, ends)
        if slot.owner_id != booking.companion_user_id or slot.profile.service_type != booking.service_type:
            raise AppError(409, "companion_unavailable", "The published service has changed.")
        if booking.service_type == "volunteer" and set(booking.support).difference(supported_tasks(slot.profile.skills)):
            raise AppError(409, "companion_unavailable", "The volunteer's available tasks have changed.")
    booking.starts_at = starts
    booking.ends_at = ends
    if booking.proposed_meeting_point:
        booking.meeting_point = booking.proposed_meeting_point
    if booking.status == "confirmed":
        booking.patient_share_contact = False
        booking.companion_share_contact = False
    booking.status = "confirmed"
    booking.patient_check_in = None
    booking.companion_check_in = None
    clear_offer(booking)
    create_booking_flow(db, booking)


def accept_booking(db: Session, booking: Booking, *, paid_enabled: bool) -> None:
    from app.payments.service import open_deposit

    if booking.service_type == "paid" and booking.status in REQUEST_STATES:
        if not paid_enabled:
            raise AppError(409, "paid_booking_unavailable", "Paid bookings are not enabled.")
        open_deposit(db, booking)
    else:
        confirm(db, booking)


def apply_action(db: Session, booking: Booking, account: User, change: BookingAction, *, paid_enabled: bool) -> None:
    from app.assistance.service import notify_booking

    status = current_status(db, booking)
    if change.expected_revision != booking.revision:
        raise AppError(409, "booking_revision", "The booking changed. Reload and try again.")
    patient = is_patient(booking, account)
    action = change.action
    if action == "report":
        record_audit(db, "booking.report", actor_id=account.id, resource_id=booking.id,
                     resource_type="bookings", reason=change.reason)
        return
    if action in {"cancel", "finish", "no_show"} and status in END_STATES and status != booking.status:
        close_booking(booking, status, change.reason)
    elif action == "accept" and not patient and status == "requested":
        accept_booking(db, booking, paid_enabled=paid_enabled)
    elif action == "decline" and not patient and status in REQUEST_STATES:
        close_booking(booking, "declined", change.reason)
    elif action == "offer" and (status == "confirmed" or (not patient and status in REQUEST_STATES)):
        validate_offer(booking, change)
        if change.meeting_point and status != "confirmed":
            raise AppError(409, "meeting_point_unavailable", "Confirm the original reservation first.")
        booking.proposed_by_id = account.id
        booking.proposed_start, booking.proposed_end = change.starts_at, change.ends_at
        booking.proposed_meeting_point = change.meeting_point.strip() if change.meeting_point else None
        if status in REQUEST_STATES:
            booking.status = "offered"
    elif action == "accept_offer" and status in {"offered", "confirmed"} and (
        booking.proposed_by_id is not None and booking.proposed_by_id != account.id
    ):
        accept_booking(db, booking, paid_enabled=paid_enabled)
    elif action == "withdraw_offer" and status in {"offered", "confirmed"} and booking.proposed_by_id == account.id:
        clear_offer(booking)
        if status == "offered":
            booking.status = "requested"
    elif action == "cancel" and status in HELD_STATES | SERVICE_STATES:
        close_booking(booking, "cancelled", change.reason)
    elif action == "check_in" and status == "confirmed":
        now = utc_now()
        if now < booking.starts_at - timedelta(minutes=30):
            raise AppError(409, "check_in_not_open", "Check-in opens 30 minutes before the appointment.")
        if patient:
            booking.patient_check_in = booking.patient_check_in or now
        else:
            booking.companion_check_in = booking.companion_check_in or now
        if booking.patient_check_in and booking.companion_check_in:
            booking.status = "in_progress"
            clear_offer(booking)
    elif action == "finish" and status == "in_progress":
        close_booking(booking, "completed", change.reason)
    elif action == "no_show" and status == "confirmed" and utc_now() >= booking.starts_at + timedelta(minutes=15):
        close_booking(booking, "no_show", change.reason)
    else:
        raise AppError(409, "booking_action_unavailable", "This action is unavailable for the current booking.")
    if booking.status in END_STATES:
        from app.passports.service import revoke_for_booking

        close_deposit(db, booking)
        revoke_for_booking(db, booking, account.id)
    booking.revision += 1
    emit(db, booking, "booking", account.id)
    if action != "check_in":
        kind = {"offer": "offered", "withdraw_offer": "updated"}.get(action, booking.status)
        notify_booking(db, booking, account.id, kind)
    record_audit(db, f"booking.{action}", actor_id=account.id, resource_id=booking.id,
                 resource_type="bookings", reason=change.reason)
