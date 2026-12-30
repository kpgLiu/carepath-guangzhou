from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer,
    String, Text, UniqueConstraint, Uuid, func, text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.dialects.postgresql import ARRAY

from app.db import Base


class Booking(Base):
    __tablename__ = "bookings"
    __table_args__ = (
        UniqueConstraint("patient_id", "request_key", name="uq_bookings_patient_request"),
        CheckConstraint("ends_at > starts_at", name="positive_duration"),
        CheckConstraint("patient_id <> companion_user_id", name="different_parties"),
        CheckConstraint("patient_rating BETWEEN 1 AND 5", name="valid_patient_rating"),
        CheckConstraint(
            "(service_type = 'volunteer' AND rate_cents = 0) OR "
            "(service_type = 'paid' AND rate_cents > 0)",
            name="rate_matches_service_type",
        ),
        CheckConstraint(
            "status IN ('requested','offered','awaiting_deposit','confirmed','in_progress',"
            "'completed','cancelled','declined','expired','no_show')",
            name="allowed_state",
        ),
        Index("ix_bookings_provider_overlap", "companion_user_id", "starts_at", "ends_at",
              postgresql_where=text("status IN ('confirmed','in_progress','awaiting_deposit')")),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    companion_user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    companion_id: Mapped[UUID] = mapped_column(ForeignKey("companion_profiles.id"), index=True)
    campus_id: Mapped[UUID] = mapped_column(ForeignKey("campuses.id"), index=True)
    request_key: Mapped[UUID] = mapped_column(Uuid)
    request_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(24))
    companion_name: Mapped[str] = mapped_column(String(120))
    campus_name: Mapped[str] = mapped_column(String(350))
    campus_address: Mapped[str] = mapped_column(String(640))
    meeting_point: Mapped[str] = mapped_column(String(1200))
    service_type: Mapped[str] = mapped_column(String(16))
    support: Mapped[list[str]] = mapped_column(ARRAY(String(24)), default=list)
    rate_cents: Mapped[int] = mapped_column(Integer, default=0)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    request_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    proposed_by_id: Mapped[UUID | None] = mapped_column(Uuid)
    proposed_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    proposed_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    proposed_meeting_point: Mapped[str | None] = mapped_column(String(500))
    patient_check_in: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    companion_check_in: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    patient_share_contact: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    companion_share_contact: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    revision: Mapped[int] = mapped_column(Integer, default=1)
    terminal_reason: Mapped[str | None] = mapped_column(String(64))
    patient_rating: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BookingMessage(Base):
    __tablename__ = "booking_messages"
    __table_args__ = (
        UniqueConstraint("booking_id", "sender_id", "client_id", name="uq_booking_messages_client"),
        Index("ix_booking_messages_cursor", "booking_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    booking_id: Mapped[UUID] = mapped_column(ForeignKey("bookings.id"))
    sender_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    client_id: Mapped[UUID] = mapped_column(Uuid)
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BookingEvent(Base):
    __tablename__ = "booking_events"
    __table_args__ = (Index("ix_booking_events_cursor", "booking_id", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    booking_id: Mapped[UUID] = mapped_column(ForeignKey("bookings.id"))
    actor_id: Mapped[UUID | None] = mapped_column(Uuid)
    kind: Mapped[str] = mapped_column(String(48))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ChatRead(Base):
    __tablename__ = "booking_chat_reads"

    booking_id: Mapped[UUID] = mapped_column(ForeignKey("bookings.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    last_message_id: Mapped[int] = mapped_column(BigInteger, default=0)
