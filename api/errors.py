"""Structured error responses for the OpenAgents API.

All API errors follow a consistent schema:
{
    "code": "<ERROR_CODE>",
    "message": "<human-readable message>",
    "details": { ... }  # optional field-level details
}

Error codes:
    VALIDATION_ERROR  - Request validation failed (422)
    NOT_FOUND         - Resource not found (404)
    AUTH_FAILED       - Authentication/authorization failed (401/403)
    RATE_LIMITED      - Rate limit exceeded (429)
    INTERNAL_ERROR    - Unexpected server error (500)
"""

from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel


class ErrorCode(str, Enum):
    """Consistent error codes returned by the API."""

    VALIDATION_ERROR = "VALIDATION_ERROR"
    NOT_FOUND = "NOT_FOUND"
    AUTH_FAILED = "AUTH_FAILED"
    RATE_LIMITED = "RATE_LIMITED"
    INTERNAL_ERROR = "INTERNAL_ERROR"


# Maps error codes to default HTTP status codes
ERROR_STATUS_MAP: Dict[ErrorCode, int] = {
    ErrorCode.VALIDATION_ERROR: 422,
    ErrorCode.NOT_FOUND: 404,
    ErrorCode.AUTH_FAILED: 401,
    ErrorCode.RATE_LIMITED: 429,
    ErrorCode.INTERNAL_ERROR: 500,
}


class ErrorDetail(BaseModel):
    """Field-level validation error detail."""

    field: str
    message: str
    type: Optional[str] = None


class ErrorResponse(BaseModel):
    """Standard error response schema."""

    code: ErrorCode
    message: str
    details: Optional[Dict[str, Any]] = None
    request_id: Optional[str] = None


class APIError(Exception):
    """Base exception for structured API errors.

    Parameters
    ----------
    code : ErrorCode
        The error code.
    message : str
        Human-readable error message.
    status_code : int, optional
        HTTP status code. Defaults to the code's mapped status.
    details : dict, optional
        Additional details (e.g. field-level validation errors).
    """

    def __init__(
        self,
        code: ErrorCode,
        message: str,
        status_code: Optional[int] = None,
        details: Optional[Dict[str, Any]] = None,
    ):
        self.code = code
        self.message = message
        self.status_code = status_code or ERROR_STATUS_MAP.get(code, 500)
        self.details = details
        super().__init__(message)


class ValidationError(APIError):
    """Request validation failed."""

    def __init__(
        self,
        message: str = "Request validation failed",
        details: Optional[Dict[str, Any]] = None,
    ):
        super().__init__(
            code=ErrorCode.VALIDATION_ERROR,
            message=message,
            status_code=422,
            details=details,
        )


class NotFoundError(APIError):
    """Requested resource not found."""

    def __init__(
        self,
        resource: str = "Resource",
        resource_id: Any = None,
    ):
        message = f"{resource} not found"
        if resource_id is not None:
            message = f"{resource} '{resource_id}' not found"
        super().__init__(
            code=ErrorCode.NOT_FOUND,
            message=message,
            status_code=404,
        )


class AuthError(APIError):
    """Authentication or authorization failure."""

    def __init__(
        self,
        message: str = "Authentication failed",
        status_code: int = 401,
        details: Optional[Dict[str, Any]] = None,
    ):
        super().__init__(
            code=ErrorCode.AUTH_FAILED,
            message=message,
            status_code=status_code,
            details=details,
        )


class RateLimitError(APIError):
    """Rate limit exceeded."""

    def __init__(self, retry_after: int):
        super().__init__(
            code=ErrorCode.RATE_LIMITED,
            message="Rate limit exceeded",
            status_code=429,
            details={"retry_after": retry_after},
        )


class InternalError(APIError):
    """Unexpected internal server error."""

    def __init__(
        self,
        message: str = "An unexpected error occurred",
        details: Optional[Dict[str, Any]] = None,
    ):
        super().__init__(
            code=ErrorCode.INTERNAL_ERROR,
            message=message,
            status_code=500,
            details=details,
        )
