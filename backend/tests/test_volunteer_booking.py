"""A free request must stay free, including with simulated paid services enabled."""
import hashlib
import json
from datetime import timedelta
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.auth.security import utc_now
from app.bookings import routes
from app.bookings.schemas import BookingRequest
from app.catalog.models import CompanionVersion
from app.db import AppSession, get_engine
from test_auth import PUBLIC, auth_env, fixture_account
from test_bookings import catalog, public_client
from test_payments import settings_for_payments

BOOKINGS = "/api/v1/bookings"


def payload(companion_id, campus_id):
    start = utc_now() + timedelta(minutes=15)
    return {
        "companion_id": str(companion_id), "campus_id": str(campus_id),
        "request_key": str(uuid4()), "starts_at": start.isoformat(),
        "ends_at": (start + timedelta(minutes=20)).isoformat(), "support": ["check_in", "reports"],
    }


def test_free_preference_is_strict_and_does_not_break_existing_request_keys():
    original = payload(uuid4(), uuid4())
    legacy = hashlib.sha256(json.dumps(original, sort_keys=True).encode()).hexdigest()
    assert routes.request_signature(BookingRequest(**original)) == legacy
    assert routes.request_signature(BookingRequest(**original, volunteer_only=False)) == legacy
    assert routes.request_signature(BookingRequest(**original, volunteer_only=True)) != legacy
    for invalid in ("true", "false", 1, None):
        with pytest.raises(ValidationError):
            BookingRequest(**original, volunteer_only=invalid)


@pytest.mark.postgresql
def test_free_requests_recheck_published_type_and_retry_original_result(auth_env, monkeypatch):
    base, _ = auth_env
    settings = settings_for_payments(environment="test", database_url=base.database_url, auth_secret=base.auth_secret)
    email, _, _ = fixture_account(settings, ["patient"])
    _, provider_id, _ = fixture_account(settings, ["companion"])
    profile_id, campuses = catalog(settings, provider_id)
    with public_client(settings, email) as patient:
        def send(data):
            return patient.post(BOOKINGS, headers=PUBLIC, json=data)

        first = dict(payload(profile_id, campuses[0]), volunteer_only=True)
        booked = send(first).raise_for_status().json()
        assert booked["service_type"] == "volunteer" and booked["support"] == first["support"]
        assert booked["status"] == "requested"

        # Publish a different service type after the initial read, before the locked recheck.
        lookup = routes.ensure_published_slot

        def change_after_first_read(*args):
            result = lookup(*args)
            with AppSession(get_engine(settings)) as db:
                published = db.get(CompanionVersion, (profile_id, 1))
                published.service_type = "paid"
                published.snapshot = {**published.snapshot, "service_type": "paid", "hourly_rate_cents": 20000}
                db.commit()
            monkeypatch.setattr(routes, "ensure_published_slot", lookup)
            return result

        monkeypatch.setattr(routes, "ensure_published_slot", change_after_first_read)
        changed = dict(payload(profile_id, campuses[1]), volunteer_only=True)
        for _ in range(2):
            response = send(changed)
            assert response.status_code == 409 and response.json()["error"]["code"] == "volunteer_unavailable"
        assert send(first).raise_for_status().json()["id"] == booked["id"]
        assert send({**first, "volunteer_only": False}).json()["error"]["code"] == "booking_request_conflict"
        assert patient.get(BOOKINGS).json()["total"] == 1

        paid = payload(profile_id, campuses[1])
        assert send(paid).raise_for_status().json()["service_type"] == "paid"
        assert send({**paid, "volunteer_only": True}).json()["error"]["code"] == "booking_request_conflict"
        assert patient.get(BOOKINGS).json()["total"] == 2
