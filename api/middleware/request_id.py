"""Middleware that attaches a unique request ID to every request."""

import logging
import traceback
import uuid
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

REQUEST_ID_HEADER = "X-Request-ID"
logger = logging.getLogger("openagents.api")


class RequestIDMiddleware(BaseHTTPMiddleware):
    """Ensures every request has a unique request ID.

    The ID is read from the incoming ``X-Request-ID`` header when present,
    otherwise a new UUID4 is generated.  It is stored on ``request.state``
    and echoed back on the response.
    """

    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get(REQUEST_ID_HEADER) or str(uuid.uuid4())
        request.state.request_id = request_id

        try:
            response = await call_next(request)
        except Exception as exc:
            # BaseHTTPMiddleware re-raises endpoint exceptions from call_next.
            # Catch them here and return a structured error response so that
            # the registered exception handlers can still format the body.
            logger.error("Unhandled exception in middleware: %s\n%s", exc, traceback.format_exc())
            body = {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected error occurred",
                "request_id": request_id,
            }
            return JSONResponse(status_code=500, content=body)

        response.headers[REQUEST_ID_HEADER] = request_id
        return response
