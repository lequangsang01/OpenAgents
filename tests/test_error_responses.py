"""Tests for structured error responses (Issue #202)."""

import pytest
from fastapi.testclient import TestClient
from unittest.mock import patch, MagicMock
from api.main import app
from api.errors import ErrorCode


@pytest.fixture
def client():
    return TestClient(app)


class TestRequestID:
    """Request ID is present in all error responses."""

    def test_generated_request_id_in_error(self, client):
        """404 error includes a request_id."""
        resp = client.get("/agents/nonexistent-agent-id")
        body = resp.json()
        assert resp.status_code == 404
        assert body["code"] == ErrorCode.NOT_FOUND.value
        assert "request_id" in body
        assert isinstance(body["request_id"], str)
        assert len(body["request_id"]) > 0

    def test_echoed_request_id_in_error(self, client):
        """Client-supplied X-Request-ID is echoed back."""
        resp = client.get(
            "/agents/nonexistent-agent-id",
            headers={"X-Request-ID": "my-custom-id-123"},
        )
        body = resp.json()
        assert body["request_id"] == "my-custom-id-123"
        assert resp.headers.get("X-Request-ID") == "my-custom-id-123"

    def test_request_id_in_success(self, client):
        """X-Request-ID is also returned on success responses."""
        resp = client.get("/health", headers={"X-Request-ID": "health-check-id"})
        assert resp.headers.get("X-Request-ID") == "health-check-id"


class TestNotFoundError:
    """NOT_FOUND errors follow the schema."""

    def test_agent_not_found(self, client):
        resp = client.get("/agents/nonexistent-agent-id")
        body = resp.json()
        assert resp.status_code == 404
        assert body["code"] == "NOT_FOUND"
        assert "message" in body
        assert "request_id" in body

    def test_task_not_found(self, client):
        resp = client.get("/tasks/99999")
        body = resp.json()
        assert resp.status_code == 404
        assert body["code"] == "NOT_FOUND"
        assert "not found" in body["message"].lower() or "Task" in body["message"]


class TestValidationError:
    """VALIDATION_ERROR includes field-level details."""

    def test_validation_error_schema(self, client):
        """Sending invalid query params returns structured validation error."""
        resp = client.get("/tasks?limit=notanumber")
        body = resp.json()
        assert resp.status_code == 422
        assert body["code"] == "VALIDATION_ERROR"
        assert body["message"] == "Request validation failed"
        assert "details" in body
        assert "fields" in body["details"]
        for field_err in body["details"]["fields"]:
            assert "field" in field_err
            assert "message" in field_err
            assert "type" in field_err

    def test_validation_error_on_invalid_path_param(self, client):
        """Sending a string where int is expected."""
        resp = client.get("/tasks/not-a-number")
        body = resp.json()
        assert resp.status_code == 422
        assert body["code"] == "VALIDATION_ERROR"
        assert "request_id" in body

    def test_validation_error_multiple_fields(self, client):
        """Multiple validation errors are returned with details for each."""
        # tasks endpoint expects both limit and offset as int
        resp = client.get("/tasks?limit=abc&offset=xyz")
        body = resp.json()
        assert resp.status_code == 422
        assert body["code"] == "VALIDATION_ERROR"
        fields = body["details"]["fields"]
        assert len(fields) >= 2


class TestAuthFailedError:
    """AUTH_FAILED errors via direct APIError raise."""

    def test_auth_error_on_missing_auth(self, client):
        """An endpoint that requires auth returns AUTH_FAILED."""
        # The main app's inline routes don't require auth, so we test
        # by calling the routes that do exist in the routes/ subpackage.
        # These are mounted under /agents, /tasks, /payments with auth.
        # Since the routes aren't included in the test app, we test the
        # middleware error handler by hitting a path that triggers auth failure.
        #
        # Instead, test that our AuthError is handled correctly by hitting
        # the custom error endpoint pattern.
        from api.errors import AuthError
        from fastapi import APIRouter

        # Create a temp router with an auth-protected endpoint
        test_router = APIRouter()

        @test_router.get("/test-auth-error")
        async def auth_endpoint():
            raise AuthError("Token has expired")

        app.include_router(test_router)
        try:
            resp = client.get("/test-auth-error")
            body = resp.json()
            assert resp.status_code == 401
            assert body["code"] == "AUTH_FAILED"
            assert body["message"] == "Token has expired"
            assert "request_id" in body
        finally:
            # Remove the router
            app.routes[:] = [r for r in app.routes if not hasattr(r, 'path') or r.path != "/test-auth-error"]

    def test_auth_error_403(self, client):
        """Auth error with 403 status."""
        from api.errors import AuthError
        from fastapi import APIRouter

        test_router = APIRouter()

        @test_router.get("/test-forbidden")
        async def forbidden_endpoint():
            raise AuthError("Not the owner of this agent", status_code=403)

        app.include_router(test_router)
        try:
            resp = client.get("/test-forbidden")
            body = resp.json()
            assert resp.status_code == 403
            assert body["code"] == "AUTH_FAILED"
            assert "request_id" in body
        finally:
            app.routes[:] = [r for r in app.routes if not hasattr(r, 'path') or r.path != "/test-forbidden"]


class TestRateLimitedError:
    """RATE_LIMITED errors include retry_after."""

    def test_rate_limit_response_format(self, client):
        """The ratelimit middleware returns structured error."""
        from api.middleware.ratelimit import _request_counts

        # Reset rate limiter state
        _request_counts.clear()

        # The test client uses "testclient" as the resolved host.
        # Exhaust the rate limit.
        _request_counts["testclient"] = (100, 9999999999.0)

        resp = client.get("/agents/")
        body = resp.json()
        assert resp.status_code == 429
        assert body["code"] == "RATE_LIMITED"
        assert body["message"] == "Rate limit exceeded"
        assert "details" in body
        assert "retry_after" in body["details"]
        assert "request_id" in body
        assert resp.headers.get("Retry-After")

        # Cleanup
        _request_counts.clear()


class TestInternalServerError:
    """INTERNAL_ERROR for unhandled exceptions."""

    def test_unhandled_exception_returns_structured_error(self, client):
        """An endpoint that raises unexpectedly returns INTERNAL_ERROR."""
        from fastapi import APIRouter

        test_router = APIRouter()

        @test_router.get("/test-broken")
        async def broken_endpoint():
            raise RuntimeError("boom")

        app.include_router(test_router)
        try:
            resp = client.get("/test-broken")
            body = resp.json()
            assert resp.status_code == 500
            assert body["code"] == "INTERNAL_ERROR"
            assert body["message"] == "An unexpected error occurred"
            assert "request_id" in body
        finally:
            app.routes[:] = [r for r in app.routes if not hasattr(r, 'path') or r.path != "/test-broken"]


class TestErrorResponseConsistency:
    """All error responses follow the {code, message, details?, request_id} schema."""

    def test_404_has_all_fields(self, client):
        resp = client.get("/agents/does-not-exist")
        body = resp.json()
        assert set(body.keys()) >= {"code", "message", "request_id"}

    def test_422_has_all_fields(self, client):
        resp = client.get("/tasks/not-a-number")
        body = resp.json()
        assert set(body.keys()) >= {"code", "message", "request_id"}

    def test_error_code_is_string(self, client):
        resp = client.get("/agents/nope")
        body = resp.json()
        assert isinstance(body["code"], str)

    def test_message_is_string(self, client):
        resp = client.get("/agents/nope")
        body = resp.json()
        assert isinstance(body["message"], str)

    def test_no_extra_top_level_keys(self, client):
        """Error body doesn't contain unexpected keys like 'detail'."""
        resp = client.get("/agents/nope")
        body = resp.json()
        allowed = {"code", "message", "details", "request_id"}
        assert set(body.keys()).issubset(allowed)

    def test_error_schema_on_bad_method(self, client):
        """Method not allowed returns structured error."""
        resp = client.delete("/health")
        body = resp.json()
        assert resp.status_code == 405
        assert body["code"] == "INTERNAL_ERROR"  # 405 not in explicit mapping
        assert "request_id" in body
