"""Reviewed volunteer publications, anonymous requests, in-app alerts and private feedback."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0010_assistance'
down_revision = '0009_care_preferences'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('assistance_reads',
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('alert_id', sa.String(length=64), nullable=False),
        sa.Column('read_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_assistance_reads_user_id_users')),
        sa.PrimaryKeyConstraint('user_id', 'alert_id', name=op.f('pk_assistance_reads'))
    )
    op.create_table('assistance_notices',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('recipient_id', sa.Uuid(), nullable=False),
        sa.Column('kind', sa.String(length=24), nullable=False),
        sa.Column('booking_id', sa.Uuid(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['booking_id'], ['bookings.id'], name=op.f('fk_assistance_notices_booking_id_bookings')),
        sa.ForeignKeyConstraint(['recipient_id'], ['users.id'], name=op.f('fk_assistance_notices_recipient_id_users')),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_assistance_notices'))
    )
    op.create_index('ix_assistance_recipient', 'assistance_notices', ['recipient_id', 'created_at'], unique=False)
    op.create_table('assistance_requests',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('patient_id', sa.Uuid(), nullable=False),
        sa.Column('request_key', sa.Uuid(), nullable=False),
        sa.Column('hospital_id', sa.Uuid(), nullable=False),
        sa.Column('campus_id', sa.Uuid(), nullable=False),
        sa.Column('campus_name', sa.String(length=700), nullable=False),
        sa.Column('language', sa.String(length=8), nullable=False),
        sa.Column('support', postgresql.ARRAY(sa.String(length=24)), nullable=False),
        sa.Column('starts_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('ends_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('withdrawn_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('responded_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('booking_id', sa.Uuid(), nullable=True),
        sa.CheckConstraint("ends_at > starts_at AND ends_at - starts_at <= interval '8 hours'", name=op.f('ck_assistance_requests_valid_duration')),
        sa.CheckConstraint('(responded_at IS NULL) = (booking_id IS NULL) AND (withdrawn_at IS NULL OR booking_id IS NULL)', name=op.f('ck_assistance_requests_single_outcome')),
        sa.ForeignKeyConstraint(['booking_id'], ['bookings.id'], name=op.f('fk_assistance_requests_booking_id_bookings')),
        sa.ForeignKeyConstraint(['campus_id'], ['campuses.id'], name=op.f('fk_assistance_requests_campus_id_campuses')),
        sa.ForeignKeyConstraint(['hospital_id'], ['hospitals.id'], name=op.f('fk_assistance_requests_hospital_id_hospitals')),
        sa.ForeignKeyConstraint(['patient_id'], ['users.id'], name=op.f('fk_assistance_requests_patient_id_users')),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_assistance_requests')),
        sa.UniqueConstraint('booking_id', name=op.f('uq_assistance_requests_booking_id')),
        sa.UniqueConstraint('patient_id', 'request_key', name=op.f('uq_assistance_requests_patient_id'))
    )
    op.create_index('ix_assistance_history', 'assistance_requests', ['patient_id', 'created_at'], unique=False)
    op.create_index('ix_assistance_match', 'assistance_requests', ['campus_id', 'language', 'starts_at'], unique=False, postgresql_where=sa.text('withdrawn_at IS NULL AND booking_id IS NULL'))
    op.add_column('bookings', sa.Column('patient_rating', sa.Integer(), nullable=True))
    op.create_check_constraint(op.f('ck_bookings_valid_patient_rating'), 'bookings', 'patient_rating BETWEEN 1 AND 5')
    op.add_column('companion_versions', sa.Column('volunteer_verified', sa.Boolean(), server_default=sa.text('false'), nullable=False))


def downgrade() -> None:
    op.drop_column('companion_versions', 'volunteer_verified')
    op.drop_constraint(op.f('ck_bookings_valid_patient_rating'), 'bookings', type_='check')
    op.drop_column('bookings', 'patient_rating')
    op.drop_index('ix_assistance_match', table_name='assistance_requests', postgresql_where=sa.text('withdrawn_at IS NULL AND booking_id IS NULL'))
    op.drop_index('ix_assistance_history', table_name='assistance_requests')
    op.drop_table('assistance_requests')
    op.drop_index('ix_assistance_recipient', table_name='assistance_notices')
    op.drop_table('assistance_notices')
    op.drop_table('assistance_reads')
