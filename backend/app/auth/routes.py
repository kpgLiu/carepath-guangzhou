import hmac
import secrets
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field, SecretStr
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import mailer
from app.auth.models import AuthRateLimit, EmailVerification, SessionRecord, User
from app.auth.security import (
    DUMMY_PASSWORD_HASH,
    current_totp_step,
    digest,
    password_hasher,
    protect,
    record_audit,
    reveal,
    utc_now,
)
from app.config import Settings, get_settings
from app.db import get_db
from app.errors import AppError

Audience = Literal["public", "admin"]
Database = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]
public_router = APIRouter(tags=["Accounts"])
admin_router = APIRouter(tags=["Admin account"])
PUBLIC_ROLES = {"patient", "companion"}
COOKIES: dict[Audience, tuple[str, str, int]] = {
    "public": ("carepath_session", "/api/v1", 12 * 60 * 60),
    "admin": ("carepath_admin_session", "/api/admin/v1", 60 * 60),
}


class EmailInput(BaseModel):
    email: EmailStr


class LoginInput(EmailInput):
    password: SecretStr = Field(min_length=1, max_length=128)


class AdminLoginInput(LoginInput):
    totp_code: str = Field(pattern="^[0-9]{6}$")


class RegistrationInput(EmailInput):
    password: SecretStr = Field(min_length=12, max_length=128)
    code: str = Field(pattern="^[0-9]{6}$")


class Account(BaseModel):
    id: UUID
    email: str
    roles: list[str]


class SignedIn(BaseModel):
    user: Account


class VerificationSent(BaseModel):
    status: Literal["sent"] = "sent"


def require_origin(request: Request, settings: Settings, audience: Audience) -> None:
    origin = settings.public_origin if audience == "public" else settings.admin_origin
    if request.headers.get("origin") != str(origin).rstrip("/"):
        raise AppError(403, "origin_not_allowed", "The request origin is not allowed.")


def allowed_audience(user: User, audience: Audience) -> bool:
    if audience == "admin":
        return "admin" in user.roles and user.mfa_secret_ciphertext is not None
    return bool(PUBLIC_ROLES.intersection(user.roles))


def spend_limit(
    db: Session, settings: Settings, request: Request, action: str, email_key: str,
    *, limits: tuple[int, int] | None = None,
) -> None:
    interval = 15 * 60
    window = int(utc_now().timestamp()) // interval * interval
    address = request.client.host if request.client else "unknown"
    ip_limit, email_limit = limits or ((60, 8) if action.endswith("login") else (30, 6))
    for purpose, value, limit in (("ip", address, ip_limit), ("email", email_key, email_limit)):
        bucket = digest(settings, f"rate:{action}:{purpose}", value)
        upsert = insert(AuthRateLimit).values(bucket=bucket, window_start=window, hits=1)
        count = db.scalar(upsert.on_conflict_do_update(
            index_elements=[AuthRateLimit.bucket, AuthRateLimit.window_start],
            set_={"hits": AuthRateLimit.hits + 1},
            where=AuthRateLimit.hits < limit,
        ).returning(AuthRateLimit.hits))
        if count is None:
            db.commit()
            raise AppError(429, "rate_limited", "Too many attempts. Try again later.")
    db.commit()


def response_for(user: User, settings: Settings) -> SignedIn:
    return SignedIn(user=Account(id=user.id, email=reveal(settings, user.email_ciphertext),
                                 roles=user.roles))


def set_session(
    db: Session, settings: Settings, response: Response, user: User, audience: Audience,
    previous_token: str | None,
) -> SignedIn:
    name, path, lifetime = COOKIES[audience]
    now = utc_now()
    if previous_token:
        db.execute(update(SessionRecord).where(
            SessionRecord.token_hash == digest(settings, f"session:{audience}", previous_token),
            SessionRecord.audience == audience,
            SessionRecord.revoked_at.is_(None),
        ).values(revoked_at=now))
    token = secrets.token_urlsafe(32)
    db.add(SessionRecord(token_hash=digest(settings, f"session:{audience}", token),
                         user_id=user.id, audience=audience,
                         expires_at=now + timedelta(seconds=lifetime)))
    record_audit(db, f"{audience}.login", actor_id=user.id, resource_id=user.id)
    signed_in = response_for(user, settings)
    db.commit()
    response.set_cookie(name, token, max_age=lifetime, path=path, httponly=True,
                        secure=settings.environment not in {"development", "test"},
                        samesite="strict")
    response.headers["Cache-Control"] = "private, no-store"
    return signed_in


def signed_in_user(db: Session, settings: Settings, request: Request, audience: Audience) -> User:
    name, _, _ = COOKIES[audience]
    token = request.cookies.get(name)
    if not token:
        raise AppError(401, "unauthenticated", "Sign in to continue.")
    user = db.scalar(select(User).join(SessionRecord, SessionRecord.user_id == User.id).where(
        SessionRecord.token_hash == digest(settings, f"session:{audience}", token),
        SessionRecord.audience == audience,
        SessionRecord.revoked_at.is_(None),
        SessionRecord.expires_at > utc_now(),
        User.deleted_at.is_(None),
    ))
    if user is None or user.email_verified_at is None or not allowed_audience(user, audience):
        raise AppError(401, "unauthenticated", "Sign in to continue.")
    return user


def public_identity(db: Database, settings: Config, request: Request) -> User:
    return signed_in_user(db, settings, request, "public")


def admin_identity(db: Database, settings: Config, request: Request) -> User:
    return signed_in_user(db, settings, request, "admin")


def authenticate(
    data: LoginInput, request: Request, response: Response, db: Session,
    settings: Settings, audience: Audience, code: str | None = None,
) -> SignedIn:
    require_origin(request, settings, audience)
    email_key = digest(settings, "email", data.email)
    spend_limit(db, settings, request, f"{audience}.login", email_key)
    user = db.scalar(select(User).where(
        User.email_key == email_key, User.deleted_at.is_(None),
    ).with_for_update())
    valid, upgraded_hash = password_hasher.verify_and_update(
        data.password.get_secret_value(), (user.password_hash if user else None) or DUMMY_PASSWORD_HASH
    )
    reason = "invalid_credentials"
    if valid and user is not None and user.password_hash and user.email_verified_at and allowed_audience(user, audience):
        if audience == "admin":
            seed = reveal(settings, user.mfa_secret_ciphertext)
            step = current_totp_step(seed, code or "", utc_now(), user.mfa_last_step)
            if step is not None:
                user.mfa_last_step = step
            else:
                reason = "invalid_mfa"
        if audience == "public" or reason != "invalid_mfa":
            if upgraded_hash:
                user.password_hash = upgraded_hash
            return set_session(db, settings, response, user, audience,
                               request.cookies.get(COOKIES[audience][0]))
    record_audit(db, f"{audience}.login", actor_id=user.id if user else None,
                 resource_id=user.id if user else None, result="denied", reason=reason)
    db.commit()
    raise AppError(401, "invalid_credentials", "The sign-in details are incorrect.")


@public_router.post("/auth/verification/request")
def request_verification(
    data: EmailInput, request: Request, db: Database, settings: Config,
) -> VerificationSent:
    require_origin(request, settings, "public")
    mailer.ensure_email_config(settings)
    email = data.email
    email_key = digest(settings, "email", email)
    spend_limit(db, settings, request, "verification.request", email_key)
    user_exists = db.scalar(select(User.id).where(
        User.email_key == email_key, User.deleted_at.is_(None), User.email_verified_at.is_not(None),
    ))
    if user_exists:
        return VerificationSent()

    now = utc_now()
    code = f"{secrets.randbelow(1000000):06d}"
    code_hash = digest(settings, f"verification:{email_key}", code)
    challenge = insert(EmailVerification).values(
        email_key=email_key, code_hash=code_hash, attempts=0,
        sent_at=now, expires_at=now + timedelta(minutes=10),
    )
    sent = db.scalar(challenge.on_conflict_do_update(
        index_elements=[EmailVerification.email_key],
        set_={name: getattr(challenge.excluded, name) for name in
              ("code_hash", "attempts", "sent_at", "expires_at")},
        where=EmailVerification.sent_at <= now - timedelta(seconds=60),
    ).returning(EmailVerification.email_key))
    db.commit()
    if sent:
        try:
            mailer.send_verification_code(settings, email, code)
        except (OSError, mailer.smtplib.SMTPException):
            db.execute(update(EmailVerification).where(
                EmailVerification.email_key == email_key, EmailVerification.code_hash == code_hash,
            ).values(expires_at=now, sent_at=now - timedelta(seconds=60)))
            record_audit(db, "verification.delivery", resource_type="account_verification",
                         result="failed", reason="delivery_unavailable")
            db.commit()
    return VerificationSent()


@public_router.post("/auth/register", status_code=201)
def register(
    data: RegistrationInput, request: Request, response: Response, db: Database, settings: Config,
) -> SignedIn:
    require_origin(request, settings, "public")
    email = data.email
    email_key = digest(settings, "email", email)
    spend_limit(db, settings, request, "verification.confirm", email_key)
    challenge = db.scalar(select(EmailVerification).where(
        EmailVerification.email_key == email_key,
    ).with_for_update())
    now = utc_now()
    supplied = digest(settings, f"verification:{email_key}", data.code)
    if challenge is None or challenge.expires_at <= now or challenge.attempts >= 5:
        raise AppError(400, "invalid_verification", "The verification code is invalid or expired.")
    if not hmac.compare_digest(challenge.code_hash, supplied):
        challenge.attempts += 1
        db.commit()
        raise AppError(400, "invalid_verification", "The verification code is invalid or expired.")

    user = db.scalar(select(User).where(User.email_key == email_key).with_for_update())
    if user is not None and user.email_verified_at is not None:
        raise AppError(400, "invalid_verification", "The verification code is invalid or expired.")
    if user is None:
        user = User(email_key=email_key, email_ciphertext=protect(settings, email), roles=["patient"])
        db.add(user)
    user.password_hash = password_hasher.hash(data.password.get_secret_value())
    user.email_verified_at = now
    db.delete(challenge)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise AppError(400, "invalid_verification", "The verification code is invalid or expired.") from None
    record_audit(db, "account.register", actor_id=user.id, resource_id=user.id)
    return set_session(db, settings, response, user, "public",
                       request.cookies.get(COOKIES["public"][0]))


@public_router.post("/auth/login")
def public_login(
    data: LoginInput, request: Request, response: Response, db: Database, settings: Config,
) -> SignedIn:
    return authenticate(data, request, response, db, settings, "public")


@admin_router.post("/auth/login")
def admin_login(
    data: AdminLoginInput, request: Request, response: Response, db: Database, settings: Config,
) -> SignedIn:
    return authenticate(data, request, response, db, settings, "admin", data.totp_code)


@public_router.get("/auth/session")
def public_session(
    response: Response, settings: Config, user: Annotated[User, Depends(public_identity)],
) -> SignedIn:
    response.headers["Cache-Control"] = "private, no-store"
    return response_for(user, settings)


@admin_router.get("/auth/session")
def admin_session(
    response: Response, settings: Config, user: Annotated[User, Depends(admin_identity)],
) -> SignedIn:
    response.headers["Cache-Control"] = "private, no-store"
    return response_for(user, settings)


@public_router.get("/auth/users/{user_id}")
def own_account(
    user_id: UUID, response: Response, settings: Config,
    user: Annotated[User, Depends(public_identity)],
) -> Account:
    if user.id != user_id:
        raise AppError(404, "resource_not_found", "The resource was not found.")
    response.headers["Cache-Control"] = "private, no-store"
    return response_for(user, settings).user


def logout(request: Request, db: Session, settings: Settings, audience: Audience) -> Response:
    require_origin(request, settings, audience)
    name, path, _ = COOKIES[audience]
    token = request.cookies.get(name)
    if token:
        user_id = db.scalar(update(SessionRecord).where(
            SessionRecord.token_hash == digest(settings, f"session:{audience}", token),
            SessionRecord.audience == audience, SessionRecord.revoked_at.is_(None),
        ).values(revoked_at=utc_now()).returning(SessionRecord.user_id))
        if user_id:
            record_audit(db, f"{audience}.logout", actor_id=user_id, resource_id=user_id)
        db.commit()
    response = Response(status_code=204, headers={"Cache-Control": "private, no-store"})
    response.delete_cookie(name, path=path, httponly=True, samesite="strict",
                           secure=settings.environment not in {"development", "test"})
    return response


@public_router.post("/auth/logout", status_code=204)
def public_logout(request: Request, db: Database, settings: Config) -> Response:
    return logout(request, db, settings, "public")


@admin_router.post("/auth/logout", status_code=204)
def admin_logout(request: Request, db: Database, settings: Config) -> Response:
    return logout(request, db, settings, "admin")
