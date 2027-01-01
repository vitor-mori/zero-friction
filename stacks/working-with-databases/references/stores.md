# Stores and their caveats

One section per kind of store, with what it is for, the caveats that show up only under real data, and the check for each.

## Contents

- [Relational](#relational)
- [Key-value and cache](#key-value-and-cache)
- [Document](#document)
- [Search](#search)
- [Vector](#vector)
- [Analytical](#analytical)
- [Managed and serverless databases](#managed-and-serverless-databases)

## Relational

- **PostgreSQL 19** (2026-11-19) is current; 18 brought `uuidv7()` (time-ordered keys that index better than random UUIDs) and asynchronous I/O; 19 turns JIT off by default and adds `REPACK (CONCURRENTLY)` in place of `VACUUM FULL`. md5 password logins warn; use SCRAM.
- **Locks:** long transactions block vacuum and `ALTER TABLE`; `idle_in_transaction_session_timeout` ends forgotten ones.
- **Deadlocks** come from two code paths locking the same rows in different orders: lock in a fixed order (by id).
- **MySQL:** the default isolation is REPEATABLE READ with gap locks, which deadlock more under concurrent inserts than PostgreSQL's READ COMMITTED; `utf8mb4`, never `utf8`.
- **SQLite and libSQL:** one writer at a time; turn on WAL mode and a busy timeout, and keep write transactions tiny.

## Key-value and cache

- **Every key has a TTL** and a name with a version prefix, so a shape change does not read old values.
- **Cache stampede:** many requests miss at once after an expiry and all hit the database; use a lock or early refresh for hot keys.
- **Invalidation** on write, in the same code path as the write; a cache that is never invalidated is a bug with a delay.
- **Memory and eviction:** set `maxmemory` and an eviction policy; a Redis used as both cache and queue needs `noeviction` for the queue part, so keep them apart.
- **DynamoDB:** design the keys from the access patterns before writing code; a scan reads (and bills) the whole table; on-demand prices every read and write unit, so item size and consistency level change the bill (a strongly consistent read of 4 KB is one unit, eventually consistent half).

## Document

- **MongoDB and Firestore** have no joins: model for the reads, duplicate what is read together, and keep unbounded arrays out of one document (MongoDB caps a document at 16 MB).
- **Indexes:** every query in production has one; Firestore refuses compound queries without one and bills every document read, so a listener on a large collection is a cost.
- **Security rules** (Firestore, Supabase row-level security) are the access control when clients talk to the database directly; tests cover them (`firebase emulators`, a policy test per role).

## Search

- **Search is a copy:** the primary database is the truth; index from it by events or change data capture, and have a full reindex script.
- **Mappings are hard to change:** a field's type is fixed once indexed; plan aliases so a reindex swaps with no downtime.
- **Deep pagination** (`from` + `size` past 10,000) is refused or slow; use `search_after`.

## Vector

- **Start in the database you have:** pgvector keeps embeddings next to the rows they describe, with transactions and backups.
- **Index type:** HNSW builds slower and uses more memory but recalls better and can be created on an empty table; IVFFlat is built after the data is loaded (lists about rows/1000). pgvector 1.0 turned iterative scans on, because filters apply after the approximate scan and can return too few rows.
- **Embeddings are tied to their model:** store the model name and version with each vector; changing the model means re-embedding everything.
- **Memory:** an HNSW index that does not fit in `maintenance_work_mem` builds very slowly (PostgreSQL prints a notice).

## Analytical

- **Columnar stores bill or slow down by what they scan:** select columns, filter on the partition column, and keep `SELECT *` out of scheduled queries.
- **Keep analytics off the primary:** a dashboard query on the production database competes with users; use a replica or a copy.

## Managed and serverless databases

- **Connection limits** are low on small tiers; put a pooler in front and size pools per instance.
- **Scale to zero** means a cold start on the first query; a health check that wakes it every minute removes the saving.
- **Egress and cross-region traffic** cost more than the database itself at some volumes: keep the app in the database's region.
