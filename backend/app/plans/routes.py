from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Query, Response
from sqlalchemy import func, select

from app.auth.security import record_audit
from app.bookings.models import Booking
from app.bookings.service import current_status, get_booking, participants_active
from app.catalog.routes import AdminActor, AdminWriter, Database, PublicActor, PublicWriter
from app.errors import AppError
from app.repository import restore_deleted, soft_delete

from .models import BookingFlow, FlowTemplate, FlowTemplateVersion
from .schemas import (
    FlowUpdate, FlowView, RestoreInput, RevisionInput, Scope, TemplateCreate, TemplatePage,
    TemplatePreview, TemplateUpdate, TemplateView,
)
from .service import (
    commit_template, flow_output, inherited_steps, may_edit, preview, replace_steps,
    scope_exists, verify_revision,
)

admin_router = APIRouter(prefix="/templates", tags=["Admin workflow templates"])
public_router = APIRouter(prefix="/bookings", tags=["Booking workflow"])
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]


def get_template(db: Database, template_id: UUID, *, include_deleted=False, lock=False) -> FlowTemplate:
    query = select(FlowTemplate).where(FlowTemplate.id == template_id)
    if include_deleted:
        query = query.execution_options(include_deleted=True)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    template = db.scalar(query)
    if template is None:
        raise AppError(404, "template_not_found", "The selected template was not found.")
    return template


def get_flow(db: Database, booking: Booking) -> BookingFlow:
    result = db.get(BookingFlow, booking.id)
    if result is None:
        raise AppError(404, "flow_not_found", "The booking workflow is unavailable.")
    return result


@admin_router.get("", response_model=TemplatePage)
def templates(
    db: Database, actor: AdminActor, scope: Scope | None = None, scope_id: UUID | None = None,
    include_deleted: bool = False, limit: Limit = 20, offset: Offset = 0,
):
    query = select(FlowTemplate)
    if scope is not None:
        query = query.where(FlowTemplate.scope == scope)
    if scope_id is not None:
        query = query.where(FlowTemplate.scope_id == scope_id)
    if not include_deleted:
        query = query.where(FlowTemplate.deleted_at.is_(None))
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    items = db.scalars(query.execution_options(include_deleted=include_deleted)
                       .order_by(FlowTemplate.scope, FlowTemplate.title_zh, FlowTemplate.id)
                       .offset(offset).limit(limit)).all()
    return TemplatePage(items=items, total=total)


@admin_router.get("/preview", response_model=TemplatePreview | None)
def template_preview(db: Database, actor: AdminActor, campus_id: UUID):
    return preview(db, campus_id)


@admin_router.get("/{template_id}", response_model=TemplateView)
def template_detail(db: Database, actor: AdminActor, template_id: UUID, include_deleted: bool = False):
    return get_template(db, template_id, include_deleted=include_deleted)


@admin_router.post("", response_model=TemplateView, status_code=201)
def create_template(db: Database, actor: AdminWriter, data: TemplateCreate):
    scope_exists(db, data.scope, data.scope_id)
    steps = (data.model_dump(mode="json")["steps"] if data.steps is not None
             else inherited_steps(db, data.scope, data.scope_id))
    template = FlowTemplate(id=uuid4(), scope=data.scope, scope_id=data.scope_id,
                            title_zh=data.title_zh, title_en=data.title_en, steps=steps)
    db.add(template)
    record_audit(db, "create", actor_id=actor.id, resource_id=template.id, resource_type="flow_templates")
    commit_template(db)
    return template


@admin_router.put("/{template_id}", response_model=TemplateView)
def update_template(db: Database, actor: AdminWriter, template_id: UUID, data: TemplateUpdate):
    template = get_template(db, template_id, lock=True)
    verify_revision(template.revision, data.expected_revision)
    change = data.model_dump(exclude={"expected_revision"}, mode="json")
    if any(getattr(template, field) != value for field, value in change.items()):
        for field, value in change.items():
            setattr(template, field, value)
        template.revision += 1
        record_audit(db, "update", actor_id=actor.id, resource_id=template.id, resource_type="flow_templates",
                     reason=f"revision_{template.revision}")
    db.commit()
    return template


@admin_router.post("/{template_id}/publish", response_model=TemplateView)
def publish_template(db: Database, actor: AdminWriter, template_id: UUID, data: RevisionInput):
    template = get_template(db, template_id, lock=True)
    verify_revision(template.revision, data.expected_revision)
    scope_exists(db, template.scope, template.scope_id)
    if not template.steps:
        raise AppError(422, "template_empty", "Add at least one step before publishing.")
    if template.published_revision != template.revision:
        template.revision += 1
        version = FlowTemplateVersion(
            template_id=template.id, revision=template.revision, title_zh=template.title_zh,
            title_en=template.title_en, steps=template.steps, published_by=actor.id,
        )
        db.add(version)
        template.published_revision = version.revision
        record_audit(db, "publish", actor_id=actor.id, resource_id=template.id, resource_type="flow_templates",
                     reason=f"revision_{version.revision}")
    db.commit()
    return template


@admin_router.delete("/{template_id}", status_code=204)
def delete_template(db: Database, actor: AdminWriter, template_id: UUID, reason: str = "admin_delete"):
    soft_delete(db, FlowTemplate, template_id, actor_id=actor.id, reason=reason)
    db.commit()
    return Response(status_code=204)


@admin_router.post("/{template_id}/restore", response_model=TemplateView)
def restore_template(db: Database, actor: AdminWriter, template_id: UUID, data: RestoreInput | None = None):
    template = get_template(db, template_id, include_deleted=True, lock=True)
    scope_exists(db, template.scope, template.scope_id)
    restore_deleted(db, FlowTemplate, template_id, actor_id=actor.id,
                    reason=data.reason if data else "admin_restore")
    db.commit()
    return template


@public_router.get("/{booking_id}/flow", response_model=FlowView)
def booking_flow(db: Database, actor: PublicActor, booking_id: UUID):
    booking = get_booking(db, booking_id, actor)
    status = current_status(db, booking)
    if (status not in {"confirmed", "in_progress", "completed"}
            or (status == "completed" and actor.id == booking.companion_user_id
                and not participants_active(db, booking))):
        raise AppError(404, "flow_not_found", "The booking workflow is unavailable.")
    return flow_output(db, booking, get_flow(db, booking), actor)


@public_router.put("/{booking_id}/flow", response_model=FlowView)
def save_booking_flow(db: Database, actor: PublicWriter, booking_id: UUID, data: FlowUpdate):
    booking = get_booking(db, booking_id, actor, locked=True)
    if actor.id != booking.companion_user_id:
        raise AppError(403, "flow_read_only", "Only the assigned companion can edit this workflow.")
    if not may_edit(db, booking, actor):
        raise AppError(409, "flow_not_editable", "Workflow editing is available during the appointment.")
    flow = get_flow(db, booking)
    verify_revision(flow.revision, data.expected_revision)
    replace_steps(db, booking, flow, actor, data.steps)
    result = flow_output(db, booking, flow, actor)
    db.commit()
    return result
