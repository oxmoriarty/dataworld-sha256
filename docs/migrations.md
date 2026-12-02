# Migration review and application

Files only. The project owner reviews and applies every migration by hand (R-14.6, design 5.13).
CI never applies a migration, and no CI job, hook or deployment holds a credential that can change
the database (database password, access token or secret key). CI runs only `npm run check:migrations`,
which needs no database.

The step-by-step owner procedure for applying 0001 to 0006 to a new project and running the
access-control suite (P16.5) is in [docs/p16-5-runbook.md](p16-5-runbook.md). It is prepared, not
executed.

This document holds placeholders only. Never write a real project reference, project URL, key,
token or password here. `npm run check:migrations` also scans this file for such patterns.

## Review checklist (R-14.6 AC3)

Read the SQL against every line before applying. The last column says whether
`npm run check:migrations` already checks it. A lint pass does not replace the owner's reading.

| #   | Check                                                                                                                                                                       | Automated                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | RLS is enabled on every new table, in the same migration.                                                                                                                   | Yes (`rls-missing`, `rls-disabled`)                                  |
| 2   | Grants are minimal: `revoke` first, then only the privileges and columns the app needs, to `authenticated`.                                                                 | Partly. Over-broad grants to `authenticated` are a manual judgement. |
| 3   | No grant or policy for `anon` or `PUBLIC`.                                                                                                                                  | Yes (`anon-grant`)                                                   |
| 4   | No trigger, policy or function that counts rows per user, and no quota-style name.                                                                                          | Yes, by pattern (`quota-trigger`). Indirect counting is manual.      |
| 5   | No `SECURITY DEFINER`.                                                                                                                                                      | Yes (`security-definer`)                                             |
| 6   | No destructive statement without a recorded export. Destructive means `DROP TABLE`, `DROP SCHEMA`, `TRUNCATE`, `DELETE FROM`, `UPDATE`, `DROP COLUMN`, `ALTER COLUMN TYPE`. | Yes (`destructive-statement`, `destructive-header`), see below       |
| 7   | Explicit order number: `NNNN_snake_case.sql`, no gaps, no duplicates, applied in order.                                                                                     | Yes (`file-name`, `file-order`)                                      |
| 8   | Idempotent where practical (`if not exists`, `if exists`, `create or replace`, `drop policy if exists` before `create policy`).                                             | No. Manual. A lint cannot tell whether a file is safe to run twice.  |
| 9   | Dynamic SQL (`DO`, `EXECUTE`) is absent, so the lint can see every statement.                                                                                               | Yes (`cannot-verify`)                                                |
| 10  | The migration is new. An already applied file is never edited (forward-only rule below).                                                                                    | No. Manual. Compare with the application log.                        |

Destructive statements pass the lint only when the file starts with a header comment, before the
first statement, in exactly this form, where `<migration id>` is the file name without `.sql`:

```sql
-- destructive-ok: export recorded in docs/migrations.md entry <migration id>
```

The header is a claim, not proof. The owner confirms the export exists and notes it in the
log entry before applying. Dropping a policy, trigger, function or index (`drop policy if exists`,
`drop trigger if exists`, `create or replace function`) does not destroy data and needs no header.

## Process

1. Write the file in `supabase/migrations/` and review it in a pull request. CI runs the static lint.
2. The owner reads the SQL against the checklist.
3. If the migration drops or rewrites data, do the pre-migration export below and record it.
4. Apply one migration at a time, in order, with the Supabase CLI or the dashboard SQL editor.
5. Run the access-control suite (R-19.1) and record the result. Only then mark the migration applied.

## Forward-only rule (R-14.6 AC6)

Migrations are never edited after they are applied and never rolled back. A mistake is fixed by a
new, reviewed migration with the next order number. Down scripts, if any, are for rehearsal only
and are not kept in `supabase/migrations/`.

## Pre-migration export (R-14.6 AC7)

Before a migration that drops or rewrites data:

1. Export the affected data. Use the app's "Export backup" for world data, or a database dump
   with the CLI command `supabase db dump` (see the backups page cited below).
2. Keep the export outside the repository and outside any shared folder. Do not commit it.
3. Record in the log entry that the export exists (date, what it covers, where the owner keeps
   it). Write no path or credential into this file.
4. Storage objects are not part of a database dump (see below). Export files separately if they
   are affected.

## What the free plan provides (OT-4)

Each statement cites the page that was fetched. Anything not
found on a page is marked unconfirmed, and the process never assumes it.

| Statement                                                                                                                                                                   | Source                                                                                                                                             | Status      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Daily backups are taken automatically for Pro, Team and Enterprise projects. The page does not list the Free plan.                                                          | [Database Backups](https://supabase.com/docs/guides/platform/backups)                                                                              | Confirmed   |
| Free projects get no automatic daily backup. The page names only paid plans, so this is inferred from the list.                                                             | [Database Backups](https://supabase.com/docs/guides/platform/backups)                                                                              | Inferred    |
| The page recommends that Free projects regularly export data with `supabase db dump` and keep off-site backups.                                                             | [Database Backups](https://supabase.com/docs/guides/platform/backups)                                                                              | Confirmed   |
| Backups are not available for download for Free plan projects.                                                                                                              | [Production Checklist](https://supabase.com/docs/guides/deployment/going-into-prod)                                                                | Confirmed   |
| Database backups do not include Storage objects, only their metadata. Restoring a backup does not restore deleted objects.                                                  | [Database Backups](https://supabase.com/docs/guides/platform/backups)                                                                              | Confirmed   |
| Point-in-time recovery is an add-on that Pro, Team and Enterprise projects can enable.                                                                                      | [Database Backups](https://supabase.com/docs/guides/platform/backups)                                                                              | Confirmed   |
| Free projects may be paused after low activity in a 7-day period. A paused project can be restored from the dashboard. Pro guarantees no pause for inactivity.              | [Production Checklist](https://supabase.com/docs/guides/deployment/going-into-prod)                                                                | Confirmed   |
| After a pause, the owner has a 1-year window to restore with one click in the dashboard. After that window, the database backup file and Storage objects can be downloaded. | [Upgrading, "Time limits"](https://supabase.com/docs/guides/platform/upgrading)                                                                    | Confirmed   |
| A free project returns on the latest minor Postgres version when restored.                                                                                                  | [Upgrading](https://supabase.com/docs/guides/platform/upgrading)                                                                                   | Confirmed   |
| Paused projects are not charged and do not count toward the two-active-free-projects limit.                                                                                 | [Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq)                                                                               | Confirmed   |
| What counts as "activity" that prevents a pause.                                                                                                                            | Not found on the pages read                                                                                                                        | Unconfirmed |
| Whether a restore window other than the one above applies to the Free plan, and whether it can change. The app promises none (R-14.8 AC7).                                  | Not found beyond the Upgrading page                                                                                                                | Unconfirmed |
| The exact Postgres version of this project.                                                                                                                                 | Shown in the dashboard under project General settings ([Upgrading](https://supabase.com/docs/guides/platform/upgrading)); the owner reads it there | Unconfirmed |

Consequence: treat the Free plan as having no backup the owner can rely on. The owner's own
export (above) is the only recovery path for dropped or rewritten data. Deleting a project
permanently removes its data and any backups ([Database Backups](https://supabase.com/docs/guides/platform/backups)).

## Project pausing (design 5.13, R-14.8)

- A paused project has no Auth, database or Storage. The app shows "Cloud unavailable" and keeps
  the local cache usable. See design 5.13 for the full table.
- Detect a pause: the project shows as paused in the dashboard project list, and the app reports
  "Cloud unavailable. The project may be paused or down."
- Restore it in the dashboard (owner action). Restoring takes the project to the latest minor
  Postgres version. See the table above for the window, which the app does not promise.
- No keep-alive, scheduled ping or job is added to prevent pausing (D3).
- Before applying a migration, confirm the project is active. A paused project cannot be migrated.

## Applying a migration

Both routes are owner actions on the owner's machine. Do not run them in CI or let an agent run
them. Sources: [Deploy database migrations](https://supabase.com/docs/guides/deployment/database-migrations)
and the [CLI reference](https://supabase.com/docs/reference/cli/supabase-db-push). The CLI is
versioned and its flags change. Read the reference page for the installed version before use.

### Supabase CLI

```bash
supabase login                              # personal access token, kept in the owner's environment
supabase link --project-ref <project-ref>   # once per machine
supabase migration list --remote            # compare local and remote history
supabase db push --dry-run --remote         # print what would be applied, apply nothing
supabase db push --remote                   # apply pending migrations, asks for confirmation
supabase migration list --remote            # confirm the new id appears on both sides
```

`db push` applies the migrations missing from `supabase_migrations.schema_migrations` in order and
records each one. It prompts for confirmation and defaults to No. Use `--password` only through the
owner's own shell, never in a file. Apply one reviewed migration at a time: when several are
pending, `db push` applies all of them, so review and push each one before adding the next file.

Whether `db push` accepts the repo's `NNNN_name.sql` names (for example `0001_core_tables.sql`) is
**unconfirmed** in the CLI documentation, which describes `<timestamp>_<name>.sql`. The CLI source
suggests it reads any leading digits before the first underscore as the version. Verify with
`supabase db push --dry-run --remote` before the first real push (see `docs/p16-5-runbook.md`, 6.2).
A timestamp file created by
`supabase migration new` would break the repo's `file-name` lint rule, so name new migration files
by hand.

### Dashboard SQL editor

Paste one reviewed file, run it, and note the result. The reference warns that changes made in the
SQL editor bypass the migration history and can make a later `db push` fail with sync errors. After
using the editor, record the version with `supabase migration repair <version> --status applied --remote`
([CLI reference](https://supabase.com/docs/reference/cli/supabase-migration-repair)). The CLI
reference shows the version as the leading number of the file name (a timestamp such as
`20230103054303`), so for `0004_grants_and_policies.sql` the version would be `0004`. The reference only
shows timestamp versions. The CLI source suggests any run of digits before the first underscore
is accepted as the version, but this is **unconfirmed**, so check that `0004` is accepted. Check with `supabase migration list --remote` after the repair. The repair updates the
history table only. It runs no SQL.

## Application log

Copy one row per migration. Fill it in only when the migration has actually been applied and the
suite has run. Placeholders in angle brackets show the format. This table is empty until the
owner applies a migration.

| Migration id | Reviewer | Date | Applied by | Method | Export recorded | Result | Suite result |
| ------------ | -------- | ---- | ---------- | ------ | --------------- | ------ | ------------ |

Template for one row:

| Migration id  | Reviewer | Date           | Applied by | Method               | Export recorded        | Result           | Suite result     |
| ------------- | -------- | -------------- | ---------- | -------------------- | ---------------------- | ---------------- | ---------------- |
| `<NNNN_name>` | `<name>` | `<YYYY-MM-DD>` | `<name>`   | `<CLI or dashboard>` | `<not needed or note>` | `<ok or failed>` | `<pass or fail>` |

Rules for the log: one row per applied migration, in order. A failed attempt is a row with result
`failed`, followed by a new migration (never an edit). The suite result is required before the
migration counts as applied (R-14.6 AC8).
