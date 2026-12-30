from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Scope = Literal["global", "hospital", "campus"]
StepStatus = Literal["pending", "done", "skipped"]
Label = Annotated[str, StringConstraints(min_length=1, max_length=160)]
Note = Annotated[str, StringConstraints(max_length=500)]
Revision = Annotated[int, Field(strict=True, ge=1)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class TemplateSource(Input):
    scope: Scope
    scope_id: UUID | None = None

    @model_validator(mode="after")
    def validate_scope(self):
        if (self.scope == "global") != (self.scope_id is None):
            raise ValueError("Only hospital and campus templates require a scope ID.")
        return self


class TemplateStep(Input):
    model_config = ConfigDict(from_attributes=True)

    id: UUID = Field(default_factory=uuid4)
    title_zh: Label
    title_en: Label
    note_zh: Note = ""
    note_en: Note = ""


class FlowStep(TemplateStep):
    status: StepStatus = "pending"


TemplateSteps = Annotated[list[TemplateStep], Field(max_length=40)]
FlowSteps = Annotated[list[FlowStep], Field(max_length=40)]


def require_unique_steps(steps: list[TemplateStep]) -> None:
    if len({step.id for step in steps}) != len(steps):
        raise ValueError("A step ID can occur only once in the list.")


class TemplateCreate(TemplateSource):
    title_zh: Label
    title_en: Label
    steps: TemplateSteps | None = None

    @model_validator(mode="after")
    def validate_steps(self):
        if self.steps is not None:
            require_unique_steps(self.steps)
        return self


class RevisionInput(Input):
    expected_revision: Revision


class TemplateUpdate(RevisionInput):
    title_zh: Label
    title_en: Label
    steps: TemplateSteps

    @model_validator(mode="after")
    def validate_steps(self):
        require_unique_steps(self.steps)
        return self


class RestoreInput(Input):
    reason: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.-]{1,64}$")] = "admin_restore"


class TemplateView(TemplateSource):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title_zh: str
    title_en: str
    steps: list[TemplateStep]
    revision: int
    published_revision: int | None
    deleted_at: datetime | None


class TemplatePage(BaseModel):
    items: list[TemplateView]
    total: int


class TemplatePreview(BaseModel):
    source: TemplateSource
    template: TemplateView


class FlowUpdate(RevisionInput):
    steps: FlowSteps

    @model_validator(mode="after")
    def validate_steps(self):
        require_unique_steps(self.steps)
        return self


class FlowView(BaseModel):
    booking_id: UUID
    template_id: UUID | None
    template_revision: int | None
    source: TemplateSource | None
    revision: int
    steps: list[FlowStep]
    updated_at: datetime
    can_edit: bool
