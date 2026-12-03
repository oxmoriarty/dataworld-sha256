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

An optional build switch, `VITE_CLOUD_WORLDS=on`, writes worlds through to Supabase instead of the
local database. It is off by default and has not run against a live project. See
[docs/cloud-mode.md](docs/cloud-mode.md).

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

## Security and privacy

- Authentication is required for application features. This is planned and **not implemented
  yet**: the current views are stubs.
- Frontend assets and synthetic sample files are public and downloadable, so they must not contain
  secrets or private data.
- There is no end-to-end encryption.
- The project is not production-ready.
- An administrator runbook is planned and does not exist yet.

## Project status and contribution

The project follows the specifications in `.kiro/specs/data-world/`. No license, contribution
policy or support channel has been defined yet.
