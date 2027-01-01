---
name: designing-apis
description: Guides designing and changing APIs over HTTP (REST, GraphQL), gRPC and realtime channels (WebSocket, SSE, queues). Use when a change adds or alters an endpoint, field, error, OpenAPI, GraphQL or .proto schema, a socket or event stream, or the person mentions API design, contract, versioning, pagination, idempotency, gRPC, WebSocket, SSE or a breaking API change. Not for authentication (securing-services), migrations (migrating-databases), or logs and metrics (instrumenting-services).
---

# Designing APIs

An API is a promise to code you do not see. Agents tend to add endpoints that work for the one caller in front of them: a new error shape each time, a list without pagination, a renamed field that breaks a mobile app still in stores. This skill keeps the contract explicit and the changes compatible, following the conventions the project already has; where it has none, the defaults below apply as suggestions (base rule 3).

## Pick the protocol

Follow what the project already uses; choose only for a new surface, and say why in one line:

- **HTTP/REST** for resources other teams, browsers and caches consume; **GraphQL** when several clients need different shapes of the same graph (its N+1 resolvers and unbounded queries are the caveats: [references/realtime-and-rpc.md](references/realtime-and-rpc.md)).
- **gRPC or Connect** between services that share `.proto` files: typed, streaming, fast; browsers need gRPC-Web or Connect, and a deadline on every call.
- **Server-Sent Events** for one-way server updates (feeds, progress, token streams); **WebSocket** for two-way, low-latency traffic (chat, presence, collaboration); **WebTransport** only with a fallback (Baseline since Safari 26.4, 2026-03-24).
- **A queue or stream** (Kafka, RabbitMQ, SQS, NATS) when the caller does not need the answer now: consumers idempotent, a dead-letter queue, ordering only per key.

Realtime and RPC add failure modes a request-response API does not have (reconnects, fan-out across instances, backpressure, long-lived connections behind balancers); [references/realtime-and-rpc.md](references/realtime-and-rpc.md) lists them with the check for each.

## Contract first

- **The schema is the source.** When the project has an OpenAPI document or GraphQL schema, change it in the same delivery as the code, and generate or check the code against it (the project's generator, or a contract test). When it has none, describe the endpoint in the spec (`writing-specs`) with request, response and errors, and suggest adding OpenAPI with its cost.
- **Design from the caller's task,** not from the table: `POST /orders/{id}/cancel` reads better than `PATCH /orders/{id}` with `{"status":"CANCELLED"}` when cancelling has rules and side effects.
- **Names:** plural nouns for collections, ids in the path, `camelCase` or `snake_case` as the project already uses, consistent everywhere. Dates as ISO 8601 with offset, money as an integer in minor units or a decimal string with the currency, never a float.

## Behavior callers depend on

- **Methods and codes:** `GET` reads with no side effects; `POST` creates (201 with `Location`) or runs an action; `PUT` replaces; `PATCH` changes part; `DELETE` removes (204). 400 for a malformed request, 422 for valid JSON that breaks a rule (or 400 if the project uses only that), 401 not authenticated, 403 not allowed, 404 not found or not visible to this caller, 409 conflict with the current state, 429 too many requests with `Retry-After`. 500 is a bug, never a business answer.
- **One error format:** RFC 9457 problem details (`application/problem+json` with `type`, `title`, `status`, `detail`, `instance`, plus fields such as `errors` per field) unless the project already has another; never return a stack trace or SQL to the caller. Examples are in [references/shapes.md](references/shapes.md).
- **Validate at the boundary,** reject unknown or out-of-range values with a field-level error, and do not trust ids or prices that come from the client.
- **Lists are paginated from the start,** with a maximum page size. Cursor pagination for feeds and large or changing tables; offset only for small, stable lists or when the UI needs page numbers. Return the next cursor, not a total count, unless counting is cheap.
- **Retries are safe.** `GET`, `PUT` and `DELETE` are idempotent by definition; for a `POST` that creates or charges, accept an `Idempotency-Key` header and return the first result again for a repeated key (an IETF draft, -09 in November 2026, used by Stripe and others): 400 when the key is missing, 422 when the key is reused with a different body, 409 while the first request is still in flight.
- **Long work** returns 202 with a status resource to poll, instead of holding the connection.

## Changing a published API

Compatible (no version bump): adding an endpoint, an optional request field, a response field, an enum value the caller is told to tolerate. Breaking: removing or renaming a field or endpoint, making an optional field required, changing a type or a meaning, changing an error code callers handle, tightening validation.

A breaking change follows base rule 4: say who is affected (which apps, which versions still in use), then the person chooses between a new version (`/v2` or a media type, as the project versions), a period with both shapes and `Deprecation` and `Sunset` headers on the old one (RFC 9745, RFC 8594), or changing all callers in the same release when they are all in this repository. The changelog entry and the spec's History record it.

## Check it

1. The schema validates (`buf lint` and `buf breaking --against '.git#branch=<base>'` for `.proto`, `npx @redocly/cli lint`, `spectral lint`, or the project's linter) and matches the code (contract test, generated types, or a diff of the generated document against the committed one).
2. A breaking-change diff on the schema between the base branch and the change (`oasdiff breaking base.yaml head.yaml`, or `graphql-inspector diff` for GraphQL), when the tool is available; otherwise read the diff with the list above.
3. Tests cover each new status code, the error body, and pagination at the boundary (empty, one page, last page).

## Suggestions

- **OpenAPI as the committed contract** with generated server stubs or client types. Cost: one tool in the build, and a document to keep in step; pays back when other teams or apps consume the API.
- **A breaking-change check in CI** (`oasdiff` or `graphql-inspector`). Cost: a CI step and keeping the base schema reachable.
- **Problem details as the single error format** in a project that has several. Cost: a breaking change for callers that parse the old errors, so plan it as a version.
- **Contract tests between services** (Pact or schema-based) when several services call each other. Cost: a broker or shared schemas, and tests on both sides.

## This project

<!-- setup: API style (REST, GraphQL, gRPC or Connect, WebSocket, SSE, queues), where the contract lives (openapi.yaml, generated from annotations, none) and the tool that checks it -->
<!-- setup: naming convention, error format, pagination style and versioning scheme the project already uses -->
<!-- setup: who calls the API (own front end, mobile apps in stores, other teams, public) -->
<!-- setup: suggestions declined and why -->

## Examples

1. **"Add an endpoint to list a customer's orders"**. Acceptance: the OpenAPI document gains the path with a cursor-paginated response and a maximum page size, the errors follow the project's format, tests cover empty and last page, and the schema lint passes.
2. **"Rename `customerName` to `name` in the order response"** in an API used by a mobile app. Acceptance: the reply says the change is breaking and who is affected, offers adding `name` and deprecating `customerName` with a `Deprecation` header versus a new version, and does nothing until the person picks.
3. **"The payment endpoint sometimes charges twice"**. Acceptance: the cause (client retries a `POST` without a key) is shown, and the fix accepts `Idempotency-Key`, stores the first response per key for a window, and has a test that sends the same key twice.

## Maintenance

- Sources for protocols and realtime, checked 2027-01-01: [gRPC deadlines](https://grpc.io/docs/guides/deadlines/) (2025-07-07), [gRPC keepalive](https://grpc.io/docs/guides/keepalive/) (2025-11-10), [buf breaking](https://buf.build/docs/breaking/) (undated, 2026), [Connect for the web](https://connectrpc.com/docs/web/choosing-a-protocol/) (undated, 2026), [Socket.IO with several nodes](https://socket.io/docs/v4/using-multiple-nodes/) (2026-11-05), [MDN Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events) (2026-09-03), [WebTransport in Baseline](https://web-platform-dx.github.io/web-features-explorer/features/webtransport/) (2026-03-24), [GraphQL performance](https://graphql.org/learn/performance) and [security](https://graphql.org/learn/security/) (2026-12-18).
- Sources, checked 2026-12-23: [RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457), [RFC 9745 Deprecation header](https://www.rfc-editor.org/rfc/rfc9745.html), [RFC 8594 Sunset header](https://www.rfc-editor.org/rfc/rfc8594), [Idempotency-Key draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) ([-09](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.html), 2026-11-21, Standards Track), [RFC 9110 HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110), [OpenAPI specification](https://spec.openapis.org/oas/latest.html) (3.2.0 current), [oasdiff](https://github.com/oasdiff/oasdiff), [addyosmani api-and-interface-design](https://github.com/addyosmani/agent-skills).
- Known limits: the Idempotency-Key header is still an Internet-Draft (codes as of -09); whether `oasdiff` supports OpenAPI 3.2 documents was not confirmed, so check its release notes before relying on it for a 3.2 spec; 400 versus 422 for rule violations is a convention, and the project's choice wins.
- Re-check when the Idempotency-Key draft becomes an RFC and when the project adopts a new OpenAPI major.
