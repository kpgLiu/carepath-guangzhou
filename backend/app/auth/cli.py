import argparse
from datetime import timedelta
from getpass import getpass

import pyotp
from email_validator import EmailNotValidError, validate_email
from sqlalchemy import delete, select

from app.auth.models import AuthRateLimit, EmailVerification, SessionRecord, User
from app.auth.security import current_totp_step, digest, password_hasher, protect, record_audit, utc_now
from app.config import get_settings
from app.db import AppSession, get_engine


def create_admin(email: str) -> None:
    try:
        email = validate_email(email, check_deliverability=False).normalized
    except EmailNotValidError:
        raise SystemExit("Provide a valid administrator email address.") from None
    settings = get_settings()
    key = digest(settings, "email", email)
    with AppSession(get_engine(settings)) as db:
        if db.scalar(select(User.id).where(User.email_key == key)):
            raise SystemExit("An active account with this email already exists.")
    password = getpass("Administrator password (12-128 characters): ")
    if not 12 <= len(password) <= 128 or getpass("Repeat password: ") != password:
        raise SystemExit("Passwords must match and be 12-128 characters.")
    seed = pyotp.random_base32()
    print("Enter this setup key in a trusted authenticator. Do not use a logged terminal.")
    print(seed)
    code = getpass("Current authenticator code: ").strip()
    now = utc_now()
    step = current_totp_step(seed, code, now, None)
    if step is None:
        raise SystemExit("The authenticator code was not valid. No account was created.")
    with AppSession(get_engine(settings)) as db:
        user = User(email_key=key, email_ciphertext=protect(settings, email), email_verified_at=now,
                    password_hash=password_hasher.hash(password), roles=["admin"],
                    mfa_secret_ciphertext=protect(settings, seed), mfa_last_step=step)
        db.add(user)
        db.flush()
        record_audit(db, "admin.bootstrap", actor_id=user.id, resource_id=user.id)
        db.commit()
    print("Administrator account created. Use the next authenticator code to sign in.")


def prune_expired() -> None:
    now = utc_now()
    with AppSession(get_engine()) as db:
        db.execute(delete(EmailVerification).where(EmailVerification.expires_at <= now))
        db.execute(delete(AuthRateLimit).where(
            AuthRateLimit.window_start <= int((now - timedelta(hours=1)).timestamp())
        ))
        db.execute(delete(SessionRecord).where(SessionRecord.expires_at <= now))
        db.commit()
    print("Expired verification challenges, rate buckets and sessions pruned.")


def main() -> None:
    parser = argparse.ArgumentParser(description="CarePath account maintenance")
    commands = parser.add_subparsers(dest="command", required=True)
    bootstrap = commands.add_parser("create-admin", help="Provision an administrator and enroll TOTP")
    bootstrap.add_argument("email")
    commands.add_parser("prune-expired", help="Remove expired authentication artifacts")
    args = parser.parse_args()
    if args.command == "create-admin":
        create_admin(args.email)
    else:
        prune_expired()


if __name__ == "__main__":
    main()
