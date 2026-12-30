"""Add hospitals, campuses and moderated companion catalog."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0002_catalog"
down_revision = "0001_identity"
branch_labels = None
depends_on = None


def deletion_columns():
    return (
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column("deleted_by", sa.Uuid()),
        sa.Column("delete_reason", sa.String(64)),
    )


def upgrade() -> None:
    op.create_table(
        "hospitals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name_zh", sa.String(160), nullable=False),
        sa.Column("name_en", sa.String(160), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        *deletion_columns(),
    )
    op.create_table(
        "campuses",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("hospital_id", sa.Uuid(), sa.ForeignKey("hospitals.id"), nullable=False),
        sa.Column("name_zh", sa.String(160), nullable=False),
        sa.Column("name_en", sa.String(160), nullable=False),
        sa.Column("address_zh", sa.String(300), nullable=False),
        sa.Column("address_en", sa.String(300), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("meeting_point", JSONB(none_as_null=True)),
        *deletion_columns(),
    )
    op.create_index("ix_campuses_hospital_id", "campuses", ["hospital_id"])
    op.create_table(
        "companion_profiles",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("managed_by_admin", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("draft", JSONB(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("published_revision", sa.Integer()),
        sa.Column("paused", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("review_reason", sa.String(500)),
        sa.CheckConstraint(
            "status IN ('draft', 'pending', 'changes_requested', 'published', 'rejected', 'paused')",
            name="valid_status",
        ),
        sa.CheckConstraint("revision > 0", name="positive_revision"),
        *deletion_columns(),
    )
    op.create_index("ix_companion_profiles_status", "companion_profiles", ["status"])
    op.create_index(
        "uq_companion_profiles_active_user", "companion_profiles", ["user_id"], unique=True,
        postgresql_where=sa.text("deleted_at IS NULL AND user_id IS NOT NULL"),
    )
    op.create_table(
        "companion_versions",
        sa.Column("profile_id", sa.Uuid(), sa.ForeignKey("companion_profiles.id"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("service_type", sa.String(16), nullable=False),
        sa.Column("snapshot", JSONB(), nullable=False),
        sa.Column("available_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("service_type IN ('volunteer', 'paid')", name="valid_service_type"),
    )
    op.create_index("ix_companion_versions_service_type", "companion_versions", ["service_type"])
    op.create_index("ix_companion_versions_available_until", "companion_versions", ["available_until"])
    op.create_table(
        "companion_version_campuses",
        sa.Column("profile_id", sa.Uuid(), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("campus_id", sa.Uuid(), sa.ForeignKey("campuses.id"), primary_key=True),
        sa.ForeignKeyConstraint(
            ["profile_id", "revision"], ["companion_versions.profile_id", "companion_versions.revision"],
        ),
    )
    op.create_index("ix_companion_version_campuses_campus_id", "companion_version_campuses", ["campus_id"])


def downgrade() -> None:
    for table in (
        "companion_version_campuses", "companion_versions", "companion_profiles", "campuses", "hospitals",
    ):
        op.drop_table(table)
