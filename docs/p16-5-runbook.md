# P16.5 runbook: apply the Supabase migrations and run the access-control suite

**Status: prepared, not executed. P16.5 remains pending until the owner supplies evidence.**

Nothing in this document has been run. The Supabase project does not exist yet (P15.8 is not
complete), no migration has been applied, and the access-control suite has never run against a
database. Every command and expected result below is written from the repository files and the
Supabase and PostgreSQL pages listed under "Sources read". Anything not confirmed on a page is
marked **unconfirmed**. Do not treat an unconfirmed item as fact: read the live Dashboard or
`--help` output and record what you see.

Preparing this runbook does not tick P16.5. The task is done only when the evidence checklist
at the end is returned (acceptance criteria quoted there).

This document holds placeholders only. Never write a real project reference, project URL, key,
token, password or email address into it, into `docs/migrations.md`, or into a pull request.
`<project-ref>`, `<publishable key>` and similar are placeholders you replace on your own machine.

Related files: `docs/migrations.md` (review checklist, application log, free-plan facts),
`supabase/README.md` (apply order, access matrix), `supabase/verification/catalog_checks.sql`
(the 16 read-only queries, numbered 1 to 16 plus 5b), `docs/access-control-tests.md` (the suite),
`supabase/fallback/provenance_world_fk_fallback.sql`, `design.md` 5.13, 3.5.2 and 12.1, and
`tasks.md` P15.8 and P16.5.

## 1. Who does what

- The project owner does every step. No agent, CI job or hook applies a migration or holds a
  credential that can change the database (design 5.13, R-14.6).
- All commands run on the owner's machine, with the repository root as the working directory
  unless a step says otherwise.
- Use the secret key and the database password only in your own shell or password manager. Never
  paste them into chat, a file in the repository, a screenshot or a pull request.

## 2. Prerequisites (P15.8, not yet done)

P15.8 is owned by the owner and has not been completed. P16.5 depends on it (`tasks.md`: Deps
P16.4, P16.16, P15.8). Nothing here assumes the project exists. Complete this section first.

`docs/auth-configuration.md`, which P15.8 names as the configuration checklist, does **not exist
in the repository at the time of writing**. Use `tasks.md` P15.8 and `design.md` 3.5.2 and 5.13
until it exists.

### 2.1 Tools on the owner machine

| Tool                | Needed for                                                                                 | Check                                                |
| ------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Node.js 22.12 to 22 | `npm run test:access-control`, `npm run check:migrations` (`package.json` `engines`)       | `node --version`                                     |
| `npm install` done  | The suite imports `@supabase/supabase-js` from the repository                              | `npm ci` at the repository root                      |
| Supabase CLI        | Only the CLI route in section 6 and the dump in section 6.4                                | `supabase --version`, then `supabase db push --help` |
| Container runtime   | `supabase db dump` runs `pg_dump` in a container ([CLI reference](#sources-read), db dump) | Only if you take a dump                              |
| Git                 | Confirming the env file is ignored, and that the working tree is clean before and after    | `git status`                                         |

The CLI reference page read for this runbook documents `--remote` as the flag that targets the
linked project, and says `--linked` and `--project-ref` still work in the current version but are
deprecated. Older CLI versions may only know `--linked`. **Read `supabase db push --help` for your
installed version and use the flag it lists.** The commands below use `--remote`.

### 2.2 Create the project (Dashboard)

The page for creating a project in the Dashboard was **not read** for this runbook (**unconfirmed**
wording of the create form). Create the project in the Supabase Dashboard and record these choices:

1. One project only (decision D3). A free plan allows two active projects ([Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq), cited in `docs/migrations.md`).
2. Region. Confirmed: each project has one primary region and **it cannot be changed after creation**; moving means migrating to a new project ([Available regions](https://supabase.com/docs/guides/platform/regions)). Choose it with your users and data-residency needs in mind before you click create. Region choice is not proof of regulatory compliance (same page).
3. A database password chosen at creation. Store it in your password manager only. The CLI can read it from the `SUPABASE_DB_PASSWORD` environment variable ([CLI reference](#sources-read), link). Whether the create form or a later settings page sets it is **unconfirmed**.
4. Note the project reference (the `<project-ref>` part of the project URL). It is not a secret, but do not write it into the repository either.

### 2.3 Settings the app and the suite expect

Record each result (done, value, date) in your own notes. Record non-secret facts in
`docs/auth-configuration.md` when it exists.

| Setting                           | Expected value                                                                                                                | Where                                                                 | Status of the instruction                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email provider on                 | On (`tasks.md` P15.8)                                                                                                         | Dashboard, Authentication, Sign In / Providers                        | Page list confirmed ([General configuration](https://supabase.com/docs/guides/auth/general-configuration))                                                                       |
| Confirm email                     | On. "Users will need to confirm their email address before signing in for the first time."                                    | Email provider settings                                               | Confirmed (General configuration)                                                                                                                                                |
| Minimum password length           | At least 8 (`tasks.md` P15.8, R-13.9)                                                                                         | Authentication settings                                               | **Unconfirmed** location. The Passwords page returned no match for "minimum" when read.                                                                                          |
| Email templates                   | Confirmation and recovery, neutral text, contain `{{ .Token }}` (design 3.5.2)                                                | Dashboard, Authentication, Email Templates                            | Page exists (General configuration). Template text is a P15.8 and P15.12 task.                                                                                                   |
| Site URL                          | `https://<production-origin>` (the default Vercel domain)                                                                     | Dashboard, Authentication, URL Configuration                          | Confirmed: Site URL is the default redirect and is "critical for email confirmations and password resets" ([Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)) |
| Redirect allow-list               | `https://<production-origin>/**` and `http://localhost:<dev-port>/**`. Prefer exact paths in production. Review any wildcard. | Same page                                                             | Confirmed wildcard syntax and the recommendation to set exact paths (Redirect URLs). Design 12.1 says to review wildcard preview URLs.                                           |
| Custom SMTP                       | Not required for P16.5. Configured in P15.12 (design 3.5.2).                                                                  | Dashboard, Authentication, SMTP                                       | The suite never sends email (section 9).                                                                                                                                         |
| Auth email rate limit             | Reviewed after SMTP is set                                                                                                    | Dashboard, Authentication, Rate Limits                                | The Rate limits page says 2 emails per hour with the built-in provider. Design 3.5.2 says a default of 30 per hour applies. **They disagree.** Read the live value.              |
| Data API                          | Enabled (the app and the suite use the REST API)                                                                              | Dashboard, Integrations, Data API (overview toggle "Enable Data API") | Confirmed ([Securing your API](https://supabase.com/docs/guides/api/securing-your-api))                                                                                          |
| "Automatically expose new tables" | Either value works. 0004 grants explicitly. Record the value.                                                                 | Dashboard, Data API settings                                          | Confirmed setting exists (Securing your API)                                                                                                                                     |
| Publishable key                   | Exists. Copy it for `VITE_SUPABASE_PUBLISHABLE_KEY` (app) and `ACCESS_CONTROL_PUBLISHABLE_KEY` (suite).                       | Dashboard, Settings, API Keys, or the Connect dialog                  | Confirmed ([API keys](https://supabase.com/docs/guides/api/api-keys))                                                                                                            |
| Secret key                        | Create one for the suite. Owner machine only. Never `VITE_`-prefixed.                                                         | Dashboard, Settings, API Keys                                         | Confirmed. The page says to create keys there if none exist.                                                                                                                     |
| Project URL                       | `https://<project-ref>.supabase.co`                                                                                           | Connect dialog                                                        | Confirmed form (API keys page example)                                                                                                                                           |
| Storage global file size limit    | 50 MB or the platform maximum for the plan. Read it, see section 8.                                                           | Dashboard, Storage, Settings                                          | Confirmed (Storage upload limits)                                                                                                                                                |

The app reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` only
(`src/adapters/cloud/supabaseConfig.ts`). The secret key never goes in a `VITE_` variable or a
`.env*` file that the build reads (`npm run check:supabase-env` fails the build if it does).

Legacy `anon` and `service_role` JWT keys may also be shown. Supabase says it is deprecating them
in early 2027 and that both systems work at the same time ([API keys](https://supabase.com/docs/guides/api/api-keys)).
Use the publishable and secret keys. The suite refuses keys that look swapped (section 9).

### 2.4 Gate A: project is ready

Do not continue until every row of 2.3 that says "Expected" is done and you have a project in the
active (not paused) state. A paused project cannot be migrated (`docs/migrations.md`).

## 3. Migration inventory and order

Apply in this order, one file at a time. Files are in `supabase/migrations/`. Each continues
numbering without gaps (`npm run check:migrations` enforces `file-name` and `file-order`).

| Order | File                                    | Creates or changes                                                                                                            | Idempotent                                                                                  |
| ----- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 0001  | `0001_core_tables.sql`                  | `worlds`, `entities`, `relationships`, `world_layouts`, `scenarios`, `scenario_results`, `impact_reports`. RLS enabled.       | Largely (`if not exists` and similar). Not guaranteed.                                      |
| 0002  | `0002_provenance_tables.sql`            | `provenance_events`, `anchor_transactions`, `verification_checks`. Uses `on delete set null (world_id)` (PostgreSQL 15+).     | Largely                                                                                     |
| 0003  | `0003_files_and_notices.sql`            | `source_files`, `world_backups`, `app_notices`. `world_backups` uses `on delete set null (world_id)` (PostgreSQL 15+).        | Largely                                                                                     |
| 0004  | `0004_grants_and_policies.sql`          | Revokes, grants and RLS policies on all 13 tables.                                                                            | **No.** It has no `drop policy if exists`. A second run fails with "policy already exists". |
| 0005  | `0005_triggers.sql`                     | Trigger functions and 15 triggers. No `SECURITY DEFINER`.                                                                     | Largely (`create or replace function`)                                                      |
| 0006  | `0006_storage_buckets_and_policies.sql` | Buckets `source-csv` and `backups` (private), three `storage.objects` policies. Bucket rows use `on conflict (id) do update`. | Buckets (`on conflict`) and policies (`drop policy if exists` first).                       |

"Largely" means the file contains idempotency constructs, not that re-running is supported. The
rule is forward-only (`docs/migrations.md`): never re-run a file to repair a half-applied state.
Fix it with a new migration (section 11).

None of the six files contains a destructive statement, so no `destructive-ok` header exists and
no pre-migration export is **required**. The first application is on an empty project, so there is
no data to lose. The optional baseline dump in 6.4 is a convenience, not a gate.

Tables in the catalog queries: `worlds`, `entities`, `relationships`, `world_layouts`,
`scenarios`, `scenario_results`, `impact_reports`, `provenance_events`, `anchor_transactions`,
`verification_checks`, `source_files`, `world_backups`, `app_notices` (13).

## 4. Step 0: static checks on the repository

Working directory: repository root. These need no database and no network.

```sh
git status
git log --oneline -5
npm ci
npm run check:migrations
npm run test:access-control
```

Expected: `git status` clean on the branch you are applying from. `check:migrations` prints
`Migration lint passed: 6 file(s) checked.` The last command is the **dry run** of the suite
(section 9.2). It lists cases and makes no network call.

## 5. PostgreSQL version check and decision

Run this **before applying 0002** (and by habit before 0001, so a wrong server is caught early).

Dashboard, SQL Editor, new query. Run each statement and note the result:

```sql
select version();
show server_version;
```

The Dashboard also shows the Postgres version in project General settings
([Upgrading](https://supabase.com/docs/guides/platform/upgrading) says service versions are listed
there). Record both.

Why: 0002 and 0003 use `foreign key (world_id, user_id) references worlds (id, user_id) on delete
set null (world_id)`. The PostgreSQL 15 `CREATE TABLE` page documents `SET NULL [ ( column_name
[, ... ] ) ]` for `ON DELETE`. The PostgreSQL 14 page has no column list there (read on
[docs/15](https://www.postgresql.org/docs/15/sql-createtable.html) and
[docs/14](https://www.postgresql.org/docs/14/sql-createtable.html)). On 14 or older that clause is a
syntax error.

### Decision rule

| Major version in `show server_version` | Action                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 15 or higher                           | Proceed with 0001 to 0006 unchanged. Do not use the fallback file.                                                     |
| Below 15                               | Stop. Do not run 0002 or 0003. Adopt the fallback as described in 5.1, through a reviewed pull request, then continue. |

Record the full `version()` string and the decision in your application log notes. A current
project is unlikely to be below 15, but the check is cheap and is part of P16.5.

### 5.1 Adopting the fallback (only if the major version is below 15)

Because nothing has been applied, the forward-only rule does not yet bind 0002 and 0003. They may
be edited **before their first application** in a reviewed change. After a file has been applied it
is never edited. Header of `supabase/fallback/provenance_world_fk_fallback.sql` is the source for
the steps below.

Files that change (one pull request, owner approves, authorized before anything is applied):

1. `supabase/migrations/0002_provenance_tables.sql`: remove the constraint
   `provenance_events_world_owner_fkey` (the composite foreign key with `on delete set null (world_id)`).
   Keep the `world_id` column and keep the composite unique key on `worlds (id, user_id)` that other
   tables use.
2. `supabase/migrations/0003_files_and_notices.sql`: remove `world_backups_world_owner_fkey` only.
   **Do not touch** `source_files_world_owner_fkey`; it is not a set-null key.
3. New file `supabase/migrations/0007_provenance_world_fk_fallback.sql`, a copy of the fallback
   file with these edits:
   - Uncomment both `alter table ... drop constraint if exists` lines (harmless when the
     constraints are already gone, and they match the header's instruction).
   - Keep the two plain `add constraint ... foreign key (world_id) ... on delete set null`
     statements, the function `public.require_world_owner_match()` (`security invoker`,
     `set search_path = ''`) and the two triggers.
   - Append `revoke all on function public.require_world_owner_match() from public, anon, authenticated;`
     (the form 0005 uses) so the new function follows the rule the other trigger functions follow
     (`supabase/README.md`, "Every trigger function ... EXECUTE ... revoked").
   - Add a header comment naming the file's purpose and that it replaces the composite keys.
4. Name and number: `0007` because it must run **after 0004** (the trigger relies on the `worlds`
   select policy that 0004 creates, per the fallback header) and numbering has no gaps.
5. Keep the repository consistent in the same pull request. These are code and doc changes outside
   this runbook, and they need their own review and test run:
   - `scripts/security-matrix.repo.test.ts` reads every migration and fails once 0007 is added,
     in two assertions: "has exactly the matrix triggers" (it expects no triggers on
     `provenance_events` and only `block_user_id_change` and `file_state_guard` on `world_backups`)
     and "fires every trigger before the row change, per row" (it requires
     `before (insert|update) on public.<table> for each row`, while the fallback triggers are
     `before insert or update of world_id, user_id`). Add the two 0007 triggers and the new function
     to the matrix, with a matching exception for the trigger event form. Other repository tests
     that read 0002 and 0003 (for example `scripts/migrations.repo.test.ts`) and the
     `scripts/lib/migrations.ts` rules may also need changes if the lint objects to the new file;
   - `supabase/verification/catalog_checks.sql`: query 10 then expects 17 triggers (15 plus
     `provenance_events_world_owner` and `world_backups_world_owner`). Query 12 filters only
     `confdeltype = 'n'`, so under the fallback it returns **two rows**, one for
     `provenance_events_world_fkey` and one for `world_backups_world_fkey` (the plain keys with
     `on delete set null`), and no `*_world_owner_fkey` rows. Update query 12's `Expected` comment
     in the same pull request (it currently says the rows do not appear, which is ambiguous);
   - `supabase/README.md` trigger matrix lists the two new triggers;
   - `supabase/README.md` and `docs/migrations.md` mention the change.
   - Run `npm run check:migrations`, `npm run check:security`, `npm test`.
6. Apply order becomes 0001, 0002, 0003, 0004, 0005, 0006, 0007. Apply 0006 and 0007 back to back,
   and run the suite only after 0007. Between 0002 and 0007 the two tables have no world key. The
   project is empty and no user exists yet, so there is nothing to protect in that window.

If 0002 was run on an old server before you checked (the run failed on the syntax error), do not
guess the state. Run the table list query in 7.2 and compare. Whether a failed file in the SQL
Editor rolls back as a whole is **unconfirmed**. On an empty project the owner may decide to remove
the leftover tables by hand, record that as a failed row in the log, and continue from the edited
files. That deletes nothing of value but is a destructive action, so confirm the project is empty
first.

## 6. Applying migrations, one at a time

Gate sequence for **each** file `N` (0001, then 0002, and so on). Do not start `N+1` until every
step passes:

1. **Review.** Read the SQL against the 10-point checklist in `docs/migrations.md` ("Review
   checklist"). Run `npm run check:migrations`. A lint pass does not replace reading.
2. **Export.** For these six files, "not needed" (no destructive statement, empty project).
   Confirm no `destructive-ok` header and write "not needed" in the log. For any later file that
   drops or rewrites data, export first (6.4) and record it.
3. **Apply** with Route A or Route B below.
4. **Verify** with the queries named in section 7 for that file.
5. **Record** a row in the application log (section 10), result `ok` or `failed`.
6. Only after the suite has passed (section 9) does a migration count as applied (R-14.6 AC8).
   The per-file catalog verification is a gate for moving on, the suite is the gate for "applied".

### 6.1 Route A: Dashboard SQL Editor (default, applies exactly one file)

1. Dashboard, SQL Editor, new query.
2. Open the file from your local clone, copy the **entire** file, paste, run once.
3. Read the result pane. Any error means stop: do not run the file again. Go to section 11.
4. The migration-history table is not updated by the editor. The Supabase pages warn that changes
   made in the SQL editor bypass the migration history and can cause `db push` to fail with sync
   errors ([Deploy database migrations](https://supabase.com/docs/guides/deployment/database-migrations)).
   Choose one:
   - **Do not use `db push` for these files at all.** The application log in `docs/migrations.md`
     is then the only record. Simple, and nothing later can re-apply 0001 by mistake. Or
   - **Record the version** with `supabase migration repair` (6.3), after linking (6.2).

   If you ever link and push without repairing, `db push` will try to apply every file again and
   fail on "relation already exists" or "policy already exists". Run `supabase db push --dry-run --remote`
   first (6.2) so you see the list before anything runs.

### 6.2 Route B: Supabase CLI (secondary route)

Route A (6.1) is the primary route. Use this route only if you want the CLI history to be filled
in directly. Parts of it are **unconfirmed** against the documentation (marked below), so check
each point on the first run.

Preconditions, checked against the [CLI reference](#sources-read):

- `supabase init` creates the project config in `supabase/` (the current page names
  `supabase/config.jsonc`; older CLI versions create `config.toml`). This repository has no config
  file today. The `link` page says PostgREST configuration "is validated against your local
  configuration file", but whether `link` and `db push` work without one is **unconfirmed**.
  Try `supabase link` first. If it asks for a config, run `supabase init` (it does not touch
  `supabase/migrations/`; if it offers to overwrite anything, answer no) and leave the generated
  file uncommitted unless the owner decides otherwise in a reviewed change.
- The CLI may also write local state under `supabase/.temp/` after `link`. The pages read do not
  document this, and `.gitignore` does not cover it, so it is **unconfirmed**. Expect `git status`
  to show new untracked files after `init` and `link`. Do not commit them, and do not run
  `git add -A`. If `supabase/.temp/` appears, adding it to `.gitignore` is a separate reviewed change.

Working directory: repository root. Commands as documented in the
[CLI reference](#sources-read):

```sh
supabase login
supabase link --project-ref <project-ref>
supabase migration list --remote
supabase db push --dry-run --remote
supabase db push --remote
supabase migration list --remote
```

- `supabase login` stores a personal access token in the OS keyring, or in a file under
  `<SUPABASE_HOME or ~/.supabase>/access-token` if no keyring exists. `--no-browser` and `--token`
  exist. `SUPABASE_ACCESS_TOKEN` can replace the login (confirmed on the page). Do not store the
  token in the repository.
- `supabase link` accepts the ref as an argument (`supabase link <ref>`); `--project-ref` "still
  works". It may ask for the database password, which it saves in native credentials storage if
  available. `SUPABASE_DB_PASSWORD` avoids the prompt.
- `db push --dry-run` prints the migrations that would be applied and applies nothing. Without
  `--dry-run` it lists what it will do and "asks once for confirmation, defaulting to No". `--yes`
  skips the prompt; do not use it for a manual gate. `-p/--password` exists; prefer the environment
  variable so the password is not in your shell history.
- `db push` applies **every** pending file. It has no "apply only the next one" flag on the page
  read (flags listed: `--dry-run`, `--include-all`, `--include-roles`, `--include-seed`,
  `--password`, `--remote`, `--skip-vault`, `--stack`). To keep the one-at-a-time rule, hold the
  later files out of the directory for the push, then put them back:

  ```sh
  mkdir ../dw-held-migrations            # outside the repository
  mv supabase/migrations/0002_* supabase/migrations/0003_* supabase/migrations/0004_* \
     supabase/migrations/0005_* supabase/migrations/0006_* ../dw-held-migrations/
  supabase db push --dry-run --remote    # must list only 0001
  supabase db push --remote
  mv ../dw-held-migrations/* supabase/migrations/
  git status                             # no changes under supabase/migrations
  ```

  The check after moving back is: `git status` shows **no change under `supabase/migrations/`**
  (the CLI-generated files named above may still appear as untracked, which is expected).
  **If `db push` fails, move the held-back files back before anything else**
  (`mv ../dw-held-migrations/* supabase/migrations/`), confirm with `git status`, and only then
  investigate. Never leave the repository with files held out. Then run `supabase migration list --remote`
  to see what the history records.

  Adjust the `mv` list for the file you are applying (on the second pass hold back 0003 to 0006).
  This is a manual workaround, not a documented feature. If you prefer to avoid moving files, use
  Route A.

- **File names are an open question.** The CLI page says migration files "follow the pattern
  `<timestamp>_<name>.sql`" and that "only the timestamps are compared". This repository uses
  `NNNN_name.sql`. The existing note in `docs/migrations.md` says the CLI reads leading digits
  before the first underscore as the version. **That is not confirmed on the pages read for this
  runbook.** Check it with `supabase db push --dry-run --remote` and `supabase migration list --remote`
  before the first real push. If the CLI rejects the names, use Route A. Do not rename the files to
  timestamps: that would break the repository's `file-name` lint rule.
- The `supabase migration new` command creates timestamp names. Do not use it for this repository.

### 6.3 Recording a Route A application in the CLI history (optional)

After linking (6.2), for a file you applied by hand:

```sh
supabase migration repair 0001 --status applied --remote
supabase migration list --remote
```

`migration repair` accepts `--status applied` or `--status reverted`, asks for confirmation on a
hosted project, and "updates the tracking table only". It runs no SQL (confirmed on the page).
Whether the version `0001` (rather than a timestamp) is accepted is **unconfirmed**, same as the
file names above. If it fails, skip the repair and rely on the log.

### 6.4 Optional dump (baseline or before a destructive migration)

```sh
supabase db dump --remote -f <path-outside-the-repository>/schema-<date>.sql
supabase db dump --remote --data-only -f <path-outside-the-repository>/data-<date>.sql
```

- The default dump has no data or custom roles, and it excludes Supabase-managed schemas (`auth`,
  `storage` and extension schemas). It runs `pg_dump` in a container, so a container runtime must be
  running. It never asks for confirmation. Flags `--data-only`, `-f/--file`, `--dry-run`, `-s/--schema`
  and `-p/--password` are on the page.
- **A dump does not contain Storage objects**, and `storage` is excluded from the default
  schema dump, so the bucket rows and `storage.objects` policies from 0006 are not in it. Keep the
  migration files as the source for those.
- Keep dumps outside the repository and out of any shared folder. Do not commit them.
- Free-plan backups are not something to rely on. `docs/migrations.md` lists what each page says,
  and the Database overview page now says daily backups are on "every project". **The pages
  disagree. Treat the Free plan as having no backup you can rely on.**

## 7. Verification after each file

Source: `supabase/verification/catalog_checks.sql`. Paste the whole file, or a single query, into
the SQL Editor. Every statement is a `SELECT`. The "Expected" lines below summarise that file. If
this runbook and the SQL file ever differ, the SQL file is the source and this document is the one
to correct.

### 7.1 What to run after which migration

| After | Run queries          | Expected                                                                                                                                                                                                                                                                                   |
| ----- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0001  | 1, 2                 | Query 1: 7 rows, all `rls_enabled = true`. Query 2: 0 rows.                                                                                                                                                                                                                                |
| 0002  | 1, 2, 12             | Query 1: 10 rows, all true. Query 2: 0 rows. Query 12: one row, `provenance_events_world_owner_fkey`, `confdeltype = 'n'`.                                                                                                                                                                 |
| 0003  | 1, 2, 12             | Query 1: 13 rows, all true. Query 2: 0 rows. Query 12: two rows, `provenance_events_world_owner_fkey` and `world_backups_world_owner_fkey`, both `'n'` (under the fallback: the 0007 plain keys `provenance_events_world_fkey` and `world_backups_world_fkey` appear instead, after 0007). |
| 0004  | 3, 4, 5, 5b, 6, 7, 8 | Queries 3, 5, 5b, 6: 0 rows. Query 4: every row `roles = {authenticated}`. Query 7 and 8: match the matrix in `supabase/README.md` (below).                                                                                                                                                |
| 0005  | 9, 10, 11            | Query 9: 0 rows. Query 10: the 15 triggers, all `tgenabled = 'O'`. Query 11: only `world_import_guard` has `counts_rows = true`, no `quota_like_name = true`.                                                                                                                              |
| 0006  | 13, 14, 15, 16       | Query 13: 2 rows. Query 14: 3 rows. Query 15: `true`. Query 16: read it (below).                                                                                                                                                                                                           |
| All   | all 16 (and 5b)      | Run the whole file once after 0006 and keep the output for the evidence pack.                                                                                                                                                                                                              |

Before 0004, queries 5, 5b and 6 may return rows for `anon`. The Securing-your-API page says new
objects in `public` on existing projects receive default privileges for `anon`, `authenticated`
and `service_role` (this depends on the project's Data API settings). RLS is on with no policy
until 0004, so those tables return no rows to any client. 0004 revokes `anon` and grants
`authenticated` only what is listed. **Query 5, 5b and 6 must be 0 rows after 0004. That is the
check that matters.**

Details of the expected results:

- **Query 1.** One row per `public` table, `rls_enabled = true` for all 13 after 0003. Any other
  table that appears must also be true.
- **Query 3.** No policy has role `anon` or `public` in `public` or `storage`. 0 rows.
- **Query 4.** At least one policy per table. `app_notices` has only `select`. All `roles =
{authenticated}`.
- **Query 7.** Table-level privileges of `authenticated`: `worlds`, `world_layouts`, `scenarios`,
  `source_files`, `world_backups`: delete, insert, select. `anchor_transactions`, `entities`,
  `relationships`, `verification_checks`: insert, select. `scenario_results`, `impact_reports`,
  `provenance_events`: delete, insert, select. `app_notices`: select. No `UPDATE`,
  `TRUNCATE`, `REFERENCES` or `TRIGGER` row anywhere.
- **Query 8.** Column `UPDATE` grants: `worlds` (name, description, flow_types, import_status,
  dataset_hash, entity_count, relationship_count), `world_layouts` (positions), `scenarios` (name,
  changes, flow_types), `anchor_transactions` (receipt, block_number, confirmed_at), `source_files`
  (upload_state), `world_backups` (upload_state). Never `user_id`, `id`, `world_id` or `revision`.
- **Query 10.** Fifteen triggers, all enabled (`O`): `anchor_transactions_block_user_id_change`,
  `anchor_transactions_tx_guard`, `entities_import_guard`, `relationships_import_guard`,
  `scenarios_block_user_id_change`, `scenarios_bump_revision`, `source_files_block_user_id_change`,
  `source_files_file_state_guard`, `world_backups_block_user_id_change`,
  `world_backups_file_state_guard`, `world_layouts_block_user_id_change`,
  `world_layouts_layout_versioning`, `worlds_block_user_id_change`, `worlds_bump_revision`,
  `worlds_import_guard`.
- **Query 13.** Two rows. `source-csv`: `public = false`, `file_size_limit = 10485760`,
  `text/csv`, `text/plain`, `application/vnd.ms-excel`. `backups`: `public = false`,
  `file_size_limit = 50000000`, `application/json`, `application/gzip`. No other bucket is public.
- **Query 14.** Three policies on `storage.objects`, all `roles = {authenticated}`: "own files
  read" (select), "own files insert" (insert), "own files delete" (delete). No update policy.
- **Query 15.** `rls_enabled = true`. The 0006 header says it is **not stated** on the Storage page
  that RLS is already on for `storage.objects`; this query is where you confirm it.
- **Query 16.** Supabase manages default privileges on `storage`, so read the output, do not assume.
  Any `anon` row is acceptable only if query 3 returns 0 rows (so RLS still denies).

If any query differs from its expectation, stop, do not continue, and go to section 11. Do not
change the Expected comment to match a wrong result.

Optional, informational (from the Securing-your-API page): the default privileges new objects in
`public` receive on this project.

```sql
select
  case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' end as object_type,
  a.grantee::regrole as role,
  string_agg(a.privilege_type, ', ' order by a.privilege_type) as privileges
from pg_default_acl d
cross join lateral aclexplode(d.defaclacl) a
where d.defaclrole = 'postgres'::regrole
  and d.defaclnamespace = 'public'::regnamespace
  and a.grantee in ('anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole)
group by 1, 2
order by 1, 2;
```

### 7.2 Helper queries

List the tables that exist in `public` (use after a failed file, to see how far it got):

```sql
select table_name from information_schema.tables
where table_schema = 'public' order by table_name;
```

Read the Postgres role and Storage permissions (standard PostgreSQL functions, not read from a
Supabase page). Use when a Storage statement fails (section 8):

```sql
select current_user;
select has_schema_privilege(current_user, 'storage', 'USAGE') as storage_usage,
       has_table_privilege(current_user, 'storage.buckets', 'INSERT') as buckets_insert,
       pg_get_userbyid(c.relowner) as objects_owner
from pg_class c
where c.oid = 'storage.objects'::regclass;
```

## 8. Storage notes (0006)

- 0006 inserts into `storage.buckets` and creates policies on `storage.objects`. The SQL Editor
  runs as the project's database role. Whether that role may write `storage.buckets` and create
  policies on `storage.objects` is **unconfirmed** for this project, and is one of the checks that
  `supabase/README.md` assigns to P16.5. The Storage schema page read earlier says the schema is
  "otherwise read-only" apart from the documented columns (`supabase/README.md`, Sources). The
  buckets doc says `insert into storage.buckets` is the SQL way to create a bucket.
- If 0006 fails with a permission error, use 7.2 and record `current_user`, the three booleans and
  the `objects_owner`. Do not grant yourself broader rights to force it through. Record the failure
  as a `failed` row and decide with the maintainers: options are a new fix-forward migration, or
  creating the buckets in the Dashboard Storage page and adding the three policies in the Dashboard
  policy editor with exactly the SQL of 0006 (then verify with queries 13 and 14 and record in the
  log that Dashboard was used). Do not edit 0006 after it has been applied.
- **Global upload size limit.** Dashboard, Storage, Settings, "Global file size limit". On the Free
  plan it cannot exceed 50 MB; a per-bucket limit cannot exceed the global one ([Storage upload
  limits](https://supabase.com/docs/guides/storage/uploads/file-limits)). The `backups` bucket
  asks for 50000000 bytes, which stays within the limit under either reading. **Whether the
  Dashboard's "50 MB" means 50,000,000 or 52,428,800 bytes is unconfirmed.** Read the value shown, then read query 13's `file_size_limit`
  for `backups` and note any difference (for example if the platform clamps or rejects the value).
  Record both numbers.
- The suite checks Storage with the publishable key and two test users only (section 9). Query 16
  covers `anon` grants on `storage.objects` and `storage.buckets`.

## 9. Access-control suite

Full description: `docs/access-control-tests.md`. Files: `scripts/access-control/`.
Run it only after 0006 (and 0007 if the fallback was used), and only from the owner's machine.
It creates two confirmed test users with the secret key, uses their own sessions for all data
work, and deletes them in a `finally` block.

### 9.1 Environment file (placeholders only)

Create `.env.access-control.local` at the **repository root** (git-ignored by `.env*`), or export
these in your shell. The values below are placeholders:

```sh
ACCESS_CONTROL_SUPABASE_URL=https://<project-ref>.supabase.co
ACCESS_CONTROL_PUBLISHABLE_KEY=<publishable key>
ACCESS_CONTROL_SECRET_KEY=<secret key>
ACCESS_CONTROL_EMAIL_DOMAIN=<a domain you control>
ACCESS_CONTROL_CONFIRM_PROJECT_REF=<project-ref>
```

Check before running:

```sh
git check-ignore -v .env.access-control.local    # must print a matching ignore rule
git status                                        # the file must not be listed
```

Rules: the secret key is for this suite only, never `VITE_`-prefixed, never committed, never
shared. The suite uses it for three operations (create users, delete users, remove its own
recorded Storage objects). `ACCESS_CONTROL_CONFIRM_PROJECT_REF` must equal the reference in the
URL. The email domain is only used to build namespaced test addresses (`ac-<runId>-a@<domain>`
and `-b@`); the suite sends no email, so email delivery settings do not affect it.

### 9.2 Dry run (no network, no environment needed)

```sh
npm run test:access-control
```

Lists every case id, area and description and every manual check. Exit code 0. Always run it first
and read the list.

### 9.3 Live run

```sh
npm run test:access-control -- --i-understand-this-touches-the-project
```

Exit codes: 0 all passed (or dry run), 1 a case or the cleanup failed, 2 refused (missing flag,
variable, bad URL, mismatched reference, swapped or identical keys). A refusal message never
prints a key.

If the process is killed, replay the record with the same flag and `--cleanup <runId>`
(`docs/access-control-tests.md`, "Run record and cleanup"). If cleanup fails, remove the listed
accounts by hand in the Dashboard Auth users list. If a `cross.app_notices.read_only` or
`anon.app_notices.denied` insert case reports the insert succeeded, delete rows with the message
`ac forged notice` in the SQL Editor by hand (known gap, same document).

The first live run is the first time the positive controls run. A failing control in that first run
points at the harness payload more than at the migrations (same document). Do not edit the SQL to
make a case pass. Share the output and decide.

### 9.4 Manual checks the suite lists

The dry run lists them with reasons: catalog queries (section 7, run), the browser route guard,
multi-tab sessions, local data on account switch, the repeat against the deployed configuration,
and the account-delete cascade. These need other tasks or manual steps. Note which you did.

### 9.5 What to share

Share (pasted or attached, secrets removed):

- the full printed result lines of the live run (case ids with pass or fail, the run id, the exit
  code). The run prints no keys. Read it once before sharing anyway;
- the dry-run list (optional);
- the output of `catalog_checks.sql` from section 7.

Do **not** share: `.env.access-control.local`, any key, token or password, the
`.access-control-runs/<runId>.json` record (git-ignored; it lists test account ids and paths), or
the project reference if you want it kept private (replace it with `<project-ref>`).

## 10. Recording the result

The owner edits these files in a pull request. The runbook does not, and the application log in
`docs/migrations.md` stays empty until then.

1. Add one row per applied migration, in order, to the **Application log** in `docs/migrations.md`
   (template there). A failed attempt is a row with `Result = failed`, followed by a new migration.
   The suite result is required before a migration counts as applied (R-14.6 AC8).

   | Migration id  | Reviewer | Date           | Applied by | Method               | Export recorded        | Result           | Suite result     |
   | ------------- | -------- | -------------- | ---------- | -------------------- | ---------------------- | ---------------- | ---------------- |
   | `<NNNN_name>` | `<name>` | `<YYYY-MM-DD>` | `<name>`   | `<CLI or dashboard>` | `<not needed or note>` | `<ok or failed>` | `<pass or fail>` |

   Use placeholders for anything identifying. No project reference, URL, key or password
   (`npm run check:migrations` scans `docs/migrations.md` for those patterns).

2. Put the PostgreSQL `version()` and `show server_version` result and the decision (proceed, or
   fallback adopted with its file name) in the same section, as plain text with no identifiers.
3. Change the status line at the top of `docs/access-control-tests.md` from "not yet run" to the
   date and the migration set it ran against (that file asks for this).
4. Change the "Status: not yet run" note at the top of `supabase/verification/catalog_checks.sql`
   only after the catalog queries were run and matched.
5. Attach the output (section 9.5) to the pull request.
6. Tick P16.5 in `tasks.md` only when the evidence checklist below is complete.

## 11. Forward-only recovery

Rules (`docs/migrations.md`): a migration is never edited after it is applied and never rolled
back. A mistake is fixed by a new reviewed migration with the next number. Down scripts, if any,
are for rehearsal and do not live in `supabase/migrations/`.

| Situation                                        | Do                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file failed and nothing in the catalog changed | Record a `failed` row. Fix the cause. If the file was never applied, a reviewed edit before first application is allowed; say so in the pull request. Then apply and record again.                                                                                                                                        |
| A file failed part-way, some objects exist       | Run 7.2 and the relevant 7.1 queries. Whether the SQL Editor or `db push` wraps a file in one transaction is **unconfirmed**; read the catalog, do not assume. Write a new migration `NNNN+1` that completes or corrects the state. Do not re-run the old file.                                                           |
| A file applied but a verification query differs  | Write a fix-forward migration. Record the old file as `ok` for application and the follow-up as a new row.                                                                                                                                                                                                                |
| Applied by hand and history is out of sync       | `supabase migration repair <version> --status applied --remote` (or `--status reverted` for a recorded-but-not-run version). It changes the history table only. `supabase migration list --remote` shows both sides. Page: [Deploy database migrations](https://supabase.com/docs/guides/deployment/database-migrations). |
| Remote changed directly and files do not match   | `supabase db pull --remote` captures the remote schema as a new migration file (page above). Review it like any other migration before committing.                                                                                                                                                                        |
| Data was lost or rewritten                       | The only recovery path is your own export (`docs/migrations.md`, "Pre-migration export"). Free-plan backups are not to be relied on. A dump excludes Storage objects.                                                                                                                                                     |
| Project paused                                   | Restore in the Dashboard (owner action). Free projects return on the latest minor Postgres version. The restore window is 1 year ([Upgrading](https://supabase.com/docs/guides/platform/upgrading)). Re-check the version (section 5) after a restore. No keep-alive job is added (D3).                                   |
| Test users left behind by a killed suite run     | Replay with `--cleanup <runId>` (section 9.3). Otherwise delete the listed users in the Dashboard.                                                                                                                                                                                                                        |
| A secret key was exposed                         | Rotate it. See [Rotate a leaked or compromised API key](https://supabase.com/docs/guides/security/rotate-leaked-api-keys) (linked from the API keys page; the page itself was not read).                                                                                                                                  |
| Restoring a dump into a new project              | The CLI page says restored tables get the target's default privileges, which can grant more than your dump. It gives `alter default privileges ... revoke all ... from anon, authenticated` statements to run first. Read that page before any restore.                                                                   |

Restoring a whole project is not part of P16.5.

## 12. Troubleshooting

Causes marked **unconfirmed** are standard behaviour or inference, not read on a Supabase page for
this runbook. Capture the **exact** error text and the file name before acting. Do not retry a
migration blindly.

| Symptom                                                                                      | Likely cause                                                                                                                                                                            | Action                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `permission denied for schema storage`, `must be owner of table objects`, or similar on 0006 | The SQL role does not have the right on the `storage` objects (**unconfirmed**; this is the check README assigns to P16.5).                                                             | Run the 7.2 role query, record the output, stop, and see section 8. Do not grant rights to force it.                                                                       |
| `policy "..." for table "..." already exists`                                                | Re-running a file that creates policies. 0004 has no `drop policy if exists`. Also a partial earlier run.                                                                               | Do not re-run. Run the section 7 queries to see what exists, then fix forward (section 11).                                                                                |
| `relation "..." already exists` (SQLSTATE 42P07)                                             | The file ran before (partly), or you applied by hand and then ran `db push` without a repair.                                                                                           | Same as above. Use `supabase db push --dry-run --remote` before any push, and repair history if needed (6.3).                                                              |
| `syntax error` near `set null (world_id)` in 0002 or 0003                                    | PostgreSQL below 15.                                                                                                                                                                    | Section 5.1.                                                                                                                                                               |
| `supabase login` or `link` fails, prompts for a token or password                            | No stored token, wrong database password, or no network.                                                                                                                                | Run `supabase login` again, or set `SUPABASE_ACCESS_TOKEN`. Set `SUPABASE_DB_PASSWORD` (page-confirmed variable). Exact error texts are **unconfirmed**; read the message. |
| `link` succeeds but `--remote` is not a recognised flag                                      | Older CLI that uses `--linked`.                                                                                                                                                         | Update the CLI, or use the flag shown by `supabase db push --help`.                                                                                                        |
| `db push` lists all six files again, or fails on history                                     | History table not updated for hand-applied files, or file names not recognised as versions.                                                                                             | Do not push. Section 6.2 and 6.3. Fall back to Route A and the log.                                                                                                        |
| `migration list` shows remote versions with no local file                                    | Remote history differs from the repository.                                                                                                                                             | `supabase migration repair ... --status reverted` for a recorded-but-wrong version (section 11).                                                                           |
| Suite exits 2 immediately                                                                    | Missing flag or variable, URL not `https://<ref>.supabase.co`, reference mismatch, keys swapped or identical.                                                                           | Read the message (it prints no key). Fix the env file (9.1).                                                                                                               |
| Suite case fails with `42501` on a table that should work                                    | A grant is missing (the 0004 grant for that table or column).                                                                                                                           | Run queries 7 and 8. Page: [Securing your API](https://supabase.com/docs/guides/api/securing-your-api) says a missing grant returns `42501`, with a hint naming the grant. |
| Suite reports `PGRST204` or "inconclusive"                                                   | The suite treats a 5xx, a network fault, `PGRST204` or a malformed request as inconclusive, not as a pass.                                                                              | Check project status (paused?), then re-run. A stale PostgREST schema cache is a possible cause (**unconfirmed**; not read on a Supabase page).                            |
| `429 Too Many Requests` or `over_email_send_rate_limit`                                      | Auth rate limits. Token endpoint: 150 requests per 5 minutes per IP. Sign-ups and sign-ins: 30 per 5 minutes per IP ([Rate limits](https://supabase.com/docs/guides/auth/rate-limits)). | Wait, then re-run. The suite signs in two users and sends no email.                                                                                                        |
| Confirmation email does not arrive (app registration)                                        | Built-in sender is limited (2 emails per hour on the Rate limits page; only team-member addresses until custom SMTP, design 3.5.2). Custom SMTP not yet set (P15.12). Spam folder.      | Not a P16.5 blocker: the suite creates confirmed users by the admin API. Fix under P15.12 and P15.13. Check Authentication logs in the Dashboard.                          |
| Cleanup failed, `cleanup-failed` status                                                      | A delete call failed.                                                                                                                                                                   | Delete the listed users by hand (Auth users list). Replay with `--cleanup <runId>`.                                                                                        |
| `docs/migrations.md` fails `check:migrations` after you edit it                              | A real reference, URL, key, token or password pattern is in the file.                                                                                                                   | Replace it with a placeholder. The scan rules are in `scripts/lib/migrations.ts` (`lintMigrationsDoc`).                                                                    |

## 13. Evidence checklist (return this to close P16.5)

Return each item, with secrets and identifiers replaced by placeholders. P16.5 acceptance, quoted
from `tasks.md`: **"all cases pass; migrations apply cleanly from an empty project; output attached
to the PR."** The task text adds: confirm the Postgres version (switching to the fallback if `SET
NULL (column)` is unsupported), log each application in `docs/migrations.md`, run the
access-control suite, and share the output.

- [ ] P15.8 done: project exists and is active; Auth settings (2.3) recorded; Data API on; publishable and secret keys exist; region noted.
- [ ] `select version();` and `show server_version;` results pasted, with the decision (proceed, or fallback adopted and its file name).
- [ ] The project was empty before 0001 (for example the table list from 7.2 showing no application tables).
- [ ] For each of 0001 to 0006 (plus 0007 if the fallback was used): date, method (CLI or Dashboard), result, the section 7 query output, and the application-log row.
- [ ] Full `catalog_checks.sql` output after the last migration, matching every Expected line (queries 1 to 16 and 5b). Query 16 read and explained if any `anon` row appears.
- [ ] Storage: Global file size limit value read from the Dashboard, and `file_size_limit` of both buckets from query 13.
- [ ] `npm run test:access-control` dry-run output (optional) and the **live run output**, all cases passing, exit code 0, cleanup completed (no `cleanup-failed`).
- [ ] Manual checks noted as done or deferred (9.4).
- [ ] Edited files in a pull request: `docs/migrations.md` log rows, `docs/access-control-tests.md` status line, and `supabase/verification/catalog_checks.sql` status note if you update it.
- [ ] Statement that no key, token, password or real project reference was committed (`npm run check:security` passes).
- [ ] Any deviation: failed attempts, fix-forward migrations, repair commands used, unconfirmed items resolved (write what you saw).

Until every box above is checked, P16.5 stays unticked.

## Sources read

Read with `web_fetch` while preparing this runbook. Items not listed here were not read.

| Page                                                                                                                                                    | Used for                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CLI reference, db push](https://supabase.com/docs/reference/cli/supabase-db-push)                                                                      | The CLI reference is one long page. `db push`, `link`, `login`, `migration list`, `migration repair` and `db dump` text and flags were read there (the `supabase-link`, `supabase-migration-list` and `supabase-db-dump` URLs return the same document). `supabase login` also confirms `--token`, `--no-browser`, `SUPABASE_ACCESS_TOKEN`. |
| [Deploy database migrations](https://supabase.com/docs/guides/deployment/database-migrations)                                                           | `login`, `link`, `db push --remote`, `migration list --remote`, `migration repair --status`, `db pull --remote`, the warning about editing the remote directly.                                                                                                                                                                             |
| [API keys](https://supabase.com/docs/guides/api/api-keys)                                                                                               | Publishable and secret keys, where to find them (Settings, API Keys, Connect dialog), legacy keys deprecated early 2027, secret key handling.                                                                                                                                                                                               |
| [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)                                                                                    | Site URL, redirect allow-list, wildcard syntax, preference for exact paths in production.                                                                                                                                                                                                                                                   |
| [General configuration](https://supabase.com/docs/guides/auth/general-configuration)                                                                    | Confirm Email option and the list of Dashboard Auth pages.                                                                                                                                                                                                                                                                                  |
| [Rate limits](https://supabase.com/docs/guides/auth/rate-limits)                                                                                        | Per-endpoint limits, built-in email provider limit of 2 per hour.                                                                                                                                                                                                                                                                           |
| [Securing your API](https://supabase.com/docs/guides/api/securing-your-api)                                                                             | Default privileges, "Enable Data API" and "Automatically expose new tables", `42501` hint, default-privilege query.                                                                                                                                                                                                                         |
| [Storage upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits)                                                                   | Global file size limit, 50 MB on Free, bucket limit cannot exceed it.                                                                                                                                                                                                                                                                       |
| [Upgrading](https://supabase.com/docs/guides/platform/upgrading)                                                                                        | Where the Postgres version is shown, restore window, paused project behaviour.                                                                                                                                                                                                                                                              |
| [Available regions](https://supabase.com/docs/guides/platform/regions)                                                                                  | Region cannot be changed after creation.                                                                                                                                                                                                                                                                                                    |
| [Database overview](https://supabase.com/docs/guides/database/overview)                                                                                 | SQL Editor, Backups statement (disagrees with `docs/migrations.md`).                                                                                                                                                                                                                                                                        |
| [PostgreSQL 15 CREATE TABLE](https://www.postgresql.org/docs/15/sql-createtable.html) and [14](https://www.postgresql.org/docs/14/sql-createtable.html) | `ON DELETE SET NULL (column)` exists in 15, absent in 14.                                                                                                                                                                                                                                                                                   |

Pages requested but returning no usable match: the Passwords page (no "minimum"), the React
quickstart (no "region"), the Storage schema design page (no "SQL Editor"), and the PostgreSQL 15
release notes (no "SET NULL"). The project-creation form and the exact Dashboard location of the
password length setting are therefore **unconfirmed**.
