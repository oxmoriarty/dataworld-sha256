# Data World

Data World turns structured datasets (CSV files of entities and relationships) into explorable,
simulatable networks. You can import data, explore the graph, run "what if an entity is disrupted"
scenarios, read an impact report, and record provenance events whose hash is anchored on Base
Sepolia (a test network). The bundled demo is a synthetic smartphone supply chain.

The project is a work in progress and is not production-ready. No uptime or capacity promise is
made.

## Real data and synthetic data

- The sample world and the sample CSV files are **synthetic**: fictional entities, not real
  operations. They are public static files and are labelled "Synthetic data" in the app.
- Anything you import is **your data**. It is saved in your account on Supabase and on your device
  (see below). Do not import data you are not allowed to store with these providers.
- The simulation reports which entities are reachable from a disruption. It does not compute
  shortages, losses, delays, revenue or cost, and every result states its assumptions and limits.
- Frontend assets and sample files are public and downloadable, so they hold no secrets or private
  data. There is no end-to-end encryption: Supabase, the hosting services and authorized project
  administrators can access stored data. See the in-app [privacy notice](docs/privacy-notice.md).

## What works today

- Email and password accounts with email verification, login, password recovery, and a route guard
  (everything except the public pages needs a session).
- CSV import with mapping and preview, plus a session-only sample world. "Save a copy of the sample
  to my account" creates a cloud world.
- Explorer (graph, filters, search, inspector, compare), Scenario Lab, Reports (with print layout)
  and a standalone Verify view.
- Provenance records, a wallet connection that is separate from the account, anchoring on Base
  Sepolia and verification. The `ProvenanceRegistry` contract is live on Base Sepolia, deployed at `0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860`, checked by the repository's verification script and a smoke test (see
  [deployments/base-sepolia.json](deployments/base-sepolia.json) and
  [docs/contract-deployment.md](docs/contract-deployment.md)). A build turns anchoring on when
  `VITE_REGISTRY_ADDRESS` is set to that address; without it the app shows "Provenance contract not
  configured".
- Backup and restore, deletion of application data, capacity notices, and an offline app shell.
- Not built or not live-tested: the Supabase project does not exist yet and the migrations are not
  applied. Everything runs against the in-repo fake backend in tests. The live checks are listed in
  [docs/pending-live-checks.md](docs/pending-live-checks.md).

### Cloud mode and sync

Cloud mode is always on. Signed-in users' worlds are saved to Supabase and every world is also kept
on the device. Sync stage 3 is active: a change is written to the device and queued, an offline
save is accepted and shown as "Saved on this device, will sync" until it has been sent, and the
header shows the sync state with its last synced time. The device copy is a cache, not a
replacement for the cloud and not a backup: the browser may evict it, and it is not end-to-end
encrypted. With several tabs open, one tab per user is elected to sync (Web Locks) and the others are told
about changes. A change can occasionally be sent twice, for example during a tab handover; that is
harmless because every sync operation can be repeated safely. See [docs/cloud-mode.md](docs/cloud-mode.md).

## Backup, restore and deleting data

- **Backup.** Backup & Data exports one world (with its scenarios, results, reports, layout and
  provenance records) as a file. The file holds private salts and full payloads and is not
  encrypted. Keep it somewhere you control. "Your provenance records" exports all records.
- **Cloud backups (optional).** "Save backup to my account" on Backup & Data stores the same file
  privately in your account. There is no limit on how many you keep, and they are listed under
  "Backups in my account" with download, restore and delete. A file larger than 50,000,000 bytes
  (the platform's per-file maximum) is not saved there and can still be downloaded. Saving,
  downloading and deleting need a connection.
- **Restore.** Backup & Data restores a backup file as a new world. Restored provenance
  transactions are marked as restored and their receipts must be checked again.
- **Delete data.** Account, Data and Storage has "Delete all my data" (stored files first, then
  database records), "Check stored files" for leftovers and "Clear local data" for this browser.
  Single worlds, scenarios, reports, records and kept files can be deleted where they are listed.
- **No account deletion in the app.** Deleting data leaves your account in place. Only the
  administrator removes the account. See
  [docs/support-and-account-removal.md](docs/support-and-account-removal.md).
- **Anchors stay.** Hashes already recorded on Base Sepolia are public and permanent.
- **No recovery for a lost email address.** Password recovery works through the registered email
  only. Nobody can recover an account without access to it.

## Technology stack

From `package.json`:

- React 19.3.1, TypeScript 6.0.3, Vite 8.4.0, Tailwind CSS 4.3.5, lucide-react 1.85.0
- Supabase (`@supabase/supabase-js`), IndexedDB (`idb`), viem for Base Sepolia, React Flow and dagre
  for the graph, PapaParse for CSV
- Vitest 5.1.2, Testing Library, jsdom, axe-core, Playwright
- ESLint 10.16.0 with typescript-eslint, Prettier 3.10.1
- npm with a committed `package-lock.json`

## Local development

Requirements: Node.js `>=22.12.0 <23` (`.nvmrc` selects 22) and npm.

```sh
npm ci
npm run dev
```

Environment variables (all public, compiled into the bundle; never put a secret in a `VITE_`
variable): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`,
`VITE_BASE_RPC_URL`. Without the Supabase pair the app shows a "cloud storage is not configured"
notice and signing in is off. Automated tests use an in-repo fake backend and need no variables.

### Scripts

| Script                                  | What it does                                                       |
| --------------------------------------- | ------------------------------------------------------------------ |
| `npm run dev`                           | Vite dev server                                                    |
| `npm run build`                         | Env guard, typecheck, production build                             |
| `npm run build:e2e`                     | Typecheck and a build with the auth double used by browser tests   |
| `npm run typecheck`, `lint`, `format`   | TypeScript, ESLint, Prettier (`format:check` to verify)            |
| `npm test`                              | Vitest unit and component tests                                    |
| `npm run test:e2e`                      | Playwright browser tests (builds first)                            |
| `npm run check:security`                | Boundaries, secret scan and migration lint                         |
| `npm run check:chunks`, `check:csp`     | Build output checks (chunk split, CSP against the built HTML)      |
| `npm run scan:dist`                     | Scan the build output for secrets and excluded files               |
| `npm run test:access-control`           | Database access-control suite (needs the live project, owner only) |
| `npm run bench:graph`, `bench:explorer` | Graph and Explorer performance benchmarks                          |

### Testing

- `npm test` runs the unit and component tests, including axe accessibility checks and the
  wording and repository-scan tests (for example no account deletion anywhere in `src/`).
- `npm run test:e2e` needs `npx playwright install chromium`. It covers the offline shell, the route
  guard, import, Explorer, scenarios, provenance and viewport checks at 768 px and 1280 px.
- Checks that need the real Supabase project or the deployed site are listed in
  [docs/pending-live-checks.md](docs/pending-live-checks.md).

Details of the checks are in [docs/security-checks.md](docs/security-checks.md) and CI is described
in [docs/ci.md](docs/ci.md). The offline shell is described in
[docs/offline-shell.md](docs/offline-shell.md). Database changes follow
[docs/migrations.md](docs/migrations.md) and are applied by the owner, never by CI.

## Deployment

The app is a static build. Vercel settings, headers and environment variables are in
[docs/vercel.md](docs/vercel.md). Deploying the anchoring contract is in
[docs/contract-deployment.md](docs/contract-deployment.md). The contract is deployed on Base Sepolia
(see above); the app itself has not been deployed yet.

## Architecture overview

- **Core domain** (`src/core`): framework-free model, ingest, graph, simulation, reports, events,
  backup and verifier code.
- **App UI** (`src/app`): router, shell, public and protected views.
- **State** (`src/state`): stores that the UI reads.
- **Services and repositories** (`src/services`): contracts, sync, storage and provenance logic.
- **Adapters** (`src/adapters`): cloud (Supabase), local (IndexedDB), memory and chain adapters.

See [docs/state-and-repositories.md](docs/state-and-repositories.md).

## Platform limits and safeguards

These three things are different. Do not read one as another.

### Platform-imposed limits

Set by the hosting providers, shared by all accounts, and outside this project's control. Data
World gives no uptime promise and does not promise unlimited storage or email, or an
uninterrupted free tier.

Supabase free plan (sources: [pricing](https://supabase.com/pricing),
[storage upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits),
[custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)):

- 2 active projects, 500 MB database, 1 GB file storage, 5 GB egress, 50,000 monthly active users
- Projects pause after 1 week of inactivity
- 50 MB maximum upload per file
- A fixed 2 GB database disk that does not autoscale. At 95% disk use the database goes read-only
  ([database size](https://supabase.com/docs/guides/platform/database-size)). The 500 MB database
  size figure is a billing quota for the organization (an average over the billing period), which
  can lead to a service restriction, see the runbook below.
- Built-in auth email: 2 messages per hour, and only to project team members unless custom SMTP
  is configured. With custom SMTP the default limit is 30 messages per hour.

Gmail (the auth email sender, source:
[Google](https://developers.google.com/workspace/gmail/imap/imap-smtp)): up to about 500
messages per day for a personal account, shared across everything that uses the account.

Vercel Hobby (hosting, source: [Vercel limits](https://vercel.com/docs/limits)):

- 100 deployments per day, 45 minute build, 1 concurrent build
- 100 MB static file upload through the CLI, 15,000 source files through the CLI
- 200 projects

Gmail and Supabase email limits are shared and are not throughput promises: a burst of
registrations or recoveries can be delayed or refused, and Data World gives no delivery time.

The figures were read from the linked pages and may change. Check the sources before relying on
them.

### Technical safeguards

Fixed limits that protect the browser and the database. They are identical for every user. They are
not allowances and not quotas.

| Safeguard                      | Value                                        |
| ------------------------------ | -------------------------------------------- |
| CSV file size                  | 10 MB                                        |
| CSV rows                       | 50,000                                       |
| Cell length                    | 1,000 characters                             |
| Columns                        | 200                                          |
| Entity or relationship key     | 200 characters                               |
| Attributes per row             | 8 KB serialized                              |
| Upload chunk                   | 500 rows, halved down to 25 on failed upload |
| Backup import size             | 50 MB                                        |
| Bundle import size             | 1 MB                                         |
| Render threshold (drawn nodes) | 2,000                                        |

Source: `.kiro/specs/data-world/design.md`, section 5.10.

### Product quotas

None. Data World has no per-user quotas.

## Administrator runbook: shared capacity and pausing

Only the project owner can do these steps, in the Supabase dashboard. The limits belong to the one
project, shared by every account. The app does not measure usage, keeps no counter, and gives no
user an allowance. It reacts to a refused write (see [docs/capacity-signals.md](docs/capacity-signals.md)
for what it recognises and what is still unverified) and keeps the user's work open.

### What users see

When the platform refuses a write because it is full or restricted, the app shows a notice with the
actions "Export backup", "Delete data I no longer need" and "Retry". The work that failed was not
sent to the cloud yet. It stays saved on this device and queued, and is still open in the window.
Nothing is retried in a loop and nothing is discarded. A restriction that is not about space (for example bandwidth or an
unpaid bill) shows a different sentence without the delete action.

### Where to check usage

- Organization usage page: `https://supabase.com/dashboard/org/_/usage` (database size, storage size,
  egress against the plan).
- Database size and disk: the Database report
  (`https://supabase.com/dashboard/project/_/observability/database`) and the Database Settings page
  (`https://supabase.com/dashboard/project/_/database/settings`). Figures there are updated daily.
- Billing and restrictions: `https://supabase.com/dashboard/org/_/billing`. Supabase notifies the
  organization before the Fair Use Policy is applied and allows a grace period
  ([billing FAQ](https://supabase.com/docs/guides/platform/billing-faq)).

### At 80 percent of a limit

1. Find what is large: the buckets in the Storage page, the biggest tables in the Database report.
2. Free space through the app or the Storage API, never with SQL on `storage.objects`: a row removed
   that way leaves its file on disk, and the file keeps counting
   ([Supabase note](https://supabase.com/kb/troubleshooting/storage-unexpectedly-high-usage-or-exceed_storage_size_quota-errors-ae21a5)).
   Users can remove files and worlds in the app, and "Check stored files" (Account, Data and storage)
   removes the leftovers of failed uploads. Rows deleted from the database free disk only after
   vacuuming; autovacuum runs by itself.
3. Tell users with a notice (below).
4. If usage keeps growing, upgrading the plan is the way to more room. It is outside this project.

### Post a notice to users

Write the row in the dashboard SQL editor. No API role can write it, and the app only reads active
rows. It appears as a banner for every signed-in user, at login and on every page including
Account.

```sql
insert into public.app_notices (message, severity)
values ('Storage is nearly full. Please delete data you no longer need.', 'warning');

-- later, to retire it
update public.app_notices set active = false where message like 'Storage is nearly full%';
```

`severity` is `info` or `warning`, and `message` is plain text of 1 to 1,000 characters.

### If the capacity notice is showing

- **Database read-only** (SQLSTATE 25006, disk at 95%): reduce data and vacuum, or upgrade. The
  database-size page above describes how to lift read-only mode by hand for cleanup. If the disk fills
  completely, Postgres stops and the app shows "Cloud unavailable" instead, because the two look the
  same from outside.
- **HTTP 402** (Fair Use restriction): the answer carries a code such as `exceed_storage_size_quota`,
  `exceed_db_size_quota`, `exceed_egress_quota` or `overdue_payment`
  ([HTTP status codes](https://supabase.com/docs/guides/monitoring-troubleshooting/http-status-codes)).
  A usage restriction is lifted when the quota refills at the start of the next billing cycle, or at
  once by upgrading. The billing FAQ says support cannot grant exceptions. Users report that while a
  storage restriction is active Storage refuses deletions too, so "Delete data" in the app may fail
  until the restriction is lifted. That report is not official documentation.

### A paused project

A free project pauses after a week of inactivity (HTTP 540 from the platform). While it is paused:
no registration, email verification, login, password recovery or email sending; existing sessions
cannot refresh; no cloud reads or writes; Storage is unavailable; the app shows "Cloud unavailable"
and keeps signed-in users signed in. Local computation on data already open, bundle verification
against the chain, and backup export keep working. Submitting a new anchor stays blocked, because
the event must be saved to the cloud first. Detect a pause in the dashboard project page; restore it
there. No restore window is promised. The project does not run a keep-alive or any scheduled job.

## Security and privacy

- Authentication is required for application features. Row-level security and private storage
  separate users' data. There is no end-to-end encryption.
- Frontend assets and synthetic sample files are public and downloadable.
- The project is not production-ready.
- Privacy statements and their sources are in [docs/privacy-notice.md](docs/privacy-notice.md).
- Support and account removal: [docs/support-and-account-removal.md](docs/support-and-account-removal.md).
- The administrator runbook above covers shared capacity and pausing. The migration process is in
  [docs/migrations.md](docs/migrations.md).

## Project status and contribution

The project follows the specifications in `.kiro/specs/data-world/`. No license, contribution
policy or support channel has been defined yet. The administrator contact is a placeholder until
the owner supplies it.
