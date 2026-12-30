from html import escape
from typing import Annotated, Literal
from urllib.parse import parse_qs
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import select

from app.auth.models import User
from app.auth.routes import Config, Database, admin_identity, public_identity, require_origin
from app.auth.security import record_audit, utc_now
from app.errors import AppError
from app.payments.models import DepositOrder, ProviderIntent, Refund
from app.payments.provider import MAX_CALLBACK_BYTES, require_simulation, sign_callback, simulation_enabled, verify_callback
from app.payments.schemas import (
    CallbackEvent, CallbackResult, Capabilities, CheckoutRequest, DepositView,
    ReceiptView, ReconciliationItem, RefundView,
)
from app.payments.service import (
    can_fund, capture_mock_intent, checkout, load_deposit, load_intent, order_intents,
    process_event, process_refund, quote, receipt, reconcile_deposit, view_deposit,
)

router = APIRouter(tags=["Simulated accompaniment deposits"])
admin_router = APIRouter(prefix="/payments", tags=["Simulated payment reconciliation"])
Patient = Annotated[User, Depends(public_identity)]
Admin = Annotated[User, Depends(admin_identity)]


@router.get("/payments/capabilities")
def payment_capabilities(settings: Config) -> Capabilities:
    enabled = simulation_enabled(settings)
    return Capabilities(paid_booking_available=enabled, simulation=enabled)


@router.get("/bookings/{booking_id}/deposit")
def booking_deposit(booking_id: UUID, db: Database, settings: Config, account: Patient) -> DepositView:
    require_simulation(settings)
    booking, order = load_deposit(db, booking_id, account.id)
    return view_deposit(db, booking, order)


@router.post("/bookings/{booking_id}/deposit/checkout")
def begin_checkout(
    booking_id: UUID, data: CheckoutRequest, request: Request, db: Database, settings: Config, account: Patient,
) -> DepositView:
    require_simulation(settings)
    require_origin(request, settings, "public")
    booking, order = load_deposit(db, booking_id, account.id, locked=True)
    checkout(db, booking, order, data.terms_version)
    result = view_deposit(db, booking, order)
    db.commit()
    return result


@router.post("/bookings/{booking_id}/deposit/reconcile")
def refresh_deposit(
    booking_id: UUID, request: Request, db: Database, settings: Config, account: Patient,
) -> DepositView:
    require_simulation(settings)
    require_origin(request, settings, "public")
    booking, order = load_deposit(db, booking_id, account.id, locked=True)
    reconcile_deposit(db, booking, order)
    result = view_deposit(db, booking, order)
    db.commit()
    return result


@router.get("/bookings/{booking_id}/deposit/receipt")
def booking_receipt(booking_id: UUID, db: Database, settings: Config, account: Patient) -> ReceiptView:
    require_simulation(settings)
    _, order = load_deposit(db, booking_id, account.id)
    return receipt(db, order)


def cents_label(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d}"


@router.get("/payments/mock/checkout/{intent_id}", response_class=HTMLResponse)
def hosted_checkout(intent_id: UUID, db: Database, settings: Config, account: Patient):
    require_simulation(settings)
    booking, order, intent = load_intent(db, intent_id, account.id)
    return_path = f"/bookings/{booking.id}"
    if (
        intent.status != "open" or not order.terms_accepted_at or not can_fund(db, booking, order)
        or order_intents(db, order)[0].id != intent.id
    ):
        return RedirectResponse(return_path, status_code=303)
    terms = quote(order)
    return HTMLResponse(
        f"""<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>本地模拟收银台</title>
</head><body><main>
<h1>本地模拟收银台 <span lang="en">Local simulated checkout</span></h1>
<p>此页面只模拟结果，无真实支付。<span lang="en">No real money is charged.</span></p>
<p>订金 / Deposit: CNY {cents_label(terms.deposit_cents)}</p>
<p>{escape(terms.payee_zh)} / <span lang="en">{escape(terms.payee_en)}</span></p>
<p>{escape(terms.terms_zh)}</p><p lang="en">{escape(terms.terms_en)}</p>
<form method="post">
<button type="submit" name="outcome" value="success">模拟成功 / Simulate success</button>
<button type="submit" name="outcome" value="failure">模拟失败 / Simulate failure</button>
</form>
<p><a href="{return_path}">返回预约 / Return to booking</a></p>
</main></body></html>""",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Security-Policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
            "Referrer-Policy": "strict-origin",
            "X-Content-Type-Options": "nosniff",
        },
    )


async def small_request_body(request: Request, limit: int) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise AppError(413, "payment_payload_too_large", "The payment request is too large.")
        body.extend(chunk)
    return bytes(body)


async def hosted_outcome(request: Request) -> Literal["success", "failure"]:
    invalid = AppError(422, "invalid_simulation_choice", "Choose a simulated checkout outcome.")
    if request.headers.get("content-type", "").partition(";")[0] != "application/x-www-form-urlencoded":
        raise invalid
    try:
        fields = parse_qs((await small_request_body(request, 128)).decode("ascii"), strict_parsing=True, max_num_fields=1)
    except (UnicodeDecodeError, ValueError):
        raise invalid from None
    outcome = fields.get("outcome")
    if outcome == ["success"]:
        return "success"
    if outcome == ["failure"]:
        return "failure"
    raise invalid


@router.post("/payments/mock/checkout/{intent_id}", response_class=RedirectResponse, status_code=303)
def simulate_capture(
    intent_id: UUID, request: Request, db: Database, settings: Config, account: Patient,
    outcome: Annotated[Literal["success", "failure"], Depends(hosted_outcome)],
):
    key = require_simulation(settings)
    require_origin(request, settings, "public")
    booking, order, intent = load_intent(db, intent_id, account.id, locked=True)
    return_path = f"/bookings/{booking.id}"
    if intent.status == "open" and (
        not order.terms_accepted_at or not can_fund(db, booking, order)
        or order_intents(db, order)[0].id != intent.id
    ):
        return RedirectResponse(return_path, status_code=303)
    event_id = capture_mock_intent(intent, succeeded=outcome == "success")
    db.commit()
    # Provider recording precedes merchant notification. Reconcile can recover a lost delivery.
    body = CallbackEvent(event_id=event_id, intent_id=intent_id).model_dump_json().encode()
    timestamp = str(int(utc_now().timestamp()))
    event, digest = verify_callback(key, timestamp, sign_callback(key, timestamp, body), body)
    process_event(db, event, digest)
    db.commit()
    return RedirectResponse(return_path, status_code=303)


async def verified_notification(request: Request, settings: Config) -> tuple[CallbackEvent, str]:
    key = require_simulation(settings)
    body = await small_request_body(request, MAX_CALLBACK_BYTES)
    return verify_callback(
        key, request.headers.get("x-simulation-timestamp", ""),
        request.headers.get("x-simulation-signature", ""), body,
    )


@router.post("/payments/mock/callback")
def mock_callback(
    notification: Annotated[tuple[CallbackEvent, str], Depends(verified_notification)], db: Database,
) -> CallbackResult:
    event, digest = notification
    result = CallbackResult(disposition=process_event(db, event, digest))
    db.commit()
    return result


@admin_router.get("/reconciliation")
def reconciliation_queue(
    db: Database, settings: Config, actor: Admin, limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[ReconciliationItem]:
    require_simulation(settings)
    rows = db.execute(
        select(DepositOrder, ProviderIntent, Refund).select_from(Refund)
        .join(ProviderIntent, Refund.intent_id == ProviderIntent.id)
        .join(DepositOrder, ProviderIntent.order_id == DepositOrder.id)
        .order_by(Refund.created_at.desc(), Refund.id).limit(limit).offset(offset)
    )
    return [
        ReconciliationItem(
            order_id=order.id, booking_id=order.booking_id, intent_id=intent.id,
            expected_amount_cents=order.deposit_cents, expected_currency=order.currency,
            captured_amount_cents=refund.amount_cents, captured_currency=refund.currency,
            refund=RefundView.model_validate(refund), reason=refund.reason,
        )
        for order, intent, refund in rows
    ]


@admin_router.post("/refunds/{refund_id}/retry")
def retry_refund(
    refund_id: UUID, request: Request, db: Database, settings: Config, actor: Admin,
) -> RefundView:
    require_simulation(settings)
    require_origin(request, settings, "admin")
    intent_id = db.scalar(select(Refund.intent_id).where(Refund.id == refund_id))
    if intent_id is None:
        raise AppError(404, "refund_not_found", "The refund was not found.")
    load_intent(db, intent_id, locked=True)
    refund = db.get(Refund, refund_id, with_for_update=True)
    process_refund(db, refund)
    record_audit(db, "admin.deposit.refund.retry", actor_id=actor.id,
                 resource_type="deposit_refunds", resource_id=refund.id,
                 result="success" if refund.status == "refunded" else "failed")
    result = RefundView.model_validate(refund)
    db.commit()
    return result
