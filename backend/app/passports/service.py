import base64
import hmac
import json
from datetime import timedelta
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.security import record_audit, utc_now
from app.bookings.models import Booking
from app.bookings.service import current_status, emit
from app.config import Settings
from app.errors import AppError
from app.passports.models import PassportPayload, PassportRequest
from app.passports.schemas import PassportStatus

ACTIVE = {"pending", "granted"}
PENDING_TTL = timedelta(minutes=10)
GRANT_TTL = timedelta(minutes=5)


def enabled(settings: Settings) -> bool:
    secret = settings.passport_field_secret
    return bool(settings.environment in {"local_production", "test"}
                and settings.passport_fields_enabled and secret
                and len(secret.get_secret_value()) >= 32
                and secret not in (settings.auth_secret, settings.payments_simulation_secret))


def fields_cipher(settings: Settings) -> Fernet:
    key = hmac.digest(settings.passport_field_secret.get_secret_value().encode(),
                      b"carepath:passport:fields:v1", "sha256")
    return Fernet(base64.urlsafe_b64encode(key))


def payload_for(settings: Settings, request_id: UUID, fields: dict) -> PassportPayload:
    sealed = fields_cipher(settings).encrypt(json.dumps(fields, ensure_ascii=False).encode())
    return PassportPayload(request_id=request_id, sealed_fields=sealed.decode())


def read_payload(settings: Settings, payload: PassportPayload) -> dict:
    try:
        return json.loads(fields_cipher(settings).decrypt(payload.sealed_fields.encode()))
    except InvalidToken:
        raise AppError(409, "passport_unavailable", "The authorized fields are unavailable.") from None


def service_active(db: Session, booking: Booking) -> bool:
    return bool(booking.patient_check_in and booking.companion_check_in
                and current_status(db, booking) == "in_progress")


def latest_request(db: Session, booking_id: UUID) -> PassportRequest | None:
    return db.scalar(select(PassportRequest).where(
        PassportRequest.booking_id == booking_id,
    ).order_by(PassportRequest.created_at.desc(), PassportRequest.id.desc()).limit(1))


def effective_state(db: Session, entry: PassportRequest, service_open: bool) -> str:
    if entry.state in ACTIVE:
        if not service_open:
            return "revoked"
        if entry.expires_at <= utc_now():
            return "expired"
        if entry.state == "granted" and db.get(PassportPayload, entry.id) is None:
            return "revoked"
    return entry.state


def status_view(db: Session, booking: Booking, account: User, entry: PassportRequest | None) -> PassportStatus:
    open_ = service_active(db, booking)
    patient = booking.patient_id == account.id
    if entry is None:
        return PassportStatus(enabled=True, can_request=open_ and not patient)
    state = effective_state(db, entry, open_)
    return PassportStatus(
        enabled=True, state=state, request_id=entry.id, purpose=entry.purpose,
        fields=entry.granted_fields if entry.granted_fields is not None else entry.requested_fields,
        expires_at=entry.expires_at if state in ACTIVE else None,
        can_request=open_ and not patient and state not in ACTIVE,
        can_decide=open_ and patient and state == "pending",
        can_revoke=open_ and patient and state in ACTIVE,
    )


def audit(db: Session, booking: Booking, record: PassportRequest, action: str, actor_id: UUID | None):
    emit(db, booking, "passport", actor_id)
    record_audit(db, f"passport.{action}", actor_id=actor_id, resource_id=record.id,
                 resource_type="passport_requests", reason=record.purpose)


def close_request(
    db: Session, booking: Booking, record: PassportRequest, state: str, actor_id: UUID | None,
) -> None:
    record.state = state
    record.closed_at = utc_now()
    db.execute(delete(PassportPayload).where(PassportPayload.request_id == record.id))
    audit(db, booking, record, state, actor_id)


def revoke_for_booking(db: Session, booking: Booking, actor_id: UUID | None) -> None:
    entry = latest_request(db, booking.id)
    if entry is not None and entry.state in ACTIVE:
        close_request(db, booking, entry, "revoked", actor_id)


def purge_expired(db: Session, *, feature_enabled: bool = True) -> None:
    now = utc_now()
    query = select(Booking).join(PassportRequest, PassportRequest.booking_id == Booking.id).where(
        PassportRequest.state.in_(ACTIVE),
    )
    if feature_enabled:
        query = query.where(or_(PassportRequest.expires_at <= now,
                                Booking.ends_at <= now - timedelta(minutes=30)))
    bookings = db.scalars(query.order_by(PassportRequest.expires_at).limit(100)
                          .with_for_update(of=Booking, skip_locked=True)).all()
    for booking in bookings:
        entry = latest_request(db, booking.id)
        if entry is not None and entry.state in ACTIVE and (
            not feature_enabled or min(entry.expires_at, booking.ends_at + timedelta(minutes=30)) <= now
        ):
            close_request(db, booking, entry, "expired" if feature_enabled else "revoked", None)
