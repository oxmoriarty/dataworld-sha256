# Access-control test suite

**Status: not yet run.** The suite is written and compiles. It has never been run against a
Supabase project. The owner runs it in P16.5 after applying the migrations, and records the
result in `docs/migrations.md` and the pull request (R-19.1 AC5).

The suite checks Row Level Security, grants, Storage policies and the guard triggers against the
one real Supabase project (R-14.8). It runs only on the owner's machine. CI never runs it, the
app never imports it, and the suite itself is not part of `npm run build` or `npm run check:security`.
Only its offline unit tests (`scripts/access-control/harness.test.ts`, fakes only, no network) run in
`npm test`. CI has no step that runs `npm run test:access-control`.

Files: `scripts/access-control/` (code and offline unit tests), `supabase/verification/catalog_checks.sql`
(catalog queries for the SQL Editor).

## Dry run (default)

```sh
npm run test:access-control
```

Lists every case id, area and description, and every manual check with the reason it is manual.
It needs no environment and makes no network call. Without the confirmation flag the command
always ends here. `--dry-run` forces this mode even when the flag is present.

## Live run

1. Apply the migrations first (`supabase/README.md`).
2. Put these values in the shell environment or in `.env.access-control.local` at the repository
   root. Both are git-ignored (`.env*`). The names are the only thing committed:

   | Variable                             | Value                                                                       |
   | ------------------------------------ | --------------------------------------------------------------------------- |
   | `ACCESS_CONTROL_SUPABASE_URL`        | `https://<project-ref>.supabase.co`                                         |
   | `ACCESS_CONTROL_PUBLISHABLE_KEY`     | `<publishable key>`, the same one the deployed app uses                     |
   | `ACCESS_CONTROL_SECRET_KEY`          | `<secret key>`, owner machine only, never `VITE_`-prefixed, never committed |
   | `ACCESS_CONTROL_EMAIL_DOMAIN`        | `<a domain you control>`, for the namespaced test addresses                 |
   | `ACCESS_CONTROL_CONFIRM_PROJECT_REF` | `<project-ref>`, must equal the reference derived from the URL              |

3. Run:

   ```sh
   npm run test:access-control -- --i-understand-this-touches-the-project
   ```

The run is refused, before any network call, when the flag is missing (the command then shows
the dry run), when any variable is missing, when the URL is not `https://<ref>.supabase.co`, or
when `ACCESS_CONTROL_CONFIRM_PROJECT_REF` differs from the reference in the URL, or when the keys
look swapped or identical (a publishable key that starts with `sb_secret_` or decodes to the
`service_role` role, a secret key that starts with `sb_publishable_` or decodes to `anon`, or the
same value for both). The message never prints a key. Exit codes: 0
all passed or dry run, 1 a case or the cleanup failed, 2 refused.

## How test accounts are made

Registration needs email confirmation, so the suite does not use `signUp`. It uses the secret key
for exactly three operations on the Auth and Storage admin APIs, and nothing else:

- `auth.admin.createUser` with a confirmed email for two accounts, `ac-<runId>-a@<domain>` and
  `ac-<runId>-b@<domain>`, each with a random password made at run time and never written down.
- `auth.admin.deleteUser` for those two accounts at the end.
- Removing Storage objects that the run itself recorded.

All data is created through the two accounts' own sessions with the publishable key, so every
case exercises the same RLS and grants as the app. Deleting an account removes its rows because
`user_id` foreign keys cascade (R-14.1).

## Run record and cleanup

- Before each account is created, and before each object is uploaded, the run writes
  `.access-control-runs/<runId>.json` (git-ignored). It lists the accounts and objects.
- Cleanup runs in a `finally` block. It removes only accounts and objects named in the record, and
  throws `UnrecordedError` for anything else. Object paths must lie inside a recorded account's folder.
- A killed process (Ctrl-C, crash) skips that `finally`. Replay the record with the same flags plus
  `--cleanup <runId>` (the run id is printed at the start and is the file name):

  ```sh
  npm run test:access-control -- --i-understand-this-touches-the-project --cleanup <runId>
  ```

  It needs the same environment, loads `.access-control-runs/<runId>.json`, refuses a record of
  another project, and runs the same `Cleaner` guards, so it removes only recorded items.

- If cleanup fails, the failure is printed and the record keeps `cleanup-failed` status. Remove the
  listed accounts by hand in the Auth users list. An account whose creation started but returned no
  id is listed in the output with its email.

## What the suite never does

- It never reads, changes or deletes an account, row or object that is not in its record.
- It never runs without the flag and a matching project reference.
- It never writes a key or password to disk, a log or the record.
- It never creates SQL functions, schema or policies. It probes `app_notices` only with reads and
  with update and delete filters on a random id (`id = <random uuid>`), which match no row.
- Known gap: if grants on `app_notices` are broken, the `anon.app_notices.denied` and
  `cross.app_notices.read_only` insert probes would create a real row with the message
  `ac forged notice`. The table has no owner column, so the record cannot list it and cleanup will
  not remove it. If either case reports that the insert succeeded, delete rows with that message
  by hand in the SQL editor.
- It does not run in CI and is never loaded by the app. `npm run scan:dist` finds none of it in `dist`.

## How denials are judged

A denial counts only when the error is an access refusal: Postgres `42501` (grant or RLS), `23503`,
`23505`, `23514` (foreign key, unique, check or guard trigger), PostgREST JWT codes `PGRST301` to
`PGRST303`, or a Storage 400, 401, 403, 404 or 409. A network fault, a 5xx, `PGRST204`, or a
malformed request (for example `22P02`, `23502`) fails the case as inconclusive. Each
`forge.<table>.insert_user_id` case first inserts the table's `newRow` payload as its legitimate
owner and expects success, so a forged variant cannot be rejected only because the payload is wrong.
`provenance_events` and `world_backups` are also checked against A's `world_id` (composite foreign
key). The positive controls have not been run against a project yet, so a failing control in the
first live run points at the harness payload, not at the migrations.

## Not reachable through the API (SQL-verified only)

Column grants refuse these before any trigger runs, so no API case can exercise the trigger branch.
They are covered only by `catalog_checks.sql` query 10 (the triggers exist and are enabled), and by
reading `0005_triggers.sql`:

- `block_user_id_change` on the six tables that have it (`user_id` is in no column grant).
- `anchor_tx_guard`, branch "only the receipt columns can change" (`tx_hash` is not granted).
- `file_state_guard`, branches "only upload_state can change" and "world_id can only be cleared"
  by a client update (`world_id` is not granted). The clear through a world delete runs in
  `setnull.world_delete`.

`session.sign_out_invalidates` checks that the refresh token is revoked. An access token already
issued stays valid until it expires. That is a platform property and is not tested.

## Cases

`npm run test:access-control` prints the current list. The families are:

| Family          | Ids                                                                                                                                             | What it asserts                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Key-only denial | `anon.<table>.denied`, `anon.storage.<bucket>.denied`                                                                                           | Publishable key only: select, insert, update, delete (and list, download, signed URL, upload, remove) denied   |
| Cross-user      | `cross.<table>.isolation`, `cross.storage.<bucket>.isolation`                                                                                   | User B cannot read, change or delete user A's rows and objects, or list A's folder                             |
| Forged owner    | `forge.<table>.insert_user_id`, `forge.<table>.update_user_id`                                                                                  | Insert with another `user_id` or into another user's parents fails. `user_id` cannot be updated                |
| Immutability    | `immutable.<table>.*`, `import.complete_is_final`                                                                                               | No UPDATE or DELETE where none is granted, no ungranted column, import columns frozen after completion         |
| Restored tx     | `anchor_tx.restored_flag`                                                                                                                       | Restored transaction inserts only as pending, `restored` cannot change                                         |
| Restored check  | `verification.restored_flag`                                                                                                                    | Restored check inserts and reads back, default false, B cannot read or insert, no UPDATE (42501)               |
| Import          | `import.happy_path`, `import.count_mismatch`, `import.world_starts_uploading`                                                                   | Authenticated import path and `world_import_guard`                                                             |
| Triggers        | `trigger.revision_bump`, `trigger.world_completion_no_bump`, `trigger.layout_versioning`, `trigger.anchor_tx_guard`, `trigger.file_state_guard` | Guard and versioning triggers                                                                                  |
| Lifecycle       | `cascade.world_delete`, `setnull.world_delete`                                                                                                  | Cascade to children, `world_id` set null on events and backups with `user_id` kept                             |
| No counting     | `nocount.no_per_user_caps`                                                                                                                      | One user holds 20 worlds, 120 scenarios, 150 events and 600 entities. Static check: `npm run check:migrations` |
| Storage flow    | `storage.<bucket>.reserve_then_upload`                                                                                                          | Row first, then upload. No overwrite, upsert, foreign folder or cross-bucket reuse. Own delete works           |
| Reconciliation  | `reconcile.two_user.backups`                                                                                                                    | A's orphan clean-up never lists or deletes B's objects (R-15.5 AC8)                                            |
| Session         | `session.sign_out_invalidates`, `session.user_switch_isolation`                                                                                 | Sign-out revokes the refresh token. Switching user shows only the new user's rows                              |

Note on `nocount.no_per_user_caps`: the owner chose 20 worlds to keep the run small. The behavioural
check therefore cannot detect a per-user world cap above 20 (for example 50 or 100). Static
safeguards remain: the migration lint rejects counting rules, and `catalog_checks.sql` query 11
shows that only `world_import_guard` counts rows.

Descriptions in the dry run state what each case reaches and what it does not.

Manual checks, listed in the dry run with reasons: the catalog queries, the browser route guard,
multi-tab sessions, local data on account switch, the repeat against the deployed configuration,
and the account-delete cascade.

## Catalog checks

`supabase/verification/catalog_checks.sql` is read-only. Paste it into the SQL Editor and compare
each result with the "Expected" comment above the query. It covers RLS on every table, no policy
or grant for `anon` or PUBLIC, no `SECURITY DEFINER` function, the 15 triggers, no counting function,
private buckets, and exactly three `storage.objects` policies. The suite cannot run it because
PostgREST does not expose `pg_catalog` and no SQL function may be added.

## Recording a result

After a live run, paste the printed result lines (no keys are printed) and the catalog check output
into the `docs/migrations.md` entry for the migration, and into the PR. Then change the status line
at the top of this file from "not yet run" to the date and the migration set it was run against.
