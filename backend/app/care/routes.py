from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app.auth.routes import Config, Database, require_origin, spend_limit
from app.errors import AppError

from . import playback
from .preferences import Preferences, Provider, effective_preferences
from .communication import Language, department_for, eligible, protect, valid_translation, verified_candidate
from .guidance import Outcome, Plan, Step, plan_turn
from .local_translation import local_line
from .provider import choose_help, cross_check, extract, translate_line
from .terms import Match, Purpose, match
from .speech import read_clip, transcribe_clip

router = APIRouter(prefix="/care", tags=["Bilingual visit support"])


class Sentence(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=240)
    provider: Provider
    consent: StrictBool


class Consultation(Sentence):
    purpose: Purpose


class GuideRequest(Sentence):
    step: Step


class GuideResult(BaseModel):
    kind: Outcome
    source: Literal["local", "ai"] = "local"
    phrases: tuple[str, ...] = ()
    department: str | None = None


class TranslationRequest(Sentence):
    source: Language


class Translation(BaseModel):
    kind: Literal["translated", "blocked", "private", "emergency", "review", "unavailable"]
    translation: str | None = None
    source: Literal["local", "ai"] = "local"


class Result(BaseModel):
    kind: Literal["emergency", "private", "blocked", "uncertain", "phrases", "department"]
    department: str | None = None
    phrases: tuple[str, ...] = ()
    source: Literal["local", "ai"] = "local"


@router.get("/capabilities")
def capabilities(db: Database, settings: Config) -> dict[str, str]:
    provider = effective_preferences(db, settings).provider
    result = {"provider": provider}
    if provider == "deepseek" and settings.care_deepseek_asr_enabled:
        result["asr"] = "deepseek"
    if playback.available(settings):
        result["tts"] = "kokoro"
    return result


def care_origin(request: Request, settings: Config) -> None:
    # Preview serves this same build on loopback. No session cookies or privileged APIs here.
    if settings.environment != "local_production" or request.headers.get("origin") != "http://localhost:4173":
        require_origin(request, settings, "public")


def authorize(data: Sentence, request: Request, settings: Config) -> None:
    care_origin(request, settings)
    if not data.consent:
        raise AppError(400, "consent_required", "Confirm this request first.")


def selected(data: Sentence, request: Request, settings: Config, db: Database) -> Preferences | None:
    if data.provider == "local":
        return None
    pref = effective_preferences(db, settings)
    if pref.provider != data.provider:
        return None  # consent for A cannot authorize B after a settings change
    # The second bucket caps total external requests, with no persistent symptom/user identifier.
    spend_limit(db, settings, request, "care_review", "all", limits=(20, 300))
    return pref


def prepare(data: Consultation, request: Request, settings: Config, db: Database) -> tuple[Match, Preferences | None]:
    authorize(data, request, settings)
    found = match(data.text, data.purpose)
    return found, selected(data, request, settings, db) if found.labels else None


@router.post("/consult")
async def consult(
    prepared: Annotated[tuple[Match, Preferences | None], Depends(prepare)], settings: Config,
) -> Result:
    found, pref = prepared
    source = "local"
    if pref and (key := settings.care_key(pref.provider)):
        agrees = await cross_check(pref, key, found)
        if agrees is False:
            return Result(kind="uncertain", source="ai")
        if agrees:
            source = "ai"
    return Result(kind=found.kind, department=found.department, phrases=found.labels, source=source)


def prepare_interpretation(data: Sentence, request: Request, settings: Config, db: Database):
    authorize(data, request, settings)
    terms = match(data.text, "phrases")
    if terms.kind in {"private", "blocked", "emergency"}:
        return data, terms, None
    if issue := protect(data.text):
        return data, Match("uncertain" if issue == "review" else issue), None
    pref = selected(data, request, settings, db) if eligible(data.text, terms) else None
    return data, terms, pref


@router.post("/interpret")
async def interpret(
    prepared: Annotated[tuple[Sentence, Match, Preferences | None], Depends(prepare_interpretation)], settings: Config,
) -> Result:
    """Explicit sentence consent is distinct from the legacy terms-only check."""
    data, terms, pref = prepared
    return await identify(data, terms, pref, settings)


async def identify(data: Sentence, terms: Match, pref: Preferences | None, settings: Config) -> Result:
    source = "local"
    if pref and (key := settings.care_key(pref.provider)):
        labels = await extract(pref, key, data.text)
        if labels is not None:
            source = "ai"
            terms = verified_candidate(data.text, terms, labels)
    department = department_for(terms)
    return Result(kind="department" if department else terms.kind, phrases=terms.labels,
                  department=department, source=source)


def prepare_guide(data: GuideRequest, request: Request, settings: Config, db: Database):
    authorize(data, request, settings)
    plan = plan_turn(data.text, data.step)
    pref = selected(data, request, settings, db) if plan.need or plan.symptoms else None
    return data, plan, pref


@router.post("/guide")
async def guide(
    prepared: Annotated[tuple[GuideRequest, Plan, Preferences | None], Depends(prepare_guide)], settings: Config,
) -> GuideResult:
    """Help with one current turn without accepting earlier messages or any model prose."""
    data, plan, pref = prepared
    if plan.symptoms is not None:
        result = await identify(data, plan.symptoms, pref, settings)
        if len(result.phrases) != 1:
            return GuideResult(kind="review", source=result.source)
        return GuideResult(kind="symptom", source=result.source,
                           phrases=result.phrases, department=result.department)
    if plan.need and pref and (key := settings.care_key(pref.provider)):
        choice = await choose_help(pref, key, data.text, data.step)
        if choice is not None:
            return GuideResult(kind=choice if choice == plan.need else "clarify", source="ai")
    return GuideResult(kind=plan.kind)


def prepare_translation(data: TranslationRequest, request: Request, settings: Config, db: Database):
    authorize(data, request, settings)
    if issue := protect(data.text):
        return data, Translation(kind=issue), None
    if line := local_line(data.text, data.source):
        return data, Translation(kind="translated", translation=line), None
    return data, None, selected(data, request, settings, db)


@router.post("/translate")
async def translate(
    prepared: Annotated[tuple[TranslationRequest, Translation | None, Preferences | None], Depends(prepare_translation)],
    settings: Config,
) -> Translation:
    data, result, pref = prepared
    if result:
        return result
    if pref and (key := settings.care_key(pref.provider)):
        line = await translate_line(pref, key, data.text, data.source)
        if line is not None:
            if not valid_translation(data.text, line, data.source):
                return Translation(kind="review", source="ai")
            return Translation(kind="translated", translation=line, source="ai")
    return Translation(kind="unavailable")


class Transcript(BaseModel):
    kind: Literal["draft", "emergency", "private", "review", "blocked", "unavailable"]
    text: str | None = None


async def audio_input(request: Request, settings: Config) -> bytes:
    care_origin(request, settings)
    if not settings.care_deepseek_asr_enabled:
        raise AppError(403, "speech_disabled", "Speech recognition is disabled.")
    if request.headers.getlist("x-care-audio-consent") != ["deepseek"]:
        raise AppError(400, "consent_required", "Confirm sending this recording to DeepSeek.")
    return await read_clip(request)


def prepare_audio(request: Request, settings: Config, db: Database,
                  clip: Annotated[bytes, Depends(audio_input)]) -> tuple[bytes, int]:
    # Re-read after upload, before spending a request. Never transfer consent on provider change.
    pref = effective_preferences(db, settings)
    if pref.provider != "deepseek":
        raise AppError(409, "speech_unavailable", "Speech settings changed. Refresh before trying again.")
    spend_limit(db, settings, request, "care_audio", "all", limits=(10, 120))
    return clip, pref.timeout_seconds


@router.post("/transcribe", openapi_extra={
    "requestBody": {"required": True, "content": {"audio/wav": {"schema": {"type": "string", "format": "binary"}}}},
    "parameters": [{"in": "header", "name": "X-Care-Audio-Consent", "required": True,
                    "schema": {"type": "string", "enum": ["deepseek"]}}],
})
async def transcribe(prepared: Annotated[tuple[bytes, int], Depends(prepare_audio)], settings: Config) -> Transcript:
    # A transcript is an editable draft, not permission to translate or look up a department.
    clip, timeout = prepared
    key = settings.care_key("deepseek")
    if key and (text := await transcribe_clip(clip, key, timeout)):
        if issue := protect(text):
            return Transcript(kind=issue)
        return Transcript(kind="draft", text=text)
    return Transcript(kind="unavailable")


class PlaybackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=240)
    language: Language
    consent: StrictBool


def prepare_playback(data: PlaybackRequest, request: Request, settings: Config, db: Database) -> PlaybackRequest:
    care_origin(request, settings)
    if not data.consent:
        raise AppError(400, "consent_required", "Choose site playback for this line.")
    if not playback.available(settings):
        raise AppError(503, "voice_disabled", "Use on-device playback.")
    if not playback.playable(data.text, data.language):
        raise AppError(422, "unsupported_line", "Use on-device playback.")
    spend_limit(db, settings, request, "care_voice", "all", limits=(60, 450))
    return data


@router.post("/speak", response_class=Response, responses={200: {"content": {"audio/wav": {}}}})
async def speak(data: Annotated[PlaybackRequest, Depends(prepare_playback)], request: Request, settings: Config):
    audio = await request.app.state.voice.synthesize(data.text, data.language, settings)
    if not audio:
        raise AppError(503, "voice_unavailable", "Use on-device playback.")
    return Response(content=audio, media_type="audio/wav")
