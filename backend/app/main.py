import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.openapi.docs import get_swagger_ui_html
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from .admin.accounts import router as admin_accounts_router
from .assistance.routes import router as assistance_router
from .auth.routes import admin_router, public_router
from .bookings.routes import router as bookings_router
from .care.playback import VoiceWorker
from .care.preferences import admin_router as care_admin_router
from .care.routes import router as care_router
from .catalog.routes import admin_router as catalog_admin_router
from .catalog.routes import public_router as catalog_public_router
from .config import Settings, get_settings
from .db import get_engine
from .errors import AppError, ErrorResponse, error_response, install_error_handlers
from .passports.maintenance import maintain_passport_fields
from .passports.routes import router as passport_router
from .payments.routes import admin_router as payments_admin_router
from .payments.routes import router as payments_router
from .plans.routes import admin_router as plans_admin_router
from .plans.routes import public_router as plans_public_router

logger = logging.getLogger(__name__)

PUBLIC_PREFIX = "/api/v1"
ADMIN_PREFIX = "/api/admin/v1"
ERROR_RESPONSES = {
    status: {"model": ErrorResponse}
    for status in (400, 401, 403, 404, 409, 422, 429, 500, 503)
}


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"


health_router = APIRouter(tags=["health"])


@health_router.get("/health")
def health() -> HealthResponse:
    return HealthResponse()


@health_router.get("/ready", responses={503: {"model": ErrorResponse}})
def readiness(settings: Annotated[Settings, Depends(get_settings)]) -> HealthResponse:
    try:
        with get_engine(settings).connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError:
        raise AppError(503, "SERVICE_UNAVAILABLE", "The service is not ready.") from None
    return HealthResponse()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings if settings is not None else get_settings()
    expose_docs = settings.environment in {"development", "test"}

    @asynccontextmanager
    async def lifespan(_app):
        _app.state.voice = VoiceWorker()
        task = (asyncio.create_task(maintain_passport_fields(settings))
                if settings.environment == "local_production" else None)
        try:
            yield
        finally:
            await _app.state.voice.close()
            if task:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(
        title="International Medical Care API",
        version="0.1.0",
        openapi_url="/openapi.json" if expose_docs else None,
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )
    app.dependency_overrides[get_settings] = lambda: settings
    install_error_handlers(app)

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        request.state.request_id = str(uuid4())
        try:
            response = await call_next(request)
        except Exception as error:
            logger.error(
                "request_failed request_id=%s error_type=%s",
                request.state.request_id,
                type(error).__name__,
            )
            response = error_response(
                request, AppError(500, "INTERNAL_ERROR", "The request could not be completed.")
            )
        response.headers["X-Request-ID"] = request.state.request_id
        if request.url.path.startswith((f"{PUBLIC_PREFIX}/", f"{ADMIN_PREFIX}/")):
            response.headers.setdefault("Cache-Control", "private, no-store")
        return response

    app.include_router(health_router, include_in_schema=False)
    app.include_router(health_router, prefix=PUBLIC_PREFIX)
    app.include_router(health_router, prefix=ADMIN_PREFIX)
    app.include_router(public_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(care_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(bookings_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(assistance_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(passport_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(payments_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(plans_public_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(admin_router, prefix=ADMIN_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(care_admin_router, prefix=ADMIN_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(catalog_public_router, prefix=PUBLIC_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(catalog_admin_router, prefix=ADMIN_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(admin_accounts_router, prefix=ADMIN_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(plans_admin_router, prefix=ADMIN_PREFIX, responses=ERROR_RESPONSES)
    app.include_router(payments_admin_router, prefix=ADMIN_PREFIX, responses=ERROR_RESPONSES)

    if expose_docs:
        def schema_for(prefix: str, title: str) -> dict:
            schema = app.openapi()
            return {
                **schema,
                "info": {**schema["info"], "title": title},
                "paths": {path: item for path, item in schema["paths"].items()
                          if path.startswith(f"{prefix}/")},
            }

        @app.get(f"{PUBLIC_PREFIX}/openapi.json", include_in_schema=False)
        def public_openapi() -> dict:
            return schema_for(PUBLIC_PREFIX, "International Medical Care Public API")

        @app.get(f"{ADMIN_PREFIX}/openapi.json", include_in_schema=False)
        def admin_openapi() -> dict:
            return schema_for(ADMIN_PREFIX, "International Medical Care Administration API")

        @app.get("/docs", include_in_schema=False)
        def public_docs():
            return get_swagger_ui_html(
                openapi_url=f"{PUBLIC_PREFIX}/openapi.json", title="Public API"
            )

        @app.get("/admin/docs", include_in_schema=False)
        def admin_docs():
            return get_swagger_ui_html(
                openapi_url=f"{ADMIN_PREFIX}/openapi.json", title="Administration API"
            )

    return app


app = create_app()
