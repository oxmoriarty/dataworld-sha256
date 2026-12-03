# Supabase database files

Files only. Nothing here is applied by CI, a hook or an agent. The project owner reviews and
applies each migration by hand (design 5.13, R-14.6).

## Apply order

Apply `supabase/migrations/` files in numeric order, one at a time, after review:

| Order | File                                    | Contents                                                                                                                  |
| ----- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 0001  | `0001_core_tables.sql`                  | `worlds`, `entities`, `relationships`, `world_layouts`, `scenarios`, `scenario_results`, `impact_reports`                 |
| 0002  | `0002_provenance_tables.sql`            | `provenance_events`, `anchor_transactions`, `verification_checks`                                                         |
| 0003  | `0003_files_and_notices.sql`            | `source_files`, `world_backups`, `app_notices`                                                                            |
| 0004  | `0004_grants_and_policies.sql`          | Revokes, grants and RLS policies for every table                                                                          |
| 0005  | `0005_triggers.sql`                     | Trigger functions and triggers (revision, layout versioning, owner lock, import guard, transaction and file state guards) |
| 0006  | `0006_storage_buckets_and_policies.sql` | Private buckets `source-csv` and `backups`, `storage.objects` policies (reserve-then-upload)                              |
| next  | (later tasks)                           | Each continues the numbering without gaps.                                                                                |

Every table has Row Level Security enabled in the file that creates it, so no table is readable
through the API until 0004 adds grants and policies. `npm run check:migrations` checks
the file names, order, RLS and the other static rules.

## Access matrix review (design 4.3)

Reviewed table by table against `design.md` 4.3. Every row matches. `anon` has no privilege on
any table (`revoke all ... from anon`, no grant to `anon`). `authenticated` is revoked first, then
granted only what is listed. All policies are `TO authenticated` and use `(select auth.uid()) =
user_id`, with `WITH CHECK` on INSERT and UPDATE. `scripts/security-matrix.repo.test.ts` checks
this table against the SQL.

| Table                 | Grants to `authenticated`                                                                            | Policies                                                                    | Triggers                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `worlds`              | select, insert, delete, update of name, description, flow_types, import_status, dataset_hash, counts | select, insert, update, delete (insert needs `import_status = 'uploading'`) | `bump_revision` (only when the world is already complete), `block_user_id_change`, `world_import_guard` |
| `entities`            | select, insert                                                                                       | select, insert                                                              | `world_import_guard_rows` (before insert)                                                               |
| `relationships`       | select, insert                                                                                       | select, insert                                                              | `world_import_guard_rows` (before insert)                                                               |
| `world_layouts`       | select, insert, delete, update of positions                                                          | select, insert, update, delete                                              | `layout_versioning`, `block_user_id_change`                                                             |
| `scenarios`           | select, insert, delete, update of name, changes, flow_types                                          | select, insert, update, delete                                              | `bump_revision`, `block_user_id_change`                                                                 |
| `scenario_results`    | select, insert, delete                                                                               | select, insert, delete                                                      | none                                                                                                    |
| `impact_reports`      | select, insert, delete                                                                               | select, insert, delete                                                      | none                                                                                                    |
| `provenance_events`   | select, insert, delete                                                                               | select, insert, delete                                                      | none                                                                                                    |
| `anchor_transactions` | select, insert, update of receipt, block_number, confirmed_at                                        | select, insert, update                                                      | `block_user_id_change`, `anchor_tx_guard`                                                               |
| `verification_checks` | select, insert                                                                                       | select, insert                                                              | none                                                                                                    |
| `source_files`        | select, insert, delete, update of upload_state                                                       | select, insert, update, delete                                              | `block_user_id_change`, `file_state_guard`                                                              |
| `world_backups`       | select, insert, delete, update of upload_state                                                       | select, insert, update, delete                                              | `block_user_id_change`, `file_state_guard`                                                              |
| `app_notices`         | select                                                                                               | select (`active` rows)                                                      | none                                                                                                    |

No UPDATE grant or policy exists on `scenario_results`, `impact_reports`, `provenance_events` or
`verification_checks` (immutable). Rows of `entities`, `relationships`, `anchor_transactions` and
`verification_checks` are deleted only by foreign key cascade, which runs as the table owner.

Deviations from the illustrative text in design 4.3 (all tighten it, none widens it):

- The `worlds` INSERT policy also requires `import_status = 'uploading'`, so a world cannot be
  created already complete (R-14.4 AC1).
- Completing an import also requires a non-null `dataset_hash` (R-14.4 AC4).
- `file_state_guard` also lets the `world_id` set-null that a world delete causes on
  `world_backups` through. Without this the guard would block deleting a world that has a backup.
- INSERT policies on `source_files`, `world_backups` (`upload_state = 'reserved'`) and
  `anchor_transactions` (`receipt = 'pending'`) pin the start state, like `worlds` does.
- `anchor_transactions.restored` (default false) is set only at insert, by a restore. It is not in the
  UPDATE grant and `anchor_tx_guard` rejects a change. A restored row still has to insert with
  `receipt = 'pending'`, so it is treated as pending until verified on Base Sepolia (R-18.4).
- `verification_checks.restored` (default false) marks a historical check imported by a restore (R-18.4).
  `false` is the default for a normal check. `true` marks an imported record. The table has no UPDATE
  grant, so `restored` is immutable and no trigger is needed. A restored check is never equivalent to
  a fresh, independently confirmed verification, and restoring it does not re-verify its transaction
  against Base Sepolia.
- INSERT is table-wide, so a client can set server-managed columns (`revision`, `previous_*`,
  timestamps) on its own new rows. This is accepted: it affects only the caller's own data.
- Every trigger function uses `set search_path = ''`, and EXECUTE on them is revoked from
  `public`, `anon` and `authenticated`.
- `world_import_guard` compares row counts of one world with its declared counts, with
  `count(*)` filtered on `world_id`. The migration lint allows row counting only in this named
  function, and only while it never mentions `user_id` or `auth.uid()`. It is a completeness
  check, not a limit.
- Entity and relationship inserts lock the world row (`for share`), so a completion that runs at
  the same time waits and then sees the inserted rows.

No `SECURITY DEFINER` function exists. These files have not been executed against a database in
this repository (no Postgres here). The access-control suite (P16.4) runs them against the owner's
project.

## Storage (0006, design 4.4)

Buckets: `source-csv` (private, 10 MiB, `text/csv`, `text/plain`, `application/vnd.ms-excel`) and
`backups` (private, 50,000,000 bytes, `application/json`, `application/gzip`). Policies on `storage.objects`
are `TO authenticated` only: select and delete in the caller's own folder
(`(storage.foldername(name))[1] = (select auth.uid())::text`), and insert only in the own folder
when a `source_files` (bucket `source-csv`) or `world_backups` (bucket `backups`) row for exactly
that path exists, owned by the caller, in `upload_state = 'reserved'`. No UPDATE policy, so no
overwrite or upsert. `scripts/storage-migration.repo.test.ts` checks this against the SQL.

Deviations from the illustrative SQL in design 4.4 (both tighten it):

- The insert policy pairs each bucket with its own table (a `backups` object needs a
  `world_backups` row, not a `source_files` row) and requires `upload_state = 'reserved'`.
- Bucket rows use `on conflict (id) do update` so the migration can be re-applied and keeps the
  buckets private with the documented limits.

Sources consulted (supabase.com docs, fetched when 0006 was written):

| Page                                            | Confirmed                                                                                                                                                       | Not confirmed                                                                       |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `/docs/guides/storage/security/access-control`  | Policies on `storage.objects` govern all file operations; upload needs only INSERT; upsert needs SELECT and UPDATE; `create policy ... to authenticated` syntax | That RLS is already on for `storage.objects` (implied: no uploads without policies) |
| `/docs/guides/storage/schema/helper-functions`  | `storage.foldername(name)` returns the folder array, `[1]` is the first segment                                                                                 |                                                                                     |
| `/docs/guides/storage/buckets/creating-buckets` | `insert into storage.buckets (id, name, public)` is the SQL way; size and MIME restrictions exist per bucket                                                    | `on conflict do update` support for every Storage release                           |
| `/docs/guides/storage/schema/design`            | Columns `public`, `file_size_limit` (bigint), `allowed_mime_types` (text[]); schema is otherwise read-only                                                      |                                                                                     |
| `/docs/guides/storage/uploads/file-limits`      | Free plan global limit at most 50 MB; a bucket limit cannot exceed the global limit                                                                             | The current default of the global setting; the owner checks it in P16.5             |

Design 4.4 and the documentation agree. The owner confirms in P16.5 that the Global file size limit
is 50 MB, that the SQL editor can write to `storage.buckets`, and that a request with only the
publishable key is refused. The Storage API checks the declared MIME type, not file content.

## Optional fallback (outside `migrations/`)

`fallback/provenance_world_fk_fallback.sql` is not a migration and is not applied by default.
`provenance_events` and `world_backups` use `on delete set null (world_id)`, which needs
PostgreSQL 15 or later. The owner confirms the server version (`select version();`) before
applying 0002. Only on an older server, the fallback replaces that foreign key with a plain
foreign key on `world_id` plus an owner-consistency trigger.

## Size bounds (technical safeguards, not allowances)

| Column                                             | Bound                        |
| -------------------------------------------------- | ---------------------------- |
| `entities.attributes`, `relationships.attributes`  | 8,592 bytes of `jsonb::text` |
| `world_layouts.positions`, `previous_positions`    | 524,288 bytes (512 KB)       |
| `scenarios.changes`                                | 262,144 bytes (256 KB)       |
| `scenario_results.result`, `impact_reports.report` | 1,048,576 bytes (1 MB)       |
| `provenance_events.canonical_json`                 | 1,048,576 bytes (1 MB)       |

The importer limits attributes to 8,192 bytes of compact JSON (no whitespace). PostgreSQL's
`jsonb::text` adds one space after each `:` and `,`, at most 2 x 200 columns = 400 bytes, so the
attribute checks allow 8,192 + 400 = 8,592 and every row the importer accepts can be stored.
`scripts/migrations.repo.test.ts` keeps the two values in step.

The layout (512 KB) and scenario changes (256 KB) bounds are not tied to the 50,000-row import
limit and are refused by design: a save above them fails instead of growing storage without limit.
Their worst cases (tens of thousands of manually moved nodes, thousands of offline changes) are
product limits the design does not set; the owner revisits them in P16.5 if real worlds hit them.
The other `::text` bounds are 256 KB or larger, so the few bytes of padding do not matter.

The bounds are far below any gateway request body limit we know of, and the upload chunk (500 rows
of at most 8 KB attributes, halved on a request-too-large error) is the part that approaches
request limits. **The exact platform request body limit is unconfirmed.** The Supabase page
consulted (supabase.com/docs/guides/platform/going-into-prod) states no request body limit, and
the PostgREST page was not reachable (redirect to another origin). The owner verifies it in P16.5 (OT list in
`design.md` 1.3). Larger results are not stored (recomputable) and larger reports are exported only.

## Known conventions

- Hashes and salts: `0x` plus 64 lower-case hex digits. Addresses: `0x` plus 40 lower-case hex
  digits (the client lower-cases checksummed addresses before insert). File `sha256`: 64
  lower-case hex digits without prefix.
- `source_files.storage_path` must equal `<user_id>/<world_id>/<id>.csv`. `world_backups.storage_path`
  must equal `<user_id>/<id>.dataworld.json` or `.dataworld.json.gz`.
- Child tables reference parents with composite keys that include `user_id`.
- No per-user counts, limits or quota functions exist anywhere (R-14.5 AC1).
