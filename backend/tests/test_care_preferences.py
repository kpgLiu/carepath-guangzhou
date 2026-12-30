from uuid import uuid4

import pyotp
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select, update

from app.auth.models import AuditEvent
from app.care.models import CarePreference
from app.care.preferences import effective_preferences
from app.db import AppSession, get_db, get_engine
from app.main import create_app
from test_auth import ADMIN, PASSWORD, PUBLIC, auth_env, fixture_account

pytestmark = pytest.mark.postgresql
URL = "/api/admin/v1/care/preferences"
CAPABILITIES = "/api/v1/care/capabilities"


@pytest.fixture
def preferences(auth_env):
    base, _ = auth_env
    settings = base.model_copy(update={
        "care_openai_enabled": False, "care_provider": "deepseek", "care_model": "",
        "care_timeout_seconds": 6, "care_secret": None, "deepseek_key": None,
        "openai_key": SecretStr("synthetic-openai-test-only"),
    })
    email, admin_id, seed = fixture_account(settings, ["admin"])
    app = create_app(settings)
    # Isolate changes to the singleton, even when exercising commits and a stale revision.
    with get_engine(settings).connect() as connection:
        transaction = connection.begin()
        connection.execute(update(CarePreference).where(CarePreference.id == 1).values(
            provider=None, model=None, timeout_seconds=None,
        ))

        def test_db():
            with AppSession(connection, join_transaction_mode="create_savepoint") as session:
                yield session

        app.dependency_overrides[get_db] = test_db
        try:
            with TestClient(app, client=(f"settings-test-{uuid4()}", 50000)) as client:
                assert client.get(URL).status_code == 401
                assert client.get("/api/v1/care/preferences").status_code == 404
                client.post("/api/admin/v1/auth/login", headers=ADMIN, json={
                    "email": email, "password": PASSWORD, "totp_code": pyotp.TOTP(seed).now(),
                }).raise_for_status()
                yield settings, client, admin_id, connection
        finally:
            transaction.rollback()


def test_admin_origin_model_allowlist_and_hidden_credentials(preferences):
    settings, client, _, _ = preferences
    settings.deepseek_key = SecretStr("synthetic-deepseek-test-only")
    response = client.get(URL).raise_for_status()
    assert response.headers["cache-control"] == "private, no-store"
    assert "synthetic-" not in response.text
    page = response.json()
    assert page["providers"]["openai"]["key_configured"] and not page["providers"]["openai"]["allowed"]
    assert page["providers"]["deepseek"]["key_configured"]
    assert client.get(URL, headers=PUBLIC).status_code == 403
    data = {"expected_revision": page["revision"], "provider": "deepseek",
            "model": "deepseek-flash", "timeout_seconds": 6}
    assert client.put(URL, json=data).status_code == 403
    assert client.post(URL + "/reset", json={"expected_revision": page["revision"]}, headers=PUBLIC).status_code == 403
    assert client.put(URL, headers=ADMIN, json={**data, "provider": "openai", "model": "gpt-5.4-mini"}).status_code == 403
    for change in ({"timeout_seconds": 1}, {"timeout_seconds": 16}, {"timeout_seconds": "6"},
                   {"provider": "local"}, {"model": "gpt-5.4-mini"}, {"model": "other"},
                   {"url": "https://example.com"}, {"api_key": "synthetic-invalid-input"}):
        invalid = client.put(URL, json={**data, **change}, headers=ADMIN)
        assert invalid.status_code == 422 and "synthetic-" not in invalid.text
    assert page == client.get(URL).json()


def test_revision_reset_fallback_and_audit(preferences):
    settings, client, admin_id, connection = preferences
    current = client.get(URL).json()
    revision = current["revision"]
    data = {"expected_revision": revision, "provider": "deepseek", "model": "deepseek-v4-pro", "timeout_seconds": 15}
    saved = client.put(URL, json=data, headers=ADMIN).raise_for_status().json()
    assert saved["overridden"] and saved["revision"] == revision + 1
    assert saved["selected"]["model"] == "deepseek-v4-pro"
    assert saved["effective"]["provider"] == "local"
    assert client.get(CAPABILITIES).json() == {"provider": "local"}
    assert client.put(URL, json=data, headers=ADMIN).status_code == 409
    settings.deepseek_key = SecretStr("synthetic-deepseek-test-only")
    assert client.get(CAPABILITIES).json() == {"provider": "deepseek"}
    with AppSession(connection, join_transaction_mode="create_savepoint") as session:
        assert effective_preferences(session, settings).model_dump() == saved["selected"]
    settings.care_openai_enabled = True
    allowed = {**data, "expected_revision": revision + 1, "provider": "openai", "model": "gpt-5.4-mini"}
    assert client.put(URL, json=allowed, headers=ADMIN).json()["effective"]["provider"] == "openai"
    settings.care_openai_enabled = False
    assert client.get(CAPABILITIES).json() == {"provider": "local"}
    reversed_choice = client.post(URL + "/reset", json={"expected_revision": revision + 2},
                                  headers=ADMIN).raise_for_status().json()
    assert reversed_choice["selected"] == current["defaults"] and not reversed_choice["overridden"]
    assert reversed_choice["revision"] == revision + 3
    assert client.put(URL, json=data, headers=ADMIN).status_code == 409
    with AppSession(connection, join_transaction_mode="create_savepoint") as session:
        row = session.get(CarePreference, 1)
        assert row.provider is None and row.model is None and row.timeout_seconds is None
        audit = session.scalars(select(AuditEvent).where(
            AuditEvent.actor_id == admin_id, AuditEvent.resource_type == "care_preferences"
        )).all()
        assert len(audit) == 3
        assert {item.action for item in audit} == {"care.preferences.update", "care.preferences.reset"}
        assert all("synthetic-" not in item.reason for item in audit)


def test_empty_or_unknown_env_model_does_not_leak(preferences):
    settings, client, _, _ = preferences
    settings.deepseek_key = SecretStr("synthetic-deepseek-test-only")
    assert client.get(URL).json()["defaults"]["model"] == "deepseek-flash"
    settings.care_model = "synthetic-invalid-env-value"
    response = client.get(URL).raise_for_status()
    assert response.json()["defaults"]["provider"] == "local" and "synthetic-" not in response.text


def test_explicit_local_mode_and_stale_consent_never_call_an_external_provider(preferences, monkeypatch):
    settings, client, _, _ = preferences
    settings.deepseek_key = SecretStr("synthetic-deepseek-test-only")

    async def unexpected_call(*args):
        pytest.fail("No provider should be contacted")

    monkeypatch.setattr("app.care.routes.cross_check", unexpected_call)
    body = {"provider": "openai", "purpose": "phrases", "text": "cough", "consent": True}
    assert client.get(CAPABILITIES).json() == {"provider": "deepseek"}
    assert client.post("/api/v1/care/consult", headers=PUBLIC, json=body).json()["source"] == "local"
    data = {
        "expected_revision": client.get(URL).json()["revision"],
        "provider": "local", "model": "local", "timeout_seconds": 2,
    }
    assert client.put(URL, headers=ADMIN, json=data).raise_for_status().json()["effective"]["provider"] == "local"
    assert client.get(CAPABILITIES).json() == {"provider": "local"}
    body["provider"] = "deepseek"
    assert client.post("/api/v1/care/consult", headers=PUBLIC, json=body).json()["source"] == "local"
