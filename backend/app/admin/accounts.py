from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import Select, func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.assistance.service import withdraw_for_account
from app.auth.models import AuditEvent, SessionRecord, User
from app.auth.routes import Config, Database, admin_identity, require_origin
from app.auth.security import digest, protect, record_audit, reveal, utc_now
from app.bookings.models import Booking
from app.bookings.service import cancel_active_bookings
from app.errors import AppError
from app.repository import restore_deleted, soft_delete

router = APIRouter(tags=["Administration accounts"])
Admin = Annotated[User, Depends(admin_identity)]
ManagedRole = Literal["patient", "companion"]


class UserCreate(BaseModel):
    email: EmailStr
    roles: list[ManagedRole] = Field(default_factory=lambda: ["patient"], min_length=1, max_length=2)


class UserUpdate(BaseModel):
    email: EmailStr | None = None
    roles: list[ManagedRole] | None = Field(default=None, min_length=1, max_length=2)


class UserView(BaseModel):
    id: UUID
    email: str
    roles: list[str]
    verified: bool
    deleted_at: datetime | None
    created_at: datetime


class UserPage(BaseModel):
    items: list[UserView]
    total: int


class OperationReason(BaseModel):
    reason: str = Field(pattern=r"^[a-zA-Z0-9_.-]{1,64}$")


class AuditView(BaseModel):
    id: UUID
    action: str
    actor_id: UUID | None
    resource_type: str
    resource_id: UUID | None
    result: str
    reason: str | None
    occurred_at: datetime


class AuditPage(BaseModel):
    items: list[AuditView]
    total: int


def present(account: User, settings: Config) -> UserView:
    return UserView(
        id=account.id,
        email=reveal(settings, account.email_ciphertext),
        roles=account.roles,
        verified=account.email_verified_at is not None,
        deleted_at=account.deleted_at,
        created_at=account.created_at,
    )


def filter_users(deleted: bool) -> Select:
    state = User.deleted_at.is_not(None) if deleted else User.deleted_at.is_(None)
    return select(User).where(state).execution_options(include_deleted=deleted)


def find_user(db: Database, user_id: UUID, *, deleted: bool = False, lock: bool = False) -> User:
    query = filter_users(deleted).where(User.id == user_id)
    if lock:
        query = query.with_for_update()
    account = db.scalar(query)
    if account is None:
        raise AppError(404, "user_not_found", "The user was not found.")
    return account


def commit_user_change(db: Database) -> None:
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if getattr(error.orig, "sqlstate", None) == "23505":
            raise AppError(409, "email_in_use", "An active account already uses that email.") from None
        raise


def ensure_managed(account: User) -> None:
    if "admin" in account.roles:
        raise AppError(403, "admin_account_protected", "Manage administrator accounts with the secure CLI.")


@router.get("/users")
def list_users(
    db: Database, settings: Config, actor: Admin, q: Annotated[str, Query(max_length=254)] = "",
    deleted: bool = False, limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> UserPage:
    query = filter_users(deleted)
    if query_text := q.strip():
        try:
            user_id = UUID(query_text)
        except ValueError:
            query = query.where(User.email_key == digest(settings, "email", query_text))
        else:
            query = query.where(User.id == user_id)
    total = db.scalar(query.with_only_columns(func.count(), maintain_column_froms=True))
    rows = db.scalars(query.order_by(User.created_at.desc(), User.id).offset(offset).limit(limit))
    return UserPage(total=total or 0, items=[present(row, settings) for row in rows])


@router.get("/users/{user_id}")
def get_user(
    user_id: UUID, db: Database, settings: Config, actor: Admin, deleted: bool = False,
) -> UserView:
    return present(find_user(db, user_id, deleted=deleted), settings)


@router.post("/users", status_code=201)
def create_user(
    changes: UserCreate, request: Request, db: Database, settings: Config, actor: Admin,
) -> UserView:
    require_origin(request, settings, "admin")
    account = User(email_key=digest(settings, "email", changes.email),
                   email_ciphertext=protect(settings, changes.email),
                   roles=sorted(set(changes.roles)))
    db.add(account)
    try:
        db.flush()
    except IntegrityError as error:
        db.rollback()
        if getattr(error.orig, "sqlstate", None) == "23505":
            raise AppError(409, "email_in_use", "An active account already uses that email.") from None
        raise
    record_audit(db, "admin.user.invite", actor_id=actor.id, resource_id=account.id, resource_type="users")
    response = present(account, settings)
    commit_user_change(db)
    return response


@router.patch("/users/{user_id}")
def update_user(
    user_id: UUID, changes: UserUpdate, request: Request,
    db: Database, settings: Config, actor: Admin,
) -> UserView:
    require_origin(request, settings, "admin")
    account = find_user(db, user_id, lock=True)
    ensure_managed(account)
    roles = sorted(set(changes.roles)) if changes.roles is not None else account.roles
    email_key = digest(settings, "email", changes.email) if changes.email is not None else account.email_key
    if account.roles == roles and account.email_key == email_key:
        return present(account, settings)
    removed_companion = "companion" in account.roles and "companion" not in roles
    account.roles = roles
    if changes.email is not None and account.email_key != email_key:
        if account.email_verified_at is not None:
            raise AppError(409, "contact_change_requires_owner", "A verified contact can only be changed by the account owner.")
        account.email_key = email_key
        account.email_ciphertext = protect(settings, changes.email)
    with db.no_autoflush:
        db.execute(update(SessionRecord).where(
            SessionRecord.user_id == user_id, SessionRecord.revoked_at.is_(None),
        ).values(revoked_at=utc_now()))
    record_audit(db, "admin.user.update", actor_id=actor.id, resource_id=account.id, resource_type="users")
    if removed_companion:
        cancel_active_bookings(db, Booking.companion_user_id == user_id,
                               actor_id=actor.id, reason="companion_role_removed")
    response = present(account, settings)
    commit_user_change(db)
    return response


@router.delete("/users/{user_id}", status_code=204)
def archive_user(
    user_id: UUID, request: Request, db: Database, settings: Config, actor: Admin,
    reason: Annotated[str, Query(pattern=r"^[a-zA-Z0-9_.-]{1,64}$")],
) -> Response:
    require_origin(request, settings, "admin")
    ensure_managed(find_user(db, user_id, lock=True))
    soft_delete(db, User, user_id, actor_id=actor.id, reason=reason)
    withdraw_for_account(db, user_id)
    cancel_active_bookings(db, or_(Booking.patient_id == user_id, Booking.companion_user_id == user_id),
                           actor_id=actor.id, reason="account_offboarded")
    db.commit()
    return Response(status_code=204)


@router.post("/users/{user_id}/restore")
def reinstate_user(
    user_id: UUID, fields: OperationReason, request: Request, db: Database,
    settings: Config, actor: Admin,
) -> UserView:
    require_origin(request, settings, "admin")
    ensure_managed(find_user(db, user_id, deleted=True, lock=True))
    account = restore_deleted(db, User, user_id, actor_id=actor.id, reason=fields.reason)
    response = present(account, settings)
    db.commit()
    return response


@router.get("/audit-events")
def list_audit_events(
    db: Database, actor: Admin, resource_id: UUID | None = None,
    resource_type: Annotated[str | None, Query(max_length=64)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AuditPage:
    query = select(AuditEvent)
    if resource_type is not None:
        query = query.where(AuditEvent.resource_type == resource_type)
    if resource_id is not None:
        query = query.where(AuditEvent.resource_id == resource_id)
    total = db.scalar(query.with_only_columns(func.count(), maintain_column_froms=True))
    rows = db.scalars(query.order_by(AuditEvent.occurred_at.desc(), AuditEvent.id).offset(offset).limit(limit))
    return AuditPage(total=total or 0, items=[
        AuditView.model_validate(row, from_attributes=True) for row in rows
    ])
