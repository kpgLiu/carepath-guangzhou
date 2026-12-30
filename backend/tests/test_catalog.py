import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth.models import AuditEvent, SessionRecord, User
from app.auth.security import digest, protect
from app.catalog.models import CompanionProfile, CompanionVersion
from app.config import Settings
from app.db import AppSession, get_engine
from app.main import create_app

pytestmark = pytest.mark.postgresql
PUBLIC = {"Origin": "http://localhost:5173"}
ADMIN = {"Origin": "http://localhost:8001"}
MEETING_POINT = {"landmark_zh": "一楼大厅服务台", "landmark_en": "Lobby information desk"}
VOLUNTEER_CHECKS = ["languages", "campuses", "availability", "boundaries"]


def submit_volunteer(patient, revision):
    return patient.post("/api/v1/companion-profile/submit", headers=PUBLIC, json={
        "expected_revision": revision, "volunteer_pledge": True,
    }).raise_for_status().json()


def approve_volunteer(admin, path, revision):
    return admin.post(path, headers=ADMIN, json={
        "action": "approve", "expected_revision": revision, "volunteer_checks": VOLUNTEER_CHECKS,
    }).raise_for_status().json()


@pytest.fixture
def clients():
    url = os.getenv("CAREPATH_TEST_DATABASE_URL")
    if not url and os.getenv("APP_ENVIRONMENT") == "test":
        url = os.getenv("APP_DATABASE_URL")
    if not url:
        pytest.skip("Set CAREPATH_TEST_DATABASE_URL to a migrated PostgreSQL test database")
    settings = Settings(_env_file=None, environment="test", database_url=url,
                        auth_secret="synthetic-catalog-test-only-value-1234")
    assert settings.sqlalchemy_url.database.endswith("_test")
    app = create_app(settings)
    with TestClient(app) as patient, TestClient(app) as administrator:
        patient_id = attach_session(settings, patient, "patient", "public")
        attach_session(settings, administrator, "admin", "admin")
        yield settings, patient, administrator, patient_id


def attach_session(settings, client, role, audience):
    token = uuid4().hex
    email = f"catalog-{uuid4().hex}@example.com"
    now = datetime.now(UTC)
    user_id = uuid4()
    with AppSession(get_engine(settings)) as db:
        db.add(User(
            id=user_id, email_key=digest(settings, "email", email),
            email_ciphertext=protect(settings, email), email_verified_at=now,
            password_hash="synthetic-seeded-session-placeholder", roles=[role],
            mfa_secret_ciphertext="synthetic-seeded-session-placeholder" if role == "admin" else None,
        ))
        db.flush()
        db.add(SessionRecord(
            token_hash=digest(settings, f"session:{audience}", token), user_id=user_id,
            audience=audience, expires_at=now + timedelta(hours=1),
        ))
        db.commit()
    client.cookies.set("carepath_admin_session" if audience == "admin" else "carepath_session", token)
    return user_id


def create_hospital(administrator):
    name = f"医院 {uuid4().hex}"
    response = administrator.post("/api/admin/v1/hospitals", headers=ADMIN, json={"name_zh": name})
    assert response.status_code == 201, response.text
    return response.json()


def create_campus(admin, hospital_id, *, bookable=True):
    payload = {"hospital_id": hospital_id, "name_zh": f"院区 {uuid4().hex}", "address_en": "Example Road"}
    if bookable:
        payload["meeting_point"] = MEETING_POINT
    response = admin.post("/api/admin/v1/campuses", headers=ADMIN, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_directory_crud_scope_booking_and_audit(clients):
    settings, patient, administrator, _ = clients
    assert patient.get("/api/admin/v1/hospitals").status_code == 401
    assert administrator.post("/api/admin/v1/hospitals", json={"name_zh": "Blocked"}).status_code == 403
    hospital = create_hospital(administrator)
    hospital_route = f"/api/admin/v1/hospitals/{hospital['id']}"
    site = create_campus(administrator, hospital["id"], bookable=False)
    site_route = f"/api/admin/v1/campuses/{site['id']}"
    assert not site["booking_enabled"] and site["meeting_point"] is None
    updated = administrator.patch(site_route, headers=ADMIN, json={"meeting_point": MEETING_POINT})
    assert updated.status_code == 200 and updated.json()["booking_enabled"]
    query = {"hospital_id": hospital["id"]}
    displayed = patient.get("/api/v1/campuses", params=query).json()["items"]
    assert [row["id"] for row in displayed] == [site["id"]]
    assert "meeting_point" not in displayed[0]

    assert administrator.delete(hospital_route, headers=ADMIN).status_code == 204
    assert patient.get("/api/v1/campuses", params=query).json() == {"items": []}
    assert administrator.get("/api/admin/v1/campuses", params=query).json() == {"items": [], "total": 0}
    assert administrator.get(site_route).status_code == 404
    hidden = administrator.get(site_route, params={"include_deleted": "true"}).json()
    assert not hidden["booking_enabled"]
    assert administrator.post(f"{hospital_route}/restore", headers=ADMIN).status_code == 200
    assert administrator.delete(site_route, headers=ADMIN).status_code == 204
    assert patient.get("/api/v1/campuses", params=query).json() == {"items": []}
    assert administrator.post(f"{site_route}/restore", headers=ADMIN).json()["booking_enabled"]

    with AppSession(get_engine(settings)) as db:
        actions = db.scalars(select(AuditEvent.action).where(AuditEvent.resource_id == UUID(site["id"]))).all()
    assert set(actions) == {"create", "update", "soft_delete", "restore"}


def test_companion_moderation_keeps_public_snapshot_and_filters_offboarding(clients):
    settings, patient, administrator, patient_id = clients
    hospital = create_hospital(administrator)
    site = create_campus(administrator, hospital["id"])
    closed = create_campus(administrator, hospital["id"], bookable=False)
    profile_path = "/api/v1/companion-profile"
    start = datetime.now(UTC) + timedelta(days=2)
    payload = {
        "display_name": "Approved helper", "service_type": "volunteer",
        "campus_ids": [site["id"], closed["id"]], "skills": ["Check-in"],
        "languages": ["Mandarin", "英语"], "ai_translation": True,
        "cases": [{"title": "Practice task", "description": "Found the pharmacy after check-in."}],
        "availability": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}],
    }
    assert patient.get(profile_path).json() is None
    assert patient.put(profile_path, headers=PUBLIC, json={**payload, "hourly_rate_cents": 100}).status_code == 422
    response = patient.put(profile_path, headers=PUBLIC, json=payload)
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["status"] == "draft" and not saved["is_public"]
    public_path = f"/api/v1/companions/{saved['id']}"
    review_path = f"/api/admin/v1/companions/{saved['id']}/review"
    assert patient.get(public_path).status_code == 404
    assert patient.post(f"{profile_path}/submit", headers=PUBLIC, json={"expected_revision": 99}).status_code == 409
    pending = submit_volunteer(patient, saved["revision"])
    assert pending["status"] == "pending"
    assert patient.put(profile_path, headers=PUBLIC, json=payload).status_code == 409
    approved = approve_volunteer(administrator, review_path, pending["revision"])
    assert approved["is_public"]
    public = patient.get(public_path).json()
    assert public["campus_ids"] == [site["id"]] and "user_id" not in public
    assert public["ai_translation"] and public["languages"] == payload["languages"]
    query = {"campus_id": site["id"], "type": "volunteer"}
    assert patient.get("/api/v1/companions", params=query).json()["total"] == 1
    assert patient.get("/api/v1/companions", params={**query, "type": "paid"}).json() == {"items": [], "total": 0}

    edited = patient.put(profile_path, headers=PUBLIC, json={**payload, "display_name": "Private draft"}).json()
    assert edited["status"] == "draft" and edited["is_public"]
    assert patient.get(public_path).json()["display_name"] == "Approved helper"
    pending = submit_volunteer(patient, edited["revision"])
    assert pending["status"] == "pending"
    paused = administrator.post(review_path, headers=ADMIN, json={
        "action": "pause", "expected_revision": pending["revision"],
    }).raise_for_status().json()
    assert patient.get(public_path).status_code == 404
    assert approve_volunteer(administrator, review_path, paused["revision"])["is_public"]
    assert patient.get(public_path).json()["display_name"] == "Private draft"

    with AppSession(get_engine(settings)) as db:
        owner = db.get(User, patient_id)
        assert "companion" in owner.roles
        owner.roles = ["patient"]
        db.commit()
    assert patient.get(public_path).status_code == 404
    assert patient.get("/api/v1/companions", params=query).json() == {"items": [], "total": 0}

    with AppSession(get_engine(settings)) as db:
        owner = db.get(User, patient_id)
        owner.roles = ["patient", "companion"]
        owner.email_verified_at = None
        db.commit()
    assert patient.get(public_path).status_code == 404


def test_paid_rate_and_admin_owned_publication_require_verified_owner(clients):
    _, patient, administrator, patient_id = clients
    site = create_campus(administrator, create_hospital(administrator)["id"])
    start = datetime.now(UTC) + timedelta(days=1)
    data = {
        "display_name": "Paid companion", "service_type": "paid", "campus_ids": [site["id"]],
        "skills": ["Registration guidance"],
        "availability": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}],
    }
    created = administrator.post("/api/admin/v1/companions", headers=ADMIN, json=data)
    assert created.status_code == 201, created.text
    profile_id = created.json()["id"]
    route = f"/api/admin/v1/companions/{profile_id}"
    response = administrator.post(f"{route}/review", headers=ADMIN, json={"action": "approve"})
    assert response.json()["error"]["code"] == "unverified_owner"
    updated = administrator.patch(route, headers=ADMIN, json={"user_id": str(patient_id)})
    assert updated.status_code == 200, updated.text
    response = administrator.post(f"{route}/review", headers=ADMIN, json={"action": "approve"})
    assert response.json()["error"]["code"] == "profile_incomplete"
    assert administrator.patch(route, headers=ADMIN, json={"hourly_rate_cents": 12000}).status_code == 200
    approved = administrator.post(f"{route}/review", headers=ADMIN, json={"action": "approve"})
    assert approved.status_code == 200, approved.text
    displayed = patient.get("/api/v1/companions", params={"campus_id": site["id"], "type": "paid"}).json()
    assert displayed["total"] == 1 and displayed["items"][0]["hourly_rate_cents"] == 12000
    assert administrator.patch(route, headers=ADMIN, json={"user_id": None}).status_code == 409
    assert administrator.delete(route, headers=ADMIN).status_code == 204
    displayed = patient.get("/api/v1/companions", params={"campus_id": site["id"], "type": "paid"}).json()
    assert displayed == {"items": [], "total": 0}


def test_volunteer_requires_live_site_spoken_languages_pledge_and_versioned_review(clients):
    settings, patient, admin, patient_id = clients
    hospital = create_hospital(admin)
    closed = create_campus(admin, hospital["id"], bookable=False)
    site = create_campus(admin, hospital["id"])
    start = datetime.now(UTC) + timedelta(days=2)
    path = "/api/v1/companion-profile"
    payload = {
        "display_name": "Example helper", "service_type": "volunteer", "ai_translation": True,
        "campus_ids": [site["id"]], "skills": ["Check-in"], "languages": ["Cantonese", "English"],
        "availability": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}],
    }

    def save(**changes):
        return patient.put(path, headers=PUBLIC, json={**payload, **changes}).raise_for_status().json()

    def submit(**fields):
        return patient.post(f"{path}/submit", headers=PUBLIC, json=fields)

    assert patient.put(path, headers=PUBLIC, json={**payload, "volunteer_verified": True}).status_code == 422
    for labels in ([], ["Cantonese", "YUE"], ["English", "FR"], ["zh", "Not English"]):
        saved = save(languages=labels)
        response = submit(expected_revision=saved["revision"], volunteer_pledge=True)
        assert response.json()["error"]["code"] == "volunteer_languages"
    saved = save(campus_ids=[closed["id"]])
    assert submit(expected_revision=saved["revision"], volunteer_pledge=True).json()["error"]["code"] == "volunteer_campus"
    saved = save(skills=["Professional navigation"])
    assert submit(expected_revision=saved["revision"], volunteer_pledge=True).json()["error"]["code"] == "volunteer_tasks"
    saved = save()
    assert submit(expected_revision=saved["revision"]).json()["error"]["code"] == "volunteer_pledge"
    assert submit(expected_revision=saved["revision"], volunteer_pledge="true").status_code == 422
    assert submit(volunteer_pledge=True).status_code == 422
    pending = submit_volunteer(patient, saved["revision"])

    profile_id = UUID(saved["id"])
    review = f"/api/admin/v1/companions/{profile_id}/review"
    public = f"/api/v1/companions/{profile_id}"
    approval = {"action": "approve", "expected_revision": pending["revision"]}
    assert patient.post(review, headers=ADMIN, json=approval).status_code == 401
    assert admin.post(review, headers=ADMIN, json={"action": "approve", "volunteer_checks": VOLUNTEER_CHECKS}).status_code == 409
    for checks in ([], VOLUNTEER_CHECKS[:-1], ["languages"] * 4, ["unknown"]):
        assert admin.post(review, headers=ADMIN, json={**approval, "volunteer_checks": checks}).status_code == 422
    assert patient.get(public).status_code == 404
    with AppSession(get_engine(settings)) as db:
        assert "companion" not in db.get(User, patient_id).roles
        assert db.scalar(select(CompanionVersion).where(CompanionVersion.profile_id == profile_id)) is None

    for action, status in (("request_changes", "changes_requested"), ("reject", "rejected")):
        request = {"action": action, "expected_revision": pending["revision"]}
        assert admin.post(review, headers=ADMIN, json=request).status_code == 422
        feedback = "Please check availability"
        answer = admin.post(review, headers=ADMIN, json={**request, "reason": feedback}).raise_for_status().json()
        assert answer["status"] == status and patient.get(path).json()["review_reason"] == feedback
        inbox = patient.get("/api/v1/assistance").raise_for_status()
        assert inbox.json()["alerts"][0]["kind"] == status and feedback not in inbox.text
        assert patient.get(public).status_code == 404
        pending = submit_volunteer(patient, answer["revision"])
        assert admin.post(review, headers=ADMIN, json={**approval, "volunteer_checks": VOLUNTEER_CHECKS}).status_code == 409
    published = approve_volunteer(admin, review, pending["revision"])
    record = patient.get(public).raise_for_status().json()
    assert not {"volunteer_pledge", "volunteer_checks", "review_reason", "user_id", "volunteer_verified"}.intersection(record)
    with AppSession(get_engine(settings)) as db:
        version = db.get(CompanionVersion, (profile_id, published["revision"]))
        assert version.volunteer_verified
        events = db.scalars(select(AuditEvent).where(AuditEvent.resource_id == profile_id)).all()
        verification, = [event for event in events if event.action == "volunteer_verified"]
        assert verification.actor_id and verification.actor_id != patient_id
        assert verification.reason == f"r{published['revision']}:" + ",".join(VOLUNTEER_CHECKS)
        assert sum(event.action == "volunteer_pledge" and event.actor_id == patient_id for event in events) == 3
        assert all("Please" not in (event.reason or "") for event in events)
        # Pre-rollout snapshots stay hidden until the owner opts in and staff verify again.
        version.volunteer_verified = False
        db.commit()
    assert patient.get(public).status_code == 404
    resubmitted = submit_volunteer(patient, published["revision"])
    assert resubmitted["status"] == "pending"
    published = approve_volunteer(admin, review, resubmitted["revision"])
    assert published["is_public"]

    # Self-pausing withdraws a pending edit atomically and blocks stale approvals.
    edited = save(bio="Synthetic revision")
    pending = submit_volunteer(patient, edited["revision"])
    assert patient.post(f"{path}/pause", json={"expected_revision": pending["revision"]}).status_code == 403
    assert patient.post(f"{path}/pause", headers=PUBLIC, json={"expected_revision": edited["revision"]}).status_code == 409
    paused = patient.post(f"{path}/pause", headers=PUBLIC, json={
        "expected_revision": pending["revision"],
    }).raise_for_status().json()
    assert paused["status"] == "paused" and not paused["is_public"]
    assert patient.get(public).status_code == 404
    for revision in [pending["revision"], paused["revision"]]:
        assert admin.post(review, headers=ADMIN, json={
            "action": "approve", "expected_revision": revision, "volunteer_checks": VOLUNTEER_CHECKS,
        }).status_code == 409
    pending = submit_volunteer(patient, paused["revision"])
    assert approve_volunteer(admin, review, pending["revision"])["is_public"]


def test_admin_entry_legacy_pending_and_reactivation_require_current_owner_pledge(clients):
    settings, owner, admin, patient_id = clients
    site = create_campus(admin, create_hospital(admin)["id"])
    start = datetime.now(UTC) + timedelta(days=7)
    draft = admin.post("/api/admin/v1/companions", headers=ADMIN, json={
        "user_id": str(patient_id), "display_name": "Synthetic volunteer", "service_type": "volunteer",
        "campus_ids": [site["id"]], "languages": ["en", "zh"], "skills": ["Check-in"],
        "availability": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}],
    }).raise_for_status().json()
    route = f"/api/admin/v1/companions/{draft['id']}"
    review = f"{route}/review"

    def blocked():
        detail = admin.get(route).raise_for_status().json()
        assert not detail["volunteer_pledged"]
        response = admin.post(review, headers=ADMIN, json={
            "action": "approve", "expected_revision": detail["revision"], "volunteer_checks": VOLUNTEER_CHECKS,
        })
        assert response.status_code == 409 and response.json()["error"]["code"] == "volunteer_pledge"
        assert not owner.get("/api/v1/companion-profile").json()["is_public"]
        return detail["revision"]

    blocked()
    with AppSession(get_engine(settings)) as db:
        # Simulate an application submitted before a per-revision pledge existed.
        profile = db.get(CompanionProfile, UUID(draft["id"]))
        profile.status = "pending"
        profile.revision += 1
        db.commit()
    revision = blocked()
    returned = admin.post(review, headers=ADMIN, json={
        "action": "request_changes", "expected_revision": revision, "reason": "Please confirm commitments",
    }).raise_for_status().json()
    pending = submit_volunteer(owner, returned["revision"])
    review_data = admin.get(route).raise_for_status().json()
    assert review_data["volunteer_pledged"] and review_data["languages"] == ["en", "zh"]
    assert review_data["campus_ids"] == [site["id"]] and review_data["availability"]
    published = approve_volunteer(admin, review, pending["revision"])
    admin.post(review, headers=ADMIN, json={
        "action": "pause", "expected_revision": published["revision"],
    }).raise_for_status()
    paused_revision = blocked()
    pending = submit_volunteer(owner, paused_revision)
    assert approve_volunteer(admin, review, pending["revision"])["is_public"]
