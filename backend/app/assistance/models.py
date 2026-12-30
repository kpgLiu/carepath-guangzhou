from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, UniqueConstraint, Uuid, func, text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class AssistanceRequest(Base):
    """No medical description, identifiers for contact, or free-form patient messages."""

    __tablename__ = "assistance_requests"
    __table_args__ = (
        UniqueConstraint("patient_id", "request_key"),
        CheckConstraint("ends_at > starts_at AND ends_at - starts_at <= interval '8 hours'", name="valid_duration"),
        CheckConstraint("(responded_at IS NULL) = (booking_id IS NULL) AND "
                        "(withdrawn_at IS NULL OR booking_id IS NULL)", name="single_outcome"),
        Index("ix_assistance_match", "campus_id", "language", "starts_at",
              postgresql_where=text("withdrawn_at IS NULL AND booking_id IS NULL")),
        Index("ix_assistance_history", "patient_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    request_key: Mapped[UUID] = mapped_column(Uuid)
    hospital_id: Mapped[UUID] = mapped_column(ForeignKey("hospitals.id"))
    campus_id: Mapped[UUID] = mapped_column(ForeignKey("campuses.id"))
    campus_name: Mapped[str] = mapped_column(String(700))
    language: Mapped[str] = mapped_column(String(8))
    support: Mapped[list[str]] = mapped_column(ARRAY(String(24)))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    booking_id: Mapped[UUID | None] = mapped_column(ForeignKey("bookings.id"), unique=True)


class AssistanceNotice(Base):
    __tablename__ = "assistance_notices"
    __table_args__ = (Index("ix_assistance_recipient", "recipient_id", "created_at"),)

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    recipient_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(24))
    booking_id: Mapped[UUID | None] = mapped_column(ForeignKey("bookings.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssistanceRead(Base):
    # Match alerts depend on current eligibility, so receipts also cover computed IDs.
    __tablename__ = "assistance_reads"

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    alert_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    read_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
