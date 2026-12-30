from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, model_validator

Language = Literal["en", "zh", "yue", "ja", "ko", "ar", "ru", "fr", "es", "de", "pt"]
Task = Literal["check_in", "examination", "reports", "pharmacy", "follow_up"]


class Register(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_key: UUID
    campus_id: UUID
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    language: Language
    support: list[Task] = Field(min_length=1, max_length=5)
    consent: StrictBool

    @model_validator(mode="after")
    def check_terms(self):
        if not self.consent or len(set(self.support)) != len(self.support):
            raise ValueError("Select distinct tasks and confirm the terms.")
        return self


class Need(BaseModel):
    id: UUID
    campus_id: UUID
    campus_name: str
    language: Language
    support: list[Task]
    starts_at: datetime
    ends_at: datetime
    created_at: datetime
    status: Literal["open", "withdrawn", "matched", "expired", "unavailable"]
    booking_id: UUID | None
    booking_status: str | None
    responded_at: datetime | None


class Alert(BaseModel):
    id: str
    kind: Literal[
        "match", "available", "expired", "unavailable", "requested", "confirmed", "declined", "cancelled",
        "offered", "updated", "completed", "no_show", "approved", "changes_requested", "rejected", "paused",
    ]
    created_at: datetime
    read: bool = False
    booking_id: UUID | None = None
    request_id: UUID | None = None


class ReadAlerts(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(min_length=1, max_length=100)


class Unread(BaseModel):
    unread: int


class Board(Unread):
    mine: list[Need]
    matches: list[Need]
    eligible: bool
    alerts: list[Alert]
