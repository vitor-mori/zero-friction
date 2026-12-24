# Shapes

## Error (RFC 9457 problem details)

```http
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{
  "type": "https://api.example.com/problems/validation",
  "title": "The request has invalid fields",
  "status": 422,
  "detail": "2 fields are invalid",
  "instance": "/orders",
  "errors": [
    { "field": "items[0].quantity", "code": "min", "message": "must be at least 1" },
    { "field": "deliveryDate", "code": "past", "message": "must be today or later" }
  ]
}
```

- `type` is a stable URI per kind of problem (it does not need to resolve, but a page there helps); callers branch on `type` or on a `code` field, never on `title` or `detail` text.
- Spring Boot has `ProblemDetail` and `spring.mvc.problemdetails.enabled`; ASP.NET Core has `AddProblemDetails()`; in Node, a small error handler that maps domain errors to this shape.
- Log the internal cause with a correlation id and return the id (`instance` or a `traceId` field), so support can find the log (`instrumenting-services`).

## Cursor pagination

```http
GET /orders?limit=50&cursor=eyJpZCI6IjQ1MTIifQ

{
  "items": [ ... ],
  "nextCursor": "eyJpZCI6IjQ1NjIifQ"
}
```

- The cursor is opaque to the caller (base64 of the last sort key), sorted by a unique, stable key (`createdAt, id`).
- `nextCursor` is `null` on the last page. `limit` has a default and a maximum (for example 50 and 200).
- Filters and sort go in the query (`?status=open&sort=-createdAt`); a cursor is only valid with the same filters.

## Idempotent create

```http
POST /payments
Idempotency-Key: 6f1c2f9e-3d4b-4b8e-9c1a-2a7f0c3e5d11
```

- Store key, request fingerprint and response for a window (24 hours is common). Same key and same body: return the stored response. Same key and a different body: 422 with a problem `type` that says the key was reused. A repeat while the first request is still running: 409. A missing key on an endpoint that requires it: 400 (codes from draft -09).
- Process the first request inside a lock or a unique constraint on the key, so two concurrent retries do not both run.

## Deprecation

```http
Deprecation: @1798761600
Sunset: Wed, 30 Jun 2027 23:59:59 GMT
Link: <https://api.example.com/docs/migrate-v2>; rel="deprecation"
```

The `Deprecation` value is a Unix timestamp prefixed with `@` (RFC 9745); `Sunset` is an HTTP date (RFC 8594). The dates above (2027-01-01 and 2027-06-30) are examples: replace them with the real ones, and keep `Sunset` after `Deprecation`.
