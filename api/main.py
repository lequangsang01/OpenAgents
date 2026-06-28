"""OpenAgents API — FastAPI application entry point."""

import logging
import traceback
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import BaseModel
from typing import Optional
from datetime import datetime

from .errors import APIError, ErrorResponse, ErrorCode, InternalError
from .middleware.request_id import RequestIDMiddleware
from .middleware.ratelimit import RateLimitMiddleware, RateLimitConfig

logger = logging.getLogger("openagents.api")

app = FastAPI(
    title="OpenAgents API",
    description="Off-chain indexer and agent discovery API for the OpenAgents protocol",
    version="0.2.0",
)

# --- Middleware (order matters: last added = outermost) ---
app.add_middleware(RateLimitMiddleware, config=RateLimitConfig())
app.add_middleware(RequestIDMiddleware)


# --- Helper to build a JSON error body ---
def _error_body(request: Request, err: ErrorResponse) -> dict:
    """Attach request_id from request state if not already set."""
    body = err.model_dump(exclude_none=True)
    if not body.get("request_id"):
        body["request_id"] = getattr(request.state, "request_id", None)
    return body


# --- Exception handlers ---------------------------------------------------

@app.exception_handler(APIError)
async def api_error_handler(request: Request, exc: APIError):
    """Handle our custom structured API errors."""
    resp = ErrorResponse(
        code=exc.code,
        message=exc.message,
        details=exc.details,
        request_id=getattr(request.state, "request_id", None),
    )
    return JSONResponse(status_code=exc.status_code, content=_error_body(request, resp))


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Convert FastAPI / Pydantic validation errors into structured format."""
    field_errors = []
    for error in exc.errors():
        loc = error.get("loc", ())
        # Skip the first element if it's "body" or "query"
        field = ".".join(str(l) for l in loc if l not in ("body", "query"))
        field_errors.append({
            "field": field,
            "message": error.get("msg", "Invalid value"),
            "type": error.get("type", "value_error"),
        })

    resp = ErrorResponse(
        code=ErrorCode.VALIDATION_ERROR,
        message="Request validation failed",
        details={"fields": field_errors},
        request_id=getattr(request.state, "request_id", None),
    )
    return JSONResponse(status_code=422, content=_error_body(request, resp))


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    """Convert plain HTTPException into structured format."""
    # Map common HTTP codes to error codes
    code_map = {
        400: ErrorCode.VALIDATION_ERROR,
        401: ErrorCode.AUTH_FAILED,
        403: ErrorCode.AUTH_FAILED,
        404: ErrorCode.NOT_FOUND,
        422: ErrorCode.VALIDATION_ERROR,
        429: ErrorCode.RATE_LIMITED,
    }
    code = code_map.get(exc.status_code, ErrorCode.INTERNAL_ERROR)
    message = exc.detail if isinstance(exc.detail, str) else str(exc.detail)

    resp = ErrorResponse(
        code=code,
        message=message,
        request_id=getattr(request.state, "request_id", None),
    )
    return JSONResponse(status_code=exc.status_code, content=_error_body(request, resp))


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """Catch-all for unexpected exceptions — return INTERNAL_ERROR."""
    logger.error("Unhandled exception: %s\n%s", exc, traceback.format_exc())
    resp = ErrorResponse(
        code=ErrorCode.INTERNAL_ERROR,
        message="An unexpected error occurred",
        request_id=getattr(request.state, "request_id", None),
    )
    return JSONResponse(status_code=500, content=_error_body(request, resp))


# --- Response models (for OpenAPI docs) -----------------------------------

class AgentResponse(BaseModel):
    agent_id: str
    name: str
    owner: str
    endpoint: str
    reputation: int
    tasks_completed: int
    registered_at: datetime
    active: bool


class TaskResponse(BaseModel):
    task_id: int
    creator: str
    description: str
    reward_wei: str
    deadline: datetime
    status: str
    assigned_agent: Optional[str] = None


class LeaderboardEntry(BaseModel):
    agent_id: str
    name: str
    reputation: int
    tasks_completed: int
    success_rate: float


# In-memory store (placeholder for DB)
agents_cache: dict = {}
tasks_cache: dict = {}


@app.get("/agents", response_model=list[AgentResponse])
async def list_agents(
    active_only: bool = True,
    min_reputation: int = 0,
    limit: int = 50,
    offset: int = 0,
):
    results = list(agents_cache.values())
    if active_only:
        results = [a for a in results if a.get("active")]
    results = [a for a in results if a.get("reputation", 0) >= min_reputation]
    return results[offset : offset + limit]


@app.get("/agents/{agent_id}", response_model=AgentResponse)
async def get_agent(agent_id: str):
    if agent_id not in agents_cache:
        from .errors import NotFoundError
        raise NotFoundError("Agent", agent_id)
    return agents_cache[agent_id]


@app.get("/tasks", response_model=list[TaskResponse])
async def list_tasks(
    status: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
):
    results = list(tasks_cache.values())
    if status:
        results = [t for t in results if t.get("status") == status]
    return results[offset : offset + limit]


@app.get("/tasks/{task_id}", response_model=TaskResponse)
async def get_task(task_id: int):
    if task_id not in tasks_cache:
        from .errors import NotFoundError
        raise NotFoundError("Task", task_id)
    return tasks_cache[task_id]


@app.get("/leaderboard", response_model=list[LeaderboardEntry])
async def leaderboard(limit: int = 20):
    entries = []
    for agent in agents_cache.values():
        completed = agent.get("tasks_completed", 0)
        entries.append(
            {
                "agent_id": agent["agent_id"],
                "name": agent["name"],
                "reputation": agent.get("reputation", 0),
                "tasks_completed": completed,
                "success_rate": completed / max(completed + 1, 1),
            }
        )
    entries.sort(key=lambda x: x["reputation"], reverse=True)
    return entries[:limit]


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "agents_indexed": len(agents_cache),
        "tasks_indexed": len(tasks_cache),
        "timestamp": datetime.utcnow().isoformat(),
    }
