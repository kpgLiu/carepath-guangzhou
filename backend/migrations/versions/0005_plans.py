"""Add outpatient template versions and private booking workflows."""

import json
from uuid import NAMESPACE_URL, uuid5

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0005_plans"
down_revision = "0004_bookings"
branch_labels = None
depends_on = None

DEFAULT_ID = "d92a59ee-84e4-5d3d-81ad-6f83221d1f82"
DEFAULT_STEPS = [
    ("导诊咨询", "Find the outpatient service desk", "核对院区、楼栋和门诊类型。", "Check the campus, building and clinic."),
    ("实名建档", "Verify identity", "按医院指引出示所需证件。", "Show the document requested by the hospital."),
    ("挂号", "Register for the visit", "按院方渠道预约或办理挂号。", "Use the hospital's booking or registration channel."),
    ("缴费与报到", "Pay and check in", "按院方通知处理诊查费、取号及报到。", "Follow the hospital notice for fees, ticket collection and check-in."),
    ("医生问诊", "See the clinician", "按院方叫号候诊。", "Wait for the hospital to call your number."),
    ("检查缴费与预约", "Pay for and schedule ordered tests", "如医生开具检查，确认是否另需预约。", "If tests were ordered, ask whether a separate appointment is needed."),
    ("等待与领取报告", "Wait for and retrieve reports", "向医院确认报告领取方式。", "Check how the hospital makes results available."),
    ("回诊", "Return for review", "如需回诊，按医院通知完成续诊或复诊。", "If a review is needed, follow the clinic's return instructions."),
    ("处方缴费与取药", "Pay for and collect prescribed medicine", "如有处方，按院方指引缴费和取药。", "If prescribed medicine, use the hospital's payment and pickup instructions."),
    ("离院", "Finish the visit", "核对所需票据和后续事项。", "Check what receipts or follow-up details to keep."),
    ("复诊提醒", "Record follow-up instructions", "按医院确认的事项安排提醒。", "Set a reminder from the hospital's confirmed instructions."),
]


def deletion_columns():
    return (
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column("deleted_by", sa.Uuid()),
        sa.Column("delete_reason", sa.String(64)),
    )


def upgrade() -> None:
    op.create_table(
        "flow_templates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("scope_id", sa.Uuid()),
        sa.Column("title_zh", sa.String(160), nullable=False),
        sa.Column("title_en", sa.String(160), nullable=False),
        sa.Column("steps", JSONB(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("published_revision", sa.Integer()),
        sa.CheckConstraint(
            "(scope = 'global' AND scope_id IS NULL) OR "
            "(scope IN ('hospital', 'campus') AND scope_id IS NOT NULL)", name="valid_scope",
        ),
        *deletion_columns(),
    )
    op.create_index("uq_flow_templates_global", "flow_templates", ["scope"], unique=True,
                    postgresql_where=sa.text("scope = 'global' AND deleted_at IS NULL"))
    op.create_index("uq_flow_templates_scoped", "flow_templates", ["scope", "scope_id"], unique=True,
                    postgresql_where=sa.text("scope_id IS NOT NULL AND deleted_at IS NULL"))
    op.create_table(
        "flow_template_versions",
        sa.Column("template_id", sa.Uuid(), sa.ForeignKey("flow_templates.id"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("title_zh", sa.String(160), nullable=False),
        sa.Column("title_en", sa.String(160), nullable=False),
        sa.Column("steps", JSONB(), nullable=False),
        sa.Column("published_by", sa.Uuid()),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "booking_flows",
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("bookings.id"), primary_key=True),
        sa.Column("template_id", sa.Uuid()),
        sa.Column("template_revision", sa.Integer()),
        sa.Column("source_scope", sa.String(16)),
        sa.Column("source_scope_id", sa.Uuid()),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["template_id", "template_revision"],
                                ["flow_template_versions.template_id", "flow_template_versions.revision"]),
    )
    op.create_table(
        "booking_flow_steps",
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("booking_flows.booking_id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title_zh", sa.String(160), nullable=False),
        sa.Column("title_en", sa.String(160), nullable=False),
        sa.Column("note_zh", sa.String(1000), nullable=False),
        sa.Column("note_en", sa.String(1000), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.CheckConstraint("status IN ('pending', 'done', 'skipped')", name="valid_status"),
        *deletion_columns(),
    )
    op.create_index("ix_booking_flow_steps_position", "booking_flow_steps", ["booking_id", "position"],
                    postgresql_where=sa.text("deleted_at IS NULL"))
    op.create_table(
        "booking_flow_versions",
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("booking_flows.booking_id"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("steps", JSONB(), nullable=False),
        sa.Column("actor_id", sa.Uuid()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    seed_default_and_existing_bookings()


def seed_default_and_existing_bookings() -> None:
    steps = [dict(id=str(uuid5(NAMESPACE_URL, f"carepath:default-outpatient:{index}")),
                  title_zh=zh, title_en=en, note_zh=note_zh, note_en=note_en)
             for index, (zh, en, note_zh, note_en) in enumerate(DEFAULT_STEPS, 1)]
    op.execute(sa.text("""
        INSERT INTO flow_templates (id, scope, title_zh, title_en, steps, revision, published_revision)
        VALUES (CAST(:id AS uuid), 'global', '普通门诊默认流程', 'Default outpatient workflow',
                CAST(:steps AS jsonb), 1, 1)
    """).bindparams(id=DEFAULT_ID, steps=json.dumps(steps, ensure_ascii=False)))
    op.execute(sa.text("""
        INSERT INTO flow_template_versions (template_id, revision, title_zh, title_en, steps)
        SELECT id, 1, title_zh, title_en, steps FROM flow_templates WHERE scope = 'global'
    """))
    op.execute(sa.text("""
        INSERT INTO booking_flows (booking_id, template_id, template_revision, source_scope, revision)
        SELECT bookings.id, flow_templates.id, 1, 'global', 1
        FROM bookings CROSS JOIN flow_templates
        WHERE flow_templates.scope = 'global' AND bookings.status IN ('confirmed', 'in_progress', 'completed')
    """))
    op.execute(sa.text("""
        INSERT INTO booking_flow_steps (booking_id, id, position, title_zh, title_en, note_zh, note_en, status)
        SELECT booking_flows.booking_id, CAST(step->>'id' AS uuid), position - 1,
               step->>'title_zh', step->>'title_en', step->>'note_zh', step->>'note_en', 'pending'
        FROM booking_flows JOIN flow_template_versions
          ON flow_template_versions.template_id = booking_flows.template_id
             AND flow_template_versions.revision = booking_flows.template_revision
        CROSS JOIN LATERAL jsonb_array_elements(flow_template_versions.steps) WITH ORDINALITY AS s(step, position)
    """))
    version = json.dumps([{**step, "status": "pending"} for step in steps], ensure_ascii=False)
    op.execute(sa.text("""
        INSERT INTO booking_flow_versions (booking_id, revision, steps)
        SELECT booking_id, 1, CAST(:steps AS jsonb) FROM booking_flows
    """).bindparams(steps=version))


def downgrade() -> None:
    for table in ("booking_flow_versions", "booking_flow_steps", "booking_flows", "flow_template_versions", "flow_templates"):
        op.drop_table(table)
