from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth.models import AuditEvent
from app.auth.security import utc_now
from app.bookings.models import Booking
from app.catalog.models import CompanionVersion
from app.config import Settings
from app.db import AppSession, get_engine
from app.errors import AppError
from app.main import create_app
from app.payments.models import DepositOrder, ProviderEvent, ProviderIntent, ProviderRefund, Refund
from app.payments.provider import sign_callback, simulation_enabled, verify_callback
from app.payments.schemas import CallbackEvent
from app.payments.service import TERMS_VERSION, price, process_refund, queue_refund

from test_auth import PUBLIC, auth_env, fixture_account
from test_bookings import action, catalog, make_request, public_client
from test_plans import admin_login


SIGNING_SECRET = "synthetic-payment-signing-secret-for-tests-only-12345"
CALLBACK = "/api/v1/payments/mock/callback"


def settings_for_payments(**settings):
    return Settings(
        _env_file=None, payments_simulation_enabled=True, payments_simulation_secret=SIGNING_SECRET,
        **settings,
    )


def signed_headers(body: bytes, when=None):
    timestamp = str(int((when or utc_now()).timestamp()))
    return {
        "Content-Type": "application/json",
        "X-Simulation-Timestamp": timestamp,
        "X-Simulation-Signature": sign_callback(SIGNING_SECRET.encode(), timestamp, body),
    }


def test_payment_terms_rounding_and_local_modes_only():
    assert price(36000, timedelta(minutes=20)) == (12000, 3000)
    assert price(3, timedelta(seconds=1, microseconds=5)) == (1, 1)
    assert price(3001, timedelta(hours=1)) == (3001, 751)
    assert simulation_enabled(settings_for_payments(environment="test"))
    assert simulation_enabled(settings_for_payments(
        environment="local_production", public_origin="https://localhost:5173", admin_origin="https://localhost:8001",
    ))
    assert not simulation_enabled(settings_for_payments(environment="production"))
    assert not simulation_enabled(Settings(_env_file=None, environment="test"))
    assert not simulation_enabled(settings_for_payments(environment="test", auth_secret=SIGNING_SECRET))


def test_signature_rejects_tampered_expired_and_malformed_payload():
    now = utc_now()
    event = CallbackEvent(event_id=uuid4(), intent_id=uuid4())
    body = event.model_dump_json().encode()
    ts = str(int(now.timestamp()))
    key = SIGNING_SECRET.encode()
    sig = sign_callback(key, ts, body)
    received, digest = verify_callback(key, ts, sig, body, now=now)
    assert received == event and len(digest) == 64
    for value, payload, verify_time in [
        (sig, body + b" ", now), ("0" * 64, body, now), (sig, body, now + timedelta(seconds=301)),
    ]:
        with pytest.raises(AppError) as error:
            verify_callback(key, ts, value, payload, now=verify_time)
        assert error.value.status_code == 401
    with pytest.raises(AppError) as error:
        verify_callback(key, ts, sign_callback(key, ts, b"{}"), b"{}", now=now)
    assert error.value.status_code == 400


@pytest.fixture
def paid_booking(auth_env):
    base, _ = auth_env
    settings = settings_for_payments(
        environment="test", database_url=base.database_url, auth_secret=base.auth_secret,
    )
    patient_email, _, _ = fixture_account(settings, ["patient"])
    provider_email, provider_id, _ = fixture_account(settings, ["companion"])
    companion_id, campuses = catalog(settings, provider_id)
    with AppSession(get_engine(settings)) as db:
        published = db.get(CompanionVersion, (companion_id, 1))
        published.service_type = "paid"
        published.snapshot = {**published.snapshot, "service_type": "paid", "hourly_rate_cents": 36000}
        db.commit()
    with public_client(settings, patient_email) as patient, public_client(settings, provider_email) as provider:
        assert patient.get("/api/v1/payments/capabilities").json()["paid_booking_available"]
        pending, _ = make_request(patient, companion_id, campuses[0])
        response = action(provider, pending, "accept")
        assert response.status_code == 200, response.text
        booking = response.json()
        assert booking["status"] == "awaiting_deposit"
        assert booking["meeting_point"] is None and not booking["chat_available"]
        yield settings, patient, provider, booking


def start_checkout(patient, path):
    response = patient.post(path + "/deposit/checkout", headers=PUBLIC, json={"terms_version": TERMS_VERSION})
    assert response.status_code == 200, response.text
    return response.json()["checkout_url"]


def saved_capture(settings, checkout_url, *, difference=0, currency="CNY"):
    # Inject an independently recorded upstream result for out-of-order/mismatch cases.
    with AppSession(get_engine(settings)) as db:
        intent = db.get(ProviderIntent, UUID(checkout_url.rsplit("/", 1)[1]))
        intent.status = "succeeded"
        intent.captured_amount_cents = intent.expected_amount_cents + difference
        intent.captured_currency = currency
        intent.captured_at = utc_now()
        intent.event_id = uuid4()
        body = CallbackEvent(event_id=intent.event_id, intent_id=intent.id).model_dump_json().encode()
        db.commit()
    return body


@pytest.mark.postgresql
def test_hosted_checkout_idempotency_confirmation_receipt_and_cancellation(paid_booking):
    settings, patient, provider, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    assert provider.get(path + "/deposit").status_code == 404
    quote = patient.get(path + "/deposit").json()["quote"]
    assert quote["deposit_cents"] == 3000 and quote["balance_cents"] == 9000 and not quote["hospital_charge"]
    assert patient.post(path + "/deposit/checkout", headers=PUBLIC, json={"terms_version": "stale"}).status_code == 409
    first = start_checkout(patient, path)
    assert start_checkout(patient, path) == first
    page = patient.get(first)
    assert page.status_code == 200 and "No real money is charged." in page.text
    assert "default-src 'none'" in page.headers["content-security-policy"]
    assert provider.get(first).status_code == 404
    assert patient.post(first, data={"outcome": "success"}).status_code == 403
    decline = patient.post(first, headers=PUBLIC, data={"outcome": "failure"}, follow_redirects=False)
    assert decline.status_code == 303
    second = start_checkout(patient, path)
    assert second != first
    success = patient.post(second, headers=PUBLIC, data={"outcome": "success"}, follow_redirects=False)
    assert success.status_code == 303 and success.headers["location"] == f"/bookings/{booking['id']}"
    confirmed = patient.get(path).json()
    assert confirmed["status"] == "confirmed" and confirmed["meeting_point"] and confirmed["chat_available"]
    assert patient.get(path + "/flow").status_code == 200
    original = patient.get(path + "/deposit/receipt").json()
    assert original["simulation"] and original["quote"] == quote
    assert patient.post(second, headers=PUBLIC, data={"outcome": "success"}, follow_redirects=False).status_code == 303
    assert patient.get(path).json()["revision"] == confirmed["revision"]
    assert action(patient, confirmed, "cancel").status_code == 200
    receipt = patient.get(path + "/deposit/receipt").json()
    assert receipt["receipt_id"] == original["receipt_id"]
    assert receipt["refund"]["status"] == "refunded" and receipt["refund"]["amount_cents"] == 3000
    with AppSession(get_engine(settings)) as db:
        order = db.scalar(select(DepositOrder).where(DepositOrder.booking_id == UUID(booking["id"])))
        intents = list(db.scalars(select(ProviderIntent).where(ProviderIntent.order_id == order.id)))
        assert sum(intent.accepted for intent in intents) == 1
        assert len(list(db.scalars(select(ProviderEvent).where(ProviderEvent.intent_id.in_([item.id for item in intents]))))) == 2


@pytest.mark.postgresql
@pytest.mark.parametrize("difference,currency", [(1, "CNY"), (0, "USD")])
def test_signed_payment_mismatch_never_opens_booking_and_refunds_original_capture(paid_booking, difference, currency):
    settings, patient, _, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    checkout = start_checkout(patient, path)
    intent_id = UUID(checkout.rsplit("/", 1)[1])
    false_notice = CallbackEvent(event_id=uuid4(), intent_id=intent_id).model_dump_json().encode()
    assert patient.post(CALLBACK, content=false_notice, headers=signed_headers(false_notice)).status_code == 409
    body = saved_capture(settings, checkout, difference=difference, currency=currency)
    headers = signed_headers(body)
    assert patient.post(CALLBACK, content=body).status_code == 401
    assert patient.post(CALLBACK, content=body + b" ", headers=headers).status_code == 401
    for _ in range(2):
        response = patient.post(CALLBACK, content=body, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["disposition"] == "amount_or_currency_mismatch"
    reformatted = body + b" "
    assert patient.post(CALLBACK, content=reformatted, headers=signed_headers(reformatted)).status_code == 409
    current = patient.get(path + "/deposit").json()
    assert current["status"] == "reconciliation_required" and not current["can_checkout"]
    assert current["refund"]["currency"] == currency and current["refund"]["amount_cents"] == 3000 + difference
    assert current["refund"]["status"] == "refunded"
    assert patient.get(path).json()["meeting_point"] is None
    assert patient.get(path + "/deposit/receipt").status_code == 404


@pytest.mark.postgresql
def test_lost_or_late_notice_uses_provider_state(paid_booking):
    settings, patient, _, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    checkout = start_checkout(patient, path)
    with AppSession(get_engine(settings)) as db:
        order = db.scalar(select(DepositOrder).where(DepositOrder.booking_id == UUID(booking["id"])))
        order.expires_at = utc_now() - timedelta(seconds=1)
        db.get(Booking, UUID(booking["id"])).request_expires_at = order.expires_at
        db.commit()
    body = saved_capture(settings, checkout)
    response = patient.post(path + "/deposit/reconcile", headers=PUBLIC)
    assert response.status_code == 200, response.text
    outcome = response.json()
    assert outcome["booking_status"] == "expired" and outcome["status"] == "void"
    assert outcome["refund"]["status"] == "refunded" and outcome["refund"]["reason"] == "closed_booking_capture"
    assert patient.post(CALLBACK, content=body, headers=signed_headers(body)).status_code == 200
    assert patient.post(path + "/deposit/reconcile", headers=PUBLIC).json()["refund"]["id"] == outcome["refund"]["id"]


@pytest.mark.postgresql
def test_superseded_capture_cannot_confirm_and_lookup_recovers_current_capture(paid_booking):
    settings, patient, _, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    first = start_checkout(patient, path)
    failed = patient.post(first, headers=PUBLIC, data={"outcome": "failure"}, follow_redirects=False)
    assert failed.status_code == 303
    with AppSession(get_engine(settings)) as db:
        old = db.get(ProviderIntent, UUID(first.rsplit("/", 1)[1]))
        first_failure = CallbackEvent(event_id=old.event_id, intent_id=old.id).model_dump_json().encode()

    latest = start_checkout(patient, path)
    delayed = saved_capture(settings, first)
    result = patient.post(CALLBACK, content=delayed, headers=signed_headers(delayed))
    assert result.json()["disposition"] == "superseded_capture"
    assert patient.post(CALLBACK, content=first_failure, headers=signed_headers(first_failure)).json() == {
        "disposition": "failed",
    }
    assert patient.get(path).json()["status"] == "awaiting_deposit"

    saved_capture(settings, latest)
    checked = patient.post(path + "/deposit/reconcile", headers=PUBLIC)
    assert checked.status_code == 200, checked.text
    assert checked.json()["booking_status"] == "confirmed"
    assert checked.json()["refund"]["reason"] == "superseded_capture"
    assert patient.get(path + "/deposit/receipt").json()["refund"] is None


@pytest.mark.postgresql
def test_refund_failure_and_retry_use_one_provider_reference(paid_booking):
    settings, patient, _, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    checkout = start_checkout(patient, path)
    assert action(patient, booking, "cancel").status_code == 200
    body = saved_capture(settings, checkout)
    with AppSession(get_engine(settings)) as db:
        intent = db.get(ProviderIntent, UUID(checkout.rsplit("/", 1)[1]))
        refund = queue_refund(db, intent, "closed_booking_capture")
        process_refund(db, refund, simulate_failure=True)
        refund_id = refund.id
        assert refund.status == "failed" and refund.attempts == 1
        db.commit()
    with TestClient(create_app(settings), base_url="http://localhost:8001", client=(f"refund-test-{uuid4()}", 49000)) as admin:
        admin_login(settings, admin)
        retry = f"/api/admin/v1/payments/refunds/{refund_id}/retry"
        for _ in range(2):
            result = admin.post(retry, headers={"Origin": "http://localhost:8001"})
            assert result.status_code == 200, result.text
            assert result.json()["status"] == "refunded"
        operator_id = UUID(admin.get("/api/admin/v1/auth/session").json()["user"]["id"])
    assert patient.post(CALLBACK, content=body, headers=signed_headers(body)).status_code == 200
    with AppSession(get_engine(settings)) as db:
        assert db.get(Refund, refund_id).attempts == 2
        assert db.get(ProviderRefund, refund_id).status == "succeeded"
        retries = list(db.scalars(select(AuditEvent).where(
            AuditEvent.resource_id == refund_id, AuditEvent.action == "admin.deposit.refund.retry",
        )))
        assert len(retries) == 2 and all(event.actor_id == operator_id for event in retries)


@pytest.mark.postgresql
@pytest.mark.parametrize("captured", [False, True])
def test_provider_offboarding_closes_pending_deposit_or_refunds_verified_capture(paid_booking, captured):
    settings, patient, _, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    checkout = start_checkout(patient, path)
    with AppSession(get_engine(settings)) as db:
        provider_id = db.get(Booking, UUID(booking["id"])).companion_user_id
    if captured:
        paid = patient.post(checkout, headers=PUBLIC, data={"outcome": "success"}, follow_redirects=False)
        assert paid.status_code == 303 and patient.get(path).json()["status"] == "confirmed"

    with TestClient(create_app(settings), base_url="http://localhost:8001", client=(f"offboarding-{uuid4()}", 49000)) as admin:
        admin_login(settings, admin)
        response = admin.delete(
            f"/api/admin/v1/users/{provider_id}?reason=offboarding_test",
            headers={"Origin": "http://localhost:8001"},
        )
        assert response.status_code == 204, response.text

    after = patient.get(path).json()
    assert after["status"] == "cancelled" and not after["chat_available"] and after["meeting_point"] is None
    deposit = patient.get(path + "/deposit").json()
    assert not deposit["can_checkout"]
    if captured:
        assert deposit["status"] == "paid" and deposit["refund"]["status"] == "refunded"
    else:
        assert deposit["status"] == "void" and deposit["refund"] is None


@pytest.mark.postgresql
def test_cancellation_after_both_parties_check_in_does_not_refund_even_before_scheduled_time(paid_booking):
    _, patient, provider, booking = paid_booking
    path = f"/api/v1/bookings/{booking['id']}"
    checkout = start_checkout(patient, path)
    paid = patient.post(checkout, headers=PUBLIC, data={"outcome": "success"}, follow_redirects=False)
    assert paid.status_code == 303
    confirmed = patient.get(path).json()
    first = action(patient, confirmed, "check_in").json()
    second = action(provider, first, "check_in").json()
    assert second["status"] == "in_progress"
    action(patient, second, "cancel").raise_for_status()
    assert patient.get(path + "/deposit/receipt").json()["refund"] is None
