from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class CheckoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    terms_version: str = Field(min_length=1, max_length=32)


class CallbackEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    intent_id: UUID


class CallbackResult(BaseModel):
    disposition: str


class Capabilities(BaseModel):
    paid_booking_available: bool
    simulation: bool


class ChargeQuote(BaseModel):
    currency: Literal["CNY"] = "CNY"
    hospital_charge: Literal[False] = False
    rate_cents: int
    total_cents: int
    deposit_cents: int
    balance_cents: int
    terms_version: str
    payee_zh: str
    payee_en: str
    terms_zh: str
    terms_en: str


class RefundView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    status: str
    amount_cents: int
    currency: str
    reason: str
    refunded_at: datetime | None


class DepositView(BaseModel):
    simulation: Literal[True] = True
    booking_id: UUID
    booking_status: str
    status: str
    expires_at: datetime
    quote: ChargeQuote
    checkout_url: str | None
    can_checkout: bool
    last_result: str | None
    refund: RefundView | None


class ReceiptView(BaseModel):
    simulation: Literal[True] = True
    receipt_id: UUID
    booking_id: UUID
    charged_at: datetime
    quote: ChargeQuote
    refund: RefundView | None


class ReconciliationItem(BaseModel):
    order_id: UUID
    booking_id: UUID
    intent_id: UUID
    expected_amount_cents: int
    expected_currency: str
    captured_amount_cents: int
    captured_currency: str
    reason: str
    refund: RefundView
