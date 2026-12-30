from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, StrictBool, model_validator


class BookingRequest(BaseModel):
    companion_id: UUID
    campus_id: UUID
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    request_key: UUID
    volunteer_only: StrictBool = False
    support: list[Literal["check_in", "navigation", "examination", "reports", "pharmacy", "follow_up"]] = Field(
        default_factory=list, max_length=6
    )

    @model_validator(mode="after")
    def validate_duration(self):
        if not 0 < (self.ends_at - self.starts_at).total_seconds() <= 8 * 60 * 60:
            raise ValueError("A reservation must last between one moment and eight hours.")
        return self


class BookingAction(BaseModel):
    action: Literal[
        "accept", "decline", "offer", "accept_offer", "withdraw_offer",
        "cancel", "check_in", "finish", "no_show", "report",
    ]
    expected_revision: int = Field(ge=1)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    meeting_point: str | None = Field(default=None, min_length=1, max_length=500)
    reason: Literal["schedule", "location", "availability", "safety", "other"] = "other"


class OfferView(BaseModel):
    starts_at: datetime
    ends_at: datetime
    meeting_point: str | None
    proposed_by_you: bool


class BookingView(BaseModel):
    id: UUID
    campus_id: UUID
    campus_name: str
    campus_address: str
    companion_id: UUID
    companion_name: str
    role: Literal["patient", "companion"]
    service_type: str
    support: list[str]
    status: str
    starts_at: datetime
    ends_at: datetime
    expires_at: datetime
    deadline: datetime
    meeting_point: str | None
    chat_available: bool
    your_check_in: bool
    other_check_in: bool
    sharing_contact: bool
    other_sharing_contact: bool
    offer: OfferView | None
    revision: int
    terminal_reason: str | None
    patient_rating: int | None


class Feedback(BaseModel, extra="forbid"):
    rating: int = Field(strict=True, ge=1, le=5)


class BookingPage(BaseModel):
    items: list[BookingView]
    total: int


class ContactSetting(BaseModel):
    share: bool


class ContactView(BaseModel):
    email: str | None
    sharing_contact: bool


class ChatSend(BaseModel):
    client_id: UUID
    body: str = Field(min_length=1, max_length=1500)


class ChatReadRequest(BaseModel):
    through: int = Field(ge=0)


class ChatItem(BaseModel):
    id: int
    own: bool
    body: str
    created_at: datetime


class ChatPage(BaseModel):
    items: list[ChatItem]
    more: bool
    unread: int
