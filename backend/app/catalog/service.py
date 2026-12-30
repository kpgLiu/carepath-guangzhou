from datetime import date, datetime, time, timedelta
from typing import Literal, get_args
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import ValidationError
from sqlalchemy import DateTime, and_, column, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.models import AuditEvent, User
from app.auth.security import record_audit, utc_now
from app.errors import AppError

from .models import Campus, CompanionProfile, CompanionVersion, CompanionVersionCampus, Hospital
from .schemas import (
    AdminCompanion, CampusSummary, CampusView, ProfileContent, PublicCompanion, ReviewInput,
    SelfCompanion, VolunteerCheck,
)


def active_campuses(*, bookable: bool = False):
    statement = select(Campus.id).join(Hospital).where(
        Campus.active, Hospital.active, Campus.deleted_at.is_(None), Hospital.deleted_at.is_(None),
    )
    if bookable:
        statement = statement.where(Campus.meeting_point.is_not(None))
    return statement


def campus_output(campus: Campus, hospital: Hospital, *, admin: bool = False):
    values = dict(
        id=campus.id, hospital_id=campus.hospital_id,
        name_zh=campus.name_zh, name_en=campus.name_en,
        address_zh=campus.address_zh, address_en=campus.address_en, active=campus.active,
        booking_enabled=(campus.active and hospital.active and campus.meeting_point is not None
                         and campus.deleted_at is None and hospital.deleted_at is None),
    )
    if admin:
        return CampusView(**values, meeting_point=campus.meeting_point, deleted_at=campus.deleted_at)
    return CampusSummary(**values)


def approved_service():
    """Old volunteer publications need a new review before listing or accepting visits."""
    return or_(CompanionVersion.service_type == "paid", CompanionVersion.volunteer_verified.is_(True))


def public_profiles(*, campus_id: UUID | None = None, hospital_id: UUID | None = None):
    campuses = active_campuses(bookable=True)
    if hospital_id is not None:
        campuses = campuses.where(Campus.hospital_id == hospital_id)
    links = (
        select(CompanionVersionCampus.campus_id)
        .where(
            CompanionVersionCampus.profile_id == CompanionVersion.profile_id,
            CompanionVersionCampus.revision == CompanionVersion.revision,
            CompanionVersionCampus.campus_id.in_(campuses),
        )
    )
    if campus_id is not None:
        links = links.where(CompanionVersionCampus.campus_id == campus_id)
    return (
        select(CompanionProfile.id, CompanionVersion)
        .join(CompanionVersion, and_(
            CompanionVersion.profile_id == CompanionProfile.id,
            CompanionVersion.revision == CompanionProfile.published_revision,
        ))
        .join(User, User.id == CompanionProfile.user_id)
        .where(
            CompanionProfile.deleted_at.is_(None), User.deleted_at.is_(None),
            CompanionProfile.paused.is_(False), CompanionVersion.available_until > utc_now(), approved_service(),
            User.email_verified_at.is_not(None), User.password_hash.is_not(None),
            User.roles.contains(["companion"]), links.exists(),
        )
    )


VisitPeriod = Literal["morning", "afternoon", "evening"]
VisitWindow = tuple[datetime, datetime]
GUANGZHOU = ZoneInfo("Asia/Shanghai")
PERIOD_HOURS = {None: (0, 24), "morning": (0, 12), "afternoon": (12, 18), "evening": (18, 24)}

# Match whole language labels only. Skills, bios and AI tool access
# are not evidence of a spoken language or of interpreter qualifications.
LANGUAGE_GROUPS = (
    ("en", "english", "英语", "英文"),
    ("zh", "zh-cn", "mandarin", "mandarin chinese", "普通话", "国语"),
    ("yue", "cantonese", "粤语", "广东话", "广州话"),
    ("ja", "japanese", "日语", "日文", "日本語"),
    ("ko", "korean", "韩语", "韩文", "한국어"),
    ("ar", "arabic", "阿拉伯语", "阿语", "العربية"),
    ("ru", "russian", "俄语", "俄文", "русский"),
    ("fr", "french", "法语", "法文", "français"),
    ("es", "spanish", "西班牙语", "西语", "español"),
    ("de", "german", "德语", "德文", "deutsch"),
    ("pt", "portuguese", "葡萄牙语", "葡语", "português"),
)


TASK_LABELS = {
    "check_in": ("Check-in", "就诊报到"),
    "examination": ("Exam check-in", "检查报到"),
    "reports": ("Collecting reports", "领取报告"),
    "pharmacy": ("Pharmacy", "药房取药"),
    "follow_up": ("Follow-up desk", "复诊窗口"),
}


def supported_tasks(skills: list[str]) -> list[str]:
    # Existing profiles stored display labels. Match only whole approved labels,
    # never infer a service from free text in a bio or a case history.
    labels = {skill.strip().lower() for skill in skills}
    return [code for code, (en, zh) in TASK_LABELS.items()
            if labels.intersection({code, en.lower(), zh, f"{en.lower()} · {zh}"})]


def validate_volunteer(db: Session, content: ProfileContent) -> None:
    labels = {label.strip().lower() for label in content.languages}
    codes = {group[0] for group in LANGUAGE_GROUPS if labels.intersection(group)}
    local = {"zh", "yue"}
    if not codes.intersection(local) or not codes.difference(local):
        raise AppError(422, "volunteer_languages", "List Mandarin or Cantonese and another supported foreign language.")
    if not db.scalar(active_campuses(bookable=True).where(Campus.id.in_(content.campus_ids)).limit(1)):
        raise AppError(422, "volunteer_campus", "Choose a campus that accepts bookings.")
    if not supported_tasks(content.skills):
        raise AppError(422, "volunteer_tasks", "Choose at least one of the volunteer tasks.")


def visit_window(day: date | None, period: VisitPeriod | None) -> VisitWindow | None:
    if day is None:
        if period:
            raise AppError(422, "missing_date", "Select a visit date for this time of day.")
        return None
    if not 1970 <= day.year <= 9998:
        raise AppError(422, "invalid_date", "Choose a valid visit date.")
    midnight = datetime.combine(day, time.min, tzinfo=GUANGZHOU)
    begin, end = PERIOD_HOURS[period]
    return midnight + timedelta(hours=begin), midnight + timedelta(hours=end)


def filter_published_profiles(statement, language: str, window: VisitWindow | None):
    """Filter published JSONB snapshots before counting and paginating across campuses."""
    if label := language.strip().lower():
        aliases = next((group for group in LANGUAGE_GROUPS if label in group), (label,))
        languages = func.jsonb_array_elements_text(CompanionVersion.snapshot["languages"]).table_valued("value")
        statement = statement.where(select(1).select_from(languages).where(
            func.lower(func.btrim(languages.c.value)).in_(aliases),
        ).exists())
    if window:
        start, end = window
        start = max(start, utc_now())
        if start >= end:
            return statement.where(False)
        slots = func.jsonb_array_elements(CompanionVersion.snapshot["availability"]).table_valued(column("value", JSONB))
        statement = statement.where(select(1).select_from(slots).where(
            slots.c.value["start_at"].astext.cast(DateTime(timezone=True)) < end,
            slots.c.value["end_at"].astext.cast(DateTime(timezone=True)) > start,
        ).exists())
    return statement


def public_companion(profile_id: UUID, version: CompanionVersion, campus_ids: set[UUID],
                     window: VisitWindow | None = None):
    content = ProfileContent.model_validate(version.snapshot)
    content.campus_ids = [campus_id for campus_id in content.campus_ids if campus_id in campus_ids]
    now = utc_now()
    if window:
        start, end = window
        content.availability = [
            slot.model_copy(update={"start_at": max(start, slot.start_at), "end_at": min(end, slot.end_at)})
            for slot in content.availability if slot.start_at < end and slot.end_at > start
        ]
    content.availability = [slot for slot in content.availability if slot.end_at > now]
    return PublicCompanion(id=profile_id, supported_tasks=supported_tasks(content.skills), **content.model_dump())


def visible_profile_ids(db: Session, ids: list[UUID]) -> set[UUID]:
    if not ids:
        return set()
    return set(db.scalars(public_profiles().where(CompanionProfile.id.in_(ids))))


def profile_output(profile: CompanionProfile, *, is_public: bool, admin: bool = False):
    values = dict(
        **profile.draft, id=profile.id, status=profile.status, supported_tasks=supported_tasks(profile.draft.get("skills", [])),
        has_published_version=profile.published_revision is not None,
        is_public=is_public, review_reason=profile.review_reason, revision=profile.revision,
    )
    if admin:
        return AdminCompanion(
            **values, user_id=profile.user_id, managed_by_admin=profile.managed_by_admin,
            deleted_at=profile.deleted_at,
        )
    return SelfCompanion(**values)


def verify_revision(profile: CompanionProfile, expected: int | None) -> None:
    if expected is not None and profile.revision != expected:
        raise AppError(409, "revision_conflict", "Load the latest version before making changes.")


def validate_draft_campuses(db: Session, content: ProfileContent, existing: list[str]) -> None:
    selected = set(content.campus_ids) - {UUID(value) for value in existing}
    if selected and set(db.scalars(active_campuses().where(Campus.id.in_(selected)))) != selected:
        raise AppError(422, "invalid_campus", "Select an active campus from the directory.")


def validate_submission(db: Session, content: ProfileContent) -> None:
    if not content.campus_ids or not content.skills:
        raise AppError(422, "profile_incomplete", "Add at least one active campus and one skill.")
    validate_draft_campuses(db, content, [])
    if not any(slot.end_at > utc_now() for slot in content.availability):
        raise AppError(422, "profile_incomplete", "Add at least one current or upcoming availability slot.")
    if content.service_type == "paid" and content.hourly_rate_cents == 0:
        raise AppError(422, "profile_incomplete", "Enter a positive hourly rate for paid service.")
    if content.service_type == "volunteer":
        validate_volunteer(db, content)


def verified_owner(db: Session, user_id: UUID | None, *, lock: bool = False) -> User:
    statement = select(User).where(
        User.id == user_id, User.email_verified_at.is_not(None), User.password_hash.is_not(None),
    )
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    owner = db.scalar(statement)
    if owner is None:
        raise AppError(422, "unverified_owner", "Link a verified account before publication.")
    return owner


def patched_content(profile: CompanionProfile, values: dict) -> ProfileContent:
    try:
        return ProfileContent.model_validate({**profile.draft, **values})
    except ValidationError:
        raise AppError(422, "invalid_profile", "Check the profile fields before saving.") from None


def edit_profile(db: Session, profile: CompanionProfile, content: ProfileContent) -> None:
    if profile.status == "pending":
        raise AppError(409, "profile_under_review", "Wait for the current review before editing.")
    validate_draft_campuses(db, content, profile.draft.get("campus_ids", []))
    snapshot = content.model_dump(mode="json")
    if profile.draft != snapshot:
        profile.draft = snapshot
        profile.status = "draft"
        profile.review_reason = None
        profile.revision += 1


def audit_change(db: Session, record, actor: User, action: str, *, reason: str | None = None):
    record_audit(
        db, action, actor_id=actor.id, resource_id=record.id,
        resource_type=record.__tablename__, reason=reason,
    )


def finish_profile_write(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if getattr(error.orig, "sqlstate", None) == "23505":
            raise AppError(409, "profile_exists", "This account already has a companion profile.") from None
        raise


def published_version(db: Session, profile: CompanionProfile) -> CompanionVersion | None:
    if profile.published_revision is None:
        return None
    return db.get(CompanionVersion, (profile.id, profile.published_revision))


def pause_publication(profile: CompanionProfile) -> None:
    if profile.published_revision is None or profile.paused:
        raise AppError(409, "review_state_conflict", "This profile has no visible publication to pause.")
    profile.paused = True
    # Pausing an old publication must not make an unsubmitted draft eligible for approval.
    if profile.status == "published":
        profile.status = "paused"


def volunteer_pledged(db: Session, profile: CompanionProfile) -> bool:
    if profile.status != "pending" or not profile.user_id:
        return False
    revisions = [f"r{profile.revision}"]
    # A submitted draft is locked. Only pausing its previous publication can advance
    # its revision while it remains pending, and that can happen at most once.
    if profile.paused and profile.published_revision is not None:
        revisions.append(f"r{profile.revision - 1}")
    return bool(db.scalar(select(AuditEvent.id).where(
        AuditEvent.resource_type == CompanionProfile.__tablename__, AuditEvent.resource_id == profile.id,
        AuditEvent.actor_id == profile.user_id, AuditEvent.action == "volunteer_pledge",
        AuditEvent.result == "success", AuditEvent.reason.in_(revisions),
    ).limit(1)))


def review_profile(db: Session, profile: CompanionProfile, actor: User, data: ReviewInput) -> None:
    action = data.action
    volunteer = profile.draft["service_type"] == "volunteer"
    if action == "pause":
        current = published_version(db, profile)
        volunteer = current is not None and current.service_type == "volunteer"
    if volunteer and data.expected_revision is None:
        raise AppError(409, "revision_conflict", "Load the latest version before reviewing.")
    if volunteer and profile.user_id == actor.id:
        raise AppError(403, "self_review", "Another administrator must review this application.")
    if action == "approve":
        if volunteer and not volunteer_pledged(db, profile):
            raise AppError(409, "volunteer_pledge", "The volunteer must submit this application personally.")
        if not volunteer and profile.status not in {"pending", "paused"} and not (
            profile.status == "draft" and profile.managed_by_admin
        ):
            raise AppError(409, "review_state_conflict", "This profile is not awaiting approval.")
        owner = verified_owner(db, profile.user_id, lock=True)
        content = ProfileContent.model_validate(profile.draft)
        validate_submission(db, content)
        if volunteer and set(data.volunteer_checks) != set(get_args(VolunteerCheck)):
            raise AppError(422, "volunteer_checks", "Complete all volunteer review checks.")
        if "companion" not in owner.roles:
            owner.roles = [*owner.roles, "companion"]
        version = CompanionVersion(
            profile_id=profile.id, revision=profile.revision + 1,
            snapshot=content.model_dump(mode="json"), service_type=content.service_type,
            available_until=max(slot.end_at for slot in content.availability),
            volunteer_verified=volunteer,
        )
        db.add(version)
        db.flush()
        db.add_all(
            CompanionVersionCampus(profile_id=profile.id, revision=version.revision, campus_id=campus_id)
            for campus_id in content.campus_ids
        )
        profile.published_revision = version.revision
        profile.paused = False
        profile.status = "published"
        if volunteer:
            checks = ",".join(get_args(VolunteerCheck))
            audit_change(db, profile, actor, "volunteer_verified", reason=f"r{version.revision}:{checks}")
    elif action == "pause":
        pause_publication(profile)
    else:
        if profile.status != "pending":
            raise AppError(409, "review_state_conflict", "This profile is not awaiting review.")
        profile.status = "changes_requested" if action == "request_changes" else "rejected"
    profile.revision += 1
    profile.review_reason = data.reason or None
    audit_change(db, profile, actor, "review", reason=action)
    if volunteer:
        from app.assistance.service import notify_review

        notify_review(db, profile.user_id, action)
