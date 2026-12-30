from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import pytest
import pyotp
from fastapi.testclient import TestClient
from sqlalchemy import update

from app.auth.models import User
from app.auth.security import digest, password_hasher, protect, utc_now
from app.bookings.models import Booking
from app.catalog.models import Campus, CompanionProfile, CompanionVersion, CompanionVersionCampus, Hospital
from app.catalog.schemas import ProfileContent
from app.db import AppSession, get_engine
from app.main import create_app
from app.repository import soft_delete

from test_auth import ADMIN, PASSWORD, PUBLIC, auth_env, fixture_account

pytestmark = pytest.mark.postgresql


def public_client(settings, email):
    client = TestClient(create_app(settings), base_url="http://localhost:5173",
                        client=(f"booking-test-{uuid4()}", 49000))
    response = client.post("/api/v1/auth/login", headers=PUBLIC, json={"email": email, "password": PASSWORD})
    assert response.status_code == 200, response.json()
    return client


def catalog(settings, provider_id):
    now = utc_now()
    with AppSession(get_engine(settings)) as db:
        hospital = Hospital(name_zh="预约合成医院", name_en="Booking fixture", active=True)
        db.add(hospital)
        db.flush()
        campuses = [
            Campus(hospital_id=hospital.id, name_zh=f"合成院区 {index}", name_en=f"Campus {index}",
                   address_zh="合成地址", address_en="Synthetic address", active=True,
                   meeting_point={"landmark_zh":"大厅", "landmark_en":"Lobby", "floor":"1"})
            for index in range(2)
        ]
        db.add_all(campuses)
        db.flush()
        campus_ids = [campus.id for campus in campuses]
        profile = ProfileContent(
            service_type="volunteer", campus_ids=campus_ids, display_name="Synthetic profile",
            skills=["Check-in", "Collecting reports"],
            availability=[{"start_at":now, "end_at":now + timedelta(hours=2)}],
        ).model_dump(mode="json")
        companion = CompanionProfile(user_id=provider_id, status="published", draft=profile,
                                     revision=1, published_revision=1)
        db.add(companion)
        db.flush()
        profile_id = companion.id
        db.add(CompanionVersion(profile_id=profile_id, revision=1, snapshot=profile, service_type="volunteer",
                                volunteer_verified=True, available_until=now + timedelta(hours=2)))
        db.flush()
        db.add_all([CompanionVersionCampus(profile_id=profile_id, revision=1, campus_id=id_)
                    for id_ in campus_ids])
        db.commit()
    return profile_id, campus_ids


def make_request(client, companion_id, campus_id, start=None):
    start = start or utc_now() + timedelta(minutes=10)
    payload = {"companion_id":str(companion_id), "campus_id":str(campus_id), "request_key":str(uuid4()),
               "starts_at":start.isoformat(), "ends_at":(start + timedelta(minutes=20)).isoformat(),
               "support":["check_in"]}
    response = client.post("/api/v1/bookings", headers=PUBLIC, json=payload)
    assert response.status_code == 201, response.json()
    return response.json(), payload


def action(client, booking, name, **kwargs):
    return client.post(f"/api/v1/bookings/{booking['id']}/actions", headers=PUBLIC, json={
        "action":name, "expected_revision":booking["revision"], **kwargs,
    })


def test_booking_check_in_chat_sharing_and_completion(auth_env):
    settings, _ = auth_env
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    stranger_email, _, _ = fixture_account(settings, ["patient"])
    companion_id, campuses = catalog(settings, provider_id)
    with public_client(settings, patient_email) as patient, public_client(settings, provider_email) as provider, public_client(settings, stranger_email) as stranger:
        booking, request = make_request(patient, companion_id, campuses[0])
        url = f"/api/v1/bookings/{booking['id']}"
        assert booking["meeting_point"] is None
        assert patient.post("/api/v1/bookings", headers=PUBLIC, json=request).json()["id"] == booking["id"]
        other_key = str(campuses[1])
        assert patient.post("/api/v1/bookings", headers=PUBLIC,
                            json={**request, "campus_id":other_key}).status_code == 409
        assert patient.get(url + "/messages").status_code == 409
        assert stranger.get(url).status_code == 404
        assert action(patient, booking, "accept").status_code == 409
        accepted = action(provider, booking, "accept")
        assert accepted.status_code == 200, accepted.json()
        booked = accepted.json()
        assert booked["campus_name"] == "Campus 0 · 合成院区 0"
        assert booked["campus_address"] == "Synthetic address · 合成地址"
        assert booked["meeting_point"] == "Lobby · 大厅 · 1" and booked["status"] == "confirmed"
        assert provider.get(url + "/contacts").json()["email"] is None
        patient.put(url + "/contacts", headers=PUBLIC, json={"share":True}).raise_for_status()
        assert provider.get(url + "/contacts").json()["email"] == patient_email
        assert patient.get(url + "/contacts").json()["email"] is None

        message = {"client_id":str(uuid4()), "body":"I will be at the lobby."}
        posted = provider.post(url + "/messages", headers=PUBLIC, json=message)
        assert posted.status_code == 201, posted.json()
        assert provider.post(url + "/messages", headers=PUBLIC, json=message).json() == posted.json()
        messages = patient.get(url + "/messages").json()
        assert len(messages["items"]) == messages["unread"] == 1
        patient.put(url + "/messages/read", headers=PUBLIC, json={"through":messages["items"][0]["id"]}).raise_for_status()
        assert patient.get(url + "/messages").json()["unread"] == 0

        first = action(patient, booked, "check_in").json()
        assert first["status"] == "confirmed"
        second = action(provider, first, "check_in").json()
        assert second["status"] == "in_progress"
        done = action(patient, second, "finish").json()
        assert done["status"] == "completed" and done["meeting_point"] is None
        assert provider.get(url + "/contacts").status_code == 409
        assert provider.get(url + "/messages").status_code == 409
        events = patient.get(url + "/live")
        assert "event: closed" in events.text
        assert patient_email not in events.text and message["body"] not in events.text


def test_booking_preserves_full_bilingual_snapshot_across_directory_edits(auth_env):
    settings, _ = auth_env
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    companion_id, campuses = catalog(settings, provider_id)
    point = {
        "landmark_zh": "厅" * 160, "landmark_en": "L" * 160, "building": "楼" * 160,
        "floor": "1" * 80, "note_zh": "注" * 300, "note_en": "N" * 300,
    }
    with AppSession(get_engine(settings)) as db:
        campus = db.get(Campus, campuses[0])
        campus.name_en, campus.name_zh = "C" * 160, "院" * 160
        campus.address_en, campus.address_zh = "A" * 300, "址" * 300
        campus.meeting_point = point
        db.commit()
    with public_client(settings, patient_email) as patient, public_client(settings, provider_email) as provider:
        requested, _ = make_request(patient, companion_id, campuses[0])
        assert requested["meeting_point"] is None
        with AppSession(get_engine(settings)) as db:
            campus = db.get(Campus, campuses[0])
            campus.name_en = "New name"
            campus.address_en = ""
            campus.meeting_point = {"landmark_zh": "新大厅", "landmark_en": "New lobby"}
            db.commit()
        booked = action(provider, requested, "accept").raise_for_status().json()
        assert booked["campus_name"] == "C" * 160 + " · " + "院" * 160
        assert booked["campus_address"] == "A" * 300 + " · " + "址" * 300
        assert booked["meeting_point"] == (
            " · ".join([point["landmark_en"], point["landmark_zh"], point["building"], point["floor"]])
            + "\n" + point["note_en"] + "\n" + point["note_zh"]
        )
        offered = action(provider, booked, "offer", meeting_point="New spot").raise_for_status().json()
        changed = action(patient, offered, "accept_offer").raise_for_status().json()
        assert changed["meeting_point"] == "New spot"


def test_overlapping_accepts_across_campuses_and_archived_provider(auth_env):
    settings, _ = auth_env
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    patient_a, _, _ = fixture_account(settings, ["patient"])
    patient_b, _, _ = fixture_account(settings, ["patient"])
    companion_id, campuses = catalog(settings, provider_id)
    with public_client(settings, provider_email) as companion_a, public_client(settings, provider_email) as companion_b, public_client(settings, patient_a) as first, public_client(settings, patient_b) as second:
        start = utc_now() + timedelta(minutes=20)
        left, _ = make_request(first, companion_id, campuses[0], start)
        right, _ = make_request(second, companion_id, campuses[1], start)
        with ThreadPoolExecutor(max_workers=2) as pool:
            a = pool.submit(action, companion_a, left, "accept")
            b = pool.submit(action, companion_b, right, "accept")
            results = [a.result(), b.result()]
        assert sorted(response.status_code for response in results) == [200, 409]
        winner = next(response.json() for response in results if response.status_code == 200)
        patient = first if winner["id"] == left["id"] else second
        url = f"/api/v1/bookings/{winner['id']}"
        assert patient.get(url).json()["meeting_point"]

        with AppSession(get_engine(settings)) as db:
            soft_delete(db, CompanionProfile, companion_id, actor_id=provider_id, reason="test_archived")
            db.commit()
        assert patient.get(url).json()["status"] == "cancelled"
        assert patient.get(url + "/contacts").status_code == 409


def test_offboarding_does_not_revive_an_old_booking_or_grant(auth_env):
    settings, admin = auth_env
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    patient_email, _, _ = fixture_account(settings, ["patient"])
    companion_id, campuses = catalog(settings, provider_id)
    admin_email = f"booking-admin-{uuid4().hex}@example.com"
    seed = pyotp.random_base32()
    with AppSession(get_engine(settings)) as db:
        db.add(User(email_key=digest(settings, "email", admin_email),
                    email_ciphertext=protect(settings, admin_email), email_verified_at=utc_now(),
                    password_hash=password_hasher.hash(PASSWORD),
                    mfa_secret_ciphertext=protect(settings, seed), roles=["admin"]))
        db.commit()
    admin.post("/api/admin/v1/auth/login", headers=ADMIN, json={
        "email": admin_email, "password": PASSWORD, "totp_code": pyotp.TOTP(seed).now(),
    }).raise_for_status()
    with public_client(settings, provider_email) as companion, public_client(settings, patient_email) as patient:
        initial, _ = make_request(patient, companion_id, campuses[0])
        start = utc_now() + timedelta(minutes=25)
        offered = action(companion, initial, "offer", starts_at=start.isoformat(),
                         ends_at=(start + timedelta(minutes=25)).isoformat()).json()
        assert offered["status"] == "offered"
        assert action(companion, offered, "accept_offer").status_code == 409
        accepted = action(patient, offered, "accept_offer").json()
        assert accepted["status"] == "confirmed"
        url = f"/api/v1/bookings/{accepted['id']}"
        patient.put(url + "/contacts", headers=PUBLIC, json={"share": True}).raise_for_status()
        assert companion.get(url + "/contacts").json()["email"] == patient_email
        profile = f"/api/admin/v1/companions/{companion_id}"
        assert admin.delete(profile, headers=ADMIN).status_code == 204
        admin.post(profile + "/restore", headers=ADMIN).raise_for_status()
        archived = patient.get(url)
        assert archived.json()["status"] == "cancelled"
        assert archived.json()["terminal_reason"] == "companion_offboarded"
        assert companion.get(url + "/contacts").status_code == 409
        assert action(patient, accepted, "report", reason="safety").status_code == 409
        action(patient, archived.json(), "report", reason="safety").raise_for_status()
        audit = admin.get("/api/admin/v1/audit-events", params={"resource_type": "bookings",
                                                               "resource_id": accepted["id"]})
        assert {"booking.offboard", "booking.report"}.issubset({row["action"] for row in audit.json()["items"]})


def test_booking_timeout_and_no_show_close_writes(auth_env):
    settings, _ = auth_env
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    patient_email, _, _ = fixture_account(settings, ["patient"])
    profile, campuses = catalog(settings, provider_id)
    with public_client(settings, provider_email) as companion, public_client(settings, patient_email) as patient:
        pending, _ = make_request(patient, profile, campuses[0])
        with AppSession(get_engine(settings)) as db:
            db.execute(update(Booking).where(Booking.id == pending["id"])
                       .values(request_expires_at=utc_now() - timedelta(seconds=1)))
            db.commit()
        assert patient.get(f"/api/v1/bookings/{pending['id']}").json()["status"] == "expired"
        assert action(companion, pending, "accept").status_code == 409

        new, _ = make_request(patient, profile, campuses[0])
        accepted = action(companion, new, "accept").raise_for_status().json()
        route = f"/api/v1/bookings/{accepted['id']}"
        assert action(companion, accepted, "no_show").status_code == 409
        with AppSession(get_engine(settings)) as db:
            db.execute(update(Booking).where(Booking.id == accepted["id"])
                       .values(starts_at=utc_now() - timedelta(minutes=16)))
            db.commit()
        no_show = action(companion, accepted, "no_show", reason="availability")
        assert no_show.raise_for_status().json()["status"] == "no_show"
        assert patient.post(route + "/messages", headers=PUBLIC,
                            json={"client_id": str(uuid4()), "body": "Expired message"}).status_code == 409
