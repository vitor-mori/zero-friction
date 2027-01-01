# Realtime, RPC and GraphQL caveats

Each caveat names what goes wrong, when it shows up and the check that catches it before production. Read the section for the protocol the change touches.

## Contents

- [gRPC and Connect](#grpc-and-connect)
- [WebSocket](#websocket)
- [Server-Sent Events](#server-sent-events)
- [GraphQL](#graphql)
- [Queues and streams](#queues-and-streams)

## gRPC and Connect

- **No deadline by default:** a call waits forever and holds a thread or goroutine. Set a deadline on every client call and pass the caller's context down (Go and Java propagate it; C++ must opt in). Check: grep client calls for a context with a timeout; a test with a slow fake server ends with `DEADLINE_EXCEEDED`.
- **One backend gets all the traffic:** HTTP/2 keeps one long-lived connection, so a layer-4 balancer (a Kubernetes `ClusterIP` service) sends every call to one pod. Use a layer-7 balancer or mesh, a headless service with client-side round robin, or `MaxConnectionAge` on the server. Check: load test with two replicas and read the per-pod request counts.
- **Keepalive too aggressive:** servers reject pings more often than every 5 minutes by default (`GOAWAY too_many_pings`). Agree the client interval with the server settings; do not go much under a minute.
- **Breaking `.proto` changes:** renumbering a field, changing its type or removing it without `reserved` breaks old clients silently on the wire. Check: `buf breaking --against '.git#branch=<base>'` in CI (FILE rules by default).
- **Browsers:** gRPC-Web supports unary and server streaming only and needs a proxy or server support; Connect speaks plain HTTP with JSON, and its client and bidirectional streams need WebSockets on the server.

## WebSocket

- **Reconnects:** the connection drops on every deploy, network change and sleeping laptop. The client reconnects with exponential backoff and jitter, resends its subscriptions and asks for what it missed (a sequence number or last event id). Check: a test that kills the server mid-session and expects the client back with no lost or duplicated message.
- **No backpressure in the browser API:** a fast producer fills memory on both sides. Send only what changed, batch or drop stale updates (latest-value-wins for positions and presence), watch `bufferedAmount` before sending, and cap per-connection queues on the server.
- **Fan-out across instances:** a message published on one server reaches only its own sockets. Use a pub/sub adapter (Redis, Postgres, a cloud pub/sub) and sticky sessions where long polling is still a fallback. Check: run two instances locally and send from one to a client on the other.
- **Auth and limits:** authenticate at the upgrade (a short-lived token, not a long one in the URL that lands in logs), re-check authorization per channel, cap message size and rate per connection, and close idle connections. Each open socket costs memory and, on serverless or per-connection billing, money.
- **Serverless:** most function platforms cannot hold a socket; use the platform's own WebSocket service or a hosted realtime provider.

## Server-Sent Events

- **Six connections per domain over HTTP/1.1,** shared by all tabs (browsers marked raising it "won't fix"). Serve SSE over HTTP/2 or HTTP/3 (100 streams by default), or share one stream per tab group. Check: open seven tabs against the local server without HTTP/2.
- **Resume:** send an `id:` with each event and honor `Last-Event-ID` on reconnect; set `retry:` for the reconnect delay. Proxies that buffer responses break streaming: send `Cache-Control: no-cache`, disable buffering (`X-Accel-Buffering: no` on nginx), and heartbeat comments every 15 to 30 seconds so idle timeouts do not close it.

## GraphQL

- **N+1 resolvers:** a list field whose resolver fetches one row per item. Batch with DataLoader (or the framework's equivalent) per request. Check: a test that counts queries for a list of 50.
- **Unbounded queries:** limit depth (lower for nested lists), breadth, aliases and batched operations, or use cost analysis; first-party clients send trusted (persisted) documents, which also makes GET requests cacheable. Turning off introspection alone is not a defense.
- **Subscriptions** use `graphql-ws` (the GraphQL over WebSocket protocol) or `graphql-sse`; the old `subscriptions-transport-ws` is incompatible and deprecated. The WebSocket caveats above apply.
- **Errors:** hide internals in production; paginate every list field.

## Queues and streams

- **At-least-once delivery:** every consumer is idempotent (a processed-message key, or an upsert), because redeliveries happen on every crash and rebalance.
- **Poison messages:** a message that always fails blocks its partition or loops; cap retries and send it to a dead-letter queue that someone watches.
- **Ordering** holds only per partition or key: pick the key that the business order needs (an order id, not a random one).
- **Outbox:** writing to the database and publishing an event in two steps loses or duplicates events on a crash; write the event in the same transaction (outbox table) and publish from it.

## Maintenance

- Sources in the skill's Maintenance section; written 2027-01-01.
- Known limits: WebSocket reconnection and backoff come from common practice, not from an official page; whether Reference Target (ARIA across shadow roots) and WebSocketStream shipped was not confirmed.
