# Error Codes — OpenAgents API

All API errors return a consistent JSON body:

```json
{
  "code": "ERROR_CODE",
  "message": "Human-readable description",
  "details": { ... },
  "request_id": "uuid-for-tracing"
}
```

## Error Code Reference

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `VALIDATION_ERROR` | 422 | Request body or parameters failed validation |
| `NOT_FOUND` | 404 | The requested resource does not exist |
| `AUTH_FAILED` | 401 / 403 | Authentication token is missing, invalid, expired, or insufficient permissions |
| `RATE_LIMITED` | 429 | Too many requests — respect the `Retry-After` header |
| `INTERNAL_ERROR` | 500 | An unexpected server error occurred |

## Field-Level Details

Validation errors include a `details.fields` array describing each problematic field:

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "details": {
    "fields": [
      {
        "field": "status",
        "message": "Must be one of: open, assigned, in_progress, review, completed, cancelled",
        "type": "value_error"
      }
    ]
  },
  "request_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
}
```

Each field entry contains:
- `field` — the name of the offending field
- `message` — human-readable explanation
- `type` — the validation rule that failed (e.g. `value_error`, `missing`, `type_error`)

## Request ID

Every error response includes a `request_id` (UUID4). If the client sends an `X-Request-ID` header, that value is used; otherwise one is generated server-side. The same ID is echoed back on the response header `X-Request-ID`.

Use this ID when reporting issues or searching logs.

## Examples

### Not Found
```http
GET /agents/999
```
```json
{
  "code": "NOT_FOUND",
  "message": "Agent '999' not found",
  "request_id": "..."
}
```

### Auth Failed
```http
GET /tasks
Authorization: Bearer <expired-token>
```
```json
{
  "code": "AUTH_FAILED",
  "message": "Token has expired",
  "request_id": "..."
}
```

### Rate Limited
```http
GET /agents
```
```json
{
  "code": "RATE_LIMITED",
  "message": "Rate limit exceeded",
  "details": { "retry_after": 42 },
  "request_id": "..."
}
```
