# Data World

Data World transforms structured datasets into explorable and simulatable networks. The first
planned demo is a synthetic smartphone supply chain. The project is in early development and is
not production-ready.

## Current status

Implemented:

- Vite, React and TypeScript scaffold with Tailwind CSS.
- Client-side routing and an app shell with view stubs for public and protected pages.
- Security and quality checks (lint, dependency boundaries, secret scan, migration lint).
- In-memory application state and repository contracts, with an in-memory adapter.
- A GitHub Actions workflow (see [docs/ci.md](docs/ci.md)).

Planned, not implemented yet: authentication, Supabase, IndexedDB, CSV import, graph
construction, exploration, simulation, reports, provenance, and backups.

Blockchain anchoring is **not yet live**. There is no wallet or chain integration in the code.

## Technology stack

From `package.json`:

- React 19.3.1, TypeScript 6.0.3, Vite 8.4.0, Tailwind CSS 4.3.5, lucide-react 1.85.0
- Vitest 5.1.2, Testing Library, jsdom, axe-core
- ESLint 10.16.0 with typescript-eslint, Prettier 3.10.1
- npm with a committed `package-lock.json`

## Development setup

Requirements: Node.js `>=22.12.0 <23` (`.nvmrc` selects 22) and npm. No environment variables are
needed.

```sh
npm ci
npm run dev            # start the Vite dev server
npm run typecheck
npm run lint
npm test
npm run build
npm run format:check
npm run check:security # boundaries, secrets and migrations checks
npm run test:e2e       # offline shell tests (builds first; needs `npx playwright install chromium`)
```

Cloud mode is always on: a signed-in user's worlds are saved to Supabase, and the build needs
`VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Without them the app shows a "cloud
storage is not configured" notice and signing in is off. Automated tests use an in-repo fake
backend. It has not run against a live project. See [docs/cloud-mode.md](docs/cloud-mode.md).

Details of the checks are in [docs/security-checks.md](docs/security-checks.md). CI is described
in [docs/ci.md](docs/ci.md). The offline shell is described in
[docs/offline-shell.md](docs/offline-shell.md).

## Architecture overview

- **Core domain** (`src/core`): framework-free model and validation.
- **App UI** (`src/app`): router, shell, public and protected views.
- **State** (`src/state`): stores that the UI reads.
- **Repositories** (`src/services/repositories`): contracts the app depends on.
- **Adapters** (`src/adapters`): implementations of those contracts.

Only an in-memory adapter exists today. Supabase, IndexedDB and blockchain adapters are planned.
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

Gmail (planned auth email sender, source:
[Google](https://developers.google.com/workspace/gmail/imap/imap-smtp)): up to about 500
messages per day for a personal account, shared across everything that uses the account.

Vercel Hobby (planned hosting, source: [Vercel limits](https://vercel.com/docs/limits)):

- 100 deployments per day, 45 minute build, 1 concurrent build
- 100 MB static file upload through the CLI, 15,000 source files through the CLI
- 200 projects

The figures were read from the linked pages and may change. Check the sources before relying on
them.

### Technical safeguards

Fixed limits that protect the browser and the database. They are identical for every user. They
are planned and mostly not enforced in code yet. The one exception today is the 200 character
entity and relationship key limit in `src/core/model/validate.ts`.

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

- Authentication is required for application features. This is planned and **not implemented
  yet**: the current views are stubs.
- Frontend assets and synthetic sample files are public and downloadable, so they must not contain
  secrets or private data.
- There is no end-to-end encryption.
- The project is not production-ready.
- The administrator runbook above covers shared capacity and pausing. The migration process is in
  [docs/migrations.md](docs/migrations.md).

## Project status and contribution

The project follows the specifications in `.kiro/specs/data-world/`. No license, contribution
policy or support channel has been defined yet.
