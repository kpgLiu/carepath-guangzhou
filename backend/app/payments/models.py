from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, String, UniqueConstraint, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class DepositOrder(Base):
    __tablename__ = "deposit_orders"
    __table_args__ = (
        CheckConstraint("status IN ('awaiting_payment','paid','void','reconciliation_required')", name="status"),
        CheckConstraint("rate_cents > 0 AND deposit_cents > 0 AND total_cents >= deposit_cents", name="amounts"),
        CheckConstraint("currency = 'CNY'", name="currency"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    booking_id: Mapped[UUID] = mapped_column(ForeignKey("bookings.id"), unique=True)
    rate_cents: Mapped[int]
    total_cents: Mapped[int]
    deposit_cents: Mapped[int]
    currency: Mapped[str] = mapped_column(String(3))
    terms_version: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(32), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProviderIntent(Base):
    # The mock provider ledger is separate from the merchant's accepted payment state.
    __tablename__ = "mock_provider_intents"
    __table_args__ = (
        UniqueConstraint("order_id", "attempt", name="uq_mock_provider_intents_order_attempt"),
        Index("uq_mock_provider_intents_one_open", "order_id", unique=True,
              postgresql_where=text("status = 'open'")),
        Index("uq_mock_provider_intents_one_accepted", "order_id", unique=True,
              postgresql_where=text("accepted")),
        CheckConstraint("status IN ('open','failed','succeeded')", name="status"),
        CheckConstraint("attempt >= 1 AND expected_amount_cents > 0", name="requested_amount"),
        CheckConstraint(
            "(status = 'succeeded' AND captured_amount_cents IS NOT NULL AND captured_amount_cents > 0 AND "
            "captured_currency IS NOT NULL AND captured_at IS NOT NULL) OR "
            "(status <> 'succeeded' AND captured_amount_cents IS NULL AND "
            "captured_currency IS NULL AND captured_at IS NULL)", name="capture",
        ),
        CheckConstraint("NOT accepted OR status = 'succeeded'", name="accepted_capture"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    order_id: Mapped[UUID] = mapped_column(ForeignKey("deposit_orders.id"))
    attempt: Mapped[int]
    status: Mapped[str] = mapped_column(String(16))
    expected_amount_cents: Mapped[int]
    expected_currency: Mapped[str] = mapped_column(String(3))
    captured_amount_cents: Mapped[int | None]
    captured_currency: Mapped[str | None] = mapped_column(String(3))
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    event_id: Mapped[UUID | None] = mapped_column(Uuid, unique=True)
    accepted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


class ProviderEvent(Base):
    __tablename__ = "deposit_provider_events"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    intent_id: Mapped[UUID] = mapped_column(ForeignKey("mock_provider_intents.id"), index=True)
    payload_digest: Mapped[str] = mapped_column(String(64))
    disposition: Mapped[str] = mapped_column(String(40))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Refund(Base):
    __tablename__ = "deposit_refunds"
    __table_args__ = (
        CheckConstraint("status IN ('queued','processing','failed','refunded')", name="status"),
        CheckConstraint("amount_cents > 0 AND attempts >= 0", name="amount"),
        CheckConstraint("(status = 'refunded') = (refunded_at IS NOT NULL)", name="timestamp"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    intent_id: Mapped[UUID] = mapped_column(ForeignKey("mock_provider_intents.id"), unique=True)
    amount_cents: Mapped[int]
    currency: Mapped[str] = mapped_column(String(3))
    reason: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(16), index=True)
    attempts: Mapped[int] = mapped_column(default=0)
    refunded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProviderRefund(Base):
    __tablename__ = "mock_provider_refunds"
    __table_args__ = (
        CheckConstraint("status IN ('failed','succeeded')", name="status"),
        CheckConstraint("amount_cents > 0", name="amount"),
        CheckConstraint("(status = 'succeeded') = (succeeded_at IS NOT NULL)", name="timestamp"),
    )

    # The return path always retries this reference against the original provider intent.
    refund_id: Mapped[UUID] = mapped_column(ForeignKey("deposit_refunds.id"), primary_key=True)
    intent_id: Mapped[UUID] = mapped_column(ForeignKey("mock_provider_intents.id"))
    amount_cents: Mapped[int]
    currency: Mapped[str] = mapped_column(String(3))
    status: Mapped[str] = mapped_column(String(16))
    first_requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    succeeded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
