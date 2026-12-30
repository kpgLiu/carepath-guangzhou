from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import ARRAY, CheckConstraint, DateTime, ForeignKey, Index, String, Text, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class PassportRequest(Base):
    __tablename__ = "passport_requests"
    __table_args__ = (
        CheckConstraint("state IN ('pending','granted','denied','revoked','expired')", name="state"),
        Index("uq_passport_requests_open", "booking_id", unique=True,
              postgresql_where=text("state IN ('pending','granted')")),
        Index("ix_passport_requests_booking_time", "booking_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    booking_id: Mapped[UUID] = mapped_column(ForeignKey("bookings.id"))
    recipient_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    owner_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    purpose: Mapped[str] = mapped_column(String(20))
    requested_fields: Mapped[list[str]] = mapped_column(ARRAY(String(16)))
    granted_fields: Mapped[list[str] | None] = mapped_column(ARRAY(String(16)))
    state: Mapped[str] = mapped_column(String(12), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    consent_locale: Mapped[str | None] = mapped_column(String(2))
    consent_version: Mapped[str | None] = mapped_column(String(16))


class PassportPayload(Base):
    """Short-lived encrypted fields kept out of the local production dump."""

    __tablename__ = "passport_payloads"

    request_id: Mapped[UUID] = mapped_column(ForeignKey("passport_requests.id"), primary_key=True)
    sealed_fields: Mapped[str] = mapped_column(Text)
