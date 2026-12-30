import base64
import hashlib
import hmac
from datetime import UTC, datetime
from uuid import UUID

import pyotp
from cryptography.fernet import Fernet
from pwdlib import PasswordHash
from sqlalchemy.orm import Session

from app.auth.models import AuditEvent
from app.config import Settings
from app.errors import AppError

password_hasher = PasswordHash.recommended()
DUMMY_PASSWORD_HASH = password_hasher.hash("decoy used only for constant-work verification")


def utc_now() -> datetime:
    return datetime.now(UTC)


def secret(settings: Settings) -> bytes:
    value = settings.auth_secret.get_secret_value() if settings.auth_secret else ""
    if len(value) < 32:
        raise AppError(503, "auth_unavailable", "Account service is unavailable.")
    return value.encode()


def digest(settings: Settings, purpose: str, value: str) -> str:
    return hmac.new(secret(settings), f"{purpose}\0{value}".encode(), hashlib.sha256).hexdigest()


def cipher(settings: Settings) -> Fernet:
    key = hmac.digest(secret(settings), b"carepath:auth:encryption:v1", "sha256")
    return Fernet(base64.urlsafe_b64encode(key))


def protect(settings: Settings, value: str) -> str:
    return cipher(settings).encrypt(value.encode()).decode()


def reveal(settings: Settings, value: str) -> str:
    return cipher(settings).decrypt(value.encode()).decode()


def current_totp_step(seed: str, code: str, now: datetime, last_step: int | None) -> int | None:
    totp = pyotp.TOTP(seed)
    current_step = int(now.timestamp()) // totp.interval
    for step in (current_step, current_step - 1, current_step + 1):
        if (last_step is None or step > last_step) and hmac.compare_digest(
            totp.generate_otp(step), code
        ):
            return step
    return None


def record_audit(
    db: Session, action: str, *, actor_id: UUID | None = None, resource_id: UUID | None = None,
    resource_type: str = "user", result: str = "success", reason: str | None = None
) -> None:
    db.add(AuditEvent(action=action, actor_id=actor_id, resource_type=resource_type,
                      resource_id=resource_id, result=result, reason=reason))
