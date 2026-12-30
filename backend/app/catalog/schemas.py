from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, StringConstraints, model_validator

ServiceType = Literal["volunteer", "paid"]
ProfileStatus = Literal["draft", "pending", "changes_requested", "published", "rejected", "paused"]
ReviewAction = Literal["approve", "request_changes", "reject", "pause"]
ChineseName = Annotated[str, StringConstraints(min_length=1, max_length=160)]
EnglishName = Annotated[str, StringConstraints(max_length=160)]
Address = Annotated[str, StringConstraints(max_length=300)]
DisplayName = Annotated[str, StringConstraints(min_length=1, max_length=80)]
Bio = Annotated[str, StringConstraints(max_length=1200)]
Label = Annotated[str, StringConstraints(min_length=1, max_length=60)]
Rate = Annotated[int, Field(strict=True, ge=0, le=100_000_000)]
Revision = Annotated[int, Field(strict=True, ge=1)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class MeetingPoint(Input):
    landmark_zh: ChineseName
    landmark_en: ChineseName
    building: EnglishName = ""
    floor: Annotated[str, StringConstraints(max_length=80)] = ""
    note_zh: Address = ""
    note_en: Address = ""


class HospitalInput(Input):
    name_zh: ChineseName
    name_en: EnglishName = ""
    active: bool = True


class HospitalPatch(Input):
    name_zh: ChineseName | None = None
    name_en: EnglishName | None = None
    active: bool | None = None


class CampusInput(Input):
    hospital_id: UUID
    name_zh: ChineseName
    name_en: EnglishName = ""
    address_zh: Address = ""
    address_en: Address = ""
    active: bool = True
    meeting_point: MeetingPoint | None = None


class CampusPatch(Input):
    hospital_id: UUID | None = None
    name_zh: ChineseName | None = None
    name_en: EnglishName | None = None
    address_zh: Address | None = None
    address_en: Address | None = None
    active: bool | None = None
    meeting_point: MeetingPoint | None = None


class HospitalSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name_zh: str
    name_en: str


class HospitalView(HospitalSummary):
    active: bool
    deleted_at: datetime | None


class CampusSummary(BaseModel):
    id: UUID
    hospital_id: UUID
    name_zh: str
    name_en: str
    address_zh: str
    address_en: str
    active: bool
    booking_enabled: bool


class CampusView(CampusSummary):
    meeting_point: MeetingPoint | None
    deleted_at: datetime | None


class Case(Input):
    title: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    description: Annotated[str, StringConstraints(min_length=1, max_length=600)]


class Availability(Input):
    start_at: AwareDatetime
    end_at: AwareDatetime

    @model_validator(mode="after")
    def order_dates(self):
        self.start_at = self.start_at.astimezone(UTC)
        self.end_at = self.end_at.astimezone(UTC)
        if self.start_at >= self.end_at:
            raise ValueError("Availability must end after it starts.")
        return self


CampusIds = Annotated[list[UUID], Field(max_length=30)]
Skills = Annotated[list[Label], Field(max_length=20)]
Languages = Annotated[list[Label], Field(max_length=10)]
Cases = Annotated[list[Case], Field(max_length=8)]
Slots = Annotated[list[Availability], Field(max_length=100)]


class ProfileContent(Input):
    service_type: ServiceType
    campus_ids: CampusIds = Field(default_factory=list)
    display_name: DisplayName
    bio: Bio = ""
    skills: Skills = Field(default_factory=list)
    languages: Languages = Field(default_factory=list)
    cases: Cases = Field(default_factory=list)
    ai_translation: bool = False
    hourly_rate_cents: Rate = 0
    availability: Slots = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_profile(self):
        if self.service_type == "volunteer" and self.hourly_rate_cents != 0:
            raise ValueError("Volunteer service is free.")
        self.campus_ids = list(dict.fromkeys(self.campus_ids))
        self.availability.sort(key=lambda slot: slot.start_at)
        for previous, current in zip(self.availability, self.availability[1:]):
            if previous.end_at > current.start_at:
                raise ValueError("Availability slots must not overlap.")
        return self


class ProfileInput(ProfileContent):
    expected_revision: Revision | None = None


class ProfileCreate(ProfileContent):
    user_id: UUID | None = None


class ProfilePatch(Input):
    service_type: ServiceType | None = None
    campus_ids: CampusIds | None = None
    display_name: DisplayName | None = None
    bio: Bio | None = None
    skills: Skills | None = None
    languages: Languages | None = None
    cases: Cases | None = None
    ai_translation: bool | None = None
    hourly_rate_cents: Rate | None = None
    availability: Slots | None = None
    user_id: UUID | None = None
    expected_revision: Revision | None = None


class PauseInput(Input):
    expected_revision: Revision


class SubmitInput(Input):
    expected_revision: Revision | None = None
    volunteer_pledge: StrictBool = False


VolunteerCheck = Literal["languages", "campuses", "availability", "boundaries"]


class ReviewInput(Input):
    expected_revision: Revision | None = None
    action: ReviewAction
    reason: Annotated[str, StringConstraints(max_length=500)] = ""
    volunteer_checks: list[VolunteerCheck] = Field(default_factory=list, max_length=4)

    @model_validator(mode="after")
    def require_feedback(self):
        if self.action in {"reject", "request_changes"} and not self.reason:
            raise ValueError("Explain why the submission needs changes or was rejected.")
        if self.volunteer_checks and self.action != "approve":
            raise ValueError("Only approvals can include volunteer checks.")
        return self


class PublicCompanion(ProfileContent):
    id: UUID
    supported_tasks: list[str] = Field(default_factory=list)


class SelfCompanion(PublicCompanion):
    status: ProfileStatus
    has_published_version: bool
    is_public: bool
    review_reason: str | None
    revision: int


class AdminCompanion(SelfCompanion):
    user_id: UUID | None
    managed_by_admin: bool
    deleted_at: datetime | None
    volunteer_pledged: bool | None = None


class Items[T](BaseModel):
    items: list[T]


class Page[T](Items[T]):
    total: int
