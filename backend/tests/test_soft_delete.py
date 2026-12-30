import os
from uuid import UUID, uuid4

import pytest
from sqlalchemy import ForeignKey, Index, String, Uuid, delete, func, select, text, update
from sqlalchemy.orm import Mapped, aliased, joinedload, mapped_column, relationship, selectinload

from app.auth.models import AuditEvent
from app.config import Settings
from app.db import AppSession, Base, SoftDeleteMixin, get_engine
from app.errors import AppError
from app.repository import get_active, restore_deleted, soft_delete

pytestmark = pytest.mark.postgresql


class TestSite(SoftDeleteMixin, Base):
    __test__ = False
    __tablename__ = "m0_soft_delete_sites"
    __table_args__ = (
        Index("uq_m0_soft_delete_site_active_slug", "slug", unique=True,
              postgresql_where=text("deleted_at IS NULL")),
        {"schema": "pg_temp", "prefixes": ["TEMPORARY"]},
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    slug: Mapped[str] = mapped_column(String(64))
    steps = relationship("TestStep", back_populates="site")


class TestStep(SoftDeleteMixin, Base):
    __test__ = False
    __tablename__ = "m0_soft_delete_steps"
    __table_args__ = {"schema": "pg_temp", "prefixes": ["TEMPORARY"]}

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    site_id: Mapped[UUID] = mapped_column(ForeignKey("pg_temp.m0_soft_delete_sites.id"))
    label: Mapped[str] = mapped_column(String(64))
    site = relationship(TestSite, back_populates="steps")


@pytest.fixture
def db():
    url = os.getenv("CAREPATH_TEST_DATABASE_URL")
    if not url and os.getenv("APP_ENVIRONMENT") == "test":
        url = os.getenv("APP_DATABASE_URL")
    if not url:
        pytest.skip("Set CAREPATH_TEST_DATABASE_URL to a migrated PostgreSQL test database")
    settings = Settings(_env_file=None, environment="test", database_url=url)
    assert settings.sqlalchemy_url.database.endswith("_test")
    with get_engine(settings).connect() as connection, connection.begin() as transaction:
        TestSite.__table__.create(connection)
        TestStep.__table__.create(connection)
        with AppSession(connection) as session:
            yield session
        transaction.rollback()


def test_active_scope_covers_detail_search_relations_exports_and_bulk(db):
    visible = TestSite(slug="public-site")
    archived = TestSite(slug="archived-site")
    active_step = TestStep(site=visible, label="find a window")
    archived_step = TestStep(site=visible, label="find a cashier")
    orphaned_step = TestStep(site=archived, label="find a clinic")
    db.add_all([active_step, archived_step, orphaned_step])
    db.flush()
    actor = uuid4()
    soft_delete(db, TestSite, archived.id, actor_id=actor, reason="inactive")
    soft_delete(db, TestStep, archived_step.id, actor_id=actor, reason="replaced")

    assert get_active(db, TestSite, archived.id) is None
    assert db.get(TestSite, archived.id) is None
    assert db.scalars(select(TestSite).where(TestSite.slug.ilike("%-site"))).all() == [visible]
    assert db.scalar(select(func.count(TestSite.id))) == 1

    db.expire(visible, ["steps"])
    assert visible.steps == [active_step]
    db.expire(visible, ["steps"])
    assert db.scalars(select(TestSite).options(joinedload(TestSite.steps))).unique().one().steps == [active_step]
    db.expire(visible, ["steps"])
    assert db.scalars(select(TestSite).options(selectinload(TestSite.steps))).one().steps == [active_step]

    site = aliased(TestSite)
    exported = select(site.slug, TestStep.label).join(site, TestStep.site)
    assert db.execute(exported).all() == [("public-site", "find a window")]

    db.execute(update(TestStep).where(TestStep.site_id == visible.id).values(label="edited"))
    db.execute(update(TestStep), [{"id": archived_step.id, "label": "unexpected edit"}])
    archived_label = select(TestStep.label).where(TestStep.id == archived_step.id)
    assert db.scalar(archived_label.execution_options(include_deleted=True)) == "find a cashier"
    assert active_step.label == "edited"

    with pytest.raises(ValueError, match="soft-delete repository"):
        db.execute(delete(TestSite).where(TestSite.id == visible.id))


def test_restore_respects_partial_unique_index_and_audits_only_mutations(db):
    site = TestSite(slug="reusable")
    actor = uuid4()
    db.add(site)
    db.flush()
    site_id = site.id

    soft_delete(db, TestSite, site_id, actor_id=actor, reason="inactive")
    replacement = TestSite(slug="reusable")
    db.add(replacement)
    db.flush()

    with pytest.raises(AppError) as conflict:
        restore_deleted(db, TestSite, site_id, actor_id=actor, reason="reopen")
    assert conflict.value.code == "RESTORE_CONFLICT"
    assert get_active(db, TestSite, site_id) is None

    soft_delete(db, TestSite, replacement.id, actor_id=actor, reason="retire")
    restore_deleted(db, TestSite, site_id, actor_id=actor, reason="reopen")
    restore_deleted(db, TestSite, site_id, actor_id=actor, reason="repeat")
    assert get_active(db, TestSite, site_id) is site
    audit = db.execute(
        select(AuditEvent.action, AuditEvent.reason).where(AuditEvent.resource_id == site_id)
    ).all()
    assert set(audit) == {("soft_delete", "inactive"), ("restore", "reopen")}
