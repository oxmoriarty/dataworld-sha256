# Supabase database files

Files only. Nothing here is applied by CI, a hook or an agent. The project owner reviews and
applies each migration by hand (design 5.13, R-14.6).

## Apply order

Apply `supabase/migrations/` files in numeric order, one at a time, after review:

| Order | File                         | Contents                                                                                                                               |
| ----- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 0001  | `0001_core_tables.sql`       | `worlds`, `entities`, `relationships`, `world_layouts`, `scenarios`, `scenario_results`, `impact_reports`                              |
| 0002  | `0002_provenance_tables.sql` | `provenance_events`, `anchor_transactions`, `verification_checks`                                                                      |
| 0003  | `0003_files_and_notices.sql` | `source_files`, `world_backups`, `app_notices`                                                                                         |
| next  | (later tasks)                | Grants, RLS policies and triggers, then the Storage buckets and `storage.objects` policies. Each continues the numbering without gaps. |

Every table has Row Level Security enabled in the file that creates it, so no table is readable
through the API until a later migration adds grants and policies. `npm run check:migrations` checks
the file names, order, RLS and the other static rules.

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
