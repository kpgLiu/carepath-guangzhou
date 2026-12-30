import re
from datetime import UTC, datetime
from typing import TypeVar
from uuid import UUID

from sqlalchemy import inspect, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .db import SoftDeleteMixin
from .errors import AppError

Record = TypeVar("Record", bound=SoftDeleteMixin)


def _find_record(
    session: Session,
    model: type[Record],
    record_id: UUID,
    *,
    recover: bool = False,
    lock: bool = False,
) -> Record | None:
    (primary_key,) = inspect(model).primary_key
    statement = select(model).where(primary_key == record_id)
    if recover:
        statement = statement.execution_options(include_deleted=True, populate_existing=True)
    else:
        statement = statement.where(model.deleted_at.is_(None))
    if lock:
        statement = statement.with_for_update()
    return session.scalar(statement)


def get_active(session: Session, model: type[Record], record_id: UUID) -> Record | None:
    return _find_record(session, model, record_id)


def _add_audit(
    session: Session,
    model: type[Record],
    record_id: UUID,
    actor_id: UUID,
    action: str,
    reason: str,
) -> None:
    from .auth.models import AuditEvent

    session.add(
        AuditEvent(
            action=action,
            actor_id=actor_id,
            resource_type=inspect(model).local_table.name,
            resource_id=record_id,
            result="success",
            reason=reason,
        )
    )


def _require_reason(reason: str) -> None:
    if re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", reason) is None:
        raise AppError(422, "INVALID_REASON", "Provide a valid operation reason code.")


def soft_delete(
    session: Session,
    model: type[Record],
    record_id: UUID,
    *,
    actor_id: UUID,
    reason: str,
) -> Record | None:
    """Mark an active record and audit it in the caller's transaction."""
    _require_reason(reason)
    record = _find_record(session, model, record_id, lock=True)
    if record is not None:
        from .auth.models import SessionRecord, User

        record.deleted_at = datetime.now(UTC)
        record.deleted_by = actor_id
        record.delete_reason = reason
        if isinstance(record, User):
            session.execute(update(SessionRecord).where(
                SessionRecord.user_id == record_id, SessionRecord.revoked_at.is_(None),
            ).values(revoked_at=record.deleted_at))
        _add_audit(session, model, record_id, actor_id, "soft_delete", reason)
        session.flush()
    return record


def restore_deleted(
    session: Session,
    model: type[Record],
    record_id: UUID,
    *,
    actor_id: UUID,
    reason: str,
) -> Record | None:
    """Restore a record after caller authorization and domain eligibility checks."""
    _require_reason(reason)
    record = _find_record(session, model, record_id, recover=True, lock=True)
    if record is None or record.deleted_at is None:
        return record
    try:
        with session.begin_nested():
            record.deleted_at = None
            record.deleted_by = None
            record.delete_reason = None
            session.flush()
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) != "23505":
            raise
        raise AppError(409, "RESTORE_CONFLICT", "An active record already uses this identifier.") from None
    _add_audit(session, model, record_id, actor_id, "restore", reason)
    return record
