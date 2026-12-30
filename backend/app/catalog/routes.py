from datetime import date
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, or_, select

from app.auth.models import User
from app.auth.routes import Config, Database, admin_identity, public_identity, require_origin
from app.errors import AppError
from app.repository import restore_deleted, soft_delete

from .models import Campus, CompanionProfile, CompanionVersion, Hospital
from .schemas import (
    AdminCompanion, CampusInput, CampusPatch, CampusSummary, CampusView, HospitalInput,
    HospitalPatch, HospitalSummary, HospitalView, Items, Page, PauseInput, ProfileContent, ProfileCreate,
    ProfileInput, ProfilePatch, ProfileStatus, PublicCompanion, ReviewInput,
    SelfCompanion, ServiceType, SubmitInput,
)
from .service import (
    VisitPeriod, active_campuses, audit_change, campus_output, edit_profile, filter_published_profiles, finish_profile_write,
    patched_content, pause_publication, profile_output, public_companion, public_profiles,
    published_version, review_profile,
    validate_draft_campuses, validate_submission, verified_owner, verify_revision,
    visible_profile_ids, visit_window, volunteer_pledged,
)

public_router = APIRouter(tags=["Directory"])
admin_router = APIRouter(tags=["Admin directory"])
PublicActor = Annotated[User, Depends(public_identity)]
AdminActor = Annotated[User, Depends(admin_identity)]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str, Query(max_length=160)]


def public_writer(actor: PublicActor, request: Request, settings: Config) -> User:
    require_origin(request, settings, "public")
    return actor


def admin_writer(actor: AdminActor, request: Request, settings: Config) -> User:
    require_origin(request, settings, "admin")
    return actor


PublicWriter = Annotated[User, Depends(public_writer)]
AdminWriter = Annotated[User, Depends(admin_writer)]


def find_record(db, model, record_id: UUID, *, include_deleted: bool = False, lock: bool = False):
    statement = select(model).where(model.id == record_id)
    if include_deleted:
        statement = statement.execution_options(include_deleted=True)
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    record = db.scalar(statement)
    if record is None:
        raise AppError(404, "not_found", "The requested record was not found.")
    return record


def total_for(db, statement) -> int:
    # The source query contains the same explicit scope as the page before pagination.
    inner = statement.subquery()
    return db.scalar(select(func.count()).select_from(inner)) or 0


def name_search(statement, model, q: str):
    if q.strip():
        phrase = q.strip()
        return statement.where(or_(model.name_zh.icontains(phrase, autoescape=True),
                                   model.name_en.icontains(phrase, autoescape=True)))
    return statement


def patch_values(data, *, nullable=()):
    values = data.model_dump(mode="json", exclude_unset=True)
    if any(value is None and name not in nullable for name, value in values.items()):
        raise AppError(422, "invalid_fields", "Use a value for the required fields.")
    return values


def campus_query():
    return select(Campus, Hospital).join(Hospital, Hospital.id == Campus.hospital_id)


def campus_record(db, campus_id: UUID, include_deleted: bool = False):
    statement = campus_query().where(Campus.id == campus_id)
    if include_deleted:
        statement = statement.execution_options(include_deleted=True)
    match = db.execute(statement).one_or_none()
    if match is None:
        raise AppError(404, "not_found", "The requested campus was not found.")
    return match


def owner_profile(db, owner: User, *, lock: bool = False) -> CompanionProfile | None:
    statement = select(CompanionProfile).where(CompanionProfile.user_id == owner.id)
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    return db.scalar(statement)


def current_profile(db, profile: CompanionProfile, *, admin: bool = False):
    result = profile_output(profile, is_public=bool(visible_profile_ids(db, [profile.id])), admin=admin)
    if admin and profile.draft["service_type"] == "volunteer":
        result.volunteer_pledged = volunteer_pledged(db, profile)
    return result


@public_router.get("/hospitals", response_model=Items[HospitalSummary])
def public_hospitals(db: Database):
    return {"items": db.scalars(select(Hospital).where(Hospital.active).order_by(Hospital.name_zh, Hospital.id)).all()}


@public_router.get("/campuses", response_model=Items[CampusSummary])
def public_campuses(db: Database, hospital_id: UUID | None = None):
    statement = campus_query().where(Campus.active, Hospital.active)
    if hospital_id is not None:
        statement = statement.where(Campus.hospital_id == hospital_id)
    return {"items": [campus_output(*row) for row in db.execute(statement.order_by(Campus.name_zh, Campus.id))]}


@public_router.get("/companions", response_model=Page[PublicCompanion])
def list_public_companions(
    db: Database, campus_id: UUID | None = None, type: ServiceType | None = None,
    hospital_id: UUID | None = None, language: Annotated[str, Query(max_length=60)] = "",
    day: Annotated[date | None, Query(alias="date")] = None, period: VisitPeriod | None = None,
    limit: Limit = 20, offset: Offset = 0,
):
    window = visit_window(day, period)
    statement = public_profiles(campus_id=campus_id, hospital_id=hospital_id)
    statement = filter_published_profiles(statement, language, window)
    if type is not None:
        statement = statement.where(CompanionVersion.service_type == type)
    total = total_for(db, statement)
    rows = db.execute(statement.order_by(CompanionVersion.published_at.desc(), CompanionProfile.id)
                      .limit(limit).offset(offset)).all()
    campus_ids = set(db.scalars(active_campuses(bookable=True))) if rows else set()
    return {"items": [public_companion(*row, campus_ids, window) for row in rows], "total": total}


@public_router.get("/companions/{profile_id}", response_model=PublicCompanion)
def public_companion_detail(
    db: Database, profile_id: UUID, day: Annotated[date | None, Query(alias="date")] = None,
    period: VisitPeriod | None = None,
):
    window = visit_window(day, period)
    row = db.execute(public_profiles().where(CompanionProfile.id == profile_id)).one_or_none()
    if row is None:
        raise AppError(404, "not_found", "The requested companion was not found.")
    return public_companion(*row, set(db.scalars(active_campuses(bookable=True))), window)


@public_router.get("/companion-profile", response_model=SelfCompanion | None)
def self_profile(db: Database, actor: PublicActor):
    profile = owner_profile(db, actor)
    return current_profile(db, profile) if profile is not None else None


@public_router.put("/companion-profile", response_model=SelfCompanion)
def save_self_profile(db: Database, actor: PublicWriter, data: ProfileInput):
    content = ProfileContent.model_validate(data.model_dump(exclude={"expected_revision"}))
    profile = owner_profile(db, actor, lock=True)
    if profile is None:
        if data.expected_revision is not None:
            raise AppError(409, "revision_conflict", "Load the latest version before making changes.")
        validate_draft_campuses(db, content, [])
        profile = CompanionProfile(id=uuid4(), user_id=actor.id, draft=content.model_dump(mode="json"))
        db.add(profile)
        audit_change(db, profile, actor, "create")
    else:
        verify_revision(profile, data.expected_revision)
        before = profile.revision
        edit_profile(db, profile, content)
        if profile.revision != before:
            profile.managed_by_admin = False
            audit_change(db, profile, actor, "update")
    finish_profile_write(db)
    return current_profile(db, profile)


@public_router.post("/companion-profile/submit", response_model=SelfCompanion)
def submit_self_profile(db: Database, actor: PublicWriter, data: SubmitInput | None = None):
    profile = owner_profile(db, actor, lock=True)
    if profile is None:
        raise AppError(404, "not_found", "Create a profile before submitting it.")
    verify_revision(profile, data.expected_revision if data else None)
    if profile.status == "pending":
        return current_profile(db, profile)
    content = ProfileContent.model_validate(profile.draft)
    if profile.status == "published":
        current = published_version(db, profile)
        if content.service_type != "volunteer" or (current and current.volunteer_verified):
            return current_profile(db, profile)
    if content.service_type == "volunteer":
        if not data or not data.volunteer_pledge or data.expected_revision is None:
            raise AppError(422, "volunteer_pledge", "Agree to the volunteer commitments for this revision.")
        audit_change(db, profile, actor, "volunteer_pledge", reason=f"r{profile.revision + 1}")
    validate_submission(db, content)
    profile.status = "pending"
    profile.review_reason = None
    profile.revision += 1
    audit_change(db, profile, actor, "submit")
    db.commit()
    return current_profile(db, profile)


@public_router.post("/companion-profile/pause", response_model=SelfCompanion)
def pause_volunteering(db: Database, actor: PublicWriter, data: PauseInput):
    profile = owner_profile(db, actor, lock=True)
    if profile is None:
        raise AppError(404, "not_found", "No volunteer profile was found.")
    verify_revision(profile, data.expected_revision)
    current = published_version(db, profile)
    if not current or current.service_type != "volunteer":
        raise AppError(409, "review_state_conflict", "There is no volunteer publication to pause.")
    pause_publication(profile)
    # Withdraw any pending replacement too. Returning to service requires a fresh submission.
    profile.status = "paused" if profile.draft["service_type"] == "volunteer" else "draft"
    profile.managed_by_admin = False
    profile.revision += 1
    profile.review_reason = None
    audit_change(db, profile, actor, "volunteer_paused")
    db.commit()
    return current_profile(db, profile)


@admin_router.get("/hospitals", response_model=Page[HospitalView])
def list_hospitals(
    db: Database, actor: AdminActor, q: Search = "", limit: Limit = 20, offset: Offset = 0,
    include_deleted: bool = False,
):
    statement = name_search(select(Hospital), Hospital, q)
    if not include_deleted:
        statement = statement.where(Hospital.deleted_at.is_(None))
    rows = db.scalars(statement.execution_options(include_deleted=include_deleted)
                      .order_by(Hospital.name_zh, Hospital.id).limit(limit).offset(offset)).all()
    return {"items": rows, "total": total_for(db, statement)}


@admin_router.get("/hospitals/{hospital_id}", response_model=HospitalView)
def get_hospital(db: Database, actor: AdminActor, hospital_id: UUID, include_deleted: bool = False):
    return find_record(db, Hospital, hospital_id, include_deleted=include_deleted)


@admin_router.post("/hospitals", response_model=HospitalView, status_code=201)
def create_hospital(db: Database, actor: AdminWriter, data: HospitalInput):
    hospital = Hospital(id=uuid4(), **data.model_dump())
    db.add(hospital)
    audit_change(db, hospital, actor, "create")
    db.commit()
    return hospital


@admin_router.patch("/hospitals/{hospital_id}", response_model=HospitalView)
def update_hospital(db: Database, actor: AdminWriter, hospital_id: UUID, data: HospitalPatch):
    hospital = find_record(db, Hospital, hospital_id, lock=True)
    for key, value in patch_values(data).items():
        setattr(hospital, key, value)
    audit_change(db, hospital, actor, "update")
    db.commit()
    return hospital


@admin_router.delete("/hospitals/{hospital_id}", status_code=204)
def delete_hospital(db: Database, actor: AdminWriter, hospital_id: UUID, reason: str = "admin_delete"):
    soft_delete(db, Hospital, hospital_id, actor_id=actor.id, reason=reason)
    db.commit()
    return Response(status_code=204)


@admin_router.post("/hospitals/{hospital_id}/restore", response_model=HospitalView)
def restore_hospital(db: Database, actor: AdminWriter, hospital_id: UUID, reason: str = "admin_restore"):
    hospital = restore_deleted(db, Hospital, hospital_id, actor_id=actor.id, reason=reason)
    if hospital is None:
        raise AppError(404, "not_found", "The requested hospital was not found.")
    db.commit()
    return hospital


@admin_router.get("/campuses", response_model=Page[CampusView])
def list_campuses(
    db: Database, actor: AdminActor, hospital_id: UUID | None = None, q: Search = "",
    limit: Limit = 20, offset: Offset = 0, include_deleted: bool = False,
):
    statement = name_search(campus_query(), Campus, q)
    if hospital_id is not None:
        statement = statement.where(Campus.hospital_id == hospital_id)
    if not include_deleted:
        statement = statement.where(Campus.deleted_at.is_(None), Hospital.deleted_at.is_(None))
    rows = db.execute(statement.execution_options(include_deleted=include_deleted)
                      .order_by(Campus.name_zh, Campus.id).limit(limit).offset(offset))
    return {"items": [campus_output(*row, admin=True) for row in rows], "total": total_for(db, statement)}


@admin_router.get("/campuses/{campus_id}", response_model=CampusView)
def get_campus(db: Database, actor: AdminActor, campus_id: UUID, include_deleted: bool = False):
    return campus_output(*campus_record(db, campus_id, include_deleted), admin=True)


@admin_router.post("/campuses", response_model=CampusView, status_code=201)
def create_campus(db: Database, actor: AdminWriter, data: CampusInput):
    hospital = find_record(db, Hospital, data.hospital_id, lock=True)
    campus = Campus(id=uuid4(), **data.model_dump())
    db.add(campus)
    audit_change(db, campus, actor, "create")
    db.commit()
    return campus_output(campus, hospital, admin=True)


@admin_router.patch("/campuses/{campus_id}", response_model=CampusView)
def update_campus(db: Database, actor: AdminWriter, campus_id: UUID, data: CampusPatch):
    campus = find_record(db, Campus, campus_id, lock=True)
    values = patch_values(data, nullable=("meeting_point",))
    if "hospital_id" in values:
        values["hospital_id"] = UUID(values["hospital_id"])
    hospital = find_record(db, Hospital, values.get("hospital_id", campus.hospital_id))
    for key, value in values.items():
        setattr(campus, key, value)
    audit_change(db, campus, actor, "update")
    db.commit()
    return campus_output(campus, hospital, admin=True)


@admin_router.delete("/campuses/{campus_id}", status_code=204)
def delete_campus(db: Database, actor: AdminWriter, campus_id: UUID, reason: str = "admin_delete"):
    soft_delete(db, Campus, campus_id, actor_id=actor.id, reason=reason)
    db.commit()
    return Response(status_code=204)


@admin_router.post("/campuses/{campus_id}/restore", response_model=CampusView)
def restore_campus(db: Database, actor: AdminWriter, campus_id: UUID, reason: str = "admin_restore"):
    campus, hospital = campus_record(db, campus_id, include_deleted=True)
    if hospital.deleted_at is not None:
        raise AppError(409, "restore_parent_first", "Restore the parent hospital first.")
    restore_deleted(db, Campus, campus.id, actor_id=actor.id, reason=reason)
    db.commit()
    return campus_output(campus, hospital, admin=True)


@admin_router.get("/companions", response_model=Page[AdminCompanion])
def list_companions(
    db: Database, actor: AdminActor, q: Search = "", limit: Limit = 20, offset: Offset = 0,
    include_deleted: bool = False, type: ServiceType | None = None, status: ProfileStatus | None = None,
):
    statement = select(CompanionProfile)
    if q.strip():
        statement = statement.where(CompanionProfile.draft["display_name"].astext.icontains(q.strip(), autoescape=True))
    if not include_deleted:
        statement = statement.where(CompanionProfile.deleted_at.is_(None))
    if type is not None:
        statement = statement.where(CompanionProfile.draft["service_type"].astext == type)
    if status is not None:
        statement = statement.where(CompanionProfile.status == status)
    profiles = db.scalars(statement.execution_options(include_deleted=include_deleted)
                         .order_by(CompanionProfile.id).limit(limit).offset(offset)).all()
    visible = visible_profile_ids(db, [profile.id for profile in profiles])
    return {"items": [profile_output(profile, is_public=profile.id in visible, admin=True) for profile in profiles],
            "total": total_for(db, statement)}


@admin_router.get("/companions/{profile_id}", response_model=AdminCompanion)
def get_companion(db: Database, actor: AdminActor, profile_id: UUID, include_deleted: bool = False):
    profile = find_record(db, CompanionProfile, profile_id, include_deleted=include_deleted)
    return current_profile(db, profile, admin=True)


@admin_router.post("/companions", response_model=AdminCompanion, status_code=201)
def create_companion(db: Database, actor: AdminWriter, data: ProfileCreate):
    if data.user_id is not None:
        verified_owner(db, data.user_id)
    validate_draft_campuses(db, data, [])
    profile = CompanionProfile(
        id=uuid4(), user_id=data.user_id, managed_by_admin=True,
        draft=data.model_dump(mode="json", exclude={"user_id"}),
    )
    db.add(profile)
    audit_change(db, profile, actor, "create")
    finish_profile_write(db)
    return current_profile(db, profile, admin=True)


@admin_router.patch("/companions/{profile_id}", response_model=AdminCompanion)
def patch_companion(db: Database, actor: AdminWriter, profile_id: UUID, data: ProfilePatch):
    profile = find_record(db, CompanionProfile, profile_id, lock=True)
    verify_revision(profile, data.expected_revision)
    values = patch_values(data, nullable=("expected_revision", "user_id"))
    values.pop("expected_revision", None)
    owner_changed = "user_id" in values and data.user_id != profile.user_id
    values.pop("user_id", None)
    before = profile.revision
    if values or owner_changed:
        edit_profile(db, profile, patched_content(profile, values))
    if owner_changed:
        if profile.published_revision is not None:
            raise AppError(409, "owner_immutable", "Create a new profile to change a published profile's owner.")
        if data.user_id is not None:
            verified_owner(db, data.user_id)
        profile.user_id = data.user_id
        if profile.revision == before:
            profile.revision += 1
    if profile.revision != before:
        audit_change(db, profile, actor, "update")
    finish_profile_write(db)
    return current_profile(db, profile, admin=True)


@admin_router.delete("/companions/{profile_id}", status_code=204)
def delete_companion(db: Database, actor: AdminWriter, profile_id: UUID, reason: str = "admin_delete"):
    from app.bookings.models import Booking
    from app.bookings.service import cancel_active_bookings

    profile = db.get(CompanionProfile, profile_id)
    if profile is not None:
        db.scalar(select(User.id).where(User.id == profile.user_id).with_for_update())
        soft_delete(db, CompanionProfile, profile_id, actor_id=actor.id, reason=reason)
        cancel_active_bookings(db, Booking.companion_id == profile_id, actor_id=actor.id, reason="companion_offboarded")
    db.commit()
    return Response(status_code=204)


@admin_router.post("/companions/{profile_id}/restore", response_model=AdminCompanion)
def restore_companion(db: Database, actor: AdminWriter, profile_id: UUID, reason: str = "admin_restore"):
    profile = restore_deleted(db, CompanionProfile, profile_id, actor_id=actor.id, reason=reason)
    if profile is None:
        raise AppError(404, "not_found", "The requested profile was not found.")
    db.commit()
    return current_profile(db, profile, admin=True)


@admin_router.post("/companions/{profile_id}/review", response_model=AdminCompanion)
def review_companion(db: Database, actor: AdminWriter, profile_id: UUID, data: ReviewInput):
    profile = find_record(db, CompanionProfile, profile_id, lock=True)
    verify_revision(profile, data.expected_revision)
    review_profile(db, profile, actor, data)
    db.commit()
    return current_profile(db, profile, admin=True)
