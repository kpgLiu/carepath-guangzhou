from uuid import UUID, uuid4

import pyotp
import pytest
from sqlalchemy import select

from app.auth.models import User
from app.catalog.models import Campus
from app.db import AppSession, get_engine
from app.plans.models import BookingFlowStep, BookingFlowVersion

from test_auth import ADMIN, PASSWORD, PUBLIC, auth_env, fixture_account
from test_bookings import action, catalog, make_request, public_client

pytestmark = pytest.mark.postgresql
TEMPLATES = "/api/admin/v1/templates"


def admin_login(settings, admin):
    email, _, seed = fixture_account(settings, ["admin"])
    response = admin.post("/api/admin/v1/auth/login", headers=ADMIN, json={
        "email": email, "password": PASSWORD, "totp_code": pyotp.TOTP(seed).now(),
    })
    assert response.status_code == 200, response.text


def create_template(admin, scope, scope_id, *, steps=None):
    body = {"scope": scope, "scope_id": str(scope_id), "title_zh": "合成流程", "title_en": "Synthetic workflow"}
    if steps is not None:
        body["steps"] = steps
    response = admin.post(TEMPLATES, headers=ADMIN, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def publish(admin, template):
    response = admin.post(f"{TEMPLATES}/{template['id']}/publish", headers=ADMIN,
                          json={"expected_revision": template["revision"]})
    assert response.status_code == 200, response.text
    return response.json()


def preview(admin, campus_id):
    response = admin.get(f"{TEMPLATES}/preview", params={"campus_id": str(campus_id)})
    assert response.status_code == 200, response.text
    return response.json()


def steps(en="Find the synthetic check-in kiosk"):
    return [{"id": str(uuid4()), "title_zh": "合成报到", "title_en": en, "note_zh": "", "note_en": ""}]


def edit_template(admin, template, new_steps):
    response = admin.put(f"{TEMPLATES}/{template['id']}", headers=ADMIN, json={
        "expected_revision": template["revision"], "title_zh": template["title_zh"],
        "title_en": template["title_en"], "steps": new_steps,
    })
    assert response.status_code == 200, response.text
    return response.json()


def test_template_publication_hospital_and_campus_inheritance(auth_env):
    settings, admin = auth_env
    assert admin.get(TEMPLATES).status_code == 401
    admin_login(settings, admin)
    _, provider_id, _ = fixture_account(settings, ["companion"])
    _, campuses = catalog(settings, provider_id)
    with AppSession(get_engine(settings)) as db:
        hospital_id = db.get(Campus, campuses[0]).hospital_id

    initial = preview(admin, campuses[0])
    assert initial["source"] == {"scope": "global", "scope_id": None}
    assert len(initial["template"]["steps"]) == 11
    inherited = create_template(admin, "hospital", hospital_id)
    assert inherited["steps"] == initial["template"]["steps"]
    assert preview(admin, campuses[0]) == initial

    custom_hospital = publish(admin, edit_template(admin, inherited, steps("Hospital-specific action")))
    assert preview(admin, campuses[0])["template"] == custom_hospital
    assert preview(admin, campuses[1])["source"]["scope"] == "hospital"
    campus_draft = create_template(admin, "campus", campuses[0], steps=steps("Campus-specific action"))
    assert preview(admin, campuses[0])["template"] == custom_hospital
    campus_template = publish(admin, campus_draft)
    assert preview(admin, campuses[0])["template"] == campus_template
    newer = edit_template(admin, campus_template, steps("Unpublished action"))
    assert preview(admin, campuses[0])["template"] == campus_template
    assert admin.post(f"{TEMPLATES}/{campus_template['id']}/publish", headers=ADMIN,
                      json={"expected_revision": campus_template["revision"]}).status_code == 409

    path = f"{TEMPLATES}/{campus_template['id']}"
    assert admin.delete(path, headers=ADMIN, params={"reason": "inherit_again"}).status_code == 204
    assert admin.get(path).status_code == 404
    assert preview(admin, campuses[0])["template"] == custom_hospital
    restored = admin.post(f"{path}/restore", headers=ADMIN, json={"reason": "restore_test"})
    assert restored.status_code == 200 and restored.json()["revision"] == newer["revision"]
    assert preview(admin, campuses[0])["template"] == campus_template
    empty = edit_template(admin, restored.json(), [])
    assert admin.post(f"{path}/publish", headers=ADMIN,
                      json={"expected_revision": empty["revision"]}).status_code == 422
    assert preview(admin, campuses[0])["template"] == campus_template


def test_booking_flow_snapshot_permissions_revisions_and_private_event(auth_env):
    settings, admin = auth_env
    admin_login(settings, admin)
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["patient", "companion"])
    stranger_email, _, _ = fixture_account(settings, ["patient"])
    companion_id, campuses = catalog(settings, provider_id)
    original = steps("First version") + steps("Remove this step")
    published = publish(admin, create_template(admin, "campus", campuses[0], steps=original))
    with (public_client(settings, patient_email) as patient,
          public_client(settings, provider_email) as provider,
          public_client(settings, stranger_email) as stranger):
        request, _ = make_request(patient, companion_id, campuses[0])
        base = f"/api/v1/bookings/{request['id']}"
        assert patient.get(f"{base}/flow").status_code == 404
        assert stranger.get(f"{base}/flow").status_code == 404
        confirmed = action(provider, request, "accept")
        assert confirmed.status_code == 200, confirmed.text
        start = provider.get(f"{base}/flow").json()
        assert start["revision"] == 1 and not start["can_edit"]
        assert start["template_id"] == published["id"] and start["template_revision"] == published["revision"]
        payload = {"expected_revision": 1, "steps": start["steps"]}
        assert provider.put(f"{base}/flow", headers=PUBLIC, json=payload).status_code == 409
        assert patient.put(f"{base}/flow", headers=PUBLIC, json=payload).status_code == 403

        publish(admin, edit_template(admin, published, steps("Only new bookings use this")))
        assert patient.get(f"{base}/flow").json()["steps"] == start["steps"]
        patient_check = action(patient, confirmed.json(), "check_in").json()
        progress = action(provider, patient_check, "check_in").json()
        assert progress["status"] == "in_progress"
        assert provider.get(f"{base}/flow").json()["can_edit"]

        new_step = steps("Private workflow note")[0]
        payload["steps"] = [new_step, {**start["steps"][0], "status": "done"}]
        saved = provider.put(f"{base}/flow", headers=PUBLIC, json=payload)
        assert saved.status_code == 200, saved.text
        latest = saved.json()
        assert latest["revision"] == 2
        assert [step["id"] for step in latest["steps"]] == [new_step["id"], original[0]["id"]]
        assert [step["status"] for step in latest["steps"]] == ["pending", "done"]
        conflict = provider.put(f"{base}/flow", headers=PUBLIC, json=payload)
        assert conflict.status_code == 409 and conflict.json()["error"]["details"]["current_revision"] == 2
        assert patient.get(f"{base}/flow").json() == {**latest, "can_edit": False}
        replay = patient.get(f"{base}/events").json()
        assert [event["kind"] for event in replay["items"]].count("flow_updated") == 1

        finished = action(patient, progress, "finish")
        assert finished.status_code == 200, finished.text
        assert not provider.get(f"{base}/flow").json()["can_edit"]
        assert provider.put(f"{base}/flow", headers=PUBLIC,
                            json={**payload, "expected_revision": 2}).status_code == 409
        streamed = patient.get(f"{base}/live").text
        assert "event: flow_updated" in streamed and "event: closed" in streamed
        assert "Private workflow note" not in streamed
        with AppSession(get_engine(settings)) as db:
            former_provider = db.get(User, provider_id)
            former_provider.roles = ["patient"]
            db.commit()
        assert provider.get(f"{base}/flow").status_code == 404
        assert patient.get(f"{base}/flow").status_code == 200

    booking_id = UUID(request["id"])
    with AppSession(get_engine(settings)) as db:
        removed = db.scalar(select(BookingFlowStep).where(
            BookingFlowStep.booking_id == booking_id, BookingFlowStep.id == UUID(original[1]["id"]),
        ).execution_options(include_deleted=True))
        assert removed.deleted_at is not None and removed.deleted_by == provider_id
        revisions = db.scalars(select(BookingFlowVersion.revision)
                               .where(BookingFlowVersion.booking_id == booking_id)
                               .order_by(BookingFlowVersion.revision)).all()
        assert revisions == [1, 2]
