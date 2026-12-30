"""Exercise public filters against published snapshots in the isolated PostgreSQL database."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from test_auth import fixture_account
from test_bookings import public_client
from test_catalog import ADMIN, approve_volunteer, clients, create_campus, create_hospital, submit_volunteer

pytestmark = pytest.mark.postgresql
DIRECTORY = "/api/v1/companions"


def publish(settings, admin, sites, languages, slots):
    email, user_id, _ = fixture_account(settings, ["patient"])
    payload = {
        "user_id": str(user_id), "display_name": "Test helper", "service_type": "volunteer",
        "campus_ids": [site["id"] for site in sites], "skills": ["Check-in"], "languages": languages,
        "availability": [{"start_at": start.isoformat(), "end_at": end.isoformat()} for start, end in slots],
        "ai_translation": True,
    }
    saved = admin.post("/api/admin/v1/companions", headers=ADMIN, json=payload).raise_for_status().json()
    route = f"/api/admin/v1/companions/{saved['id']}"
    with public_client(settings, email) as volunteer:
        pending = submit_volunteer(volunteer, saved["revision"])
    approve_volunteer(admin, f"{route}/review", pending["revision"])
    return saved["id"]


def fetch(patient, **filters):
    return patient.get(DIRECTORY, params=filters).raise_for_status().json()


def test_language_and_hospital_filters_before_pagination(clients):
    settings, patient, admin, _ = clients
    first, second = create_hospital(admin)["id"], create_hospital(admin)["id"]
    a, b = create_campus(admin, first), create_campus(admin, second)
    date = datetime.now(UTC) + timedelta(days=4)
    slots = [(date, date + timedelta(hours=2))]
    label = f"Test-{uuid4().hex}"
    english = publish(settings, admin, [a, b], ["英语", "Cantonese", label], slots)
    other = publish(settings, admin, [a], ["eNgLiSh", "Mandarin", label], slots)
    publish(settings, admin, [a], ["zh", "ja"], slots)
    publish(settings, admin, [a], ["Not English", "zh", "ja"], slots)
    page = fetch(patient, language="en", hospital_id=first, limit=1)
    assert page["total"] == 2 and len(page["items"]) == 1
    next_page = fetch(patient, language="英语", hospital_id=first, limit=1, offset=1)
    assert {page["items"][0]["id"], next_page["items"][0]["id"]} == {english, other}
    assert fetch(patient, language=label)["total"] == 2  # No campus selection required or duplicates.
    assert fetch(patient, language="粤语", hospital_id=second)["items"][0]["id"] == english
    assert fetch(patient, hospital_id=second, campus_id=a["id"])["total"] == 0
    assert fetch(patient, campus_id=b["id"], type="paid")["total"] == 0
    assert fetch(patient, language="%", hospital_id=first)["total"] == 0
    admin.patch(f"/api/admin/v1/companions/{english}", headers=ADMIN,
                json={"languages": ["French"]}).raise_for_status()
    assert fetch(patient, language="en", hospital_id=second)["total"] == 1
    assert fetch(patient, language="fr", hospital_id=second)["total"] == 0
    admin.patch(f"/api/admin/v1/hospitals/{second}", headers=ADMIN, json={"active": False}).raise_for_status()
    assert fetch(patient, hospital_id=second)["total"] == 0
    assert fetch(patient, language="yue", hospital_id=first)["items"][0]["campus_ids"] == [a["id"]]


def test_local_date_period_boundaries_and_profile_match(clients):
    settings, patient, admin, _ = clients
    site = create_campus(admin, create_hospital(admin)["id"])
    # 16:00 UTC the day before is midnight in Guangzhou.
    midnight = (datetime.now(UTC) + timedelta(days=10)).replace(hour=16, minute=0, second=0, microsecond=0)
    day = (midnight + timedelta(hours=8)).date().isoformat()
    hour = timedelta(hours=1)
    morning = publish(settings, admin, [site], ["英文", "普通话"], [
        (midnight - hour, midnight + hour), (midnight + 9 * hour, midnight + 12 * hour),
    ])
    afternoon = publish(settings, admin, [site], ["zh", "fr"], [(midnight + 12 * hour, midnight + 18 * hour)])
    publish(settings, admin, [site], ["zh", "fr"], [(midnight - hour, midnight), (midnight + 24 * hour, midnight + 25 * hour)])
    query = {"campus_id": site["id"], "date": day}
    assert fetch(patient, **query)["total"] == 2
    assert fetch(patient, **query, period="afternoon")["items"][0]["id"] == afternoon
    assert fetch(patient, **query, period="evening")["total"] == 0
    assert fetch(patient, **query, period="afternoon", language="en")["total"] == 0
    page = fetch(patient, **query, period="morning", language="English")
    assert page["total"] == 1 and page["items"][0]["id"] == morning
    slots = page["items"][0]["availability"]
    assert len(slots) == 2 and datetime.fromisoformat(slots[0]["start_at"]) == midnight
    detail = patient.get(f"{DIRECTORY}/{morning}", params={"date": day, "period": "morning"}).json()
    assert detail["availability"] == slots
    assert datetime.fromisoformat(patient.get(f"{DIRECTORY}/{morning}").json()["availability"][0]["start_at"]) < midnight
    assert fetch(patient, campus_id=site["id"], date="2020-01-01")["total"] == 0
    for bad in ({"date": "9999-12-31"}, {"date": "not-a-date"}, {"period": "morning"},
                {"date": day, "period": "invalid"}, {"language": "x" * 61}):
        assert patient.get(DIRECTORY, params=bad).status_code == 422
