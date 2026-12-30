"""Single revisioned override for the consultation service. Credentials stay outside SQL."""

import sqlalchemy as sa
from alembic import op

revision = "0009_care_preferences"
down_revision = "0008_bilingual_booking"
branch_labels = None
depends_on = None


def upgrade() -> None:
    table = op.create_table(
        "care_preferences",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("provider", sa.String(16)),
        sa.Column("model", sa.String(32)),
        sa.Column("timeout_seconds", sa.SmallInteger()),
        sa.Column("revision", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.CheckConstraint("id = 1", name="singleton"),
        sa.CheckConstraint("revision >= 0", name="nonnegative_revision"),
        sa.CheckConstraint("num_nonnulls(provider, model, timeout_seconds) IN (0, 3)", name="complete_override"),
        sa.CheckConstraint("provider IN ('local', 'deepseek', 'openai')", name="known_provider"),
        sa.CheckConstraint("timeout_seconds BETWEEN 2 AND 15", name="bounded_timeout"),
    )
    op.bulk_insert(table, [{"id": 1}])


def downgrade() -> None:
    op.drop_table("care_preferences")
