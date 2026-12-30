"""Permit invited accounts to enroll by verifying their email."""

from alembic import op
import sqlalchemy as sa

revision = "0003_admin_invitations"
down_revision = "0002_catalog"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("users", "email_verified_at", existing_type=sa.DateTime(timezone=True), nullable=True)
    op.alter_column("users", "password_hash", existing_type=sa.Text(), nullable=True)


def downgrade() -> None:
    # An invitation has no verified address or usable password to restore.
    connection = op.get_bind()
    pending = connection.scalar(sa.text(
        "SELECT count(*) FROM users WHERE password_hash IS NULL OR email_verified_at IS NULL"
    ))
    if pending:
        raise RuntimeError("Complete or migrate invited accounts before downgrading the identity schema.")
    op.alter_column("users", "password_hash", existing_type=sa.Text(), nullable=False)
    op.alter_column("users", "email_verified_at", existing_type=sa.DateTime(timezone=True), nullable=False)
