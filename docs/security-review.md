# Security review (P13.4)

Scope: task P13.4 of `.kiro/specs/data-world/tasks.md`, against `design.md` sections 3.5, 4.3, 4.4,
5.8, 12.1 to 12.9, 13 and the decision log (section 16, which takes precedence).
Snapshot: `main` at `f36ba08`, plus the small fixes listed under "Fixed in this review".
Reviewer: an automated agent reading the repository. Nothing here was run against a Supabase
project, a deployed site or a wallet, because none exists yet (see "What this review does not
cover").

The migrations in `supabase/migrations/` are applied by the owner and were read, never changed.
Where a migration could be better, the finding carries a proposed fix for the owner.

## Method and vocabulary

- **How** each item was checked is named in the "Evidence" column or line: a file and line, a test
  title, or a command that was run.
- **Severity**: High (private data exposed or an access rule broken), Medium (a control is missing
  or can be bypassed with a precondition), Low (defence in depth, hygiene, or a gap with a small
  blast radius), Info (a note, no action needed).
- **Status**: Fixed (changed in this review, with a test), Open (needs the owner or another task),
  Proposed (a change is described and not made), Accepted (a documented decision or an accepted
  limitation).
- References such as `R-13.2 AC4` are acceptance criteria in `requirements.md`.

## Findings

No High and no Medium finding. Six items are Open or Proposed (SR-01, 02, 03, 08, 12, 13) and need
a decision or an action outside this review. SR-06 has one open question.

| ID    | Area                | Finding                                                                                                                 | Severity | Status                                           |
| ----- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------ |
| SR-01 | CSP                 | `connect-src` allows every `*.supabase.co` host, not only the project host                                              | Low      | Open (owner, at deploy)                          |
| SR-02 | Auth lifecycle      | A recovery link gives `authenticated` for one tick before `recovery`                                                    | Low      | Proposed                                         |
| SR-03 | Dependencies        | `ws` advisory GHSA-37g9-w4hg-h9qr in app and contracts, `zod` advisory in contracts, no CI audit of `contracts/`        | Low      | Open (owner), app Accepted                       |
| SR-04 | Logging             | Redaction missed `smtp_pass` style names and bidirectional controls                                                     | Low      | Fixed                                            |
| SR-05 | Logging             | Free-text values with spaces lose only their first word (an App Password has the shape `abcd efgh ijkl mnop`)           | Low      | Accepted                                         |
| SR-06 | Wallet              | The RPC trust limitation of design 12.3 was not documented                                                              | Low      | Fixed (docs). In-app wording is an open question |
| SR-07 | Documentation       | `docs/security-checks.md` said the `chain-lib` chunk is not precached; it is (decision 14)                              | Info     | Fixed                                            |
| SR-08 | Migrations          | New tables rely on a `revoke` per table; Supabase default privileges are not revoked schema-wide                        | Info     | Proposed (owner)                                 |
| SR-09 | Migrations          | Own-row integrity is partly client-enforced: table-wide INSERT, revision compare, `dataset_hash`                        | Info     | Accepted                                         |
| SR-10 | Auth lifecycle      | A local sign-out succeeds when the server cannot be reached, so the refresh token is not revoked                        | Info     | Accepted                                         |
| SR-11 | Auth lifecycle      | Login names the "email not confirmed" case                                                                              | Info     | Accepted (confirm in P15.9)                      |
| SR-12 | Verification status | RLS, grants and Storage policies are verified statically only. The suite and the catalog SQL have not run               | Info     | Open (P16.5, P13.7)                              |
| SR-13 | Multi-tab           | Leader election (R-17.7) landed after this review: one sync leader per user via Web Locks, with an all-leaders fallback | Info     | Resolved (P17.16, P17.17)                        |
| SR-14 | Headers             | No `Cross-Origin-Opener-Policy`, no HSTS preload                                                                        | Info     | Accepted                                         |

Owner actions, in one list:

1. SR-01: when the project reference exists, replace `https://*.supabase.co` in `vercel.json`
   with `https://<project-ref>.supabase.co` (P14.3). `scripts/vercel.repo.test.ts` accepts both.
2. SR-03: add `npm audit` for `contracts/` to `.github/workflows/ci.yml` (non-blocking like the root
   one), and re-run it after Hardhat updates.
3. SR-08: decide on the optional default-privileges migration below.
4. SR-12: run `supabase/verification/catalog_checks.sql` and `npm run test:access-control` after
   P16.5, then the deployed-configuration repeat in P13.7.
5. SR-02, SR-06: decide on the two proposals (a controller change, and one sentence in the
   verification result text).

## 1. Row Level Security and grants matrix

**What was checked.** Every statement of `0001` to `0006` was read and compared with design 4.3,
with `docs/access-control-tests.md`, with the case list that `npm run test:access-control` prints
(89 automated cases, 6 manual checks) and with `scripts/security-matrix.repo.test.ts`, which parses
the migrations and asserts the same matrix.

Result: the migrations match design 4.3 on every row. The table lists what the SQL grants to
`authenticated`. `anon` has `revoke all` on every table and no grant, no policy and no trigger
function execute right anywhere (`0004`, and the `revoke all on function` lines of `0005`).

| Table                 | `authenticated` privileges                       | Policies                                     | Triggers                                                                      | Case families in the suite                                         |
| --------------------- | ------------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `worlds`              | select, insert, update of 7 columns, delete      | 4, insert pins `import_status = 'uploading'` | `bump_revision` (complete only), `block_user_id_change`, `world_import_guard` | anon, cross, forge insert and update, ungranted columns            |
| `entities`            | select, insert                                   | 2                                            | `world_import_guard_rows`                                                     | anon, cross, forge x2, no update, no delete                        |
| `relationships`       | select, insert                                   | 2                                            | `world_import_guard_rows`                                                     | same as entities                                                   |
| `world_layouts`       | select, insert, update of `positions`, delete    | 4                                            | `layout_versioning`, `block_user_id_change`                                   | anon, cross, forge x2, ungranted columns                           |
| `scenarios`           | select, insert, update of 3 columns, delete      | 4                                            | `bump_revision`, `block_user_id_change`                                       | anon, cross, forge x2, ungranted columns                           |
| `scenario_results`    | select, insert, delete                           | 3                                            | none                                                                          | anon, cross, forge x2, no update                                   |
| `impact_reports`      | select, insert, delete                           | 3                                            | none                                                                          | anon, cross, forge x2, no update                                   |
| `provenance_events`   | select, insert, delete                           | 3                                            | none                                                                          | anon, cross, forge x2, no update                                   |
| `anchor_transactions` | select, insert, update of 3 receipt columns      | 3, insert pins `receipt = 'pending'`         | `block_user_id_change`, `anchor_tx_guard`                                     | anon, cross, forge x2, ungranted columns, no delete, restored flag |
| `verification_checks` | select, insert                                   | 2                                            | none                                                                          | anon, cross, forge x2, no update, no delete, restored flag         |
| `source_files`        | select, insert, update of `upload_state`, delete | 4, insert pins `upload_state = 'reserved'`   | `block_user_id_change`, `file_state_guard`                                    | anon, cross, forge x2, ungranted columns                           |
| `world_backups`       | select, insert, update of `upload_state`, delete | 4, insert pins `upload_state = 'reserved'`   | `block_user_id_change`, `file_state_guard`                                    | anon, cross, forge x2, ungranted columns                           |
| `app_notices`         | select                                           | 1, active rows only                          | none                                                                          | anon, cross (read only)                                            |

Other checks against the design:

- **Policy form.** Every policy is `to authenticated` and compares `(select auth.uid())` with
  `user_id`. Every INSERT and UPDATE policy has `with check`. Evidence: `0004` and the test
  "has one authenticated policy per granted operation and none for other operations".
- **Cross-tenant foreign keys.** Child tables reference `(world_id, user_id)` or
  `(scenario_id, world_id, user_id)` or `(event_id, user_id)`. A row cannot point at another user's
  parent (`0001`, `0002`). The suite's forge cases insert with a foreign `user_id` and into a
  foreign parent.
- **Immutability.** Tables with no UPDATE grant cannot be updated through the API. The three
  guards (`world_import_guard`, `anchor_tx_guard`, `file_state_guard`) and `block_user_id_change`
  are `security invoker` with `set search_path = ''` and `revoke all ... from public, anon,
authenticated` (test "defines every trigger function as security invoker with an empty
  search_path"). The catalog check counts 15 triggers and the migrations create 15.
- **No `SECURITY DEFINER`, no views, no counting.** None of the three exists in `0001` to `0006`
  (`npm run check:migrations`: 6 files, passes). Counting is allowed in exactly one place,
  `world_import_guard`, filtered on `world_id`.
- **Delete through the cascade.** `entities`, `relationships`, `anchor_transactions` and
  `verification_checks` have no DELETE grant. World deletion cascades as the table owner, as the
  design says. `world_backups.world_id` and `provenance_events.world_id` are set to null on world
  delete (`on delete set null (world_id)`), and `user_id` stays.
- **Account removal.** Every `user_id` references `auth.users (id) on delete cascade`, so the
  administrator's removal of a user removes the rows. Storage objects are not removed by the
  cascade (design 12.9 handles that through the Storage API).

Not run: the access-control suite, the catalog SQL and every item in
`docs/pending-live-checks.md`. See SR-12.

### Migration notes for the owner (no migration was changed)

**SR-08, Info, Proposed.** Each table is closed with `revoke all ... from anon` and
`revoke all ... from authenticated`, then granted narrowly. That is correct for the 13 tables
that exist. A table added by a later migration inherits Supabase's default privileges for `anon`
and `authenticated` until its own revoke runs, and the lint (`anon-grant`) looks for grants to
`anon`, not for a missing revoke. RLS with no policy still denies all rows, so no data would be
exposed, but the rule "anon has no table privilege" depends on every future migration remembering
the revoke. Optional hardening for a new migration `0007`, to be reviewed and applied by the
owner:

```sql
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on tables from authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
```

Run it as the role that owns the objects (the SQL editor's `postgres` role), then confirm with the
catalog checks. Supabase may also set default privileges for `supabase_admin`; the catalog query
for `anon` privileges shows whether that matters in this project.

**SR-09, Info, Accepted.** These are own-data integrity points, none of them cross-tenant. They
follow design 4.3, the header of `0004`, and decision 7 of section 16.

- INSERT is table-wide, so a client can write server-managed columns (`revision`,
  `previous_*`, timestamps) of its own rows. Updates cannot (column grants and triggers).
- The database cannot verify `worlds.dataset_hash`. It accepts any well-formed hash once the row
  counts match. The client recomputes the hash when it reads a world, and a mismatch is reported,
  never shown as valid (`src/services/sync/pull.ts`, test "reports a world whose content fails the
  hash check and does not store it").
- The revision comparison for `scenarios` and `world_layouts` is in the client's `where` clause.
  The database bumps the revision but does not reject a stale write. A buggy client could
  overwrite its own newer data. The cloud repository tests cover the stale case ("turns a stale
  update into revision_mismatch even when the row changed after our read").
- An INSERT with an existing primary key of another user's row fails with a unique violation, which
  tells the caller that the id exists. Ids are random UUIDs, and live check 7.8 records the real
  answer.

## 2. Storage buckets and policies

**What was checked.** `0006_storage_buckets_and_policies.sql` against design 4.4 and R-15.1,
R-15.2; `scripts/storage-migration.repo.test.ts`; the `scripts/access-control/cases-storage.ts`
cases; `src/adapters/cloud/storagePaths.ts` (the client guard).

| Item         | Design                                               | Migration                                                                                              | Result                                                                                                 |
| ------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Buckets      | `source-csv`, `backups`, both private                | `public = false`, and `on conflict` resets `public` to false                                           | Match                                                                                                  |
| Limits       | 10 MB and 50,000,000 bytes                           | 10485760 and 50000000, equal to the CHECKs on `source_files.size_bytes` and `world_backups.size_bytes` | Match                                                                                                  |
| MIME lists   | as listed                                            | as listed                                                                                              | Match                                                                                                  |
| Read, delete | own first path segment                               | `(storage.foldername(name))[1] = (select auth.uid())::text` and the two buckets only                   | Match                                                                                                  |
| Insert       | own folder and a pre-created metadata row            | own folder, matching table by bucket, own row, `upload_state = 'reserved'`                             | Stricter than the design. The `reserved` check makes a second upload refuse once the row is `uploaded` |
| Update       | none                                                 | none, so no overwrite and no upsert                                                                    | Match                                                                                                  |
| `anon`       | none                                                 | every policy is `to authenticated`; no policy for `anon` or `public`                                   | Match                                                                                                  |
| Path shape   | `<user>/<world>/<file>.csv`, `<user>/<id>.json[.gz]` | CHECK on `storage_path` in `0001`; the insert policy requires the path to equal that column            | Match                                                                                                  |

Notes:

- In the insert policy, `name` inside the `exists` subqueries resolves to `storage.objects.name`,
  because neither `source_files` nor `world_backups` has a column called `name` (they have
  `original_name` and `world_name`). A future column called `name` on either table would change
  what the policy compares. Worth a comment in the migration, not a defect today.
- The Storage API checks the declared MIME type, not the content. Content checks are the client's
  job (R-2.2 AC5) and are tested (`guards.test.ts`, "rejects binary content whatever the file
  name").
- `0006` notes two unconfirmed platform facts (that RLS is already on for `storage.objects`, and
  that the SQL editor role may insert into `storage.buckets`). Both are in the owner's P16.5 list
  and in `supabase/verification/catalog_checks.sql`.
- Client side: every Storage path is built in `storagePaths.ts`. `assertOwnPath` accepts only
  `<own uuid>/` followed by plain segments (`..`, backslashes, encoded separators and control
  characters are refused before any request). Tests: `storagePaths.test.ts` (9).
- No signed or public URLs are created. Downloads use the authenticated `download()` call.

## 3. Authentication lifecycle against design 3.5

| Design 3.5 clause                                                               | Implementation                                                                                     | Evidence                                                                                                                                                                                                                                                        | Result        |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| No SDK error, token or `Session` leaves the adapter; fixed messages             | `SupabaseAuthService.ts` maps every error with `toFailure`; events carry a user id only            | "never leaks backend text, the address, the password or a token in a failure"; "maps SDK events to domain events and never passes a session through"                                                                                                            | OK            |
| `logout(scope)` has no default scope                                            | `logout(scope: LogoutScope)` (line 154); the controller and the controls pass it explicitly        | "has no overload without a scope"; "sends scope %s explicitly"; "never calls logout without a scope"                                                                                                                                                            | OK            |
| Registration shows one outcome                                                  | `register` maps `user_already_exists` and `email_exists` to `check_email` (lines 115 to 134)       | "gives the same outcome for an existing address"; Register "shows the same outcome for an existing address"                                                                                                                                                     | OK            |
| Verify by 6-digit code, resend with 60 s cooldown, specific code messages       | `verifyEmailCode` uses `verifyOtp` type `email`; `VerifyEmail.tsx`                                 | VerifyEmail "counts down 60 seconds, then allows another resend"; "shows the invalid-code message ..."                                                                                                                                                          | OK            |
| Login failure is one message                                                    | `login` maps 4xx to `invalid_credentials`                                                          | Login "shows the same message whichever credential was wrong"                                                                                                                                                                                                   | OK, see SR-11 |
| States and transitions                                                          | `ALLOWED` table in `sessionController.ts`; commits only through `commit`                           | `sessionController.test.ts` (54 tests) incl. "never re-enters initializing", "a stale read does not override an event that arrived while it was in flight"                                                                                                      | OK            |
| Outage or paused project is not expiry                                          | `unreachable` and 5xx reads keep `authenticated-offline`; only 400, 401, 403 give `rejected`       | "is cloud_unavailable on a %s answer"; "is cloud_unavailable, not rejected, on a 429 or an unknown 404"; sessionLifecycle "a 5xx Auth endpoint keeps authenticated-offline ..."                                                                                 | OK            |
| Expiry seals the database, keeps the outbox                                     | `localDataOwner.start()` closes the database when the session user changes; nothing is deleted     | localDataOwner "the same user resumes with data and outbox intact after expiry"                                                                                                                                                                                 | OK            |
| Logout: outbox dialog, then purge (default) or seal, then sign out              | `LogoutControls.tsx` `run` (line 54): purge or seal first, then `logout(scope)`                    | LogoutCache "purges by default after confirmation, and before the session ends"; "keeps the database sealed when the option is chosen"; "warns, offers a labelled disabled Export backup, and never discards without Log out anyway"                            | OK            |
| Cloud unreachable: default is keep, purge needs confirmation                    | `purge` returns `cloud_unreachable_unconfirmed` unless confirmed (`localDataOwner.ts` line 262)    | LogoutCache "purges only after the separate explicit confirmation"; e2e `local-data.spec.ts` same title                                                                                                                                                         | OK            |
| In-memory stores and wallet cleared on logout, expiry and user switch           | `createProtectedStoresManager.sync` destroys the old bundle; `destroy()` calls `wallet.reset()`    | protectedStores "replaces the bundle on user switch and destroys the old one"; "the new user starts with a disconnected wallet"; wallet "wallet state is reset when the session ends (R-9.5 AC6)"                                                               | OK            |
| Other tabs told of a sign-out, message carries nothing                          | `crossTab.ts`: fixed `{ type: 'signed_out' }`, exact-shape check, no re-broadcast                  | crossTab "carries only a type: no token, password, email or user id", "does not rebroadcast ..."; e2e `cross-tab.spec.ts`                                                                                                                                       | OK            |
| Switching: B never opens A's database; neutral notice for A's                   | `openUserDatabase` requires the session to be that exact user; `deleteForeignData` is by name only | openUserDatabase "refuses another user's id and creates no database for it"; localDataOwner "user B never reads user A's data or outbox, and A's database is never opened"; e2e "another user on the same browser sees only a neutral notice and can delete it" | OK            |
| Runner refuses another user's operations                                        | `runner.ts` line 189 compares `op.userId` with the session user                                    | worldSync "refuses an operation whose user id differs from the session user, and sends nothing"; faultInjection "never sends another user's operation under the new session"                                                                                    | OK            |
| Recovery: only the new-password form, then `updateUser` and `signOut('others')` | `completePasswordReset` (line 170); `recovery` state has no user id, so no database opens          | ResetPassword tests; localDataOwner "recovery never purges or unseals: nothing opens during recovery, data is there after"; SDK spike "a recovery link on the path /reset-password is detected from the URL fragment" (tokens removed from the address bar)     | OK, see SR-02 |
| Password updated but sign-out of others failed                                  | `completePasswordReset` returns the failure after `updateUser` succeeded                           | ResetPassword "shows the partial-failure message after a network error" (the user is told the password changed)                                                                                                                                                 | OK            |
| Return path (`next`) is a same-origin `/app` path                               | `sanitizeNext` rejects other origins, `//`, backslashes, dot segments and double encoding          | `safeNext.test.ts`; e2e route-guard "next=${next} never leaves the app", "a hostile next on the login page is never followed after sign-in"                                                                                                                     | OK            |
| Tokens never rendered or logged                                                 | Account page shows name and email only; the SDK console output is checked                          | Account "never renders a password or token"; SupabaseAuthService "the SDK console output during a failed refresh carries no token"                                                                                                                              | OK            |

**SR-02, Low, Proposed. A recovery link gives `authenticated` for one tick.** Design 3.5 says that
in `recovery` only the "Choose a new password" form is reachable. With the real SDK and a link
`/reset-password#access_token=...&type=recovery`, the controller moves
`initializing -> authenticated -> recovery`. The initial `getSession()` read returns the recovery
session, and `applyRead` commits it (`src/state/sessionController.ts` lines 142 to 172) before the
SDK's `PASSWORD_RECOVERY` event arrives (the SDK sends it from a `setTimeout`). This was observed
with the installed `@supabase/supabase-js` 2.120.0 and the repository's SDK harness
(sequence `["authenticated","recovery"]`); the existing test "initializing -> recovery when the
event arrives during the first read" covers only the order where the event comes first.

Impact: the session is the same user's own, created by an email link they hold, so no data of
another user is involved. In the first tick the route guard treats the visitor as signed in,
protected stores for that user can be created, and a database open or a sync start is possible
before the state corrects itself. This conflicts with R-13.7 AC6's intent that recovery does not
touch the cache. It is brief and self-correcting, so it is rated Low.

Proposed fix (not made, because it changes the `SessionRead` contract that `AuthService`, the
controller and the fake share): let `currentSession()` in the adapter return a new kind
`{ kind: 'recovery' }` when the page was opened with a recovery link (checked once, from
`location.hash` and `location.search`, before the SDK clears them) and the SDK returned a session,
and add `case 'recovery'` to `applyRead`. Add a controller test with the real-SDK harness that
asserts the state sequence never contains `authenticated`.

**SR-10, Info, Accepted. Local sign-out while offline.** `logout('local')` succeeds when the
server cannot be reached (`SupabaseAuthService.ts` line 154 onward), because the SDK removes the
stored session first. The refresh token then stays valid on the server until it expires or the
user signs out everywhere. "Sign out of all devices" needs a connection and reports its failure.
Test: "signs the device out locally even when revocation cannot reach the server".

**SR-11, Info, Accepted. "Email not confirmed".** Login shows the verification path for this
case (design 3.5). Supabase answers `email_not_confirmed` only after the password was right, so
the message does not tell a stranger whether an address has an account. That ordering is a
platform behaviour recorded for the live check P15.9 ("Unverified login refused").

**Session storage and XSS.** The SDK keeps the session in `localStorage` (R-19.2 AC2). The
mitigations are the CSP (section 5), React text rendering with no `dangerouslySetInnerHTML` or
`innerHTML` in `src/` (grep of non-test files finds none), no third-party scripts, and
`script-src 'self'`. The residual risk is a script injected through a vulnerable dependency, which
could read the token. This is the trade-off that R-19.2 AC2 asks to be recorded.

**Redirect allow-list (R-13.3 AC8).** The app builds `emailRedirectTo` and `redirectTo` from
`window.location.origin` (`defaultAuthRedirects`). The allow-list itself is a dashboard setting
recorded in `docs/auth-configuration.md` section 5 and checked in P15.8 and P15.9. It was not
checked here.

## 4. Cache isolation per user

| Control                                                               | Where                                                                                                                           | Evidence                                                                                                                                                                                              | Result |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Only one module touches IndexedDB                                     | `guardedIndexedDb.ts`; boundary rule `indexeddb-direct-use`                                                                     | `npm run check:boundaries` passes; "follows the session: allowed after login, refused again after logout"                                                                                             | OK     |
| Database named `dataworld:<userId>`, opened only for the session user | `openUserDatabase.ts` line 101 (`sessionUserId(...) !== userId` throws)                                                         | "refuses another user's id and creates no database for it"; "keeps two users in separate databases"; "refuses an empty user id"                                                                       | OK     |
| No database before a session, none created by reading                 | `lazyRepositories`, `openIfExists`, `ownDatabaseExists` (aborts the creating transaction)                                       | `discoveryFallback.test.ts` "creates no database by reading, inspecting or checking persistence"; e2e `route-guard.spec.ts` "no database is opened, created or listed by any route without a session" | OK     |
| Newer schema left untouched                                           | `SchemaTooNewError`                                                                                                             | "refuses a database written by a newer app and leaves it untouched"                                                                                                                                   | OK     |
| Logout purge by default, seal on request                              | `localDataOwner.purge` closes first, then deletes by name; `seal` only closes                                                   | e2e `local-data.spec.ts` "logout purges the database by default after confirmation", "keeping the data seals it, and the same user finds it again"                                                    | OK     |
| Purge also clears `dw-runtime-*` caches                               | `deleteRuntimeCaches`                                                                                                           | LogoutCache purge test; the caches hold public assets only (`src/sw/policy.ts`)                                                                                                                       | OK     |
| Another tab holds the database                                        | `versionchange` closes the handle; a blocked delete is reported, never claimed as done                                          | `discoveryFallback.test.ts` "[D] a delete blocked by another connection"; e2e `local-clear.spec.ts`                                                                                                   | OK     |
| Foreign databases found by name only                                  | `hasForeignData` and `deleteForeignData` use `indexedDB.databases()` and the `dataworld:` prefix; never open a foreign database | "does not call the own database foreign, and refuses to delete without a session"                                                                                                                     | OK     |
| Operation stamp                                                       | outbox rows carry `userId`; runner compares before running                                                                      | see section 3                                                                                                                                                                                         | OK     |
| Service worker never stores private traffic                           | `isNeverCachedUrl`: other origins, any `supabase` host, auth, rest, rpc, storage paths                                          | `policy.test.ts`; e2e `runtime-cache.spec.ts`; `check:chunks` and `check:csp` pass on a fresh build                                                                                                   | OK     |

What isolation does not do (and the privacy notice says): the database is not encrypted, so
anyone with the browser profile or developer tools can read a sealed database, including salts and
the outbox. A script running in the page while the user is signed in can read the open database.
Both follow from design D4 and 12.1 ("Data at rest on device").

Multi-tab: the sign-out broadcast and the controller's `signedOutElsewhere` are tested. Expiry or
a user switch in one tab reaches the others through the SDK's own storage events, which the
controller maps (`signed_in` with another user id replaces the bundle; `signed_out` gives
`expired`). Those paths are unit-tested at the controller and manager level only. Leader election
for sync (R-17.7) landed after this review (P17.16, `src/services/sync/leader.ts`). See SR-13.

## 5. Content Security Policy and headers

`vercel.json` lines 15 to 31 set, for every path:

| Header                      | Value                                                                                                                                                                                                                                                                                       | Result                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `Content-Security-Policy`   | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.supabase.co https://sepolia.base.org; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` | No `unsafe-inline`, no `unsafe-eval`, no `http:` source. See SR-01 |
| `X-Content-Type-Options`    | `nosniff`                                                                                                                                                                                                                                                                                   | OK                                                                 |
| `Referrer-Policy`           | `no-referrer`                                                                                                                                                                                                                                                                               | OK, keeps recovery tokens and paths out of referrers               |
| `Permissions-Policy`        | camera, microphone, geolocation, payment, usb and sensors off                                                                                                                                                                                                                               | OK                                                                 |
| `X-Frame-Options`           | `DENY` (and `frame-ancestors 'none'`)                                                                                                                                                                                                                                                       | OK                                                                 |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`                                                                                                                                                                                                                                                       | OK, no `preload` (SR-14)                                           |
| `Cache-Control`             | `public, max-age=31536000, immutable` for `/assets/*`; `no-cache` for `/sw.js`                                                                                                                                                                                                              | OK                                                                 |

Evidence: `scripts/vercel.repo.test.ts` (26 tests: no `unsafe-*`, one wildcard, rewrite rules,
headers on every path), `npm run check:csp` on a fresh `npm run build` ("1 HTML file(s), nothing
the policy would block"), and `e2e/csp-smoke.spec.ts`, which loads the built site under the
policy. `data:` in `img-src` exists for EIP-6963 wallet icons, and `walletDiscovery.test.ts`
"drops malformed announcements, duplicates, hostile icons and long names". The app opens no
WebSocket (no `.channel(` call, no Realtime use), so `wss:` is not needed.

**SR-01, Low, Open. The Supabase wildcard.** `https://*.supabase.co` lets the page send data to any
Supabase project, including one an attacker controls, if a script ever ran in the page. The
design asks for the project host only (12.5). The project reference is unknown until P15.8.
`docs/vercel.md` already calls the wildcard temporary. Action: replace it with the project host
when the owner creates the project.

**SR-14, Info, Accepted.** No `Cross-Origin-Opener-Policy` or `Cross-Origin-Resource-Policy`, and
no HSTS `preload`. None is in the design, and none is needed for the threats in 12.1. Preload is a
one-way commitment for the domain, so it is left to the owner.

## 6. Secrets handling

| Area                    | What was checked                                                                                                                                                                                                                                                                          | Result |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Repository              | `npm run check:secrets`: 743 files, no findings. Rules cover `sb_secret_`, non-anon JWTs, private-key blocks, 64-hex keys, mnemonics, SMTP keys (`smtp_pass`, `SMTP_PASSWORD`, `app_password`, `GOOGLE_APP_PASSWORD`) and secret-like `VITE_` names                                       | OK     |
| History                 | `git log --all -S'sb_secret_'` outside docs and scripts: the only added lines are scanner test fixtures (`sb_secret_abc123`). `git log --all --diff-filter=A` for `.env`, `.pem`, `.key`: only `contracts/.env.example`, which holds placeholders                                         | OK     |
| Environment files       | `.gitignore` ignores `.env*` and keeps only `.env.example`; the scan rejects any other tracked `.env*` file                                                                                                                                                                               | OK     |
| Build input             | `npm run build` starts with `check:supabase-env`, which rejects secrets in `VITE_` variables and `.env*` files                                                                                                                                                                            | OK     |
| Build output            | `npm run scan:dist` on a fresh build: 59 files, no findings (no secret patterns, no `src/testing`, no `.map`, no `.env`, no `__DW_E2E_` hook)                                                                                                                                             | OK     |
| Test doubles            | boundary rule `testing-reachable-from-entry`; `scan:dist` rule `e2e-hook`                                                                                                                                                                                                                 | OK     |
| CI and deployment       | `.github/workflows/ci.yml` has no secret reference and no deploy step; `vercel.json` has no `env`, `functions` or redirects (test "defines no functions, no redirects to other hosts and no environment values"), and the workflow has no `schedule` trigger, so no job runs on a timer   | OK     |
| Privileged test tooling | The access-control suite needs the secret key from the owner's shell, refuses without the confirmation flag and a matching project reference, and never writes keys to disk or logs (`harness.test.ts`: "keeps the secret key, publishable key and passwords out of logs and the record") | OK     |
| SMTP credentials        | No real address or App Password anywhere: `git grep` for `@gmail.com` finds nothing; `docs/auth-configuration.md` uses `<dedicated-gmail-address>`. The credential lives only in the dashboard (an owner step, P15.12). Logs: see section 9                                               | OK     |
| Public values           | Only `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL` are allowed (`scan:dist` rule `vite-name`)                                                                                                                                        | OK     |

## 7. Dependency advisories

`npm audit` was run in this worktree during the review (the registry was reachable). Exact versions
come from the lockfiles.

**App (`package-lock.json`).** 6 advisories: 2 high, 4 moderate, 0 critical.

| Package                            | Severity | Advisory                                                                            | Reaches                                    | Position                                                                                                                                                                                                                                                                       |
| ---------------------------------- | -------- | ----------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ws` 8.21.0 (via `viem`)           | High     | GHSA-37g9-w4hg-h9qr, memory exhaustion by unbounded pong replies, fixed in 8.23.0   | `npm audit --omit=dev` (viem lists it too) | Not in the bundle: no `isows`, `Sec-WebSocket`, `permessage-deflate` or `WebSocketServer` string in `dist/` (checked on a fresh build). The app uses viem's HTTP transport only (`httpOnly.test.ts`). Accepted, as in `docs/security-checks.md`. Re-check after a viem upgrade |
| `glob`, `minimatch`                | Moderate | GHSA-3g3m-2fjr-6pw4 (glob), GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (minimatch) | `workbox-build`, build time only           | Dev dependency of `vite-plugin-pwa`. Not shipped. Accepted                                                                                                                                                                                                                     |
| `workbox-build`, `vite-plugin-pwa` | Moderate | the two above, through `workbox-build`                                              | build time only                            | Accepted. The offered fixes are major downgrades                                                                                                                                                                                                                               |

The viem reachability reasoning was re-verified: `ws` is a dependency of viem's own package, not of
this repository, so an `overrides` entry would replace a package that viem pins and that the
design (1.2) fixes at 2.58.8. Not applied.

**Contracts (`contracts/package-lock.json`).** 16 advisories, all High, all in the Hardhat 3
toolchain (`hardhat`, `@nomicfoundation/*`, `viem`, `ethers`). Two advisories sit underneath:
`ws` (the same GHSA-37g9-w4hg-h9qr, through `ethers` and `viem`) and `zod` below 4.6.6
(GHSA-mrhx-c7xc-m3w5, memory exhaustion on oversized constrained collections, through
`@nomicfoundation/hardhat-zod-utils`). `docs/contract-static-analysis.md` mentions the `ws` one
only. This tooling runs on the owner's machine to compile, test and deploy; nothing from
`contracts/node_modules` ships in the web build. The exposure is a developer's machine parsing
untrusted input, so the practical risk is low.

**SR-03, Low, Open (owner).** CI runs `npm audit` for the root only (`ci.yml` lines 74 to 104,
non-blocking, uploaded as an artifact). `contracts/` has no audit step, so the `zod` advisory and
the 16 findings are not in the CI report. Action: add the same non-blocking step with
`working-directory: contracts`, and re-run after Hardhat updates. This review did not edit
`.github/`.

## 8. Wallet flow against design 12.3

| Design 12.3 clause                                       | Evidence                                                                                                                                                                                                                                                                             | Result        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| No private key or seed field, nothing accepts them       | No input or parameter of that kind in `src/` (grep of non-test files for `privateKey` and `mnemonic` finds only the log redaction list, and the only `seed` hit outside it is the privacy notice sentence); R-9.1 AC7 test "never sends a transaction or a signing request"          | OK            |
| Connect only on an explicit click                        | WalletPanel "does nothing on load: no discovery, no provider read, no request"; wallet "creating it touches no provider, window listener or event"                                                                                                                                   | OK            |
| No arbitrary signing, no `personal_sign`                 | The only provider methods in `src/` outside tests are `eth_requestAccounts`, `eth_chainId`, `wallet_switchEthereumChain`, `wallet_addEthereumChain`, `wallet_revokePermissions` (optional) and, through viem, `eth_sendTransaction`. No `personal_sign`, `eth_sign`, `signTypedData` | OK            |
| Fixed contract target, `getCode` validated               | `createAnchorChain`: `contract` from config; `hasContractCode` (line 192); `prepareAnchor` refuses when there is no code                                                                                                                                                             | OK            |
| Chain checks before simulate and again before send       | `anchorEvent.ts` lines 124 to 140 (RPC chain, code, wallet chain, then `simulate`) and lines 188 to 190 (wallet chain again before `send`)                                                                                                                                           | OK            |
| Pre-sign dialog shows the true arguments                 | AnchorControls "never asks the wallet before the user confirms the dialog, then sends exactly once"                                                                                                                                                                                  | OK            |
| One transaction per click and approval                   | e2e `anchor.spec.ts`; anchorEvent "calls the wallet exactly once for one submit"; calldata is the selector plus one word ("makes exactly one eth_sendTransaction with the calldata and no signing request")                                                                          | OK            |
| Persist before sign                                      | anchorEvent "never reaches the wallet before the event is saved to the account"; "writes the fact as pending before the receipt is read"                                                                                                                                             | OK            |
| Receipt truth from the app's own RPC                     | `readReceipt` ignores a receipt for another hash; "reads the receipt of exactly the asked hash", "ignores a receipt for a different hash"                                                                                                                                            | OK            |
| Stale-account detection                                  | anchorEvent "[D] account change" (before sending: refuses; during the prompt: the saved fact is flagged)                                                                                                                                                                             | OK            |
| EIP-6963 provider chosen by the user                     | WalletPanel "lets the user choose between wallets by name, then asks only for accounts and the chain id"                                                                                                                                                                             | OK            |
| Confirmation threshold is a named constant               | `CONFIRMATION_BLOCKS` in `src/adapters/chain/constants.ts`                                                                                                                                                                                                                           | OK            |
| Wallet identity independent of Supabase identity (R-9.5) | boundary rule `wallet-auth-independence`; wallet reset on session end                                                                                                                                                                                                                | OK            |
| Documented RPC trust limitation                          | Missing before this review. Added to `docs/wallet.md` ("RPC trust limitation")                                                                                                                                                                                                       | Fixed (SR-06) |

**SR-06.** The verification result text (`src/core/events/verify.ts` line 19 onward) says what a
match does not prove about the record. It does not say that the answer comes from one RPC
endpoint. Adding one sentence there touches the wording scans and the "Verified" gating tests, so
it was not changed. Open question for the owner: add it, or keep the statement in `docs/wallet.md`
only.

## 9. Logging redaction

`src/adapters/log/logger.ts` is the only file that calls `console`
(`scripts/error-handling.repo.test.ts`, "uses console only in the allow-listed logger"). Every call
goes through `src/core/log/redact.ts`: sensitive key names are replaced whatever the value, strings
are scrubbed (emails, URLs, JWTs, bearer and basic headers, Supabase keys, long hex, long
token-like runs), objects are never walked, and a caught error is reduced to its name. Call sites
pass a scope, a code and a few primitives.

Probes made for this review, run against `scrubString` and `sanitizeContext`:

| Input                                                                                                  | Before                                    | After                                        |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------- | -------------------------------------------- |
| `Authorization: Bearer abcdef.ghijk.lmnop`                                                             | redacted                                  | redacted                                     |
| `password=hunter2`, `refresh_token: "abc def"`                                                         | redacted                                  | redacted                                     |
| an email, a `postgres://u:p@host/db` URL, a JWT, a 64-hex value, `sb_secret_...`, `Basic dXNlcjpwYXNz` | redacted                                  | redacted                                     |
| an `smtp_pass` assignment with a spaced value                                                          | **kept in full**                          | value redacted up to the first space (SR-05) |
| `smtp_password` and `db_secret` assignments                                                            | **kept in full**                          | redacted                                     |
| text with U+202E, U+2028 or U+2066                                                                     | passed through (could reorder a log line) | replaced with spaces                         |
| fields `Salt`, `canonicalJson`, `userEmail`                                                            | redacted by key                           | redacted by key                              |
| a 12-word mnemonic with no key name                                                                    | kept                                      | kept (documented limit of a pattern scan)    |

**SR-04, Low, Fixed.** The assignment patterns used `\b`, which does not split at an underscore, so
assignments to `smtp_pass`, `smtp_password` and `db_secret` were not recognised. They now use a lookbehind on letters and
digits (`src/core/log/redact.ts` lines 31 to 34). The scrub also replaces the bidirectional
controls U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069 and the line and paragraph
separators U+2028 and U+2029. Tests in `redact.test.ts`: "prefixed password assignment", "prefixed
pass assignment", "prefixed secret assignment" and "replaces bidirectional controls and line
separators ...". The existing "keeps ordinary words that resemble secret names" test still passes.

**SR-05, Low, Accepted.** An unquoted value ends at the first space, so a Google App Password
written in four groups of four letters after an `smtp_pass` assignment loses only the first group. No call site puts such text
in a log, the key-name layer redacts fields called `password`, `pass`, `secret` and similar whatever
the value, and an App Password is entered only in the Supabase dashboard. A tighter pattern would
redact the rest of the line and hurt legitimate messages. The mitigation is the rule that call sites
pass codes and primitives, not messages (`error-handling.repo.test.ts`).

React's `ErrorBoundary` logs only the error name ("logs only the error name through the redacting
logger"), and no source file reads `.stack` or `componentStack` (test "never reads .stack or
componentStack").

## 10. Hostile input

Covered by task P13.3 and `docs/hostile-input.md`; spot-checked here.

- **CSV**: size and row limits before parsing, worker parse with a timeout, binary and NUL
  rejection, prototype-like headers kept as data, formula guard on export (`guards.test.ts`,
  `parseCsv.test.ts`, `src/testing/hostileInput.test.ts`, 48 tests).
- **Backups and bundles**: 50 MiB and 1 MiB limits by bytes, closed field sets, `__proto__` refused
  anywhere, checksum, no `sourceFiles` (`backup.test.ts`, `bundle.test.ts`).
- **Rows from Supabase**: validated at the mapper boundary; a bad row is skipped and listed, never
  shown as valid (`mappers.test.ts`, `cloudRepositories.test.ts` "ownership and untrusted rows").
- **Rendering**: no `dangerouslySetInnerHTML`, no `innerHTML`, no `document.write`, no `eval` or
  `new Function` in non-test `src/`. Inspector "renders hostile strings as text".
- **Links**: explorer URLs are built only from validated hashes and addresses
  (`explorerTxUrl`, `explorerAddressUrl` in `walletText.ts`); the verifier's contract link uses a
  value the bundle validator already restricts to `0x` plus 40 lowercase hex characters
  (`bundle.ts` line 168).
- **Database access**: all access goes through the Supabase client's parameterised calls. No SQL is
  built from text in `src/`.
- **Log lines and Markdown**: sections 9 and `exportReport.test.ts` ("escapes Markdown-significant
  characters in names and keys").

## 11. Client-gating limits and public assets (design 12.6, 12.8)

The accepted position (D5): the compiled code and the synthetic sample CSVs are public, hold no
secrets or user data, and no control relies on their secrecy.

| Check                                                                        | Evidence                                                                                                                                                                                              | Result                    |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Only the build output deploys, no source maps                                | `vercel.json` `outputDirectory: dist`; `vite.config.ts` `sourcemap: false`; `scan:dist` rules `source-map` and `prohibited-path`                                                                      | OK                        |
| Protected code is lazy; public entry imports no protected chunk              | `npm run check:chunks` on a fresh build: entry closure holds no `src/app/protected/` module; 9 protected chunks are reached only by dynamic `import()`                                                | OK                        |
| Service worker precache holds the public shell only                          | `dist/sw.js` lists 29 entries: the entry, public pages, `buildAppCloud`, `keccak` and `chain-lib`; no protected chunk and no sample CSV (e2e "Test 2: the precache list holds only the public shell") | OK                        |
| Precache includes the cloud builder and the chain library                    | Decision 14 accepts this (about 340 kB). Code only                                                                                                                                                    | OK, wording fixed (SR-07) |
| Sample CSVs are loaded only by protected code and are not precached          | `scripts/lib/sample-leak.test.ts`; `protectedFragments` includes `/samples/`                                                                                                                          | OK                        |
| No document calls the code or the samples private                            | `docs/vercel.md`, `docs/privacy-notice.md` and the in-app notice describe the code as public                                                                                                          | OK                        |
| Application data is protected by RLS and Storage policies, not by the client | sections 1 and 2                                                                                                                                                                                      | OK, static only (SR-12)   |

## 12. Account removal and deletion wording

- No self-service account deletion: `scripts/account-deletion.repo.test.ts` ("finds no
  account-deletion call, function or text in src/", "has no Edge Function or Cloud Function
  directory"). The migrations define no function that deletes an auth user, and no Supabase
  function directory exists.
- Wording: `src/services/storage/deletionWording.test.ts` fails on text that implies data deletion
  removes the account, and requires every confirmation and result to say that the account is
  unaffected and to state the on-chain notice. `Privacy.test.tsx` repeats the check on the notice.
- The administrator procedure (12.9) and `docs/support-and-account-removal.md` belong to P14.7 and
  are being written in parallel. They are not checked here. The first step of that procedure
  depends on "Delete all my data" removing Storage objects first, which `cloudDeleteAll.test.ts`
  and `cloudSourceFileStore.test.ts` ("world deletion removes objects first") cover with fakes.

## 13. Contract notes

`contracts/contracts/ProvenanceRegistry.sol` (read only; not changed):

- Two external functions, `anchor(bytes32)` and `getAnchor(address, bytes32)`. No owner, no admin,
  no upgrade, no `payable`, no `receive` or `fallback`, no external call, no assembly.
- Entries are keyed by `msg.sender`, so another account anchoring the same hash cannot block the
  honest submitter, and nobody can write another submitter's entry. A duplicate by the same sender
  reverts with `AlreadyAnchored`. The zero hash reverts with `ZeroHash`.
- Compiler pinned to 0.8.34 (`pragma solidity 0.8.34;`). Slither 0.11.6 reported 0 findings with
  102 detectors (`docs/contract-static-analysis.md`).
- The contract is immutable. A mistake needs a new deployment and a new address. Each anchor fact
  in the app records the contract address it used, so older records stay verifiable.
- Anything anchored is public and permanent, and the submitting address links all anchors from one
  wallet. The privacy notice says so (R-19.5 AC4).

## 14. Fixed in this review

| Commit scope                      | Change                                                                                             | Test                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `src/core/log/redact.ts` (SR-04)  | Assignment patterns match after an underscore; bidirectional controls and line separators replaced | `src/core/log/redact.test.ts` (4 new) |
| `docs/security-checks.md` (SR-07) | Chunking paragraph states that `chain-lib` is in the precache, with the reason                     | none (documentation)                  |
| `docs/wallet.md` (SR-06)          | New section "RPC trust limitation"                                                                 | none (documentation)                  |

## 15. What this review does not cover

- **Live behaviour.** No Supabase project exists, so nothing here shows how Postgres, PostgREST,
  Storage or Auth behave. `docs/pending-live-checks.md` lists the checks (none has run), and
  `docs/access-control-tests.md` has the suite and the catalog SQL.
- **P13.7** (private data protection verification against the deployed configuration) is an owner
  task. Its results go in this file when it runs. Placeholder:

  | Check                                                                                | Date | Result |
  | ------------------------------------------------------------------------------------ | ---- | ------ |
  | Key-only requests denied for every table and bucket (deployed URL and key)           |      |        |
  | Second namespaced account cannot read, change or delete the first's rows and objects |      |        |
  | Private buckets refuse unauthenticated downloads                                     |      |        |
  | Standalone verifier and public pages expose no application data                      |      |        |

- **The deployed site.** CSP, headers and the dist scan were checked on a local build and against
  `vercel.json`, not on Vercel (P14.8 repeats them on the deployed site).
- **Browser behaviour of the SDK.** Cross-tab expiry and user switch, token refresh timing and the
  email link flows are exercised with a stubbed network and fakes.
- **Files other agents own** (`src/services/sync`, `src/state/sync*`, `src/app/shell`, `e2e/`,
  `src/app/protected/provenance`, `README.md`) were read for evidence and not changed.

## 16. Commands run for this review

| Command                                                                                                               | Result                                                                            |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `npm run check:security`                                                                                              | boundaries, secrets (743 files) and migrations (6 files) pass                     |
| `npm run build`, `scan:dist`, `check:chunks`, `check:csp`                                                             | build passes; 59 files scanned, no findings; entry closure clean; no CSP blockers |
| `npm audit`, `npm audit --omit=dev`                                                                                   | app: 2 high, 4 moderate. Production dependencies: 2 high (`viem`, `ws`)           |
| `npm audit` in `contracts/`                                                                                           | 16 high                                                                           |
| `npm run test:access-control` (dry run)                                                                               | 89 automated cases and 6 manual checks listed; no network call                    |
| `npm run typecheck`, `lint`, `format:check`, then `npx vitest run --maxWorkers=4` with no `VITE_SUPABASE_*` variables | all pass; 222 test files, 4217 tests pass after the fixes in section 14           |
| Real-SDK probe of a recovery link                                                                                     | state sequence `["authenticated","recovery"]` (SR-02)                             |
