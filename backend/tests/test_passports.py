from datetime import timedelta
from uuid import UUID

import pyotp
import pytest
from pydantic import SecretStr
from sqlalchemy import update

from app.auth.security import utc_now
from app.bookings.models import Booking
from app.db import AppSession, get_engine
from app.passports.models import PassportPayload, PassportRequest
from app.passports.service import purge_expired

from test_auth import ADMIN, PASSWORD, PUBLIC, auth_env, fixture_account
from test_bookings import action, catalog, make_request, public_client

pytestmark = pytest.mark.postgresql
FIELDS = ["name", "document_type", "last_four"]


def approve(client, path, entry, password=PASSWORD):
    return client.post(path + "/decide", headers=PUBLIC, json={
        "request_id": entry["request_id"], "decision": "grant", "password": password,
        "consent": True, "consent_version": "local-fields-v1", "locale": "en",
        "fields": ["name", "last_four"], "name": "Synthetic Person", "last_four": "q2n7",
    })


def setup_booking(patient, companion, profile, campus):
    request, _ = make_request(patient, profile, campus)
    booking = action(companion, request, "accept").raise_for_status().json()
    path = f"/api/v1/bookings/{booking['id']}/passport"
    return booking, path


def admit(patient, companion, booking):
    first = action(companion, booking, "check_in").raise_for_status().json()
    return action(patient, first, "check_in").raise_for_status().json()


def create_request(companion, path):
    return companion.post(path, headers=PUBLIC, json={"purpose":"registration", "fields":FIELDS})


def verify_erased(settings, request_id, state):
    with AppSession(get_engine(settings)) as db:
        entry = db.get(PassportRequest, UUID(request_id))
        assert entry.state == state
        assert db.get(PassportPayload, entry.id) is None
        assert entry.purpose == "registration"


def field_settings(settings):
    return settings.model_copy(update={
        "passport_fields_enabled": True,
        "passport_field_secret": SecretStr("only-for-passport-synthetic-tests-keep-separate"),
    })


def test_passport_field_scope_reauth_and_complete(auth_env):
    settings, _ = auth_env
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    outsider_email, _, _ = fixture_account(settings, ["patient"])
    profile, campuses = catalog(settings, provider_id)
    with public_client(settings, patient_email) as disabled, public_client(field_settings(settings), patient_email) as patient, public_client(field_settings(settings), provider_email) as companion, public_client(field_settings(settings), outsider_email) as outsider:
        booking, path = setup_booking(patient, companion, profile, campuses[0])
        assert disabled.get(path).json()["enabled"] is False
        assert disabled.get(path + "/view").status_code == 404
        assert create_request(companion, path).status_code == 409
        active = admit(patient, companion, booking)
        assert create_request(patient, path).status_code == 403
        assert outsider.get(path).status_code == 404
        assert outsider.get(path + "/view").status_code == 404
        assert companion.get(path + "/view").status_code == 403

        record = create_request(companion, path).raise_for_status().json()
        assert record["state"] == "pending"
        assert create_request(companion, path).status_code == 409
        assert approve(companion, path, record).status_code == 403
        denied = approve(patient, path, record, password="incorrect")
        assert denied.status_code == 401
        assert patient.get(path).json()["can_decide"]
        assert approve(patient, path, record).raise_for_status().json()["state"] == "granted"
        assert patient.get(path + "/view").status_code == 403
        display = companion.get(path + "/view")
        assert display.headers["Cache-Control"] == "private, no-store"
        assert display.json()["fields"] == {"name": "Synthetic Person", "last_four": "Q2N7"}
        assert display.json()["visible_for_seconds"] in range(1, 16)
        assert active["id"][-8:] in display.json()["watermark"]
        with AppSession(get_engine(settings)) as db:
            entry = db.get(PassportRequest, UUID(record["request_id"]))
            payload = db.get(PassportPayload, entry.id)
            assert "Synthetic" not in payload.sealed_fields and "Q2N7" not in payload.sealed_fields
            assert entry.consent_locale == "en" and entry.consent_version == "local-fields-v1"
        action(companion, active, "finish").raise_for_status()
        assert companion.get(path + "/view").status_code == 409
        assert patient.get(path).json()["state"] == "revoked"
        events = companion.get(path.removesuffix("/passport") + "/live").text
        assert "event: passport" in events and "Synthetic" not in events and "Q2N7" not in events
        verify_erased(settings, record["request_id"], "revoked")


def test_passport_revoke_and_hard_deadline_purge(auth_env):
    settings, _ = auth_env
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    profile, campuses = catalog(settings, provider_id)
    with public_client(field_settings(settings), patient_email) as patient, public_client(field_settings(settings), provider_email) as companion:
        booking, path = setup_booking(patient, companion, profile, campuses[0])
        admit(patient, companion, booking)
        consent = create_request(companion, path).raise_for_status().json()
        approve(patient, path, consent).raise_for_status()
        future = companion.get(path + "/view")
        future.raise_for_status()
        assert patient.post(path + "/revoke", headers=PUBLIC, json={"request_id": consent["request_id"]}).raise_for_status().json()["state"] == "revoked"
        verify_erased(settings, consent["request_id"], "revoked")
        assert companion.get(path + "/view").status_code == 403
        with AppSession(get_engine(settings)) as db:
            db.execute(update(PassportRequest).where(PassportRequest.id == UUID(consent["request_id"]))
                       .values(created_at=utc_now() - timedelta(seconds=20)))
            db.commit()
        next_consent = create_request(companion, path).raise_for_status().json()
        approve(patient, path, next_consent).raise_for_status()
        now = utc_now()
        with AppSession(get_engine(settings)) as db:
            db.execute(update(Booking).where(Booking.id == UUID(booking["id"])).values(
                starts_at=now - timedelta(hours=2), ends_at=now - timedelta(minutes=31)))
            db.commit()
        assert companion.get(path + "/view").status_code == 409
        with AppSession(get_engine(settings)) as db:
            purge_expired(db)
            db.commit()
        verify_erased(settings, next_consent["request_id"], "expired")


@pytest.mark.parametrize("offboard", [False, True])
def test_cancellation_and_archive_destroy_passport_fields(auth_env, offboard):
    settings, admin = auth_env
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    profile, campuses = catalog(settings, provider_id)
    with public_client(field_settings(settings), patient_email) as patient, public_client(field_settings(settings), provider_email) as companion:
        booking, path = setup_booking(patient, companion, profile, campuses[0])
        active = admit(patient, companion, booking)
        record = create_request(companion, path).raise_for_status().json()
        approve(patient, path, record).raise_for_status()
        companion.get(path + "/view").raise_for_status()

        if offboard:
            operator, _, seed = fixture_account(settings, ["admin"])
            admin.post("/api/admin/v1/auth/login", headers=ADMIN, json={
                "email": operator, "password": PASSWORD, "totp_code": pyotp.TOTP(seed).now(),
            }).raise_for_status()
            directory = f"/api/admin/v1/companions/{profile}"
            admin.delete(directory, headers=ADMIN).raise_for_status()
            admin.post(directory + "/restore", headers=ADMIN).raise_for_status()
        else:
            assert action(patient, active, "cancel").raise_for_status().json()["status"] == "cancelled"

        assert companion.get(path + "/view").status_code == 409
        assert patient.get(path).json()["state"] == "revoked"
        verify_erased(settings, record["request_id"], "revoked")
