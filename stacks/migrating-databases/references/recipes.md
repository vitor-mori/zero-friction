# Recipes

## Contents

- [PostgreSQL](#postgresql)
- [MySQL (InnoDB)](#mysql-innodb)
- [Tool notes](#tool-notes)
- [Backfill in batches](#backfill-in-batches)

## PostgreSQL

Start risky migrations with timeouts, so a blocked statement fails instead of making every query wait behind it:

```sql
SET lock_timeout = '3s';
SET statement_timeout = '15min';
```

| Change | Unsafe form | Safe form |
|---|---|---|
| Add index | `CREATE INDEX ...` (blocks writes) | `CREATE INDEX CONCURRENTLY ...`, outside a transaction; on failure it leaves an INVALID index to drop and retry |
| Add `NOT NULL` | `ALTER COLUMN ... SET NOT NULL` (scans under lock) | Postgres 18+: `ADD CONSTRAINT c NOT NULL col NOT VALID`; then `VALIDATE CONSTRAINT c`. Postgres 12 to 17: `ADD CONSTRAINT c CHECK (col IS NOT NULL) NOT VALID`; then `VALIDATE CONSTRAINT c`; then `SET NOT NULL` (uses the valid check and skips the scan); then drop the check |
| Add foreign key | `ADD FOREIGN KEY` (locks both tables while it checks) | `ADD CONSTRAINT ... FOREIGN KEY ... NOT VALID`; then `VALIDATE CONSTRAINT` |
| Add column with default | volatile default such as `now()` or `gen_random_uuid()` rewrites the table | constant defaults are instant since Postgres 11; for volatile ones add nullable, backfill, then set the default |
| Change column type | `ALTER COLUMN TYPE` rewrites most type changes | new column, dual write, backfill, switch reads, drop old (expand and contract); `varchar(n)` to larger `n` or to `text` is metadata-only |
| Rename column or table | `RENAME` is instant but breaks running code | expand and contract, or a view with the old name during the transition |
| Add enum value | fine (`ALTER TYPE ... ADD VALUE`), but cannot be used in the same transaction on older versions | separate migration; removing a value needs a new type |
| Unique constraint | `ADD UNIQUE` builds an index under lock | `CREATE UNIQUE INDEX CONCURRENTLY`, then `ADD CONSTRAINT ... UNIQUE USING INDEX` |
| Remove table bloat | `VACUUM FULL` or `CLUSTER` (ACCESS EXCLUSIVE lock for the whole rebuild) | Postgres 19+: `REPACK (CONCURRENTLY) t`, which rebuilds without that lock; before 19, `pg_repack` if the team runs it |

## MySQL (InnoDB)

- The same rules hold in 8.4 LTS and 9.7 LTS; check the manual of the version in "This project".
- Ask for online behavior explicitly, so the statement fails instead of silently locking: `ALTER TABLE t ADD INDEX i (c), ALGORITHM=INPLACE, LOCK=NONE;`. `ALGORITHM=INSTANT` covers adding columns (8.0.29+ at any position) and some renames.
- Type changes and primary key changes copy the table; for large tables use `gh-ost` or `pt-online-schema-change`, which the team usually runs, not the migration.
- Metadata locks: a long-running transaction blocks even an instant `ALTER`; set `lock_wait_timeout` low in the migration session.

## Tool notes

| Tool | Note |
|---|---|
| Flyway | versioned files `V<n>__<desc>.sql` are immutable after applying (checksum); for `CONCURRENTLY` put the statement alone in its own migration and disable the transaction for it (`executeInTransaction=false` in a script config file, or the Flyway version's equivalent) |
| Liquibase | one changeset per logical change with `id` and `author`; `runInTransaction="false"` for concurrent index creation; never change a changeset that ran |
| Prisma | `prisma migrate dev --create-only` to edit the SQL before applying (for `CONCURRENTLY`, a backfill or a safe constraint); `migrate deploy` in CI and production; `migrate diff` to compare |
| Drizzle | `drizzle-kit generate` then review the SQL; `drizzle-kit push` is for prototyping, not shared databases |
| Knex, TypeORM, Sequelize | write SQL for anything the builder would do unsafely; TypeORM `synchronize: true` never outside local |
| Alembic | autogenerate, then read and edit; `op.create_index(..., postgresql_concurrently=True)` inside `with op.get_context().autocommit_block()` |
| Django | `makemigrations --check` in CI; `AddIndexConcurrently` from `django.contrib.postgres.operations` with `atomic = False` |
| Rails | `disable_ddl_transaction!` with `algorithm: :concurrently`; `strong_migrations` catches the unsafe forms |
| EF Core | review the generated migration; use `migrationBuilder.Sql` for safe forms; apply with bundles or scripts, not at app start for shared databases |

## Backfill in batches

```sql
-- repeat until 0 rows updated; commit between batches
UPDATE orders SET name = customer_name
WHERE id IN (
  SELECT id FROM orders WHERE name IS NULL AND customer_name IS NOT NULL
  ORDER BY id LIMIT 5000
);
```

- Batch by primary key ranges or a `LIMIT` subquery; pause between batches if replicas lag.
- Make it idempotent (the `WHERE` skips done rows), so it can resume after a failure.
- Run large backfills as a job, not inside the schema migration, and report progress.
