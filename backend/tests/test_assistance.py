"""Public volunteer requests, real review transitions and booking races on PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import timedelta
from threading import Barrier
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import update

from app.assistance.models import AssistanceRequest
from app.auth.models import User
from app.auth.security import utc_now
from app.bookings.models import Booking
from app.catalog.models import CompanionVersion
from app.db import AppSession, get_engine
from test_auth import ADMIN, PUBLIC, fixture_account
from test_bookings import action, make_request, public_client
from test_catalog import approve_volunteer, clients, create_campus, create_hospital, submit_volunteer

pytestmark = pytest.mark.postgresql
BOARD = "/api/v1/assistance"
BOOKINGS = "/api/v1/bookings"
PROFILE = "/api/v1/companion-profile"


@pytest.fixture
def visit(clients):
    settings, _, admin, _ = clients
    hospital = create_hospital(admin)
    campus = create_campus(admin, hospital["id"])
    with ExitStack() as stack:
        def sign_in():
            email, _, _ = fixture_account(settings, ["patient"])
            return stack.enter_context(public_client(settings, email))

        yield SimpleNamespace(
            settings=settings, admin=admin, hospital=hospital, campus=campus, sign_in=sign_in,
            patient=sign_in(), start=utc_now() + timedelta(minutes=15),
        )


def payload(v, *, minutes=0, **overrides):
    start = v.start + timedelta(minutes=minutes)
    return {
        "request_key": str(uuid4()), "campus_id": v.campus["id"], "language": "en",
        "starts_at": start.isoformat(), "ends_at": (start + timedelta(minutes=20)).isoformat(),
        "support": ["check_in", "reports"], "consent": True, **overrides,
    }


def register(patient, data):
    result = patient.post(BOARD, headers=PUBLIC, json=data)
    assert result.status_code == 201, result.text
    return result.json()


def board(client):
    response = client.get(BOARD).raise_for_status()
    assert "no-store" in response.headers["cache-control"]
    return response.json()


def volunteer(v):
    """Only an approved publication should expose pre-existing matching requests."""
    member = v.sign_in()
    draft = member.put(PROFILE, headers=PUBLIC, json={
        "service_type": "volunteer", "display_name": "Synthetic helper",
        "skills": ["Check-in · 就诊报到", "Collecting reports · 领取报告"],
        "campus_ids": [v.campus["id"]], "languages": ["普通话", "English"], "ai_translation": True,
        "availability": [{"start_at": (v.start - timedelta(minutes=5)).isoformat(),
                          "end_at": (v.start + timedelta(minutes=60)).isoformat()}],
    }).raise_for_status().json()
    pending = submit_volunteer(member, draft["revision"])
    assert not board(member)["matches"]
    profile = approve_volunteer(v.admin, f"/api/admin/v1/companions/{draft['id']}/review", pending["revision"])
    assert board(member)["eligible"]
    return member, profile


def respond(client, need, name="claim"):
    return client.post(f"{BOARD}/{need['id']}/{name}", headers=PUBLIC)


def alert(client, kind, *, booking=None, need=None):
    found = [row for row in board(client)["alerts"] if row["kind"] == kind
             and (not booking or row["booking_id"] == booking["id"])
             and (not need or row["request_id"] == need["id"])]
    assert len(found) == 1
    return found[0]


def test_consent_validation_idempotency_and_withdrawal(visit):
    v, patient = visit, visit.patient
    data = payload(v)
    assert v.admin.get(BOARD).status_code == 401
    assert v.admin.post(BOARD, headers=PUBLIC, json=data).status_code == 401
    assert patient.post(BOARD, json=data).status_code == 403
    no_consent = {key: value for key, value in data.items() if key != "consent"}
    assert patient.post(BOARD, headers=PUBLIC, json=no_consent).status_code == 422
    for change in (
        {"consent": False}, {"consent": "true"}, {"support": ["navigation"]}, {"support": []},
        {"language": "unknown"}, {"description": "private symptom"}, {"support": ["check_in", "check_in"]},
        {"starts_at": v.start.replace(tzinfo=None).isoformat()},
        {"ends_at": data["starts_at"]}, {"ends_at": (v.start + timedelta(hours=9)).isoformat()},
        payload(v, minutes=-60), payload(v, minutes=91 * 24 * 60),
    ):
        response = patient.post(BOARD, headers=PUBLIC, json={**data, **change})
        assert response.status_code == 422, response.text
        assert "private symptom" not in response.text
    closed = create_campus(v.admin, v.hospital["id"], bookable=False)
    invalid = patient.post(BOARD, headers=PUBLIC, json=payload(v, campus_id=closed["id"]))
    assert invalid.status_code == 409 and invalid.json()["error"]["code"] == "campus_unavailable"
    assert not board(patient)["mine"]

    need = register(patient, data)
    assert need["status"] == "open" and need["booking_id"] is None and need["responded_at"] is None
    assert v.hospital["name_zh"] in need["campus_name"] and v.campus["name_zh"] in need["campus_name"]
    assert register(patient, data)["id"] == need["id"]
    for change, code in (({"language": "fr"}, "request_conflict"), (payload(v, minutes=5), "schedule_conflict")):
        assert patient.post(BOARD, headers=PUBLIC, json={**data, **change}).json()["error"]["code"] == code
    register(patient, payload(v, minutes=20))
    register(patient, payload(v, minutes=40))
    full = patient.post(BOARD, headers=PUBLIC, json=payload(v, minutes=60))
    assert full.json()["error"]["code"] == "request_limit"

    helper, _ = volunteer(v)
    assert respond(helper, need, "withdraw").status_code in {403, 404}
    assert patient.post(f"{BOARD}/{need['id']}/withdraw").status_code == 403
    assert respond(patient, need, "withdraw").raise_for_status().json()["status"] == "withdrawn"
    assert register(patient, data)["status"] == "withdrawn"
    assert respond(helper, need).status_code in {404, 409}
    assert need["id"] not in {row["request_id"] for row in board(helper)["alerts"]}
    assert not patient.get(BOOKINGS).json()["total"]


def test_review_match_privacy_confirmation_and_visit(visit):
    patient, stranger = visit.patient, visit.sign_in()
    account = patient.get("/api/v1/auth/session").json()["user"]
    data = payload(visit)
    need = register(patient, data)
    assert not board(stranger)["mine"] and not board(stranger)["matches"]
    assert not board(patient)["alerts"]
    assert respond(stranger, need).status_code in {403, 404, 409}
    helper, _ = volunteer(visit)
    assert not alert(patient, "available", need=need)["read"]
    assert board(patient)["mine"][0]["status"] == "open"
    assert not patient.get(BOOKINGS).json()["total"]
    assert not alert(helper, "approved")["read"]
    match = alert(helper, "match", need=need)
    assert not match["read"]
    assert helper.post(BOARD + "/read", headers=PUBLIC, json={"ids": [match["id"]]}).status_code == 204
    assert alert(helper, "match", need=need)["read"]
    public = board(helper)
    assert [row["id"] for row in public["matches"]] == [need["id"]]
    assert public["matches"][0]["support"] == data["support"]
    for hidden in (account["id"], account["email"], data["request_key"], "meeting_point", "patient_id"):
        assert hidden not in str(public)
    assert helper.post(f"{BOARD}/{need['id']}/claim").status_code == 403
    booking = respond(helper, need).raise_for_status().json()
    assert booking["role"] == "companion" and booking["status"] == "confirmed"
    assert booking["service_type"] == "volunteer" and booking["support"] == data["support"]
    assert booking["meeting_point"] and booking["chat_available"]
    assert account["id"] not in str(booking) and account["email"] not in str(booking)
    assert respond(helper, need).raise_for_status().json()["id"] == booking["id"]
    assert respond(patient, need, "withdraw").status_code == 409
    assert not board(helper)["matches"]
    assert not any(row["kind"] == "match" for row in board(helper)["alerts"])
    assert not alert(helper, "confirmed", booking=booking)["read"]
    mine, = board(patient)["mine"]
    assert mine["status"] == "matched" and mine["responded_at"]
    assert mine["booking_id"] == booking["id"] and mine["booking_status"] == "confirmed"
    with AppSession(get_engine(visit.settings)) as db:
        assert db.get(Booking, UUID(booking["id"])).rate_cents == 0

    notice = alert(patient, "confirmed", booking=booking)
    assert not any(item["kind"] == "available" for item in board(patient)["alerts"])
    read = {"ids": [notice["id"]]}
    assert stranger.post(BOARD + "/read", headers=PUBLIC, json=read).status_code == 204
    assert patient.get(BOARD + "/unread").json()["unread"] == 1
    assert patient.post(BOARD + "/read", json=read).status_code == 403
    for _ in range(2):
        assert patient.post(BOARD + "/read", headers=PUBLIC, json=read).status_code == 204
    assert alert(patient, "confirmed", booking=booking)["read"]
    assert patient.get(BOARD + "/unread").json()["unread"] == board(patient)["unread"] == 0

    url = f"{BOOKINGS}/{booking['id']}"
    feedback = url + "/feedback"
    rating = {"rating": 4}
    assert patient.post(feedback, headers=PUBLIC, json=rating).status_code == 409
    assert stranger.get(url).status_code == 404
    assert helper.get(url + "/contacts").json()["email"] is None
    message = {"client_id": str(uuid4()), "body": "Synthetic meeting note"}
    patient.post(url + "/messages", headers=PUBLIC, json=message).raise_for_status()
    assert helper.get(url + "/messages").json()["items"][0]["body"] == message["body"]
    assert message["body"] not in str(board(helper))
    first = action(patient, booking, "check_in").raise_for_status().json()
    second = action(helper, first, "check_in").raise_for_status().json()
    assert second["status"] == "in_progress"
    assert action(helper, second, "finish").raise_for_status().json()["status"] == "completed"
    assert board(patient)["mine"][0]["booking_status"] == "completed"
    assert not alert(patient, "completed", booking=booking)["read"]
    assert patient.get(url + "/messages").status_code == 409
    assert stranger.post(feedback, headers=PUBLIC, json=rating).status_code == 404
    assert helper.post(feedback, headers=PUBLIC, json=rating).status_code in {403, 404, 409}
    assert patient.post(feedback, json=rating).status_code == 403
    for invalid in ({"rating": 0}, {"rating": 6}, {"rating": True}, {**rating, "comment": "private"}):
        assert patient.post(feedback, headers=PUBLIC, json=invalid).status_code == 422
    for _ in range(2):
        saved = patient.post(feedback, headers=PUBLIC, json=rating).raise_for_status().json()
        assert saved["patient_rating"] == 4
    assert patient.post(feedback, headers=PUBLIC, json={"rating": 5}).status_code == 409
    assert patient.get(url).json()["patient_rating"] == 4
    assert helper.get(url).json().get("patient_rating") is None
    assert helper.get(BOOKINGS).json()["items"][0].get("patient_rating") is None


def test_scope_and_revalidation_before_claim(visit):
    v = visit
    helper, profile = volunteer(v)
    other = create_campus(v.admin, v.hospital["id"])
    # A translation tool does not qualify as a spoken language. Partial overlap is insufficient.
    hidden = [
        register(v.patient, payload(v, campus_id=other["id"])),
        register(v.patient, payload(v, minutes=20, language="fr")),
        register(v.patient, payload(v, minutes=41)),
        register(helper, payload(v)),
    ]
    assert not board(helper)["matches"]
    assert not board(v.patient)["alerts"]
    for need in hidden:
        assert respond(helper, need).status_code in {404, 409}
    assert respond(helper, hidden[-1], "withdraw").status_code == 200
    visible = register(v.sign_in(), payload(v))
    assert board(helper)["matches"][0]["id"] == visible["id"]
    with AppSession(get_engine(v.settings)) as db:
        version = db.get(CompanionVersion, (UUID(profile["id"]), profile["revision"]))
        for verified, service in ((False, "volunteer"), (True, "paid")):
            version.volunteer_verified = verified
            version.service_type = service
            version.snapshot = {**version.snapshot, "service_type": service,
                                "hourly_rate_cents": 0 if service == "volunteer" else 10000}
            db.commit()
            assert not board(helper)["matches"]
            assert respond(helper, visible).status_code in {404, 409}
        version.service_type = "volunteer"
        version.snapshot = {**version.snapshot, "service_type": "volunteer", "hourly_rate_cents": 0}
        db.commit()
    assert board(helper)["matches"]
    v.admin.post(f"/api/admin/v1/companions/{profile['id']}/review", headers=ADMIN, json={
        "action": "pause", "expected_revision": profile["revision"],
    }).raise_for_status()
    assert not board(helper)["matches"] and not alert(helper, "paused")["read"]
    assert respond(helper, visible).status_code in {404, 409}


def test_full_task_coverage_is_required_on_both_booking_paths(visit):
    v = visit
    helper, profile = volunteer(v)
    assert set(profile["supported_tasks"]) == {"check_in", "reports"}
    need = register(v.patient, payload(v, support=["reports", "pharmacy"]))
    assert not board(helper)["matches"] and not board(v.patient)["alerts"]
    assert respond(helper, need).status_code == 409
    for task in ("pharmacy", "navigation"):
        data = payload(v, support=[task], companion_id=profile["id"])
        del data["language"], data["consent"]
        resp = v.patient.post(BOOKINGS, headers=PUBLIC, json=data)
        assert resp.status_code == 422 and resp.json()["error"]["code"] == "invalid_support"
    assert not v.patient.get(BOOKINGS).json()["total"]


def test_expired_disabled_and_closed_campus_remove_matches(visit):
    v = visit
    helper, _ = volunteer(v)
    expired = register(v.patient, payload(v))
    disabled = v.sign_in()
    user_id = disabled.get("/api/v1/auth/session").json()["user"]["id"]
    removed = register(disabled, payload(v))
    assert len(board(helper)["matches"]) == 2
    with AppSession(get_engine(v.settings)) as db:
        db.execute(update(AssistanceRequest).where(AssistanceRequest.id == UUID(expired["id"]))
                   .values(starts_at=utc_now() - timedelta(minutes=20), ends_at=utc_now() - timedelta(minutes=1)))
        db.execute(update(User).where(User.id == UUID(user_id)).values(email_verified_at=None))
        db.commit()
    assert not board(helper)["matches"]
    assert board(v.patient)["mine"][0]["status"] == "expired"
    assert not alert(v.patient, "expired", need=expired)["read"]
    for need in (expired, removed):
        assert respond(helper, need).status_code in {404, 409}
    closed = register(v.patient, payload(v))
    v.admin.patch(f"/api/admin/v1/campuses/{v.campus['id']}", headers=ADMIN,
                  json={"active": False}).raise_for_status()
    assert not board(helper)["matches"]
    assert not alert(v.patient, "unavailable", need=closed)["read"]
    assert respond(helper, closed).status_code in {404, 409}


def test_account_restore_does_not_restore_permission_to_match(visit):
    v = visit
    account = v.patient.get("/api/v1/auth/session").json()["user"]
    data = payload(v)
    need = register(v.patient, data)
    helper, _ = volunteer(v)
    assert board(helper)["matches"][0]["id"] == need["id"]
    url = f"/api/admin/v1/users/{account['id']}"
    v.admin.delete(url, headers=ADMIN, params={"reason": "test_archive"}).raise_for_status()
    assert v.patient.get(BOARD).status_code == 401 and not board(helper)["matches"]
    v.admin.post(url + "/restore", headers=ADMIN, json={"reason": "test_restore"}).raise_for_status()
    assert not board(helper)["matches"] and respond(helper, need).status_code in {404, 409}
    with public_client(v.settings, account["email"]) as restored:
        assert register(restored, data)["status"] == "withdrawn"
        assert register(restored, payload(v))["status"] == "open"


def race(left, right):
    barrier = Barrier(2, timeout=10)

    def run(operation):
        barrier.wait()
        return operation()

    with ThreadPoolExecutor(max_workers=2) as pool:
        return list(pool.map(run, [left, right]))


def test_parallel_claims_have_one_winner_and_one_announcement(visit):
    patient = visit.patient
    need = register(patient, payload(visit))
    a, _ = volunteer(visit)
    b, _ = volunteer(visit)
    responses = race(lambda: respond(a, need), lambda: respond(b, need))
    assert sorted(r.status_code for r in responses) == [200, 409]
    booking = next(r.json() for r in responses if r.status_code == 200)
    winner, loser = (a, b) if responses[0].is_success else (b, a)
    assert patient.get(BOOKINGS).json()["total"] == winner.get(BOOKINGS).json()["total"] == 1
    assert not loser.get(BOOKINGS).json()["total"] and not board(loser)["matches"]
    assert not alert(patient, "confirmed", booking=booking)["read"]
    assert booking["id"] not in str(board(loser))
    assert action(winner, booking, "cancel").raise_for_status().json()["status"] == "cancelled"
    assert not alert(patient, "cancelled", booking=booking)["read"]
    assert board(patient)["mine"][0]["booking_status"] == "cancelled"
    assert respond(loser, need).status_code in {404, 409}


def test_withdrawal_racing_a_claim_has_one_outcome(visit):
    patient = visit.patient
    need = register(patient, payload(visit))
    helper, _ = volunteer(visit)
    cancel, claim = race(lambda: respond(patient, need, "withdraw"), lambda: respond(helper, need))
    assert sorted([cancel.status_code, claim.status_code]) == [200, 409]
    latest, = board(patient)["mine"]
    if cancel.is_success:
        assert latest["status"] == "withdrawn" and latest["booking_id"] is None
        assert not patient.get(BOOKINGS).json()["total"]
        assert not any(row["kind"] == "confirmed" for row in board(patient)["alerts"])
    else:
        assert latest["status"] == "matched" and latest["booking_id"] == claim.json()["id"]
        assert not alert(patient, "confirmed", booking=claim.json())["read"]


def test_two_sessions_cannot_commit_one_volunteer_to_overlapping_visits(visit):
    v = visit
    patients = (v.patient, v.sign_in())
    a, b = (register(patient, payload(v)) for patient in patients)
    helper, _ = volunteer(v)
    assert len(board(helper)["matches"]) == 2
    email = helper.get("/api/v1/auth/session").json()["user"]["email"]
    with public_client(v.settings, email) as other_session:
        left, right = race(lambda: respond(helper, a), lambda: respond(other_session, b))
    assert sorted([left.status_code, right.status_code]) == [200, 409]
    assert helper.get(BOOKINGS).json()["total"] == 1 and not board(helper)["matches"]
    winner, loser = patients if left.is_success else reversed(patients)
    confirmed = left.json() if left.is_success else right.json()
    assert not alert(winner, "confirmed", booking=confirmed)["read"]
    assert board(loser)["mine"][0]["status"] == "open"
    assert not loser.get(BOOKINGS).json()["total"] and not board(loser)["alerts"]


def test_direct_response_notifications_and_conflict_with_open_request(visit):
    v = visit
    helper, profile = volunteer(v)
    direct, data = make_request(v.patient, profile["id"], v.campus["id"], v.start)
    forbidden = {**data, "request_key": str(uuid4()), "support": ["navigation"]}
    assert v.patient.post(BOOKINGS, headers=PUBLIC, json=forbidden).status_code == 422
    assert not alert(helper, "requested", booking=direct)["read"]
    offered = action(helper, direct, "offer", starts_at=v.start.isoformat(),
                     ends_at=(v.start + timedelta(minutes=25)).isoformat()).raise_for_status().json()
    assert not alert(v.patient, "offered", booking=direct)["read"]
    original = action(helper, offered, "withdraw_offer").raise_for_status().json()
    assert not alert(v.patient, "updated", booking=direct)["read"]
    action(helper, original, "decline").raise_for_status()
    assert not alert(v.patient, "declined", booking=direct)["read"]
    direct, _ = make_request(v.patient, profile["id"], v.campus["id"], v.start)
    second = v.sign_in()
    need = register(second, payload(v))
    assert board(helper)["matches"]
    action(helper, direct, "accept").raise_for_status()
    assert not alert(v.patient, "confirmed", booking=direct)["read"]
    assert not board(helper)["matches"]
    assert respond(helper, need).status_code in {404, 409}
    assert board(second)["mine"][0]["status"] == "open"
    assert not second.get(BOOKINGS).json()["total"]


def test_patient_cannot_be_double_booked_via_direct_and_open_requests(visit):
    helper, profile = volunteer(visit)
    other, _ = volunteer(visit)
    direct, _ = make_request(visit.patient, profile["id"], visit.campus["id"], visit.start)
    need = register(visit.patient, payload(visit))
    results = race(lambda: action(helper, direct, "accept"), lambda: respond(other, need))
    assert sorted(r.status_code for r in results) == [200, 409]
    bookings = visit.patient.get(BOOKINGS).json()["items"]
    assert len([item for item in bookings if item["status"] == "confirmed"]) == 1
    assert not board(other)["matches"]
    assert not any(a["kind"] == "available" for a in board(visit.patient)["alerts"])
    if results[0].is_success:
        assert board(visit.patient)["mine"][0]["status"] == "unavailable"
        assert respond(visit.patient, need, "withdraw").raise_for_status().json()["status"] == "withdrawn"
    else:
        assert board(visit.patient)["mine"][0]["status"] == "matched"
