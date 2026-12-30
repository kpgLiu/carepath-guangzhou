from datetime import timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import Field

from app.auth.routes import Config, Database, require_origin, signed_in_user, spend_limit
from app.auth.security import password_hasher, record_audit, utc_now
from app.bookings.routes import Account
from app.bookings.service import deadline, get_booking
from app.errors import AppError
from app.passports.models import PassportPayload, PassportRequest
from app.passports.schemas import (
    ApprovedRequest, DeniedRequest, PassportStatus, PassportView, RequestReference, StartRequest,
)
from app.passports.service import (
    ACTIVE, GRANT_TTL, PENDING_TTL, audit, close_request, effective_state, enabled, latest_request,
    payload_for, read_payload, service_active, status_view,
)

router = APIRouter(prefix="/bookings/{booking_id}/passport", tags=["Passport sharing"])


def require_enabled(settings: Config) -> None:
    if not enabled(settings):
        raise AppError(404, "passport_disabled", "Passport field sharing is unavailable.")


def require_active(db: Database, booking) -> None:
    if not service_active(db, booking):
        raise AppError(409, "passport_booking_inactive", "Both participants must be checked in.")


def require_owner(booking, account: Account) -> None:
    if booking.patient_id != account.id:
        raise AppError(403, "passport_owner_required", "Only the patient can approve or revoke sharing.")


@router.get("")
def get_state(booking_id: UUID, db: Database, settings: Config, account: Account) -> PassportStatus:
    booking = get_booking(db, booking_id, account)
    if not enabled(settings):
        return PassportStatus(enabled=False)
    return status_view(db, booking, account, latest_request(db, booking_id))


@router.post("", status_code=201)
def request_access(
    booking_id: UUID, data: StartRequest, request: Request, db: Database, settings: Config, account: Account,
) -> PassportStatus:
    require_origin(request, settings, "public")
    require_enabled(settings)
    booking = get_booking(db, booking_id, account, locked=True)
    if booking.companion_user_id != account.id:
        raise AppError(403, "passport_recipient_required", "Only the assigned companion can request access.")
    require_active(db, booking)
    previous = latest_request(db, booking_id)
    if previous is not None and previous.state in ACTIVE:
        state = effective_state(db, previous, True)
        if state in ACTIVE:
            raise AppError(409, "passport_request_open", "An access request is already open.")
        close_request(db, booking, previous, state, None)
        db.flush()
    now = utc_now()
    if previous is not None and previous.created_at > now - timedelta(seconds=10):
        db.commit()
        raise AppError(429, "passport_request_rate", "Wait briefly before requesting again.")
    entry = PassportRequest(
        booking_id=booking.id, recipient_id=account.id, owner_id=booking.patient_id, purpose=data.purpose,
        requested_fields=list(dict.fromkeys(data.fields)), state="pending", created_at=now,
        expires_at=min(now + PENDING_TTL, deadline(booking)),
    )
    db.add(entry)
    db.flush()
    audit(db, booking, entry, "requested", account.id)
    result = status_view(db, booking, account, entry)
    db.commit()
    return result


@router.post("/decide")
def decide_access(
    booking_id: UUID, decision: Annotated[ApprovedRequest | DeniedRequest, Field(discriminator="decision")],
    request: Request, db: Database, settings: Config, account: Account,
) -> PassportStatus:
    require_origin(request, settings, "public")
    require_enabled(settings)
    booking = get_booking(db, booking_id, account)
    require_owner(booking, account)
    require_active(db, booking)
    if isinstance(decision, ApprovedRequest):
        spend_limit(db, settings, request, "passport.login", account.email_key)
        # The rate limiter commits. Re-check the authenticated session before proceeding.
        account = signed_in_user(db, settings, request, "public")
    booking = get_booking(db, booking_id, account, locked=True)
    require_owner(booking, account)
    require_active(db, booking)
    entry = latest_request(db, booking_id)
    if entry is None or entry.id != decision.request_id or effective_state(db, entry, True) != "pending":
        raise AppError(409, "passport_request_closed", "The access request is no longer open.")
    now = utc_now()
    entry.decided_at = now
    if isinstance(decision, DeniedRequest):
        close_request(db, booking, entry, "denied", account.id)
    else:
        if not set(decision.fields).issubset(entry.requested_fields):
            raise AppError(422, "passport_scope", "Choose fields from the current request.")
        if not account.password_hash or not password_hasher.verify(decision.password.get_secret_value(),
                                                                    account.password_hash):
            entry.decided_at = None
            record_audit(db, "passport.reauth", actor_id=account.id, resource_id=entry.id,
                         resource_type="passport_requests", result="denied", reason="invalid_credentials")
            db.commit()
            raise AppError(401, "passport_reauth_failed", "The password is incorrect.")
        now = utc_now()
        if entry.expires_at <= now or deadline(booking) <= now:
            raise AppError(409, "passport_request_closed", "The access request is no longer open.")
        entry.decided_at = now
        entry.state = "granted"
        entry.consent_locale = decision.locale
        entry.consent_version = decision.consent_version
        entry.granted_fields = list(dict.fromkeys(decision.fields))
        entry.expires_at = min(now + GRANT_TTL, deadline(booking))
        db.add(payload_for(settings, entry.id, decision.content()))
        db.flush()
        audit(db, booking, entry, "granted", account.id)
    result = status_view(db, booking, account, entry)
    db.commit()
    return result


@router.post("/revoke")
def revoke_access(
    booking_id: UUID, data: RequestReference, request: Request, db: Database, settings: Config, account: Account,
) -> PassportStatus:
    require_origin(request, settings, "public")
    require_enabled(settings)
    booking = get_booking(db, booking_id, account, locked=True)
    require_owner(booking, account)
    entry = latest_request(db, booking_id)
    if entry is None or entry.id != data.request_id:
        raise AppError(404, "passport_request_not_found", "The access request was not found.")
    if entry.state in ACTIVE:
        close_request(db, booking, entry, "revoked", account.id)
    result = status_view(db, booking, account, entry)
    db.commit()
    return result


@router.get("/view")
def view_passport(booking_id: UUID, db: Database, settings: Config, account: Account) -> PassportView:
    require_enabled(settings)
    booking = get_booking(db, booking_id, account, locked=True)
    require_active(db, booking)
    entry = latest_request(db, booking.id)
    if (account.id != booking.companion_user_id or entry is None
            or entry.recipient_id != account.id or entry.owner_id != booking.patient_id
            or effective_state(db, entry, True) != "granted"):
        raise AppError(403, "passport_access_denied", "Active patient authorization is required.")
    payload = db.get(PassportPayload, entry.id)
    fields = read_payload(settings, payload)
    now = utc_now()
    visible_for_seconds = min(15, int((entry.expires_at - now).total_seconds()))
    if visible_for_seconds <= 0:
        raise AppError(403, "passport_access_denied", "Active patient authorization is required.")
    record_audit(db, "passport.view", actor_id=account.id, resource_id=entry.id,
                 resource_type="passport_requests", reason=entry.purpose)
    result = PassportView(
        fields={field: fields[field] for field in entry.granted_fields},
        watermark=f"{str(account.id)[-8:]} · {str(booking.id)[-8:]} · {now:%Y-%m-%d %H:%M:%S} UTC",
        expires_at=entry.expires_at, visible_for_seconds=visible_for_seconds,
    )
    db.commit()
    return result
