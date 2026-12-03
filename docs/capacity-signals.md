# Capacity signals: what is documented and what is not verified

`classifyCloudError` (`src/adapters/cloud/classifyCloudError.ts`) maps a failed cloud call to the
class `capacity` when it matches a row of `src/adapters/cloud/capacitySignals.ts`. This page lists
every row, the source it was checked against during P16.13, and what is still unverified.

**No real response has been recorded.** The Supabase project does not exist yet (P16.5 is an owner
task). Every row therefore has `shape: 'not_recorded'`: the signal is named in documentation, but
the exact JSON that PostgREST, Storage or Auth puts on the wire for it has not been seen. The tests
use synthetic shapes built from the documentation and from the SDK source (`@supabase/storage-js`
2.120.0, `handleError` in `dist/index.mjs`). The live checks that record the shapes are in
[pending-live-checks.md](pending-live-checks.md), section P16.13.

## What the documentation says

Read during P16.13. The pages can change; check them again before relying on a detail.

- **402 service restriction** ([HTTP status codes](https://supabase.com/docs/guides/monitoring-troubleshooting/http-status-codes)).
  When the Fair Use Policy is applied, projects return status 402 "together with a description of why
  the project is restricted". The description can contain `exceeded_*` codes (the page gives
  `exceed_egress_quota` and `exceed_db_size_quota`) and `overdue_payment`. The page does not say which
  field of the body carries the description, or what the body looks like for each API.
- **Fair Use Policy** ([billing FAQ](https://supabase.com/docs/guides/platform/billing-faq)).
  Restrictions apply to the organization's projects after a grace period. They can pause projects,
  switch databases to read-only, or answer all API requests with 402. A restriction caused by a usage
  quota is lifted when the quota refills at the start of the next billing cycle, or at once by
  upgrading. The page says the support team cannot extend grace periods or make exceptions.
- **Read-only database** ([database size](https://supabase.com/docs/guides/platform/database-size)).
  Free plan projects have a fixed 2 GB disk. At 95% disk use the database goes read-only; writes then
  fail with SQLSTATE `25006` ("cannot execute INSERT in a read-only transaction"), and `53100`
  (disk full) may appear in severe cases. If the disk becomes completely full, Postgres shuts down.
  Read-only mode depends on disk use, not on the 500 MB database size quota, which is a billing
  quota evaluated per organization on the average daily size.
- **PostgREST codes** ([PostgREST error codes](https://supabase.com/docs/guides/api/rest/postgrest-error-codes)).
  `25006` is answered with HTTP 405. `53*` is answered with 503. `08*` and `PGRST000` to `PGRST002`
  are 503, `PGRST003` is 504. The page lists `25006`, `53100`, `53300` and `57P03` as platform
  conditions. It names the error body fields `code`, `message`, `details` and `hint`.
- **Platform status codes** (same HTTP status page). 540 means the project is paused, 544 means the
  API gateway timed out the request.
- **Storage error codes** ([Storage error codes](https://supabase.com/docs/guides/storage/debugging/error-codes)).
  `EntityTooLarge` (413), `InvalidMimeType` (400), `ResourceAlreadyExists` (409), `AccessDenied`
  (403, legacy `unauthorized`), `NoSuchKey` (404), `SlowDown` (503), `DatabaseTimeout` (504). The page
  lists no Storage code for a full or over-quota project.
- **Storage quota** ([knowledge-base article](https://supabase.com/kb/troubleshooting/storage-unexpectedly-high-usage-or-exceed_storage_size_quota-errors-ae21a5)).
  Names `exceed_storage_size_quota` as an error and says objects removed with SQL instead of the
  Storage API stay on disk and keep counting. The app never removes an object with SQL (design 5.11).
- **Storage under restriction, reported by users, not official**
  ([discussion 51513](https://github.com/orgs/supabase/discussions/51513)). Once an organization is
  restricted for `exceed_storage_size_quota`, users report that every Storage call answers 402,
  including `remove()` and `list()`, the dashboard Storage browser and the S3 endpoint, and that the
  database stays usable. Another user report
  ([discussion 34378](https://github.com/orgs/supabase/discussions/34378)) quotes the text "Service
  for this project is restricted due to the following violations: exceed_storage_size_quota" on a
  failed sign-in, so a restriction may reach Auth as well.
- **How the Storage SDK builds its error** (SDK source, not documentation). `status` is the HTTP
  status. `statusCode` is the body's `statusCode`, else its `code`, else the status as a string, so it
  can hold a word such as `EntityTooLarge`. `code` is the body's `code`. For a non-JSON body the
  message is the HTTP status text.

## The table, row by row

| Row id                  | Matches                                               | Kind    | Basis      | Status of the evidence                                                                                       |
| ----------------------- | ----------------------------------------------------- | ------- | ---------- | ------------------------------------------------------------------------------------------------------------ |
| `db_read_only_sqlstate` | SQLSTATE `25006`                                      | space   | documented | Code and HTTP 405 documented. Body not recorded.                                                             |
| `db_read_only_message`  | message "read-only transaction"                       | space   | documented | Message text documented. Ignored when the error has a class 22, 23 or 42 SQLSTATE.                           |
| `db_disk_full_sqlstate` | SQLSTATE `53100`                                      | space   | documented | Code documented ("alongside 25006"). Body not recorded.                                                      |
| `db_no_space_message`   | "no space left on device", "could not extend file"    | space   | assumed    | Common PostgreSQL text. No Supabase source. A guess.                                                         |
| `quota_db_size`         | `exceed_db_size_quota` in `code`, or in text on a 402 | space   | documented | Code documented as an example of a 402 description. The field that carries it is not documented.             |
| `quota_storage_size`    | `exceed_storage_size_quota`, same rule                | space   | documented | Named by a knowledge-base article. The 402 text is user-reported.                                            |
| `quota_egress`          | `exceed_egress_quota`, same rule                      | service | documented | Documented example. Bandwidth, so deleting data does not help.                                               |
| `quota_other`           | any other `exceed(ed)_*_quota`, and `overdue_payment` | service | documented | Pattern documented (`exceeded_*`). Exact code names beyond the examples are not.                             |
| `storage_http_402`      | Storage error with status 402                         | space   | secondary  | User reports only. The official page says restricted projects answer 402 without naming Storage.             |
| `restriction_http_402`  | any 402                                               | service | documented | The status is documented. The cause is unknown here, so the message names the hosting plan and not the data. |

`kind` decides the message (design 5.10): `space` says the cloud storage is full and offers "Delete
data I no longer need"; `service` says a limit of the hosting plan was reached and offers only
"Export backup" and "Retry".

Two guards stop a user's own text from being read as a signal. A message pattern is ignored when
the error has a class 22, 23 or 42 SQLSTATE, because PostgreSQL echoes row values into those messages
(a CSV key "exceed_db_size_quota" would otherwise look like a platform limit; this is tested). The
quota-name patterns count in a message only on HTTP 402.

## Classifier changes made from the documentation

- HTTP 540 (project paused) is now `cloud_unavailable`, as for 502, 503 and 504. It was `transient`.
- HTTP 544 (gateway timeout) is now `transient` with reason `timeout`.
- The 402 handling is split by cause (`kind`), because a 402 can mean bandwidth or an unpaid bill, where
  "storage is full" would be wrong.

## Still unverified

These are the signals and behaviours the project must confirm once it exists. They are also in the
pull request description.

1. The JSON body and SDK error fields of a 402 on each API (PostgREST through postgrest-js, Storage
   through storage-js, Auth through auth-js). Only the status is relied on; the quota names are matched
   in `code` and in the message text, which may be the wrong field.
2. Whether a 402 on one service affects the others. User reports show a Storage restriction leaving the
   database usable, and one report shows a failed sign-in.
3. `25006` and `53100` through the real Data API: the HTTP 405 and 503 statuses and the body fields.
   They are documented but were not recorded.
4. A completely full disk. Postgres shuts down, so requests fail like an unreachable project. The app
   then shows "Cloud unavailable" and cannot tell it from a pause. This is a limit of reacting to
   errors, not a bug.
5. `db_no_space_message` is a guess.
6. `storage_http_402` is user-reported, including that Storage `remove()` and `list()` are refused. The
   app assumes both (design 5.10 item 4): "Check stored files" then fails as a whole, and a world
   deletion leaves its objects as reported orphans.
7. The platform's request-size answer (HTTP 413 body and gateway) for a too-large insert. Documented
   for Storage (`EntityTooLarge`), not for PostgREST (live check 7.5).
8. Whether the 500 MB database size quota restriction (an organization average, after a grace period)
   ever shows as `25006`. The documentation says it does not: read-only comes from disk use.
9. The exact Storage error for a policy violation: the documentation lists 403 `AccessDenied` and
   legacy `unauthorized`; the HTTP status users report differs. Both classify as `permanent`.

The app does not measure usage and has no counter. If a signal is missing from the table, the failure
falls to `unknown` or `permanent`, ends as a visible failure, and loses no data.
