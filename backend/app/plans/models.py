from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, String, Uuid, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, SoftDeleteMixin


class FlowTemplate(SoftDeleteMixin, Base):
    __tablename__ = "flow_templates"
    __table_args__ = (
        CheckConstraint(
            "(scope = 'global' AND scope_id IS NULL) OR "
            "(scope IN ('hospital', 'campus') AND scope_id IS NOT NULL)",
            name="valid_scope",
        ),
        Index("uq_flow_templates_global", "scope", unique=True,
              postgresql_where=text("scope = 'global' AND deleted_at IS NULL")),
        Index("uq_flow_templates_scoped", "scope", "scope_id", unique=True,
              postgresql_where=text("scope_id IS NOT NULL AND deleted_at IS NULL")),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    scope: Mapped[str] = mapped_column(String(16))
    scope_id: Mapped[UUID | None] = mapped_column(Uuid)
    title_zh: Mapped[str] = mapped_column(String(160))
    title_en: Mapped[str] = mapped_column(String(160))
    steps: Mapped[list[dict]] = mapped_column(JSONB)
    revision: Mapped[int] = mapped_column(default=1)
    published_revision: Mapped[int | None]


class FlowTemplateVersion(Base):
    __tablename__ = "flow_template_versions"

    template_id: Mapped[UUID] = mapped_column(ForeignKey("flow_templates.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    title_zh: Mapped[str] = mapped_column(String(160))
    title_en: Mapped[str] = mapped_column(String(160))
    steps: Mapped[list[dict]] = mapped_column(JSONB)
    published_by: Mapped[UUID | None] = mapped_column(Uuid)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BookingFlow(Base):
    __tablename__ = "booking_flows"
    __table_args__ = (
        ForeignKeyConstraint(["template_id", "template_revision"],
                             ["flow_template_versions.template_id", "flow_template_versions.revision"]),
    )

    booking_id: Mapped[UUID] = mapped_column(ForeignKey("bookings.id"), primary_key=True)
    template_id: Mapped[UUID | None] = mapped_column(Uuid)
    template_revision: Mapped[int | None]
    source_scope: Mapped[str | None] = mapped_column(String(16))
    source_scope_id: Mapped[UUID | None] = mapped_column(Uuid)
    revision: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BookingFlowStep(SoftDeleteMixin, Base):
    __tablename__ = "booking_flow_steps"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'done', 'skipped')", name="valid_status"),
        Index("ix_booking_flow_steps_position", "booking_id", "position",
              postgresql_where=text("deleted_at IS NULL")),
    )

    booking_id: Mapped[UUID] = mapped_column(ForeignKey("booking_flows.booking_id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    position: Mapped[int]
    title_zh: Mapped[str] = mapped_column(String(160))
    title_en: Mapped[str] = mapped_column(String(160))
    note_zh: Mapped[str] = mapped_column(String(1000))
    note_en: Mapped[str] = mapped_column(String(1000))
    status: Mapped[str] = mapped_column(String(16), default="pending")


class BookingFlowVersion(Base):
    __tablename__ = "booking_flow_versions"

    booking_id: Mapped[UUID] = mapped_column(ForeignKey("booking_flows.booking_id"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    steps: Mapped[list[dict]] = mapped_column(JSONB)
    actor_id: Mapped[UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
