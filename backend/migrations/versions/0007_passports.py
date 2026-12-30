"""Add ephemeral passport field grants."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0007_passports"
down_revision = "0006_payments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "passport_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("recipient_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("purpose", sa.String(20), nullable=False),
        sa.Column("requested_fields", postgresql.ARRAY(sa.String(16)), nullable=False),
        sa.Column("granted_fields", postgresql.ARRAY(sa.String(16)), nullable=True),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("consent_locale", sa.String(2), nullable=True),
        sa.Column("consent_version", sa.String(16), nullable=True),
        sa.CheckConstraint("state IN ('pending','granted','denied','revoked','expired')",
                           name=op.f("ck_passport_requests_state")),
        sa.ForeignKeyConstraint(["booking_id"], ["bookings.id"],
                                name=op.f("fk_passport_requests_booking_id_bookings")),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"],
                                name=op.f("fk_passport_requests_owner_id_users")),
        sa.ForeignKeyConstraint(["recipient_id"], ["users.id"],
                                name=op.f("fk_passport_requests_recipient_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_passport_requests")),
    )
    op.create_index(op.f("ix_passport_requests_expires_at"), "passport_requests", ["expires_at"])
    op.create_index("ix_passport_requests_booking_time", "passport_requests", ["booking_id", "created_at"])
    op.create_index("uq_passport_requests_open", "passport_requests", ["booking_id"], unique=True,
                    postgresql_where=sa.text("state IN ('pending','granted')"))
    op.create_table(
        "passport_payloads",
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("sealed_fields", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(["request_id"], ["passport_requests.id"],
                                name=op.f("fk_passport_payloads_request_id_passport_requests")),
        sa.PrimaryKeyConstraint("request_id", name=op.f("pk_passport_payloads")),
    )


def downgrade() -> None:
    op.drop_table("passport_payloads")
    op.drop_table("passport_requests")
