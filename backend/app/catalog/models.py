from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, String, Uuid, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, SoftDeleteMixin


class Hospital(SoftDeleteMixin, Base):
    __tablename__ = "hospitals"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    name_zh: Mapped[str] = mapped_column(String(160))
    name_en: Mapped[str] = mapped_column(String(160))
    active: Mapped[bool] = mapped_column(default=True, server_default=text("true"))


class Campus(SoftDeleteMixin, Base):
    __tablename__ = "campuses"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    hospital_id: Mapped[UUID] = mapped_column(ForeignKey("hospitals.id"), index=True)
    name_zh: Mapped[str] = mapped_column(String(160))
    name_en: Mapped[str] = mapped_column(String(160))
    address_zh: Mapped[str] = mapped_column(String(300))
    address_en: Mapped[str] = mapped_column(String(300))
    active: Mapped[bool] = mapped_column(default=True, server_default=text("true"))
    meeting_point: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))


class CompanionProfile(SoftDeleteMixin, Base):
    __tablename__ = "companion_profiles"
    __table_args__ = (
        Index(
            "uq_companion_profiles_active_user",
            "user_id",
            unique=True,
            postgresql_where=text("deleted_at IS NULL AND user_id IS NOT NULL"),
        ),
        CheckConstraint(
            "status IN ('draft', 'pending', 'changes_requested', 'published', 'rejected', 'paused')",
            name="valid_status",
        ),
        CheckConstraint("revision > 0", name="positive_revision"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    managed_by_admin: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True)
    draft: Mapped[dict] = mapped_column(JSONB)
    revision: Mapped[int] = mapped_column(default=1)
    published_revision: Mapped[int | None]
    paused: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    review_reason: Mapped[str | None] = mapped_column(String(500))


class CompanionVersion(Base):
    __tablename__ = "companion_versions"
    __table_args__ = (
        CheckConstraint("service_type IN ('volunteer', 'paid')", name="valid_service_type"),
    )

    profile_id: Mapped[UUID] = mapped_column(ForeignKey("companion_profiles.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    service_type: Mapped[str] = mapped_column(String(16), index=True)
    snapshot: Mapped[dict] = mapped_column(JSONB)
    # A per-publication attestation. Draft owners cannot set it through ProfileContent.
    volunteer_verified: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    available_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CompanionVersionCampus(Base):
    __tablename__ = "companion_version_campuses"
    __table_args__ = (
        ForeignKeyConstraint(
            ["profile_id", "revision"], ["companion_versions.profile_id", "companion_versions.revision"],
        ),
    )

    profile_id: Mapped[UUID] = mapped_column(primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    campus_id: Mapped[UUID] = mapped_column(ForeignKey("campuses.id"), primary_key=True, index=True)
