"""Keep both languages in new booking snapshots without rewriting old ones."""

import sqlalchemy as sa
from alembic import op

revision = "0008_bilingual_booking"
down_revision = "0007_passports"
branch_labels = None
depends_on = None

# Allow both labels, building, floor and both meeting notes, including separators.
widths = (("campus_name", 200, 350), ("campus_address", 300, 640), ("meeting_point", 500, 1200))


def upgrade() -> None:
    for field, old, new in widths:
        op.alter_column("bookings", field, existing_type=sa.String(old), type_=sa.String(new))


def downgrade() -> None:
    # PostgreSQL will reject a narrowing that would lose existing data.
    for field, old, new in widths:
        op.alter_column("bookings", field, existing_type=sa.String(new), type_=sa.String(old))
