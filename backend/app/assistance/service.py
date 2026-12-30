from datetime import timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.security import record_audit, utc_now
from app.bookings.catalog import bilingual_label
from app.bookings.models import Booking
from app.bookings.service import current_status, occupied
from app.catalog.models import Campus, CompanionProfile, CompanionVersion, CompanionVersionCampus, Hospital
from app.catalog.schemas import ProfileContent
from app.catalog.service import LANGUAGE_GROUPS, filter_published_profiles, public_profiles, supported_tasks
from app.errors import AppError

from .models import AssistanceNotice, AssistanceRead, AssistanceRequest as NeedRow
from .schemas import Alert, Board, Need, Register


def notify_review(db: Session, user_id: UUID | None, action: str) -> None:
    if user_id:
        kinds = {"approve": "approved", "request_changes": "changes_requested",
                 "reject": "rejected", "pause": "paused"}
        db.add(AssistanceNotice(recipient_id=user_id, kind=kinds[action]))


def notify_booking(db: Session, booking: Booking, actor_id: UUID | None, kind: str) -> None:
    if booking.service_type == "volunteer":
        for recipient in (booking.patient_id, booking.companion_user_id):
            if recipient != actor_id:
                db.add(AssistanceNotice(recipient_id=recipient, kind=kind, booking_id=booking.id))


def pending():
    return and_(NeedRow.withdrawn_at.is_(None), NeedRow.booking_id.is_(None),
                NeedRow.starts_at > utc_now())


def withdraw_for_account(db: Session, user_id: UUID) -> None:
    # Restoring an account must not revive an old consent to book.
    db.execute(update(NeedRow).where(NeedRow.patient_id == user_id, pending()).values(withdrawn_at=utc_now()))


def active_site():
    return select(Campus, Hospital).join(Hospital).where(
        Campus.active, Hospital.active, Campus.meeting_point.is_not(None),
        Campus.deleted_at.is_(None), Hospital.deleted_at.is_(None),
    )


def available():
    # A campus reassigned to another hospital is outside the patient's consent.
    site = active_site().where(Campus.id == NeedRow.campus_id, Hospital.id == NeedRow.hospital_id)
    conflict = select(Booking.id).where(occupied(NeedRow.patient_id, NeedRow.starts_at, NeedRow.ends_at))
    return and_(site.exists(), ~conflict.exists())


def describe(row: NeedRow, usable: bool = True, booking_status: str | None = None) -> Need:
    if row.booking_id:
        status = "matched"
    elif row.withdrawn_at:
        status = "withdrawn"
    elif row.starts_at <= utc_now():
        status = "expired"
    else:
        status = "open" if usable else "unavailable"
    return Need(id=row.id, campus_id=row.campus_id, campus_name=row.campus_name,
                starts_at=row.starts_at, ends_at=row.ends_at, created_at=row.created_at,
                language=row.language, support=row.support, status=status,
                booking_id=row.booking_id, booking_status=booking_status, responded_at=row.responded_at)


def register(db: Session, account: User, data: Register) -> Need:
    # Serialize retries and quota checks with both direct bookings and claims.
    if not db.scalar(select(User.id).where(User.id == account.id).with_for_update()):
        raise AppError(401, "unauthenticated", "Sign in again.")
    previous = db.execute(select(NeedRow, available()).where(
        NeedRow.patient_id == account.id, NeedRow.request_key == data.request_key,
    )).one_or_none()
    if previous:
        row, usable = previous
        if any(getattr(row, key) != getattr(data, key)
               for key in ("campus_id", "language", "starts_at", "ends_at", "support")):
            raise AppError(409, "request_conflict", "This request key is already in use.")
        booking = db.get(Booking, row.booking_id) if row.booking_id else None
        return describe(row, usable, current_status(db, booking) if booking else None)

    now = utc_now()
    if not (now < data.starts_at <= now + timedelta(days=90)
            and timedelta(0) < data.ends_at - data.starts_at <= timedelta(hours=8)):
        raise AppError(422, "invalid_time", "Choose a future visit of up to eight hours within 90 days.")
    site = db.execute(active_site().where(Campus.id == data.campus_id).with_for_update(read=True)).one_or_none()
    if not site:
        raise AppError(409, "campus_unavailable", "This campus is not accepting requests.")
    campus, hospital = site
    requests = db.scalars(select(NeedRow).where(NeedRow.patient_id == account.id, pending())).all()
    if any(r.starts_at < data.ends_at and r.ends_at > data.starts_at for r in requests) or db.scalar(
        select(Booking.id).where(occupied(account.id, data.starts_at, data.ends_at)).limit(1)
    ):
        raise AppError(409, "schedule_conflict", "You already have a request or booking at this time.")
    if len(requests) >= 3:
        raise AppError(409, "request_limit", "You can have up to three pending requests.")
    label = " / ".join(bilingual_label(place.name_en, place.name_zh) for place in (hospital, campus))
    row = NeedRow(patient_id=account.id, hospital_id=hospital.id, campus_name=label,
                  **data.model_dump(exclude={"consent"}))
    db.add(row)
    db.flush()
    record_audit(db, "assistance.register", actor_id=account.id, resource_id=row.id,
                 resource_type="assistance_requests", reason="consent_free_match")
    return describe(row)


def volunteer(db: Session, user_id: UUID):
    return db.execute(public_profiles().where(
        CompanionProfile.user_id == user_id, CompanionVersion.service_type == "volunteer",
        CompanionVersion.volunteer_verified.is_(True),
    )).one_or_none()


def matching(profile_id: UUID, version: CompanionVersion, user_id: UUID):
    """Use the same criteria for the board and the final locked acceptance."""
    profile = ProfileContent.model_validate(version.snapshot)
    labels = {item.strip().lower() for item in profile.languages}
    languages = [group[0] for group in LANGUAGE_GROUPS if labels.intersection(group)]
    campuses = select(CompanionVersionCampus.campus_id).where(
        CompanionVersionCampus.profile_id == profile_id,
        CompanionVersionCampus.revision == version.revision,
        CompanionVersionCampus.campus_id.in_(profile.campus_ids),
    )
    conflict = select(Booking.id).where(occupied(user_id, NeedRow.starts_at, NeedRow.ends_at))
    windows = [and_(NeedRow.starts_at >= slot.start_at, NeedRow.ends_at <= slot.end_at)
               for slot in profile.availability if slot.end_at > utc_now()]
    return select(NeedRow).join(User, User.id == NeedRow.patient_id).where(
        pending(), available(), NeedRow.patient_id != user_id, User.email_verified_at.is_not(None),
        User.password_hash.is_not(None), User.roles.overlap(["patient", "companion"]),
        profile.service_type == "volunteer", NeedRow.campus_id.in_(campuses),
        NeedRow.language.in_(languages), NeedRow.support.contained_by(supported_tasks(profile.skills)),
        or_(False, *windows), ~conflict.exists(),
    )


def available_since(db: Session, row: NeedRow):
    # At most three open requests per person. Only return the time at which
    # a compatible publication existed, never a volunteer identity or a promise.
    busy = select(Booking.id).where(occupied(CompanionProfile.user_id, row.starts_at, row.ends_at))
    candidates = public_profiles(campus_id=row.campus_id).where(
        CompanionProfile.user_id != row.patient_id, CompanionVersion.service_type == "volunteer",
        ~busy.exists(),
    )
    candidates = filter_published_profiles(candidates, row.language, (row.starts_at, row.ends_at))
    for _, version in db.execute(candidates.order_by(CompanionVersion.published_at).execution_options(yield_per=10)):
        content = ProfileContent.model_validate(version.snapshot)
        if (content.service_type == "volunteer" and row.campus_id in content.campus_ids
                and set(row.support).issubset(supported_tasks(content.skills))
                and any(slot.start_at <= row.starts_at and row.ends_at <= slot.end_at
                        for slot in content.availability)):
            return max(row.created_at, version.published_at)
    return None


def board(db: Session, user: User, *, alerts_only: bool = False) -> Board:
    # Never broadcast an unmet request. Recompute visibility on each visit, including
    # for volunteers approved after the request, and drop alerts on loss of access.
    profile = volunteer(db, user.id) if "companion" in user.roles else None
    matches = []
    alerts = []
    if profile:
        stmt = matching(*profile, user.id).order_by(NeedRow.starts_at, NeedRow.id).limit(50)
        for row in db.scalars(stmt):
            if not alerts_only:
                matches.append(describe(row))
            alerts.append(Alert(id=f"match:{row.id}", kind="match", request_id=row.id,
                                created_at=max(profile[1].published_at, row.created_at)))

    mine = []
    history = select(NeedRow, available()).where(NeedRow.patient_id == user.id).order_by(
        pending().desc(), NeedRow.created_at.desc()).limit(50)
    for row, usable in db.execute(history):
        if alerts_only and row.booking_id:
            continue
        booking = db.get(Booking, row.booking_id) if row.booking_id else None
        item = describe(row, usable, current_status(db, booking) if booking else None)
        if not alerts_only:
            mine.append(item)
        if item.status in {"expired", "unavailable"}:
            alerts.append(Alert(id=f"{item.status}:{item.id}", kind=item.status, request_id=item.id,
                                created_at=item.starts_at if item.status == "expired" else item.created_at))
        elif item.status == "open" and (since := available_since(db, row)):
            alerts.append(Alert(id=f"available:{item.id}", kind="available", request_id=item.id, created_at=since))

    notices = select(AssistanceNotice).where(AssistanceNotice.recipient_id == user.id).order_by(
        AssistanceNotice.created_at.desc(), AssistanceNotice.id).limit(50)
    alerts.extend(Alert(id=str(n.id), kind=n.kind, booking_id=n.booking_id, created_at=n.created_at)
                  for n in db.scalars(notices))
    if alerts:
        read = set(db.scalars(select(AssistanceRead.alert_id).where(
            AssistanceRead.user_id == user.id, AssistanceRead.alert_id.in_([item.id for item in alerts]))))
        for alert in alerts:
            alert.read = alert.id in read
        alerts.sort(key=lambda a: a.created_at, reverse=True)
    return Board(mine=mine, matches=matches, eligible=bool(profile), alerts=alerts,
                 unread=sum(not a.read for a in alerts))
