"""Add the isolated simulated deposit, provider and refund ledgers."""

import sqlalchemy as sa
from alembic import op

revision = "0006_payments"
down_revision = "0005_plans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'deposit_orders',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('booking_id', sa.Uuid(), nullable=False),
        sa.Column('rate_cents', sa.Integer(), nullable=False),
        sa.Column('total_cents', sa.Integer(), nullable=False),
        sa.Column('deposit_cents', sa.Integer(), nullable=False),
        sa.Column('currency', sa.String(length=3), nullable=False),
        sa.Column('terms_version', sa.String(length=32), nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('terms_accepted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("currency = 'CNY'", name=op.f('ck_deposit_orders_currency')),
        sa.CheckConstraint("status IN ('awaiting_payment','paid','void','reconciliation_required')", name=op.f('ck_deposit_orders_status')),
        sa.CheckConstraint('rate_cents > 0 AND deposit_cents > 0 AND total_cents >= deposit_cents', name=op.f('ck_deposit_orders_amounts')),
        sa.ForeignKeyConstraint(['booking_id'], ['bookings.id'], name=op.f('fk_deposit_orders_booking_id_bookings')),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_deposit_orders')),
        sa.UniqueConstraint('booking_id', name=op.f('uq_deposit_orders_booking_id')),
    )
    op.create_index(op.f('ix_deposit_orders_status'), 'deposit_orders', ['status'], unique=False)
    op.create_table(
        'mock_provider_intents',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('order_id', sa.Uuid(), nullable=False),
        sa.Column('attempt', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('expected_amount_cents', sa.Integer(), nullable=False),
        sa.Column('expected_currency', sa.String(length=3), nullable=False),
        sa.Column('captured_amount_cents', sa.Integer(), nullable=True),
        sa.Column('captured_currency', sa.String(length=3), nullable=True),
        sa.Column('captured_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('event_id', sa.Uuid(), nullable=True),
        sa.Column('accepted', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.CheckConstraint("(status = 'succeeded' AND captured_amount_cents IS NOT NULL AND captured_amount_cents > 0 AND captured_currency IS NOT NULL AND captured_at IS NOT NULL) OR (status <> 'succeeded' AND captured_amount_cents IS NULL AND captured_currency IS NULL AND captured_at IS NULL)", name=op.f('ck_mock_provider_intents_capture')),
        sa.CheckConstraint("NOT accepted OR status = 'succeeded'", name=op.f('ck_mock_provider_intents_accepted_capture')),
        sa.CheckConstraint("status IN ('open','failed','succeeded')", name=op.f('ck_mock_provider_intents_status')),
        sa.CheckConstraint('attempt >= 1 AND expected_amount_cents > 0', name=op.f('ck_mock_provider_intents_requested_amount')),
        sa.ForeignKeyConstraint(['order_id'], ['deposit_orders.id'], name=op.f('fk_mock_provider_intents_order_id_deposit_orders')),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_mock_provider_intents')),
        sa.UniqueConstraint('event_id', name=op.f('uq_mock_provider_intents_event_id')),
        sa.UniqueConstraint('order_id', 'attempt', name='uq_mock_provider_intents_order_attempt'),
    )
    op.create_index('uq_mock_provider_intents_one_accepted', 'mock_provider_intents', ['order_id'], unique=True, postgresql_where=sa.text('accepted'))
    op.create_index('uq_mock_provider_intents_one_open', 'mock_provider_intents', ['order_id'], unique=True, postgresql_where=sa.text("status = 'open'"))
    op.create_table(
        'deposit_provider_events',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('intent_id', sa.Uuid(), nullable=False),
        sa.Column('payload_digest', sa.String(length=64), nullable=False),
        sa.Column('disposition', sa.String(length=40), nullable=False),
        sa.Column('received_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['intent_id'], ['mock_provider_intents.id'], name=op.f('fk_deposit_provider_events_intent_id_mock_provider_intents')),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_deposit_provider_events')),
    )
    op.create_index(op.f('ix_deposit_provider_events_intent_id'), 'deposit_provider_events', ['intent_id'], unique=False)
    op.create_table(
        'deposit_refunds',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('intent_id', sa.Uuid(), nullable=False),
        sa.Column('amount_cents', sa.Integer(), nullable=False),
        sa.Column('currency', sa.String(length=3), nullable=False),
        sa.Column('reason', sa.String(length=40), nullable=False),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False),
        sa.Column('refunded_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("status IN ('queued','processing','failed','refunded')", name=op.f('ck_deposit_refunds_status')),
        sa.CheckConstraint('amount_cents > 0 AND attempts >= 0', name=op.f('ck_deposit_refunds_amount')),
        sa.CheckConstraint("(status = 'refunded') = (refunded_at IS NOT NULL)", name=op.f('ck_deposit_refunds_timestamp')),
        sa.ForeignKeyConstraint(['intent_id'], ['mock_provider_intents.id'], name=op.f('fk_deposit_refunds_intent_id_mock_provider_intents')),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_deposit_refunds')),
        sa.UniqueConstraint('intent_id', name=op.f('uq_deposit_refunds_intent_id')),
    )
    op.create_index(op.f('ix_deposit_refunds_status'), 'deposit_refunds', ['status'], unique=False)
    op.create_table(
        'mock_provider_refunds',
        sa.Column('refund_id', sa.Uuid(), nullable=False),
        sa.Column('intent_id', sa.Uuid(), nullable=False),
        sa.Column('amount_cents', sa.Integer(), nullable=False),
        sa.Column('currency', sa.String(length=3), nullable=False),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('first_requested_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('succeeded_at', sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("status IN ('failed','succeeded')", name=op.f('ck_mock_provider_refunds_status')),
        sa.CheckConstraint('amount_cents > 0', name=op.f('ck_mock_provider_refunds_amount')),
        sa.CheckConstraint("(status = 'succeeded') = (succeeded_at IS NOT NULL)", name=op.f('ck_mock_provider_refunds_timestamp')),
        sa.ForeignKeyConstraint(['intent_id'], ['mock_provider_intents.id'], name=op.f('fk_mock_provider_refunds_intent_id_mock_provider_intents')),
        sa.ForeignKeyConstraint(['refund_id'], ['deposit_refunds.id'], name=op.f('fk_mock_provider_refunds_refund_id_deposit_refunds')),
        sa.PrimaryKeyConstraint('refund_id', name=op.f('pk_mock_provider_refunds')),
    )


def downgrade() -> None:
    op.drop_table("mock_provider_refunds")
    op.drop_table("deposit_refunds")
    op.drop_table("deposit_provider_events")
    op.drop_table("mock_provider_intents")
    op.drop_table("deposit_orders")
