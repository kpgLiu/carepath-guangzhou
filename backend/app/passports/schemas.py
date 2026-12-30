import re
import unicodedata
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator


PassportField = Literal["name", "document_type", "last_four"]
PassportPurpose = Literal["registration", "verification"]
PassportState = Literal["idle", "pending", "granted", "denied", "revoked", "expired"]
RequestedFields = Annotated[list[PassportField], Field(min_length=1, max_length=3)]
CONSENT_VERSION = "local-fields-v1"


class PassportInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class StartRequest(PassportInput):
    purpose: PassportPurpose
    fields: RequestedFields


class RequestReference(PassportInput):
    request_id: UUID


class DeniedRequest(RequestReference):
    decision: Literal["deny"]


class ApprovedRequest(RequestReference):
    decision: Literal["grant"]
    password: SecretStr = Field(min_length=1, max_length=128)
    consent: Literal[True]
    consent_version: Literal["local-fields-v1"]
    locale: Literal["zh", "en"]
    fields: RequestedFields
    name: str | None = Field(default=None, min_length=1, max_length=120)
    last_four: str | None = Field(default=None, min_length=4, max_length=4)

    @model_validator(mode="after")
    def check_fields(self):
        if ("name" in self.fields) != (self.name is not None):
            raise ValueError("Provide the name only when sharing that field.")
        if self.name is not None and (
            not any(char.isalpha() for char in self.name)
            or any(unicodedata.category(char)[0] not in "LM" and char not in " .-’'·" for char in self.name)
        ):
            raise ValueError("Enter a name using letters and standard name punctuation.")
        if ("last_four" in self.fields) != (self.last_four is not None):
            raise ValueError("Provide the last four characters only when sharing that field.")
        if self.last_four is not None:
            if not re.fullmatch(r"[A-Za-z0-9]{4}", self.last_four):
                raise ValueError("Enter the last four letters or numbers.")
            self.last_four = self.last_four.upper()
        return self

    def content(self):
        values = {"name": self.name, "last_four": self.last_four, "document_type": "passport"}
        return {field: values[field] for field in self.fields}


class PassportStatus(BaseModel):
    enabled: bool
    state: PassportState = "idle"
    request_id: UUID | None = None
    purpose: PassportPurpose | None = None
    fields: list[PassportField] = Field(default_factory=list)
    expires_at: datetime | None = None
    can_request: bool = False
    can_decide: bool = False
    can_revoke: bool = False


class PassportView(BaseModel):
    fields: dict[PassportField, str]
    watermark: str
    expires_at: datetime
    visible_for_seconds: int
