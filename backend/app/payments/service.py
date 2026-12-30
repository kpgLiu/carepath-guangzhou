from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.security import record_audit, utc_now
from app.bookings.catalog import ensure_published_slot
from app.bookings.models import Booking
from app.bookings.service import assert_slot_free, clear_offer, close_booking, confirm, current_status, emit
from app.errors import AppError
from app.payments.models import DepositOrder, ProviderEvent, ProviderIntent, ProviderRefund, Refund
from app.payments.schemas import CallbackEvent, ChargeQuote, DepositView, ReceiptView, RefundView


CHECKOUT_TTL = timedelta(minutes=15)
TERMS_VERSION = "local-simulation-v1"
TERMS = {
    TERMS_VERSION: (
        "按小时费率及约定时长计价，金额向上取整到分。订金为总额的 25%，向上取整到分，"
        "并计入总额。余款及医院账单另行处理。"
        "服务开始前取消的已核实订金、无效预约款及重复款，按本地规则原路模拟退回。"
        "此为本地演练，不收取真实资金。",
        "The accompaniment total is prorated from the hourly rate and agreed time. The 25% deposit "
        "counts toward that total. Both are rounded up to the nearest cent. "
        "The balance and hospital charges are handled separately. Verified deposits for bookings "
        "cancelled before service starts, invalid bookings, and duplicate captures are refunded in the "
        "simulated original channel. This local simulation does not charge real money.",
    )
}


def price(rate_cents: int, elapsed: timedelta) -> tuple[int, int]:
    # Use exact integers and round the hourly prorating and 25% deposit up to a cent.
    microseconds = ((elapsed.days * 86_400 + elapsed.seconds) * 1_000_000) + elapsed.microseconds
    hourly = 3_600_000_000
    total = (rate_cents * microseconds + hourly - 1) // hourly
    return total, (total + 3) // 4


def open_deposit(db: Session, booking: Booking) -> DepositOrder:
    """Run only from a paid accept/accept_offer action with the provider and booking locked."""
    if booking.service_type != "paid" or booking.rate_cents <= 0:
        raise AppError(409, "deposit_not_required", "This booking does not require a deposit.")
    starts = booking.proposed_start or booking.starts_at
    ends = booking.proposed_end or booking.ends_at
    assert_slot_free(db, booking, starts, ends)
    slot = ensure_published_slot(db, booking.companion_id, booking.campus_id, starts, ends)
    if slot.owner_id != booking.companion_user_id or slot.profile.service_type != "paid":
        raise AppError(409, "paid_slot_changed", "The paid offering changed. Request a new booking.")
    now = utc_now()
    expires = min(starts, now + CHECKOUT_TTL)
    if expires <= now:
        raise AppError(409, "deposit_expired", "This booking can no longer be paid.")
    total, deposit = price(booking.rate_cents, ends - starts)
    booking.starts_at, booking.ends_at = starts, ends
    booking.status = "awaiting_deposit"
    booking.request_expires_at = expires
    clear_offer(booking)
    order = DepositOrder(
        booking_id=booking.id, rate_cents=booking.rate_cents, currency="CNY",
        total_cents=total, deposit_cents=deposit, status="awaiting_payment",
        terms_version=TERMS_VERSION, expires_at=expires,
    )
    db.add(order)
    db.flush()
    record_audit(db, "deposit.quoted", resource_type="deposit_orders", resource_id=order.id)
    return order


def load_deposit(
    db: Session, booking_id: UUID, patient_id: UUID | None = None, *, locked: bool = False,
) -> tuple[Booking, DepositOrder]:
    query = select(Booking).where(Booking.id == booking_id)
    if patient_id is not None:
        query = query.where(Booking.patient_id == patient_id)
    if locked:
        provider = db.scalar(query.with_only_columns(Booking.companion_user_id))
        if provider is None:
            raise AppError(404, "deposit_not_found", "The deposit was not found.")
        # Same provider → booking lock order as ordinary booking actions.
        db.scalar(select(User.id).where(User.id == provider).with_for_update())
        query = query.with_for_update().execution_options(populate_existing=True)
    booking = db.scalar(query)
    if booking is None or booking.service_type != "paid":
        raise AppError(404, "deposit_not_found", "The deposit was not found.")
    order_query = select(DepositOrder).where(DepositOrder.booking_id == booking.id)
    if locked:
        order_query = order_query.with_for_update().execution_options(populate_existing=True)
    order = db.scalar(order_query)
    if order is None:
        raise AppError(404, "deposit_not_found", "The deposit was not found.")
    return booking, order


def load_intent(
    db: Session, intent_id: UUID, patient_id: UUID | None = None, *, locked: bool = False,
) -> tuple[Booking, DepositOrder, ProviderIntent]:
    booking_id = db.scalar(select(DepositOrder.booking_id).join(ProviderIntent).where(ProviderIntent.id == intent_id))
    if booking_id is None:
        raise AppError(404, "deposit_not_found", "The deposit was not found.")
    booking, order = load_deposit(db, booking_id, patient_id, locked=locked)
    query = select(ProviderIntent).where(ProviderIntent.id == intent_id, ProviderIntent.order_id == order.id)
    if locked:
        query = query.with_for_update().execution_options(populate_existing=True)
    intent = db.scalar(query)
    if intent is None:
        raise AppError(404, "deposit_not_found", "The deposit was not found.")
    return booking, order, intent


def order_intents(db: Session, order: DepositOrder) -> list[ProviderIntent]:
    return list(db.scalars(
        select(ProviderIntent).where(ProviderIntent.order_id == order.id).order_by(ProviderIntent.attempt.desc())
    ))


def can_fund(db: Session, booking: Booking, order: DepositOrder, *, now: datetime | None = None) -> bool:
    current = now or utc_now()
    return (
        order.status == "awaiting_payment"
        and current < min(order.expires_at, booking.request_expires_at, booking.starts_at)
        and current_status(db, booking) == "awaiting_deposit"
    )


def checkout(db: Session, booking: Booking, order: DepositOrder, terms_version: str) -> None:
    if terms_version != order.terms_version or terms_version not in TERMS:
        raise AppError(409, "deposit_terms_changed", "Read and accept the current terms before checkout.")
    if not can_fund(db, booking, order):
        raise AppError(409, "deposit_closed", "This deposit is no longer payable.")
    intents = order_intents(db, order)
    if intents and intents[0].status == "succeeded":
        raise AppError(409, "deposit_reconcile_required", "Check the previous payment before retrying.")
    if not intents or intents[0].status == "failed":
        db.add(ProviderIntent(
            order_id=order.id, attempt=intents[0].attempt + 1 if intents else 1, status="open",
            expected_amount_cents=order.deposit_cents, expected_currency=order.currency,
        ))
    order.terms_accepted_at = order.terms_accepted_at or utc_now()
    db.flush()


def capture_mock_intent(intent: ProviderIntent, *, succeeded: bool) -> UUID:
    # Only the local provider may materialize a result. Callback inputs carry no money fields.
    if intent.status == "open":
        intent.status = "succeeded" if succeeded else "failed"
        if succeeded:
            intent.captured_amount_cents = intent.expected_amount_cents
            intent.captured_currency = intent.expected_currency
            intent.captured_at = utc_now()
        intent.event_id = uuid4()
    if intent.event_id is None:
        raise AppError(409, "provider_outcome_missing", "The simulated provider outcome could not be identified.")
    return intent.event_id


def queue_refund(db: Session, intent: ProviderIntent, reason: str) -> Refund:
    refund = db.scalar(select(Refund).where(Refund.intent_id == intent.id).with_for_update())
    if refund is not None:
        return refund
    if intent.status != "succeeded" or not intent.captured_amount_cents or not intent.captured_currency:
        raise AppError(409, "refund_capture_unavailable", "The original payment could not be verified.")
    refund = Refund(
        intent_id=intent.id, amount_cents=intent.captured_amount_cents,
        currency=intent.captured_currency, reason=reason, status="queued",
    )
    db.add(refund)
    db.flush()
    record_audit(db, "deposit.refund.queued", resource_type="deposit_refunds", resource_id=refund.id, reason=reason)
    return refund


def process_refund(db: Session, refund: Refund, *, simulate_failure: bool = False) -> None:
    """Use a stable provider refund reference and sync a previously recorded success."""
    if refund.status == "refunded":
        return
    provider = db.get(ProviderRefund, refund.id, with_for_update=True)
    if provider is None:
        provider = ProviderRefund(
            refund_id=refund.id, intent_id=refund.intent_id, amount_cents=refund.amount_cents,
            currency=refund.currency, status="failed",
        )
        db.add(provider)
    if (provider.intent_id, provider.amount_cents, provider.currency) != (refund.intent_id, refund.amount_cents, refund.currency):
        refund.status = "failed"
        return
    refund.status = "processing"
    if provider.status != "succeeded":
        refund.attempts += 1
        if not simulate_failure:
            provider.status = "succeeded"
            provider.succeeded_at = utc_now()
    if provider.status == "succeeded":
        refund.status = "refunded"
        refund.refunded_at = provider.succeeded_at
        record_audit(db, "deposit.refund.completed", resource_type="deposit_refunds", resource_id=refund.id)
    else:
        refund.status = "failed"
        record_audit(db, "deposit.refund.failed", resource_type="deposit_refunds", resource_id=refund.id, result="failed")


def disable_funding(db: Session, booking: Booking, order: DepositOrder, reason: str, *, mismatch: bool = False) -> None:
    if order.status != "awaiting_payment":
        return
    order.status = "reconciliation_required" if mismatch else "void"
    if booking.status == "awaiting_deposit":
        state = "expired" if utc_now() >= order.expires_at else "cancelled"
        close_booking(booking, state, reason)
        booking.revision += 1
        emit(db, booking, "booking", None)


def booking_cancelled(db: Session, booking: Booking) -> None:
    """Called in the booking transaction before releasing locks; free bookings are untouched."""
    if booking.service_type != "paid":
        return
    order = db.scalar(select(DepositOrder).where(DepositOrder.booking_id == booking.id).with_for_update())
    if order is None:
        return
    if order.status == "awaiting_payment":
        order.status = "void"
    service_started = utc_now() >= booking.starts_at or (booking.patient_check_in and booking.companion_check_in)
    if booking.status == "cancelled" and not service_started:
        for intent in order_intents(db, order):
            if intent.accepted:
                process_refund(db, queue_refund(db, intent, "booking_cancelled"))


def reconcile_intent(db: Session, booking: Booking, order: DepositOrder, intent: ProviderIntent, *, latest_id: UUID) -> str:
    if intent.status != "succeeded":
        return intent.status
    if intent.accepted:
        if booking.status == "cancelled":
            booking_cancelled(db, booking)
        return "paid"
    existing = db.scalar(select(Refund).where(Refund.intent_id == intent.id).with_for_update())
    if existing:
        process_refund(db, existing)
        return existing.reason
    mismatch = (
        intent.captured_amount_cents != order.deposit_cents or intent.captured_currency != order.currency
        or intent.expected_amount_cents != order.deposit_cents or intent.expected_currency != order.currency
    )
    if mismatch and intent.id == latest_id:
        reason = "amount_or_currency_mismatch"
        disable_funding(db, booking, order, reason, mismatch=True)
    elif intent.id != latest_id or order.status == "paid":
        reason = "superseded_capture"
    elif not order.terms_accepted_at or not can_fund(db, booking, order):
        reason = "closed_booking_capture"
        disable_funding(db, booking, order, reason)
    else:
        try:
            # Undo partial booking changes if downstream confirmation (including M3) rejects them.
            with db.begin_nested():
                assert_slot_free(db, booking, booking.starts_at, booking.ends_at)
                slot = ensure_published_slot(db, booking.companion_id, booking.campus_id, booking.starts_at, booking.ends_at)
                if slot.owner_id != booking.companion_user_id or slot.profile.service_type != "paid":
                    raise AppError(409, "paid_slot_changed", "The paid offering changed.")
                if not can_fund(db, booking, order):
                    raise AppError(409, "deposit_closed", "This deposit is no longer payable.")
                booking.meeting_point = slot.meeting_point
                confirm(db, booking)
                booking.revision += 1
                emit(db, booking, "booking", None)
        except AppError as error:
            if error.status_code not in {404, 409, 422}:
                raise
            reason = "slot_unavailable"
            disable_funding(db, booking, order, reason)
        else:
            intent.accepted = True
            order.status = "paid"
            record_audit(db, "deposit.paid", resource_type="deposit_orders", resource_id=order.id)
            return "paid"
    process_refund(db, queue_refund(db, intent, reason))
    record_audit(db, "deposit.reconciliation", resource_type="deposit_orders", resource_id=order.id, reason=reason)
    return reason


def reconcile_deposit(db: Session, booking: Booking, order: DepositOrder) -> None:
    intents = order_intents(db, order)
    for intent in intents:
        reconcile_intent(db, booking, order, intent, latest_id=intents[0].id)
    if order.status == "awaiting_payment" and not can_fund(db, booking, order):
        disable_funding(db, booking, order, "deposit_closed")
    db.flush()


def process_event(db: Session, event: CallbackEvent, body_digest: str) -> str:
    booking, order, intent = load_intent(db, event.intent_id, locked=True)
    previous = db.get(ProviderEvent, event.event_id)
    if previous is not None:
        if previous.intent_id != intent.id or previous.payload_digest != body_digest:
            raise AppError(409, "payment_event_conflict", "This payment event is already recorded.")
        return previous.disposition
    if intent.event_id != event.event_id or intent.status == "open":
        raise AppError(409, "provider_event_unverified", "The simulated provider has no matching terminal event.")
    created = db.scalar(
        insert(ProviderEvent).values(
            id=event.event_id, intent_id=intent.id, payload_digest=body_digest, disposition="processing",
        ).on_conflict_do_nothing(index_elements=[ProviderEvent.id]).returning(ProviderEvent.id)
    )
    stored = db.get(ProviderEvent, event.event_id)
    if stored.intent_id != intent.id or stored.payload_digest != body_digest:
        raise AppError(409, "payment_event_conflict", "This payment event is already recorded.")
    if created:
        latest = order_intents(db, order)[0]
        stored.disposition = reconcile_intent(db, booking, order, intent, latest_id=latest.id)
    return stored.disposition


def quote(order: DepositOrder) -> ChargeQuote:
    zh, en = TERMS[order.terms_version]
    return ChargeQuote(
        rate_cents=order.rate_cents, total_cents=order.total_cents, deposit_cents=order.deposit_cents,
        balance_cents=order.total_cents - order.deposit_cents, terms_version=order.terms_version,
        payee_zh="穗医通行本地演练收款方", payee_en="CarePath local simulation payee", terms_zh=zh, terms_en=en,
    )


def refund_view(refund: Refund | None) -> RefundView | None:
    return RefundView.model_validate(refund) if refund is not None else None


def view_deposit(db: Session, booking: Booking, order: DepositOrder) -> DepositView:
    intents = order_intents(db, order)
    latest = intents[0] if intents else None
    payable = can_fund(db, booking, order) and (latest is None or latest.status != "succeeded")
    refund = db.scalar(select(Refund).join(ProviderIntent).where(ProviderIntent.order_id == order.id)
                       .order_by(Refund.created_at.desc(), Refund.id).limit(1))
    return DepositView(
        booking_id=booking.id, booking_status=current_status(db, booking),
        status=order.status, expires_at=order.expires_at, quote=quote(order),
        checkout_url=(f"/api/v1/payments/mock/checkout/{latest.id}"
                      if payable and latest is not None and latest.status == "open" else None),
        can_checkout=payable, last_result=latest.status if latest is not None else None, refund=refund_view(refund),
    )


def receipt(db: Session, order: DepositOrder) -> ReceiptView:
    intent = db.scalar(select(ProviderIntent).where(ProviderIntent.order_id == order.id, ProviderIntent.accepted))
    if intent is None or intent.captured_at is None:
        raise AppError(404, "deposit_receipt_not_found", "No verified simulated receipt is available.")
    refund = db.scalar(select(Refund).where(Refund.intent_id == intent.id))
    return ReceiptView(receipt_id=order.id, booking_id=order.booking_id, charged_at=intent.captured_at,
                       quote=quote(order), refund=refund_view(refund))
