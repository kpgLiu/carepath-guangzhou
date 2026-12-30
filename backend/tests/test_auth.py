import os
from datetime import timedelta
from uuid import uuid4

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.auth import mailer
from app.auth.models import AuditEvent, EmailVerification, SessionRecord, User
from app.auth.security import digest, password_hasher, protect, utc_now
from app.config import Settings
from app.db import AppSession, get_engine
from app.main import create_app
from app.repository import restore_deleted, soft_delete

pytestmark = pytest.mark.postgresql

PUBLIC = {"Origin": "http://localhost:5173"}
ADMIN = {"Origin": "http://localhost:8001"}
PASSWORD = "Test-account-passphrase-123"


@pytest.fixture
def auth_env():
    url = os.getenv("CAREPATH_TEST_DATABASE_URL")
    if not url and os.getenv("APP_ENVIRONMENT") == "test":
        url = os.getenv("APP_DATABASE_URL")
    if not url:
        pytest.skip("Set CAREPATH_TEST_DATABASE_URL to a migrated PostgreSQL test database")
    settings = Settings(_env_file=None, environment="test", database_url=url,
                        auth_secret="synthetic-auth-secret-for-tests-only-12345")
    assert settings.sqlalchemy_url.database.endswith("_test")
    app = create_app(settings)
    with TestClient(app, base_url="http://localhost:5173", client=(f"test-{uuid4()}", 50000)) as client:
        yield settings, client


def fixture_account(settings, roles):
    email = f"test-{uuid4().hex}@example.com"
    seed = pyotp.random_base32() if "admin" in roles else None
    with AppSession(get_engine(settings)) as db:
        user = User(email_key=digest(settings, "email", email),
                    email_ciphertext=protect(settings, email), email_verified_at=utc_now(),
                    password_hash=password_hasher.hash(PASSWORD), roles=roles,
                    mfa_secret_ciphertext=protect(settings, seed) if seed else None)
        db.add(user)
        db.flush()
        user_id = user.id
        db.commit()
    return email, user_id, seed


def test_email_verification_and_session_are_scoped(auth_env, monkeypatch):
    settings, client = auth_env
    inbox = {}
    monkeypatch.setattr(mailer, "ensure_email_config", lambda _: None)
    monkeypatch.setattr(mailer, "send_verification_code",
                        lambda _, email, code: inbox.update({email: code}))
    email = f"signup-{uuid4().hex}@example.com"
    req = "/api/v1/auth/verification/request"
    assert client.post(req, json={"email": email}).status_code == 403
    assert client.post(req, headers=PUBLIC, json={"email": email}).json() == {"status": "sent"}
    code = inbox[email]
    bad_code = ("0" if code[0] != "0" else "1") + code[1:]
    signed_up = {"email": email, "password": PASSWORD, "code": code}
    assert client.post("/api/v1/auth/register", headers=PUBLIC,
                       json={**signed_up, "code": bad_code}).status_code == 400
    response = client.post("/api/v1/auth/register", headers=PUBLIC, json=signed_up)
    assert response.status_code == 201, response.json()
    user = response.json()["user"]
    assert user["email"] == email and user["roles"] == ["patient"]
    assert "HttpOnly" in response.headers["set-cookie"]
    assert "SameSite=strict" in response.headers["set-cookie"]
    assert "Path=/api/v1" in response.headers["set-cookie"]
    assert client.get("/api/v1/auth/session").json()["user"] == user
    assert client.get(f"/api/v1/auth/users/{user['id']}").json() == user
    assert client.get(f"/api/v1/auth/users/{uuid4()}").status_code == 404
    assert client.get("/api/admin/v1/auth/session").status_code == 401
    assert client.post("/api/v1/auth/register", headers=PUBLIC, json=signed_up).status_code == 400
    assert client.post("/api/v1/auth/logout", headers=ADMIN).status_code == 403
    assert client.post("/api/v1/auth/logout", headers=PUBLIC).status_code == 204
    assert client.get("/api/v1/auth/session").status_code == 401
    with AppSession(get_engine(settings)) as db:
        assert db.get(EmailVerification, digest(settings, "email", email)) is None
        saved = db.scalar(select(User).where(User.email_key == digest(settings, "email", email)))
        assert email not in saved.email_ciphertext and PASSWORD not in saved.password_hash
        events = db.scalars(select(AuditEvent).where(AuditEvent.resource_id == saved.id)).all()
        assert {event.action for event in events} >= {
            "account.register", "public.login", "public.logout"
        }
        assert code not in {event.reason for event in events}


def test_admin_requires_correct_mfa_and_prevents_replay(auth_env):
    settings, client = auth_env
    email, _, seed = fixture_account(settings, ["admin"])
    code = pyotp.TOTP(seed).now()
    bad_code = ("0" if code[0] != "0" else "1") + code[1:]
    common = {"email": email, "password": PASSWORD}
    assert client.post("/api/v1/auth/login", headers=PUBLIC, json=common).status_code == 401
    assert client.post("/api/admin/v1/auth/login", headers=ADMIN,
                       json={**common, "totp_code": bad_code}).status_code == 401
    response = client.post("/api/admin/v1/auth/login", headers=ADMIN,
                           json={**common, "totp_code": code})
    assert response.status_code == 200, response.json()
    assert "Path=/api/admin/v1" in response.headers["set-cookie"]
    assert client.get("/api/admin/v1/auth/session").json()["user"]["roles"] == ["admin"]
    assert client.get("/api/v1/auth/session").status_code == 401
    assert client.post("/api/admin/v1/auth/login", headers=ADMIN,
                       json={**common, "totp_code": code}).status_code == 401
    assert client.post("/api/admin/v1/auth/logout", headers=ADMIN).status_code == 204
    assert client.get("/api/admin/v1/auth/session").status_code == 401


def test_expiry_restore_and_error_redaction(auth_env):
    settings, client = auth_env
    email, user_id, _ = fixture_account(settings, ["patient"])
    common = {"email": email, "password": PASSWORD}
    response = client.post("/api/v1/auth/login", headers=PUBLIC, json=common)
    assert response.status_code == 200, response.json()
    with AppSession(get_engine(settings)) as db:
        db.execute(update(SessionRecord).where(SessionRecord.user_id == user_id).values(
            expires_at=utc_now() - timedelta(seconds=1)
        ))
        db.commit()
    assert client.get("/api/v1/auth/session").status_code == 401

    assert client.post("/api/v1/auth/login", headers=PUBLIC, json=common).status_code == 200
    with AppSession(get_engine(settings)) as db:
        soft_delete(db, User, user_id, actor_id=user_id, reason="test_delete")
        db.commit()
    assert client.get("/api/v1/auth/session").status_code == 401
    with AppSession(get_engine(settings)) as db:
        restore_deleted(db, User, user_id, actor_id=user_id, reason="test_restore")
        db.commit()
    assert client.get("/api/v1/auth/session").status_code == 401

    response = client.post("/api/admin/v1/auth/login", headers=ADMIN,
                           json={**common, "totp_code": "sensitive-not-a-code"})
    assert response.status_code == 422
    assert "sensitive-not-a-code" not in response.text and PASSWORD not in response.text
    assert response.json()["error"]["request_id"] == response.headers["x-request-id"]


def test_soft_delete_filters_account_reads_and_prevents_conflicting_restore(auth_env):
    from sqlalchemy import func
    from sqlalchemy.orm import aliased

    from app.errors import AppError

    settings, _ = auth_env
    email, old_id, _ = fixture_account(settings, ["patient"])
    with AppSession(get_engine(settings)) as db:
        old = db.get(User, old_id)
        bucket = old.email_key
        password_hash = old.password_hash
        soft_delete(db, User, old_id, actor_id=old_id, reason="test_removal")
        db.commit()
        assert db.get(User, old_id) is None
        assert db.scalars(select(User).where(User.id.in_([old_id]))).all() == []
        assert db.scalar(select(func.count()).select_from(User).where(User.id == old_id)) == 0
        listed = aliased(User)
        assert db.scalar(select(listed).where(listed.id == old_id)) is None
        assert db.scalar(select(User).where(User.id == old_id).execution_options(
            include_deleted=True
        )).deleted_at is not None

        replacement = User(email_key=bucket, email_ciphertext=protect(settings, email),
                           email_verified_at=utc_now(), password_hash=password_hash,
                           roles=["patient"])
        db.add(replacement)
        db.commit()
        with pytest.raises(AppError) as caught:
            restore_deleted(db, User, old_id, actor_id=replacement.id, reason="test_restore")
        assert caught.value.status_code == 409
        assert db.scalar(select(User.id).where(User.email_key == bucket)) == replacement.id
        assert db.scalar(select(AuditEvent).where(AuditEvent.resource_id == old_id)).action == "soft_delete"
