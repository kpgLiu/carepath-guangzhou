"""Runtime settings for adult outpatient communication. No credential fields."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.routes import Config, Database, admin_identity, require_origin
from app.auth.security import record_audit
from app.care.models import CarePreference
from app.config import Settings
from app.errors import AppError

admin_router = APIRouter(prefix="/care/preferences", tags=["Consultation settings"])
Admin = Annotated[User, Depends(admin_identity)]
Provider = Literal["local", "deepseek", "openai"]
MODELS: dict[Provider, tuple[str, ...]] = {
    "local": ("local",),
    "deepseek": ("deepseek-flash", "deepseek-v4-pro"),
    "openai": ("gpt-5.4-mini", "gpt-5.4-nano"),
}


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    provider: Provider
    model: str = Field(min_length=1, max_length=32)
    timeout_seconds: int = Field(ge=2, le=15)

    @model_validator(mode="after")
    def check_model(self):
        if self.model not in MODELS[self.provider]:
            raise ValueError("Choose a supported model for the selected provider.")
        return self


class ResetPreferences(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_revision: int = Field(ge=0)


class UpdatePreferences(Preferences, ResetPreferences):
    pass


class ProviderOption(BaseModel):
    models: tuple[str, ...]
    allowed: bool
    key_configured: bool


class PreferencesView(BaseModel):
    selected: Preferences
    effective: Preferences
    defaults: Preferences
    overridden: bool
    revision: int
    providers: dict[Provider, ProviderOption]


def _allowed(settings: Settings, provider: Provider) -> bool:
    return provider != "openai" or settings.care_openai_enabled


def _local(seconds: int) -> Preferences:
    return Preferences(provider="local", model="local", timeout_seconds=seconds)


def _selection(row: CarePreference | None, settings: Settings) -> Preferences:
    if row is not None and row.provider is not None:
        provider, model, timeout = row.provider, row.model, row.timeout_seconds
    else:
        provider = settings.care_provider
        model = settings.care_model or MODELS[provider][0]
        timeout = settings.care_timeout_seconds
    # A retired or misconfigured model must never reach the network or the browser.
    if model not in MODELS.get(provider, ()) or timeout is None:
        return _local(settings.care_timeout_seconds)
    return Preferences(provider=provider, model=model, timeout_seconds=timeout)


def _effective(selected: Preferences, settings: Settings) -> Preferences:
    if selected.provider == "local":
        return selected
    if not _allowed(settings, selected.provider) or not settings.care_key(selected.provider):
        return _local(selected.timeout_seconds)
    return selected


def effective_preferences(db: Session, settings: Settings) -> Preferences:
    row = db.get(CarePreference, 1)
    if row is None:
        return _local(settings.care_timeout_seconds)
    return _effective(_selection(row, settings), settings)


def _view(row: CarePreference, settings: Settings) -> PreferencesView:
    selected = _selection(row, settings)
    return PreferencesView(
        selected=selected, effective=_effective(selected, settings),
        defaults=_selection(None, settings), overridden=row.provider is not None, revision=row.revision,
        providers={
            name: ProviderOption(models=models, allowed=_allowed(settings, name),
                                 key_configured=bool(settings.care_key(name)))
            for name, models in MODELS.items()
        },
    )


def _read(db: Session, *, lock: bool = False) -> CarePreference:
    row = db.get(CarePreference, 1, with_for_update=lock)
    if row is None:
        raise AppError(503, "preferences_unavailable", "Consultation settings are unavailable.")
    return row


@admin_router.get("")
def read_preferences(request: Request, db: Database, settings: Config, actor: Admin) -> PreferencesView:
    if "origin" in request.headers:
        require_origin(request, settings, "admin")
    return _view(_read(db), settings)


def _write(data: ResetPreferences, request: Request, db: Session, settings: Settings, actor: User) -> PreferencesView:
    require_origin(request, settings, "admin")
    row = _read(db, lock=True)
    if row.revision != data.expected_revision:
        raise AppError(409, "revision_conflict", "Consultation settings changed. Refresh before saving.")
    if isinstance(data, UpdatePreferences):
        if not _allowed(settings, data.provider):
            raise AppError(403, "provider_disabled", "This deployment has not enabled the provider.")
        row.provider, row.model, row.timeout_seconds = data.provider, data.model, data.timeout_seconds
        action = "care.preferences.update"
    else:
        row.provider = row.model = row.timeout_seconds = None
        action = "care.preferences.reset"
    row.revision += 1
    result = _view(row, settings)
    choice = result.selected
    record_audit(db, action, actor_id=actor.id, resource_type="care_preferences",
                 reason=f"{choice.provider}/{choice.model}/{choice.timeout_seconds}s/v{row.revision}")
    db.commit()
    return result


@admin_router.put("")
def update_preferences(data: UpdatePreferences, request: Request, db: Database,
                       settings: Config, actor: Admin) -> PreferencesView:
    return _write(data, request, db, settings, actor)


@admin_router.post("/reset")
def reset_preferences(data: ResetPreferences, request: Request, db: Database,
                      settings: Config, actor: Admin) -> PreferencesView:
    return _write(data, request, db, settings, actor)
