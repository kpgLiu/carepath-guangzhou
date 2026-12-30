from uuid import uuid4

import pyotp
import pytest

from app.auth import mailer
from app.auth.models import User
from app.auth.security import digest, password_hasher, protect, utc_now
from app.db import AppSession, get_engine

from test_auth import ADMIN, PASSWORD, PUBLIC, auth_env

pytestmark = pytest.mark.postgresql


def test_invite_verify_soft_delete_restore_and_audit(auth_env, monkeypatch):
    settings, client = auth_env
    admin_email = f"admin-catalog-{uuid4().hex}@example.com"
    invitation_email = f"invited-catalog-{uuid4().hex}@example.com"
    second_email = f"corrected-catalog-{uuid4().hex}@example.com"
    seed = pyotp.random_base32()
    with AppSession(get_engine(settings)) as db:
        admin = User(email_key=digest(settings, "email", admin_email),
                     email_ciphertext=protect(settings, admin_email),
                     email_verified_at=utc_now(), password_hash=password_hasher.hash(PASSWORD),
                     mfa_secret_ciphertext=protect(settings, seed), roles=["admin"])
        db.add(admin)
        db.flush()
        admin_id = admin.id
        db.commit()
    users = "/api/admin/v1/users"
    assert client.get(users).status_code == 401
    signed_in = client.post("/api/admin/v1/auth/login", headers=ADMIN, json={
        "email": admin_email, "password": PASSWORD, "totp_code": pyotp.TOTP(seed).now(),
    })
    assert signed_in.status_code == 200, signed_in.json()
    assert client.post(users, headers=PUBLIC, json={"email": invitation_email}).status_code == 403
    invited = client.post(users, headers=ADMIN, json={"email": invitation_email})
    assert invited.status_code == 201, invited.json()
    data = invited.json()
    user_id = data["id"]
    assert data["verified"] is False and data["roles"] == ["patient"]
    assert client.post(users, headers=ADMIN, json={"email": invitation_email}).status_code == 409
    assert client.post(users, headers=ADMIN, json={"email": second_email, "roles": ["admin"]}).status_code == 422
    assert client.patch(f"{users}/{admin_id}", headers=ADMIN, json={"roles": ["patient"]}).status_code == 403

    updated = client.patch(f"{users}/{user_id}", headers=ADMIN, json={"email": second_email})
    assert updated.status_code == 200 and updated.json()["email"] == second_email
    assert client.get(users, params={"q": invitation_email}).json()["total"] == 0
    assert client.get(users, params={"q": second_email}).json()["items"][0]["id"] == user_id
    assert client.post("/api/v1/auth/login", headers=PUBLIC, json={
        "email": second_email, "password": PASSWORD,
    }).status_code == 401

    inbox = {}
    monkeypatch.setattr(mailer, "ensure_email_config", lambda _: None)
    monkeypatch.setattr(mailer, "send_verification_code", lambda _, email, code: inbox.update({email: code}))
    assert client.post("/api/v1/auth/verification/request", headers=PUBLIC,
                       json={"email": second_email}).json() == {"status": "sent"}
    activated = client.post("/api/v1/auth/register", headers=PUBLIC, json={
        "email": second_email, "password": PASSWORD, "code": inbox[second_email],
    })
    assert activated.status_code == 201
    assert activated.json()["user"]["id"] == user_id
    assert client.get(f"{users}/{user_id}").json()["verified"] is True
    assert client.patch(f"{users}/{user_id}", headers=ADMIN, json={"email": invitation_email}).status_code == 409

    deleted = client.delete(f"{users}/{user_id}?reason=test_archive", headers=ADMIN)
    assert deleted.status_code == 204
    assert client.get(f"{users}/{user_id}").status_code == 404
    assert client.get("/api/v1/auth/session").status_code == 401
    assert client.get(users, params={"deleted": True, "q": user_id}).json()["total"] == 1
    restored = client.post(f"{users}/{user_id}/restore", headers=ADMIN, json={"reason": "test_restore"})
    assert restored.status_code == 200 and restored.json()["deleted_at"] is None
    assert client.get("/api/v1/auth/session").status_code == 401
    history = client.get("/api/admin/v1/audit-events", params={"resource_type": "users", "resource_id": user_id})
    assert {"admin.user.invite", "admin.user.update", "soft_delete", "restore"}.issubset(
        {row["action"] for row in history.json()["items"]}
    )
    view = client.get(f"{users}/{user_id}").json()
    assert set(view) == {"id", "email", "roles", "verified", "deleted_at", "created_at"}
