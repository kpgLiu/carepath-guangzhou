import hashlib
import hmac
import re
from datetime import datetime

from pydantic import ValidationError

from app.auth.security import utc_now
from app.config import Settings
from app.errors import AppError
from app.payments.schemas import CallbackEvent

MAX_CALLBACK_BYTES = 4096
SIGNING_WINDOW_SECONDS = 300
_HEX_SIGNATURE = re.compile(r"[0-9a-f]{64}")
_ASCII_TIMESTAMP = re.compile(r"[0-9]{1,12}")


def simulation_enabled(settings: Settings) -> bool:
    secret = settings.payments_simulation_secret
    return (
        settings.environment in {"local_production", "test"}
        and settings.payments_simulation_enabled
        and secret is not None
        and len(secret.get_secret_value()) >= 32
        and secret != settings.auth_secret
    )


def require_simulation(settings: Settings) -> bytes:
    secret = settings.payments_simulation_secret
    if secret is None or not simulation_enabled(settings):
        raise AppError(404, "payment_unavailable", "Simulated deposits are disabled.")
    return secret.get_secret_value().encode()


def sign_callback(key: bytes, timestamp: str, body: bytes) -> str:
    message = b"carepath:mock-payment:v1\0" + timestamp.encode("ascii") + b"\0" + body
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def verify_callback(
    key: bytes, timestamp: str, supplied: str, body: bytes, *, now: datetime | None = None,
) -> tuple[CallbackEvent, str]:
    if (
        not _ASCII_TIMESTAMP.fullmatch(timestamp)
        or abs((now or utc_now()).timestamp() - int(timestamp)) > SIGNING_WINDOW_SECONDS
        or not _HEX_SIGNATURE.fullmatch(supplied)
        or not hmac.compare_digest(sign_callback(key, timestamp, body), supplied)
    ):
        raise AppError(401, "invalid_payment_signature", "The payment notification could not be verified.")
    if len(body) > MAX_CALLBACK_BYTES:
        raise AppError(400, "invalid_payment_event", "The payment notification is invalid.")
    try:
        event = CallbackEvent.model_validate_json(body)
    except ValidationError:
        raise AppError(400, "invalid_payment_event", "The payment notification is invalid.") from None
    return event, hashlib.sha256(body).hexdigest()
