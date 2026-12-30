from datetime import UTC
from uuid import UUID

from sqlalchemy import and_, case, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.security import record_audit, utc_now
from app.bookings.models import Booking
from app.bookings.service import current_status, emit
from app.catalog.models import Campus, Hospital
from app.errors import AppError

from .models import BookingFlow, BookingFlowStep, BookingFlowVersion, FlowTemplate, FlowTemplateVersion
from .schemas import FlowStep, FlowView, Scope, TemplatePreview, TemplateSource, TemplateView


def scope_exists(db: Session, scope: Scope, scope_id: UUID | None) -> None:
    if scope == "global":
        return
    if scope == "hospital" and db.get(Hospital, scope_id) is not None:
        return
    if scope == "campus":
        campus = db.get(Campus, scope_id)
        if campus is not None and db.get(Hospital, campus.hospital_id) is not None:
            return
    raise AppError(404, "template_scope_not_found", "The selected hospital or campus was not found.")


def campus_scopes(db: Session, campus_id: UUID) -> list[tuple[Scope, UUID | None]]:
    campus = db.get(Campus, campus_id)
    if campus is None or db.get(Hospital, campus.hospital_id) is None:
        raise AppError(404, "template_scope_not_found", "The selected campus was not found.")
    return [("campus", campus.id), ("hospital", campus.hospital_id), ("global", None)]


def find_published_template(db: Session, scopes: list[tuple[Scope, UUID | None]]):
    if not scopes:
        return None
    candidates = [and_(FlowTemplate.scope == scope, FlowTemplate.scope_id == scope_id)
                  for scope, scope_id in scopes]
    priority = case({"campus": 1, "hospital": 2, "global": 3}, value=FlowTemplate.scope)
    return db.execute(
        select(FlowTemplate, FlowTemplateVersion)
        .join(FlowTemplateVersion, and_(
            FlowTemplateVersion.template_id == FlowTemplate.id,
            FlowTemplateVersion.revision == FlowTemplate.published_revision,
        ))
        .where(FlowTemplate.deleted_at.is_(None), or_(*candidates))
        .order_by(priority).limit(1)
    ).one_or_none()


def inherited_steps(db: Session, scope: Scope, scope_id: UUID | None) -> list[dict]:
    if scope == "global":
        return []
    scopes = campus_scopes(db, scope_id)[1:] if scope == "campus" else [("global", None)]
    selected = find_published_template(db, scopes)
    return selected[1].steps if selected is not None else []


def preview(db: Session, campus_id: UUID) -> TemplatePreview | None:
    selected = find_published_template(db, campus_scopes(db, campus_id))
    if selected is None:
        return None
    template, version = selected
    source = TemplateSource(scope=template.scope, scope_id=template.scope_id)
    return TemplatePreview(source=source, template=TemplateView(
        **source.model_dump(), id=template.id, title_zh=version.title_zh, title_en=version.title_en,
        steps=version.steps, revision=version.revision, published_revision=version.revision, deleted_at=None,
    ))


def verify_revision(revision: int, expected: int) -> None:
    if revision != expected:
        raise AppError(409, "revision_conflict", "This version changed. Reload before saving.",
                       details={"current_revision": revision})


def commit_template(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if getattr(error.orig, "sqlstate", None) == "23505":
            raise AppError(409, "template_scope_conflict", "An active template already exists for this scope.") from None
        raise


def create_booking_flow(db: Session, booking: Booking) -> BookingFlow:
    """Clone the effective published version in the caller's confirmation transaction."""
    existing = db.get(BookingFlow, booking.id)
    if existing is not None:
        return existing
    selected = find_published_template(db, campus_scopes(db, booking.campus_id))
    steps: list[FlowStep] = []
    flow = BookingFlow(booking_id=booking.id, revision=1)
    if selected is not None:
        template, version = selected
        flow.template_id, flow.template_revision = template.id, version.revision
        flow.source_scope, flow.source_scope_id = template.scope, template.scope_id
        steps = [FlowStep.model_validate(step) for step in version.steps]
    db.add(flow)
    db.flush()
    db.add_all(BookingFlowStep(booking_id=booking.id, position=position, **step.model_dump())
               for position, step in enumerate(steps))
    db.add(BookingFlowVersion(booking_id=booking.id, revision=1,
                              steps=[step.model_dump(mode="json") for step in steps]))
    return flow


def visible_steps(db: Session, booking_id: UUID) -> list[FlowStep]:
    records = db.scalars(select(BookingFlowStep).where(BookingFlowStep.booking_id == booking_id,
                                                     BookingFlowStep.deleted_at.is_(None))
                         .order_by(BookingFlowStep.position, BookingFlowStep.id))
    return [FlowStep.model_validate(record) for record in records]


def may_edit(db: Session, booking: Booking, account: User) -> bool:
    return (account.id == booking.companion_user_id and current_status(db, booking) == "in_progress"
            and booking.patient_check_in is not None and booking.companion_check_in is not None)


def flow_output(db: Session, booking: Booking, flow: BookingFlow, account: User) -> FlowView:
    source = (TemplateSource(scope=flow.source_scope, scope_id=flow.source_scope_id)
              if flow.source_scope is not None else None)
    # Read matching immutable content, even if a provider saves another revision during this request.
    version = db.get(BookingFlowVersion, (flow.booking_id, flow.revision))
    return FlowView(booking_id=flow.booking_id, template_id=flow.template_id,
                    template_revision=flow.template_revision, source=source, revision=flow.revision,
                    steps=version.steps, updated_at=flow.updated_at.astimezone(UTC),
                    can_edit=may_edit(db, booking, account))


def replace_steps(db: Session, booking: Booking, flow: BookingFlow, actor: User, steps: list[FlowStep]) -> None:
    if steps == visible_steps(db, booking.id):
        return
    records = {row.id: row for row in db.scalars(select(BookingFlowStep)
               .where(BookingFlowStep.booking_id == booking.id).execution_options(include_deleted=True))}
    now = utc_now()
    for position, step in enumerate(steps):
        previous = records.pop(step.id, None)
        if previous is None:
            db.add(BookingFlowStep(booking_id=booking.id, position=position, **step.model_dump()))
            continue
        previous.position = position
        previous.deleted_at = previous.deleted_by = previous.delete_reason = None
        for field, value in step.model_dump(exclude={"id"}).items():
            setattr(previous, field, value)
    for previous in records.values():
        if previous.deleted_at is None:
            previous.deleted_at, previous.deleted_by = now, actor.id
            previous.delete_reason = "removed_from_flow"
    flow.revision += 1
    flow.updated_at = now
    db.add(BookingFlowVersion(booking_id=booking.id, revision=flow.revision, actor_id=actor.id,
                              steps=[step.model_dump(mode="json") for step in steps]))
    emit(db, booking, "flow_updated", actor.id)
    record_audit(db, "flow.save", actor_id=actor.id, resource_id=booking.id,
                 resource_type="booking_flows", reason=f"revision_{flow.revision}")
