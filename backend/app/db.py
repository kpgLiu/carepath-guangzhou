from collections.abc import Iterator
from datetime import datetime
from functools import lru_cache
from typing import Annotated
from uuid import UUID

from fastapi import Depends
from sqlalchemy import DateTime, MetaData, String, Uuid, create_engine, event
from sqlalchemy.engine import Engine, URL
from sqlalchemy.orm import DeclarativeBase, Mapped, ORMExecuteState, Session, mapped_column
from sqlalchemy.orm import with_loader_criteria

from .config import Settings, get_settings
from .errors import AppError


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_name)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )


class SoftDeleteMixin:
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_by: Mapped[UUID | None] = mapped_column(Uuid)
    delete_reason: Mapped[str | None] = mapped_column(String(64))


class AppSession(Session):
    def get(self, entity, ident, **kwargs):
        if isinstance(entity, type) and issubclass(entity, SoftDeleteMixin):
            # An identity-map hit would skip the active-row SQL predicate.
            kwargs["populate_existing"] = True
        return super().get(entity, ident, **kwargs)


@event.listens_for(AppSession, "do_orm_execute")
def apply_soft_delete_policy(state: ORMExecuteState) -> None:
    mapper = state.bind_mapper
    uses_soft_delete = mapper is not None and issubclass(mapper.class_, SoftDeleteMixin)
    if state.is_delete and uses_soft_delete:
        raise ValueError("Use the soft-delete repository for mapped business records.")
    if state.execution_options.get("include_deleted", False):
        return
    if state.is_select and state.is_orm_statement:
        state.statement = state.statement.options(
            with_loader_criteria(
                SoftDeleteMixin,
                lambda entity: entity.deleted_at.is_(None),
                include_aliases=True,
            )
        )
    if state.is_update and uses_soft_delete:
        state.statement = state.statement.where(mapper.class_.deleted_at.is_(None))
        if state.is_executemany:
            state.update_execution_options(synchronize_session=False)


@event.listens_for(AppSession, "before_flush")
def reject_hard_delete(session: AppSession, flush_context, instances) -> None:
    if any(isinstance(record, SoftDeleteMixin) for record in session.deleted):
        raise ValueError("Use the soft-delete repository for mapped business records.")


@lru_cache(maxsize=4)
def _engine_for_url(url: URL) -> Engine:
    return create_engine(
        url,
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={"connect_timeout": 4},
    )


def get_engine(settings: Settings | None = None) -> Engine:
    settings = settings if settings is not None else get_settings()
    url = settings.sqlalchemy_url
    if url is None:
        raise AppError(503, "SERVICE_UNAVAILABLE", "The service is not ready.")
    return _engine_for_url(url)


def get_db(settings: Annotated[Settings, Depends(get_settings)]) -> Iterator[AppSession]:
    # Callers own transaction boundaries. Closing the session rolls back unfinished writes.
    with AppSession(get_engine(settings)) as session:
        yield session
