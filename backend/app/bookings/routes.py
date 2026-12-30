import asyncio
import re
import time
from datetime import timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.assistance.service import notify_booking
from app.auth.models import User
from app.auth.routes import Config, Database, public_identity, require_origin, signed_in_user
from app.auth.security import record_audit, reveal, utc_now
from app.bookings.catalog import ensure_published_slot
from app.bookings.models import Booking, BookingEvent, BookingMessage, ChatRead
from app.bookings.schemas import (
    BookingAction, BookingPage, BookingRequest, BookingView, ChatItem, ChatPage,
    ChatReadRequest, ChatSend, ContactSetting, ContactView, Feedback,
)
from app.bookings.service import (
    END_STATES, apply_action, current_status, emit, ensure_service_open, get_booking, is_patient,
    new_booking, request_signature, view,
)
from app.db import AppSession, get_engine
from app.errors import AppError
from app.payments.provider import simulation_enabled

router = APIRouter(prefix="/bookings", tags=["Accompaniment"])
Account = Annotated[User, Depends(public_identity)]
DIGIT_SEQUENCE = re.compile(r"(?:\d[\s+()\-]*){9,}")
EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")


@router.post("", status_code=201)
def create_booking(
    data: BookingRequest, request: Request, db: Database, settings: Config, account: Account,
) -> BookingView:
    require_origin(request, settings, "public")
    requested = select(Booking).where(Booking.patient_id == account.id, Booking.request_key == data.request_key)
    signature = request_signature(data)
    existing = db.scalar(requested)
    if existing:
        if existing.request_hash != signature:
            raise AppError(409, "booking_request_conflict", "This request key is already in use.")
        return view(db, existing, account)

    slot = ensure_published_slot(db, data.companion_id, data.campus_id, data.starts_at, data.ends_at)
    if slot.owner_id == account.id:
        raise AppError(409, "self_booking", "You cannot book your own profile.")
    active_ids = db.scalars(select(User.id).where(
        User.id.in_([account.id, slot.owner_id]), User.email_verified_at.is_not(None)
    ).order_by(User.id).with_for_update()).all()
    if len(active_ids) != 2:
        raise AppError(409, "booking_party_unavailable", "A booking participant is unavailable.")
    slot = ensure_published_slot(db, data.companion_id, data.campus_id, data.starts_at, data.ends_at)
    if data.volunteer_only and slot.profile.service_type != "volunteer":
        raise AppError(409, "volunteer_unavailable", "Free accompaniment is no longer available for this request.")
    rate_cents = slot.profile.hourly_rate_cents if slot.profile.service_type == "paid" else 0
    if slot.profile.service_type == "paid" and (not simulation_enabled(settings) or not rate_cents):
        raise AppError(409, "paid_booking_unavailable", "Paid bookings are not enabled.")
    booking = new_booking(data, account.id, slot)
    db.add(booking)
    try:
        db.flush()
    except IntegrityError as error:
        db.rollback()
        existing = db.scalar(requested)
        if existing:
            if existing.request_hash != signature:
                raise AppError(409, "booking_request_conflict", "This request key is already in use.") from None
            return view(db, existing, account)
        raise error
    emit(db, booking, "booking", account.id)
    notify_booking(db, booking, account.id, "requested")
    record_audit(db, "booking.request", actor_id=account.id, resource_id=booking.id, resource_type="bookings")
    document = view(db, booking, account)
    db.commit()
    return document


@router.get("")
def list_bookings(
    db: Database, account: Account, limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> BookingPage:
    query = select(Booking).where(or_(Booking.patient_id == account.id, Booking.companion_user_id == account.id))
    total = db.scalar(query.with_only_columns(func.count(), maintain_column_froms=True))
    rows = db.scalars(query.order_by(Booking.created_at.desc(), Booking.id).offset(offset).limit(limit))
    return BookingPage(items=[view(db, row, account) for row in rows], total=total or 0)


@router.get("/{booking_id}")
def booking_detail(booking_id: UUID, db: Database, account: Account) -> BookingView:
    return view(db, get_booking(db, booking_id, account), account)


@router.post("/{booking_id}/actions")
def change_booking(
    booking_id: UUID, data: BookingAction, request: Request,
    db: Database, settings: Config, account: Account,
) -> BookingView:
    require_origin(request, settings, "public")
    participant_booking = get_booking(db, booking_id, account)
    # Match the order used by account offboarding before locking the booking itself.
    db.scalars(select(User.id).where(User.id.in_([
        participant_booking.patient_id, participant_booking.companion_user_id
    ])).order_by(User.id).with_for_update()).all()
    booking = get_booking(db, booking_id, account, locked=True)
    apply_action(db, booking, account, data, paid_enabled=simulation_enabled(settings))
    result = view(db, booking, account)
    db.commit()
    return result


@router.post("/{booking_id}/feedback")
def leave_feedback(
    booking_id: UUID, data: Feedback, request: Request, db: Database, settings: Config, account: Account,
) -> BookingView:
    require_origin(request, settings, "public")
    booking = get_booking(db, booking_id, account, locked=True)
    if not is_patient(booking, account) or booking.service_type != "volunteer" or current_status(db, booking) != "completed":
        raise AppError(409, "feedback_unavailable", "Only patients can rate completed volunteer visits.")
    if booking.patient_rating is None:
        booking.patient_rating = data.rating
        record_audit(db, "booking.feedback", actor_id=account.id, resource_type="bookings", resource_id=booking.id)
    elif booking.patient_rating != data.rating:
        raise AppError(409, "feedback_recorded", "Feedback has already been recorded.")
    result = view(db, booking, account)
    db.commit()
    return result


@router.get("/{booking_id}/contacts")
def get_contact(booking_id: UUID, db: Database, settings: Config, account: Account) -> ContactView:
    booking = get_booking(db, booking_id, account, locked=True)
    ensure_service_open(db, booking)
    patient = is_patient(booking, account)
    other_shared = booking.companion_share_contact if patient else booking.patient_share_contact
    your_shared = booking.patient_share_contact if patient else booking.companion_share_contact
    other = db.get(User, booking.companion_user_id if patient else booking.patient_id)
    if not other_shared or other is None or other.email_verified_at is None:
        return ContactView(email=None, sharing_contact=your_shared)
    record_audit(db, "booking.contact.read", actor_id=account.id, resource_id=booking.id,
                 resource_type="bookings")
    email = reveal(settings, other.email_ciphertext)
    db.commit()
    return ContactView(email=email, sharing_contact=your_shared)


@router.put("/{booking_id}/contacts")
def set_contact(
    booking_id: UUID, data: ContactSetting, request: Request,
    db: Database, settings: Config, account: Account,
) -> BookingView:
    require_origin(request, settings, "public")
    booking = get_booking(db, booking_id, account, locked=True)
    ensure_service_open(db, booking)
    if is_patient(booking, account):
        booking.patient_share_contact = data.share
    else:
        booking.companion_share_contact = data.share
    emit(db, booking, "contact", account.id)
    record_audit(db, "booking.contact.share" if data.share else "booking.contact.revoke",
                 actor_id=account.id, resource_id=booking.id, resource_type="bookings")
    result = view(db, booking, account)
    db.commit()
    return result


def chat_item(message: BookingMessage, account: User) -> ChatItem:
    return ChatItem(id=message.id, own=message.sender_id == account.id, body=message.body,
                    created_at=message.created_at)


@router.get("/{booking_id}/messages")
def list_messages(
    booking_id: UUID, db: Database, account: Account, after: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> ChatPage:
    booking = get_booking(db, booking_id, account, locked=True)
    ensure_service_open(db, booking)
    marker = db.get(ChatRead, (booking_id, account.id))
    seen = marker.last_message_id if marker is not None else 0
    unread = db.scalar(select(func.count()).select_from(BookingMessage).where(
        BookingMessage.booking_id == booking_id, BookingMessage.id > seen,
        BookingMessage.sender_id != account.id,
    )) or 0
    rows = db.scalars(select(BookingMessage).where(BookingMessage.booking_id == booking_id,
        BookingMessage.id > after).order_by(BookingMessage.id).limit(limit + 1)).all()
    return ChatPage(items=[chat_item(row, account) for row in rows[:limit]], more=len(rows) > limit, unread=unread)


@router.post("/{booking_id}/messages", status_code=201)
def send_message(
    booking_id: UUID, data: ChatSend, request: Request,
    db: Database, settings: Config, account: Account,
) -> ChatItem:
    require_origin(request, settings, "public")
    booking = get_booking(db, booking_id, account, locked=True)
    ensure_service_open(db, booking)
    body = data.body.strip()
    if not body:
        raise AppError(422, "empty_message", "Enter a message.")
    if EMAIL.search(body) or DIGIT_SEQUENCE.search(body):
        raise AppError(422, "private_message_content", "Use the contact or document sharing controls.")
    existing = db.scalar(select(BookingMessage).where(
        BookingMessage.booking_id == booking_id, BookingMessage.sender_id == account.id,
        BookingMessage.client_id == data.client_id,
    ))
    if existing:
        if existing.body != body:
            raise AppError(409, "message_conflict", "This message key is already in use.")
        return chat_item(existing, account)
    recent = db.scalar(select(func.count()).select_from(BookingMessage).where(
        BookingMessage.booking_id == booking_id, BookingMessage.sender_id == account.id,
        BookingMessage.created_at >= utc_now() - timedelta(minutes=1),
    ))
    if recent >= 30:
        raise AppError(429, "chat_rate", "Try again in a moment.")
    message = BookingMessage(booking_id=booking_id, sender_id=account.id, client_id=data.client_id, body=body)
    db.add(message)
    db.flush()
    emit(db, booking, "message", account.id)
    result = chat_item(message, account)
    db.commit()
    return result


@router.put("/{booking_id}/messages/read", status_code=204)
def mark_chat_read(
    booking_id: UUID, data: ChatReadRequest, request: Request,
    db: Database, settings: Config, account: Account,
) -> None:
    require_origin(request, settings, "public")
    booking = get_booking(db, booking_id, account, locked=True)
    ensure_service_open(db, booking)
    through = db.scalar(select(func.max(BookingMessage.id)).where(
        BookingMessage.booking_id == booking.id, BookingMessage.id <= data.through,
    )) or 0
    statement = insert(ChatRead).values(booking_id=booking_id, user_id=account.id, last_message_id=through)
    db.execute(statement.on_conflict_do_update(index_elements=[ChatRead.booking_id, ChatRead.user_id],
        set_={"last_message_id": func.greatest(ChatRead.last_message_id, statement.excluded.last_message_id)}))
    db.commit()


def event_list(db: Database, booking_id: UUID, after: int) -> list[dict]:
    query = select(BookingEvent.id, BookingEvent.kind).where(
        BookingEvent.booking_id == booking_id, BookingEvent.id > after,
    ).order_by(BookingEvent.id).limit(100)
    return [{"id": row.id, "kind": row.kind} for row in db.execute(query)]


@router.get("/{booking_id}/events")
def booking_events(
    booking_id: UUID, db: Database, account: Account, after: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    booking = get_booking(db, booking_id, account)
    return {"items": event_list(db, booking_id, after), "status": current_status(db, booking)}


def read_stream(settings: Config, request: Request, booking_id: UUID, cursor: int) -> dict:
    with AppSession(get_engine(settings)) as db:
        account = signed_in_user(db, settings, request, "public")
        booking = get_booking(db, booking_id, account)
        return {"items": event_list(db, booking_id, cursor), "status": current_status(db, booking)}


@router.get("/{booking_id}/live")
async def booking_stream(
    booking_id: UUID, request: Request, db: Database, settings: Config, account: Account,
    after: Annotated[int, Query(ge=0)] = 0,
) -> StreamingResponse:
    get_booking(db, booking_id, account)
    db.rollback()
    cursor = after
    raw = request.headers.get("last-event-id")
    if raw and raw.isdecimal() and len(raw) < 19:
        cursor = max(cursor, int(raw))

    async def events():
        nonlocal cursor
        until = time.monotonic() + 28
        while time.monotonic() < until and not await request.is_disconnected():
            try:
                payload = await run_in_threadpool(read_stream, settings, request, booking_id, cursor)
            except AppError:
                yield "event: closed\ndata: {}\n\n"
                break
            for event in payload["items"]:
                cursor = event["id"]
                yield f"id: {cursor}\nevent: {event['kind']}\ndata: {{}}\n\n"
            if payload["status"] in END_STATES:
                yield "event: closed\ndata: {}\n\n"
                break
            yield ": heartbeat\n\n"
            await asyncio.sleep(1.5)

    return StreamingResponse(events(), media_type="text/event-stream", headers={
        "Cache-Control": "private, no-store", "X-Accel-Buffering": "no",
    })
