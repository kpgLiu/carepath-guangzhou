from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.security import utc_now
from app.catalog.models import (
    Campus, CompanionProfile, CompanionVersion, CompanionVersionCampus, Hospital,
)
from app.catalog.schemas import ProfileContent
from app.catalog.service import approved_service
from app.errors import AppError


@dataclass(frozen=True)
class BookableSlot:
    owner_id: UUID
    profile: ProfileContent
    campus_name: str
    campus_address: str
    meeting_point: str


def bilingual_label(english: str | None, chinese: str | None, separator: str = " · ") -> str:
    if not english or english == chinese:
        return chinese or ""
    return separator.join((english, chinese)) if chinese else english


def ensure_published_slot(
    db: Session, profile_id: UUID, campus_id: UUID, starts_at: datetime, ends_at: datetime,
) -> BookableSlot:
    row = db.execute(select(CompanionProfile.user_id, CompanionVersion.snapshot, Campus)
        .select_from(CompanionProfile)
        .join(User, CompanionProfile.user_id == User.id)
        .join(CompanionVersion, and_(
            CompanionVersion.profile_id == CompanionProfile.id,
            CompanionVersion.revision == CompanionProfile.published_revision,
        ))
        .join(CompanionVersionCampus, and_(
            CompanionVersionCampus.profile_id == CompanionVersion.profile_id,
            CompanionVersionCampus.revision == CompanionVersion.revision,
        ))
        .join(Campus, Campus.id == CompanionVersionCampus.campus_id)
        .join(Hospital, Hospital.id == Campus.hospital_id)
        .where(CompanionProfile.id == profile_id, Campus.id == campus_id,
               approved_service(),
               CompanionProfile.paused.is_(False), Campus.active.is_(True), Hospital.active.is_(True),
               User.email_verified_at.is_not(None), User.password_hash.is_not(None),
               User.roles.any("companion"), Campus.meeting_point.is_not(None))
    ).one_or_none()
    if row is None:
        raise AppError(409, "companion_unavailable", "The companion or campus is unavailable.")
    owner_id, snapshot, campus = row
    profile = ProfileContent.model_validate(snapshot)
    if starts_at <= utc_now() or not any(
        slot.start_at <= starts_at and ends_at <= slot.end_at for slot in profile.availability
    ):
        raise AppError(409, "slot_unavailable", "Choose a time within the available slots.")
    point = campus.meeting_point
    landmark = bilingual_label(point.get("landmark_en"), point["landmark_zh"])
    location = " · ".join(value for value in (landmark, point.get("building"), point.get("floor")) if value)
    notes = bilingual_label(point.get("note_en"), point.get("note_zh"), "\n")
    return BookableSlot(
        owner_id, profile,
        campus_name=bilingual_label(campus.name_en, campus.name_zh),
        campus_address=bilingual_label(campus.address_en, campus.address_zh),
        meeting_point=f"{location}\n{notes}" if notes else location,
    )
