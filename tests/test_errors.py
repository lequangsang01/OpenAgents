"""Tests for the api.errors module."""

import pytest
from api.errors import (
    ErrorCode,
    ErrorResponse,
    ErrorDetail,
    APIError,
    ValidationError,
    NotFoundError,
    AuthError,
    RateLimitError,
    InternalError,
    ERROR_STATUS_MAP,
)


class TestErrorCode:
    def test_all_codes_present(self):
        codes = {c.value for c in ErrorCode}
        assert codes == {"VALIDATION_ERROR", "NOT_FOUND", "AUTH_FAILED", "RATE_LIMITED", "INTERNAL_ERROR"}

    def test_status_map_covers_all_codes(self):
        for code in ErrorCode:
            assert code in ERROR_STATUS_MAP


class TestErrorResponse:
    def test_basic_schema(self):
        resp = ErrorResponse(code=ErrorCode.NOT_FOUND, message="Not found")
        d = resp.model_dump(exclude_none=True)
        assert d["code"] == "NOT_FOUND"
        assert d["message"] == "Not found"
        assert "details" not in d
        assert "request_id" not in d

    def test_with_details(self):
        resp = ErrorResponse(
            code=ErrorCode.VALIDATION_ERROR,
            message="Bad",
            details={"fields": [{"field": "name"}]},
        )
        d = resp.model_dump(exclude_none=True)
        assert d["details"]["fields"][0]["field"] == "name"

    def test_with_request_id(self):
        resp = ErrorResponse(code=ErrorCode.INTERNAL_ERROR, message="Oops", request_id="abc-123")
        assert resp.model_dump()["request_id"] == "abc-123"


class TestAPIError:
    def test_default_status(self):
        err = APIError(code=ErrorCode.NOT_FOUND, message="x")
        assert err.status_code == 404

    def test_custom_status(self):
        err = APIError(code=ErrorCode.NOT_FOUND, message="x", status_code=410)
        assert err.status_code == 410

    def test_details(self):
        err = APIError(code=ErrorCode.INTERNAL_ERROR, message="x", details={"a": 1})
        assert err.details == {"a": 1}


class TestConcreteErrors:
    def test_validation_error(self):
        err = ValidationError()
        assert err.code == ErrorCode.VALIDATION_ERROR
        assert err.status_code == 422

    def test_validation_error_with_details(self):
        err = ValidationError(message="bad field", details={"fields": []})
        assert err.message == "bad field"

    def test_not_found_error(self):
        err = NotFoundError("Agent", 42)
        assert err.code == ErrorCode.NOT_FOUND
        assert "Agent" in err.message
        assert "42" in err.message
        assert err.status_code == 404

    def test_not_found_error_no_id(self):
        err = NotFoundError("Task")
        assert err.message == "Task not found"

    def test_auth_error(self):
        err = AuthError("Token expired")
        assert err.code == ErrorCode.AUTH_FAILED
        assert err.status_code == 401

    def test_auth_error_403(self):
        err = AuthError("Forbidden", status_code=403)
        assert err.status_code == 403

    def test_rate_limit_error(self):
        err = RateLimitError(retry_after=30)
        assert err.code == ErrorCode.RATE_LIMITED
        assert err.status_code == 429
        assert err.details == {"retry_after": 30}

    def test_internal_error(self):
        err = InternalError()
        assert err.code == ErrorCode.INTERNAL_ERROR
        assert err.status_code == 500
