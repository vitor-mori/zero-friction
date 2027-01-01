---
name: working-with-databases
description: Guides how code reads and writes a database so it stays fast, correct and cheap under real data. Use when a change adds or alters a query, an ORM call, an index, a transaction, a cache, a connection setting or a new store (document, key-value, search, vector, analytical), or the person mentions N+1, slow query, EXPLAIN, pooling, deadlock, pgvector, Redis or which database to use. Not for schema migrations (migrating-databases), API contracts (designing-apis), or metrics (instrumenting-services).
---

# Working with databases

Agent-written data code usually works on the ten rows of a test database and falls over on the ten million of production: a query per item in a loop, a filter with no index behind it, a connection opened per request from a serverless function, a transaction held across an HTTP call. This skill makes the data access shape part of the change, with a check for each point, in the project's own database and ORM (base rule 3: suggest a new store, never switch on your own).

## Reads and writes

- **No query per item.** A loop that calls the database, or an ORM relation read lazily inside a list, is N+1. Load the set in one query (a join, `IN (...)`, the ORM's eager loading: `include`, `select_related`/`prefetch_related`, `@EntityGraph`, `Preload`) or batch it (DataLoader in GraphQL). Check: a test that counts queries for a list of 50 items (the ORM's query log, `pg_stat_statements`, or a counting wrapper).
- **Every filter and sort on a growing table has an index behind it,** in the column order the query uses; an index the change adds is created the way `migrating-databases` says (concurrently on a large table). Check: `EXPLAIN (ANALYZE, BUFFERS)` on a copy with realistic volume shows no sequential scan of the big table; for MongoDB `explain("executionStats")`, for MySQL `EXPLAIN ANALYZE`.
- **Select only what the caller uses** and paginate by key (`WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`), not by `OFFSET`, on feeds and large tables. On pay-per-scan stores (BigQuery charges for the columns read, even with `LIMIT`) the column list and the partition filter are the bill.
- **Transactions are short** and never span a network call, a user wait or a queue publish (use an outbox table for events). Pick the isolation the rule needs; a read-modify-write of a balance or a stock count needs a row lock (`SELECT ... FOR UPDATE`), an atomic update (`SET qty = qty - 1 WHERE qty > 0`) or optimistic versioning, never read-then-write in code.
- **Writes are idempotent where retries happen** (upsert with a natural key, a unique constraint that turns a duplicate into a handled conflict).

## Connections

- **Pool, and size the pool to the database, not to the app:** total connections across instances stay under `max_connections` with room for migrations and admin. Serverless and edge functions go through a pooler (PgBouncer, RDS Proxy, the provider's `-pooler` host) because each cold instance opens its own connections.
- **Transaction-mode poolers break session features:** `LISTEN`/`NOTIFY`, session advisory locks, `SET` without `LOCAL`, temporary tables and SQL-level `PREPARE` do not survive between transactions. Protocol-level prepared statements work with PgBouncer 1.21+ when `max_prepared_statements` is above 0. Check: grep the code for those features before pointing it at a transaction pooler.
- **Timeouts on every query** (`statement_timeout`, the driver's query timeout), so one slow query cannot hold the pool.

## Choosing or adding a store

Relational (PostgreSQL by default) fits most data, including JSON columns and, with pgvector, embeddings. Another store earns its place only for a need the current one fails at, measured: a cache or rate limiter (Redis or Valkey, with a TTL on every key and a plan for eviction), full-text search at scale (Elasticsearch or OpenSearch, kept in sync from the primary), analytics over large history (ClickHouse, BigQuery, DuckDB), a document store for data with no shared shape. Each new store adds a backup, a sync path, a failure mode and a bill; say them in the suggestion. The detail per kind, with its caveats, is in [references/stores.md](references/stores.md).

## Safety

Data access runs with the least privilege that works (an application role without DDL or superuser), parameterized queries only, tenant filters enforced in one place (row-level security or a scoped repository) and backups with point-in-time recovery tested by a restore. `securing-services` holds the rest.

## Check it

1. Query count for lists (the test above) and `EXPLAIN` for each new or changed query on a growing table.
2. The project's own database tests against the real engine (Testcontainers, a local container from `docker compose`), not an in-memory substitute whose SQL differs.
3. For a new connection path: the pool size times the instance count, written in the delivery's notes, below the database limit.

## Suggestions

- **`pg_stat_statements` and slow-query logging** in every environment. Cost: a setting and a dashboard; finds the queries worth an index.
- **A query-count assertion in tests** for list endpoints. Cost: a helper per test suite.
- **A pooler in front of PostgreSQL** when functions or many instances connect. Cost: one more component, and the session features above.

## This project

<!-- setup: the databases and versions in use (PostgreSQL 19, Redis 8, MongoDB...), the ORM or driver, and where connection settings live -->
<!-- setup: the pooler and its mode, pool sizes per service, statement timeouts -->
<!-- setup: how tests reach a real database (Testcontainers, compose service) and how to read a query plan here -->
<!-- setup: suggestions declined and why -->

## Examples

1. **"List the orders with their items on the admin page."** Acceptance: the items load in one query or a batched one, a test asserts the query count for 50 orders, and the list is paginated by key with an index that covers the sort.
2. **"Move the API to Vercel functions."** Acceptance: the reply names the connection storm and recommends the provider's pooler or RDS Proxy, lists the session features the code uses that a transaction pooler breaks, and changes nothing until the person picks.
3. **"Add semantic search over the help articles."** Acceptance: pgvector in the existing PostgreSQL is offered first, with the index type (HNSW for recall and empty-table builds, IVFFlat after the data is loaded), its memory cost and filtered-search behavior, before any new vector service.

## Maintenance

- Sources, checked 2027-01-01: [PostgreSQL versioning](https://www.postgresql.org/support/versioning) (19 current, released 2026-11-19), [PostgreSQL 19 release notes](https://postgresql.org/about/news/postgresql-19-released-3449) (2026-11-19), [PgBouncer](https://pgbouncer.org/) (1.26.2, 2026-12-15), [Neon connection pooling](https://neon.com/docs/connect/connection-pooling) (2026-12-22), [pgvector changelog](https://pgxn.org/dist/vector/CHANGELOG.html) (1.0.0, 2026-12-08), [BigQuery pricing](https://cloud.google.com/bigquery/pricing) (undated, read 2026-10-27), [Use The Index, Luke: no offset](https://use-the-index-luke.com/no-offset).
- Written 2027-01-01.
- Known limits: no official source was found for N+1 detection tools, so the check is a query count; pgvector 1.0 changed index defaults (iterative HNSW scans on, IVFFlat probes at sqrt(lists)), so read its upgrade notes before upgrading.
