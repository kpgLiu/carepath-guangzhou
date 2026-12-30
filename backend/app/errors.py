from collections.abc import Mapping
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException


class ErrorDetail(BaseModel):
    code: str
    message: str
    retryable: bool
    request_id: str
    details: Any | None = None


class ErrorResponse(BaseModel):
    error: ErrorDetail


class AppError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        details: Any | None = None,
        retryable: bool | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        self.retryable = status_code in {429, 502, 503, 504} if retryable is None else retryable
        self.headers = headers


def error_response(request: Request, error: AppError) -> JSONResponse:
    body = ErrorResponse(
        error=ErrorDetail(
            code=error.code,
            message=error.message,
            retryable=error.retryable,
            request_id=request.state.request_id,
            details=error.details,
        )
    )
    return JSONResponse(
        status_code=error.status_code,
        content=body.model_dump(mode="json", exclude_none=True),
        headers=error.headers,
    )


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, error: AppError) -> JSONResponse:
        return error_response(request, error)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, error: RequestValidationError
    ) -> JSONResponse:
        # Pydantic's input, messages and context can contain personal data.
        issues = [
            {"location": list(issue["loc"]), "type": issue["type"]}
            for issue in error.errors()
        ]
        return error_response(
            request,
            AppError(422, "VALIDATION_ERROR", "Check the fields and try again.", details=issues),
        )

    @app.exception_handler(HTTPException)
    async def handle_http_error(request: Request, error: HTTPException) -> JSONResponse:
        code, message = {
            401: ("UNAUTHENTICATED", "Sign in to continue."),
            403: ("FORBIDDEN", "You do not have access to this operation."),
            404: ("NOT_FOUND", "The requested resource was not found."),
            405: ("METHOD_NOT_ALLOWED", "This method is not allowed."),
        }.get(error.status_code, ("HTTP_ERROR", "The request could not be completed."))
        return error_response(
            request, AppError(error.status_code, code, message, headers=error.headers)
        )
