# Data World: Technical Design (Revision 3)

Status: DRAFT for review. Refers to requirement IDs in `requirements.md` and task IDs in `tasks.md`. No code, Supabase project, table, or contract exists yet. SQL and TypeScript shown here are illustrative design notes, not implementation, and have not been executed.

## 1. Stack

Versions were read from the npm registry on 2026-12-01. Nothing has been installed. P1.1 re-checks everything with a clean install, type-check, build and test run.

### 1.1 TypeScript decision

| Candidate | Evidence | Verdict |
|---|---|---|
| 7.0.2 (npm `latest`) | `typescript-eslint` 8.74.0 declares peer `typescript >=4.8.4 <6.1.0` | Rejected for now. Linting would be unsupported. |
| 6.0.3 (last 6.0.x) | Inside the `typescript-eslint` range. `viem` 2.58.8 needs `>=5.0.4`. No stack package found that excludes it. | **Selected**, pinned exactly. |
| 5.9.3 | Also supported | Fallback if a 6.0 incompatibility appears in P1.1. |

Re-evaluate TypeScript 7 when `typescript-eslint` supports it. The contracts workspace (Hardhat) has its own `package.json` and may use its own TypeScript pin.

### 1.2 Stack table

| Concern | Choice | Version seen | Notes and compatibility evidence |
|---|---|---|---|
| UI | React | 19.3.1 | |
| Language | TypeScript (strict) | 6.0.3 | See 1.1. |
| Runtime for tooling | Node.js 22 LTS | 22.x | Vite 8 needs `^20.19 \|\| >=22.12`. `@supabase/supabase-js` 2.120.0 declares `node >=22`. Vitest 5 peers `@types/node ^22 \|\| >=24`. |
| Build | Vite | 8.4.0 | |
| React plugin | @vitejs/plugin-react | 6.3.0 | Peer `vite ^8`. |
| Styling | Tailwind CSS + @tailwindcss/vite | 4.3.5 | Plugin peers include Vite 8. |
| Icons | lucide-react | 1.85.0 | Per-icon imports. |
| Graph rendering | @xyflow/react | 13.0.3 | Peers `react >=18`. |
| Layout | @dagrejs/dagre | to verify in P5.1 | Deterministic layered layout. ELK only if benchmarks fail. |
| CSV | papaparse (+ @types/papaparse 5.5.2) | 5.7.1 | Worker mode. |
| Backend platform | Supabase (free plan): Auth, Postgres, Storage | n/a | Via `@supabase/supabase-js` 2.120.0 (browser client, publishable key). |
| Local persistence | idb | 8.0.4 | Thin typed IndexedDB wrapper. |
| Offline app shell | vite-plugin-pwa (Workbox) | 2.0.0 | Peer `vite` includes `^8`, peers `workbox-build` and `workbox-window` `^7.4.1`. Runtime compatibility with Vite 8 is unverified, so P1.6 is a spike. Fallback: a small hand-written service worker. |
| Routing | Small History-API router written in-house | n/a | Path-based routes (see 3.6). Revisit `react-router` in P1.2 only if the in-house router grows beyond route matching, redirects and lazy loading. |
| Blockchain client | viem | 2.58.8 | Public/wallet clients, `simulateContract`, `keccak256`. |
| Wallet | EIP-1193 and EIP-6963 injected providers | n/a | MetaMask documented. No wallet SDK. |
| Tests | vitest 5.1.2, @testing-library/react 16.3.3, fast-check 4.11.0, fake-indexeddb 6.2.8, Playwright 1.65.1 | | Vitest peers `vite ^6.4 \|\| ^7 \|\| ^8`. |
| Contracts | Solidity (pinned 0.8.x, to select in P9.1), Hardhat 3.23.0 | | |
| Hardhat plugins | @nomicfoundation/hardhat-toolbox-viem 5.0.7 | | Its peers include `hardhat ^3.8.0`, `viem ^2.47.6`, hardhat-viem, ignition (+viem), verify, keystore, network-helpers, viem-assertions, node-test-runner. |
| Static analysis | Slither | | Run locally. |
| Database tooling | Supabase CLI (`supabase` 3.4.0 on npm) | | Optional. Migrations are plain SQL and can also be applied from the dashboard SQL editor (Q3). |
| Web deploy | Vercel (static, with SPA rewrite to `index.html`) | | No server functions. |

No new package is added for authentication, wallet management, sync coordination (Web Locks and BroadcastChannel are browser APIs) or reconciliation.

### 1.3 Verified facts, sources, and items still to verify

Read on 2026-12-01. Search-result content was paraphrased.

| Fact | Source |
|---|---|
| Free plan: 2 active projects, 500 MB database, 1 GB file storage, 5 GB egress, 50,000 monthly active users. Projects pause after 1 week of inactivity. | [Supabase pricing](https://supabase.com/pricing), [database-only cost FAQ](https://supabase.com/kb/faqs/platform/database-only-cost) |
| Storage max upload on the free plan is 50 MB per file. | [Storage upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits) |
| Publishable (`sb_publishable_`) and secret (`sb_secret_`) keys replace `anon` and `service_role`. | [Migrating to new API keys](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) |
| Built-in auth email is limited to 2 messages per hour and Auth refuses to deliver to addresses outside the project team unless custom SMTP is set. | [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) |
| Email/password sign-up uses `signUp` with email and password. Extra user data goes in `options.data` (stored as user metadata) and a redirect in `options.emailRedirectTo`. Hosted projects require email verification by default. | [Password-based Auth](https://supabase.com/docs/guides/auth/passwords), [signUp reference](https://supabase.com/docs/reference/javascript/auth-signup) |
| Email templates can include a 6-digit code with `{{ .Token }}`. Mail scanners can consume one-time links, so a code entered in the app is the documented mitigation. The reference shows `verifyOtp({ email, token, type: 'email' })` for a signup OTP. | [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates), [verifyOtp reference](https://supabase.com/docs/reference/javascript/auth-verifyotp) |
| `resetPasswordForEmail` does not reveal whether an account exists. The reset page should be public, and the page that sets the new password calls `updateUser`. | [Password-based Auth, Resetting a password](https://supabase.com/docs/guides/auth/passwords) |
| `signOut` defaults to global scope (all devices). Scopes `local` and `others` exist. | [signOut reference](https://supabase.com/docs/client/auth-signout), [signout guide](https://supabase.com/docs/guides/auth/signout) |
| Access tokens are short lived (default one hour). Refresh tokens do not expire and are single use. | [User sessions](https://supabase.com/docs/guides/auth/sessions) |
| Passwords under 8 characters are not recommended. Leaked-password protection is Pro plan and above. | [Password security](https://supabase.com/docs/guides/auth/password-security) and community write-up |
| Enable RLS on every table in an exposed schema, and revoke default `anon` and `authenticated` grants where present because policies do not remove grants. | [Row Level Security](https://supabase.com/docs/guides/auth/row-level-security), [Securing your API](https://supabase.com/docs/guides/api/securing-your-api) |
| Storage policies use RLS on `storage.objects`; helper functions exist for policies; deleting storage rows by SQL orphans the objects; `list()` slows with many objects, so listings should be prefix-scoped. | [Storage Access Control](https://supabase.com/docs/guides/storage/security/access-control), [Helper functions](https://supabase.com/docs/guides/storage/schema/helper-functions), [orphaned objects KB](https://supabase.com/kb/troubleshooting/storage-unexpectedly-high-usage-or-exceed_storage_size_quota-errors-ae21a5), [Storage optimizations](https://supabase.com/docs/guides/storage/production/scaling) |
| A free database at its size cap reportedly still serves reads and refuses writes that would grow it. A free project over its storage quota reportedly has Storage API calls return HTTP 402, including deletes. | Secondary sources: [Prisma overview](https://www.prisma.io/postgres/free-database-out-of-storage), [GitHub discussion 51513](https://github.com/orgs/supabase/discussions/51513). **Not official. Verify.** |
| Hardhat 3: networks `edr-simulated` or `http`; `chainType` `l1`, `op` or `generic`; secrets via `configVariable`; keystore plugin; Ignition recommended; Ledger via plugin; verification is a separate plugin. | [Hardhat configuration](https://hardhat.org/docs/reference/configuration), [Configuration variables](https://hardhat.org/docs/guides/configuration-variables), [Deployment](https://hardhat.org/docs/guides/deployment), [Ignition with Ledger](https://hardhat.org/ignition/docs/guides/ledger) |

**Not yet verified, to check at the task shown:**

| Item | Where verified |
|---|---|
| Whether the signup confirmation OTP uses `type: 'email'` or `type: 'signup'` in the installed supabase-js, and whether `resend` is the correct call for a new code | P15.3 |
| Whether the recovery email can carry a code accepted by `verifyOtp` (`type: 'recovery'`) or recovery is link-only; which Auth event signals recovery | P15.3, P15.9 |
| Behaviour of `getSession()` and auto-refresh when offline with an expired access token | P15.3 (spike test with network blocked) |
| Maximum password length accepted by Supabase Auth (a secondary source says 72 characters) and the minimum-length setting | P15.9 |
| Whether a duplicate registration returns an obfuscated success | P15.9 |
| Default implicit versus PKCE flow in the installed supabase-js, and redirect behaviour with path routing | P15.3 |
| Postgres version of the project (the `ON DELETE SET NULL (column)` form needs 15 or later) | P16.1 |
| Storage policy helper syntax and `list()` pagination parameters | P16.3, P16.11 |
| The exact errors returned when the database or Storage is at its platform limit (the classifier table in 5.10 is provisional) | P16.13 |
| `wallet_revokePermissions` availability beyond MetaMask | P11.6 |
| Base Sepolia chain id (84532), public RPC URL, explorer URL, faucet pointers | P9.1 |
| vite-plugin-pwa runtime behaviour with Vite 8 | P1.6 |
| Wrapping `auth.uid()` as `(select auth.uid())` in policies | P16.2 |

### 1.4 Libraries deliberately not used
wagmi, RainbowKit, WalletConnect (one wallet type suffices), Redux (small state), react-router (see 1.2), a UI kit, Zod (hand-written validators at boundaries), `@supabase/ssr` (server-side rendering helpers, not needed for a static SPA), Supabase Realtime, Edge Functions, any ORM, any third-party auth provider, any breach-check API, any CAPTCHA service.

## 2. Architecture

### 2.1 System context

```
                     ┌──────────────────── Browser (static SPA served by Vercel) ────────────────────┐
  Visitor (no session)│  Public pages: landing, register, verify email, login, forgot/reset password  │
        │             │        │ session? ── no ──► redirect to login (no protected code is loaded)    │
        ▼             │        ▼ yes                                                                   │
  Logged-in user ────►│  Protected application (lazy-loaded)                                           │
                      │    UI (React) ─► State stores ─► Services ─► core (pure TS)                    │
                      │                        │  │  └─► adapters/chain (viem) ─► Base Sepolia RPC ─► contract │
                      │                        │  │            ▲ wallet (EIP-1193/6963), user-initiated    │
                      │                        │  └─► adapters/local: IndexedDB `dataworld:<userId>`       │
                      │                        │           ▲ │ (cache, local drafts, outbox)               │
                      │                        └─► services/sync ┘ ▼         Service worker (static assets only)
                      │                              adapters/cloud (supabase-js; publishable key + user JWT)
                      └───────────────────────────────────────┬────────────────────────────────────────┘
                                                              ▼ HTTPS
                                  Supabase (free plan): Auth, PostgREST over Postgres + RLS, Storage (private)
```

No server code of our own. No Edge Functions, Realtime or scheduled jobs. All authorization of data is enforced by Postgres RLS and Storage policies, never by the client.

### 2.2 Module boundaries (one-way dependencies)

```
 ui ──► state ──► services ──► core
                     │  │
                     │  ├──► adapters/cloud   (supabase-js: auth, repositories, row mappers, storage)
                     │  ├──► adapters/local   (idb; per-user cache; outbox)
                     │  ├──► adapters/chain   (viem; wallet; anchor; verify)
                     │  └──► adapters/csv, adapters/layout, adapters/flow
 services/sync ──► adapters/cloud + adapters/local   (the only module that talks to both)
```

```
src/
  core/                  # pure TS: no React, viem, supabase, idb, papaparse, DOM, network
    model/ graph/ ingest/ simulation/ impact/ events/ backup/ layout/ (layout: override merge rules)
  adapters/
    cloud/               # supabase client, auth, repositories, row mappers, storage, error classifier
    local/               # IndexedDB schema, per-user databases, repositories, outbox store
    chain/               # chain config, wallet discovery + session, publicClient, anchor, verify, errors
    csv/ layout/ flow/
  services/
    auth/                # AuthService interface, session store, route guard logic, recovery flow
    sync/                # outbox runner, pull, conflict rules, status, leader election
    storage/             # reconciliation
    worldService.ts      # facade: list/open/save worlds across cloud, cache, local drafts, sample
    provenanceService.ts # create event, persist-before-sign, submit, verify, derive status
    backupService.ts
  app/
    public/              # landing, register, verify-email, login, forgot/reset password, privacy notice
    protected/           # everything else (lazy-loaded after a session exists)
  testing/               # test doubles (auth, supabase, wallet). Never imported by production entry points
  data/sample/           # sample CSVs (synthetic), loaded only by protected code
contracts/               # separate Hardhat 3 package: sources, tests, ignition modules, deployments/
supabase/
  migrations/            # ordered SQL files: schema, RLS, grants, triggers, storage
  tests/                 # access-control tests (R-19.1)
docs/
  auth-configuration.md  # dashboard settings that SQL cannot express (R-13.9)
```

Enforced rules: a dependency test blocks forbidden imports in `core/**` (R-3.1). A build check fails if anything under `src/testing/` is reachable from the production entry point (R-13.5 AC4). `adapters/cloud` and `adapters/local` expose the same repository interfaces defined in `services`. Only `services/sync` imports both. UI code never imports `supabase-js` or `idb`. `app/public` never imports `app/protected`.

### 2.3 Where each record type lives (R-1.2 AC1)

| Record | Primary (cloud) | Local role | Notes |
|---|---|---|---|
| Sample world | none (bundled static CSVs) | opened in the user's session; files cached as static assets | Protected. Copy to account on request. |
| World metadata | `worlds` | cache + outbox | |
| Entities, relationships | `entities`, `relationships` | cache; local draft (unsynced) | Write-once per world. |
| Layout overrides | `world_layouts` | cache + outbox | Only moved nodes are stored. |
| Scenario | `scenarios` | cache + outbox | |
| Scenario result | `scenario_results` | cache + outbox | |
| Impact report | `impact_reports` | cache + outbox | |
| Provenance event | `provenance_events` | cache + outbox | Private. Includes salt. |
| Anchor transaction | `anchor_transactions` | cache + outbox | |
| Verification check | `verification_checks` | cache + outbox | |
| Original CSV | Storage `source-csv` + `source_files` | none | Opt-in. |
| Backup file | Storage `backups` + `world_backups` | none | Optional. Download to disk is the primary backup. |
| Import in progress | none | the user's database | Discarded after 24 hours and at logout. |
| Local draft world | none until synced | the user's database | Exists because it has not synced yet. Not anonymous. |
| Profile (full name, email) | Supabase Auth user and user metadata | none | No `profiles` table. |
| Session | Supabase Auth | supabase-js stores it in browser storage | |
| Outbox | none | the user's database | |
| Admin notice | `app_notices` | none | Global, read-only for the app. |

## 3. Application design

### 3.1 State
Small context stores with `useSyncExternalStore` (no state library unless boilerplate grows, decided in P1.4): `SessionStore`, `WorldStore` (list of worlds with location and sync state, active world), `ScenarioStore`, `ViewStore`, `ProvenanceStore`, `WalletStore`, `SyncStore`. The core graph is immutable. Scenario results are derived: `simulate(world, disruptions, options)`. Protected stores are created only after the session store reports a user, and are destroyed when it does not.

### 3.2 Navigation
Single-page app. Public pages: landing, registration, verify email, login, forgot password, reset password, privacy notice. Protected area under `/app/`: Dashboard, Explorer, Import, Scenario Lab, Reports, Provenance, Verify (standalone verifier), Backup & Data, Account. A world switcher in the header lists the bundled sample, cloud worlds (with sync badge) and local drafts. A global sync indicator and a wallet chip sit in the header.

### 3.3 Explorer screen
Centre canvas. Top bar: search, filters, fit, compare, sync indicator, wallet chip. Left: legend and filters. Right: inspector. Bottom drawer: scenario summary strip.

### 3.4 Visual language
Dark neutral canvas (slate 900 to 950), blue accent, white light theme. Nodes: rounded rectangle, Lucide icon per type, type colour stripe, state badge. Entity states: disrupted (red ring, power-off icon), affected (amber dashed ring, alert icon), retains alternative (blue dot, git-branch icon). Sync, wallet and provenance statuses: icon plus text.

### 3.5 Authentication and session design (R-13)

**AuthService** (in `services/auth`, implemented by `adapters/cloud/auth` over `supabase-js`; a test double lives in `src/testing`):

```ts
interface AuthService {
  register(i: { fullName: string; email: string; password: string }): Promise<RegisterOutcome>;   // signUp, options.data.full_name, emailRedirectTo
  verifyEmailCode(email: string, code: string): Promise<VerifyOutcome>;                          // verifyOtp (type per P15.3)
  resendVerification(email: string): Promise<void>;                                              // resend
  login(email: string, password: string): Promise<LoginOutcome>;                                 // signInWithPassword
  logout(scope: 'local' | 'global'): Promise<void>;                                              // signOut({ scope })
  requestPasswordReset(email: string): Promise<void>;                                            // resetPasswordForEmail, always same outcome
  completePasswordReset(newPassword: string): Promise<void>;                                     // updateUser({ password }) then signOut({ scope: 'others' })
  updateProfile(i: { fullName: string }): Promise<void>;                                         // updateUser({ data: { full_name } })
  changePassword(newPassword: string): Promise<void>;                                            // updateUser({ password })
  currentSession(): Promise<Session | null>;                                                     // getSession
  onChange(cb: (e: AuthEvent) => void): Unsubscribe;                                             // onAuthStateChange
}
```

**Session states** held by `SessionStore`:

| State | Meaning | Workspace access |
|---|---|---|
| `initializing` | Reading stored session | none (neutral splash) |
| `unauthenticated` | No session | public pages only |
| `authenticated` | Valid session for user U | yes; opens `dataworld:U` |
| `authenticated-offline` | Stored session for U, refresh not possible because the network is down | yes, for U only; banner; re-validates when online |
| `expired` | Refresh failed for an authentication reason (revoked, signed out elsewhere, invalid refresh token) | none; "Sign in again"; database for U sealed |
| `recovery` | Arrived from a password-recovery email | only the "Choose a new password" form |

Transitions are driven by `onAuthStateChange` events, network status, and explicit actions. `getSession()` behaviour when offline with an expired token is unverified (1.3). If it errors on network failure the store keeps `authenticated-offline` provided a stored session record exists, and otherwise `unauthenticated`.

**Registration and verification flow.**
1. Form validation (trimmed full name 1 to 100 characters, email format, password length and confirmation). The password never leaves the form component except in the `signUp` call.
2. `signUp(email, password, { data: { full_name }, emailRedirectTo })`. Outcome shown is always "Check your email" (R-13.1 AC7).
3. The email template (configured in the dashboard, recorded in `docs/auth-configuration.md`) shows the 6-digit `{{ .Token }}` and a link to `/verify-email` on the app.
4. The user enters email and code. `verifyOtp`. On success: if the response includes a session, the app proceeds as `authenticated`; otherwise it routes to login with a "Verified" message.
5. `resend` with a 60 s cooldown. Server errors map to messages via a table (rate limited, invalid or expired code, already verified).

**Login.** `signInWithPassword`. All credential failures show one message. An error that means "email not confirmed" shows the verification path. After success, `SessionStore` publishes the user id, which opens the user's database (3.5.1) and starts sync (5.3).

**Logout, expiry, switching.**
- Logout: `signOut({ scope: 'local' })` explicitly (the library default is global). Before it, the outbox is checked: pending operations trigger the dialog (export backup, logout anyway, cancel). Then the cache policy applies: default purge of `dataworld:U`, or "keep" which seals it. In-memory stores, wallet state and the service-worker-independent caches are cleared; other tabs are told via BroadcastChannel.
- "Sign out of all devices": `signOut({ scope: 'global' })` with the same dialog.
- Expiry or revocation: state `expired`; protected UI unmounts and the sign-in form is shown; the database stays closed; the outbox stays untouched.
- Switching: logout of A, login of B. B's database name differs, and A's is never opened (3.5.1). If A's database exists sealed, a neutral notice offers deletion.

**Password recovery.**
1. `/forgot-password`: `resetPasswordForEmail(email, { redirectTo: <origin>/reset-password })`; the confirmation text is always identical.
2. The email link returns to `/reset-password`. `supabase-js` reads the tokens from the URL (implicit flow: URL fragment; PKCE flow: query code) and emits a recovery event. The route renders the new-password form only when `SessionStore` is in `recovery`. Otherwise it explains that the link is invalid or expired and offers a new request.
3. `updateUser({ password })`, then `signOut({ scope: 'others' })`, then the user continues as `authenticated`.
4. A one-time code for recovery is used only if P15.3 shows it is supported with the project's email template. Otherwise link-only and documented.
5. Path-based routing (3.6) avoids a collision with a URL fragment.

**Account page.** Name edit (`updateUser({ data })`), change password (`updateUser`), sign out, sign out of all devices, Wallet panel, Data and Storage panel (stored-files check, delete data), privacy notice link. The password and tokens are never rendered.

#### 3.5.1 Cache ownership
`openUserDatabase(userId)` is the only way to open IndexedDB and requires a `SessionStore` value of `authenticated` or `authenticated-offline` for that exact id. No code path opens a database before a session exists (test: R-16.2 AC1). The database name is `dataworld:<userId>` (user ids are UUIDs, never emails or names). The outbox is inside it, each operation stamped with `userId`. The runner compares the stamp with the session user before executing (R-17.1 AC4). Sealing means "the app will not open this database". It is not encryption (Q4).

### 3.6 Routes and route guard

| Route | Access | Notes |
|---|---|---|
| `/` | public | Landing: product description, links to register and login. No application data. |
| `/register`, `/verify-email`, `/login`, `/forgot-password` | public | If a session exists, redirect to `/app`. |
| `/reset-password` | public | Acts only in `recovery` state. |
| `/privacy` | public | Static notice (R-19.5). |
| `/app/*` | protected | Everything else, including `/app/verify` (standalone verifier), `/app/import`, `/app/explorer`, `/app/account`. |

`AuthGate` wraps `/app/*`: while `initializing` shows a neutral splash; `unauthenticated` or `expired` redirects to `/login?next=<path>`; `recovery` redirects to `/reset-password`; otherwise it loads the protected bundle with `import()` and mounts it. The `next` value is accepted only if it is a same-origin path starting with `/app/` (open-redirect guard). Public pages never import protected code, and protected chunks are not referenced by the public entry's static imports (verified in the build output by P15.4's test). Routing is path based, so Vercel needs a rewrite of all non-asset paths to `index.html` (P14.3).

Limits of client-side gating are in 12.6.

## 4. Data model

### 4.1 Core types (TypeScript, independent of any adapter)

```ts
interface Entity { key: string; type: string; typeLabel: string; name: string; description?: string; attributes: Record<string,string>; }
interface Relationship { key: string; type: string; typeLabel: string; source: string; destination: string; attributes: Record<string,string>; }
interface World { id: string; name: string; description?: string; sourceLabel: string; isSynthetic: boolean; schemaVersion: 1;
  flowTypes: string[]; entities: Entity[]; relationships: Relationship[]; datasetHash?: Hex; createdAt: number; revision: number; }
interface LayoutOverrides { worldId: string; positions: Record<string,[number,number]>; revision: number; previous?: { positions: Record<string,[number,number]>; revision: number }; }
interface Scenario { id: string; worldId: string; name: string; changes: {kind:'set_state'; entityKey:string; state:'offline'}[]; flowTypes: string[]; revision: number; }
interface ScenarioResult { id: string; scenarioId: string; datasetHash: Hex; computedAt: number; /* disrupted, affected[], affectedRelationships[], substitutes[], diff, assumptions[], limitations[] */ }
interface ProvenanceEvent { id: string; type: 'scenario_report'|'entity_state_change'|'dataset_snapshot'; worldId: string|null; entityKey?: string;
  schemaVersion: 1; canonicalJson: string; salt: Hex; eventHash: Hex; createdAt: number;
  transactions: AnchorTx[]; verifications: VerificationCheck[]; }
interface AnchorTx { id: string; txHash: Hex; chainId: 84532; contract: Address; submitter: Address; submittedAt: number; receipt: 'pending'|'success'|'reverted'|'dropped'; blockNumber?: string; restored?: boolean; }
interface VerificationCheck { id: string; checkedAt: number; chainId: 84532; contract: Address; submitter: Address; blockNumber: string; result: 'match'|'mismatch'|'not_found'; onchainTimestamp?: string; }
```

The World never holds scenario state. Entity operational state in a scenario is `operational` (baseline), `offline` (disrupted, scenario only) or derived `affected`/`retains path`. Keys are strings from the source data. Attribute maps are created with null prototypes. `AnchorTx.submitter` is evidence of who signed. It is not an account attribute (R-9.5 AC4).

### 4.2 Supabase schema (proposed; not created)

All tables are in `public`. Every table except `app_notices`: `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`. Times are `timestamptz default now()` and set by the server. Hex strings are lower-case `0x` prefixed and checked by regex.

**worlds**
| Column | Type | Notes |
|---|---|---|
| id | uuid pk | Client-generated UUID so offline creation works. |
| user_id | uuid | `unique (id, user_id)` so children can reference both. |
| name | text | 1 to 120 chars. |
| description | text null | up to 2,000 chars |
| source_label | text | e.g. "CSV import" or "Sample copy" |
| is_synthetic | boolean | |
| schema_version | int | 1 |
| flow_types | text[] | |
| entity_count, relationship_count | int | Declared counts, verified when completing import. |
| import_status | text | `uploading` or `complete`. |
| dataset_hash | text null | Set when complete. Recomputed and compared by the client on load. |
| revision | int | Starts 1, incremented by a trigger on each update. |
| created_at, updated_at | timestamptz | |

**entities**: `world_id`, `user_id`, `key text` (1 to 200), `type text`, `type_label text`, `name text`, `description text null`, `attributes jsonb default '{}'` with checks `jsonb_typeof = 'object'` and serialized size at most 8 KB. PK `(world_id, key)`. FK `(world_id, user_id)` → `worlds(id, user_id)` on delete cascade. Index `(world_id, type)`.

**relationships**: `world_id`, `user_id`, `key text`, `source_key text`, `destination_key text`, `type`, `type_label`, `attributes jsonb`. PK `(world_id, key)`. FKs: `(world_id, user_id)` → worlds; `(world_id, source_key)` → `entities(world_id, key)` on delete cascade; `(world_id, destination_key)` likewise. Indexes `(world_id, source_key)`, `(world_id, destination_key)`.

**world_layouts**: `world_id` pk (FK with user_id, cascade), `user_id`, `positions jsonb` (only manually moved nodes: `{ "<entityKey>": [x, y] }`, size-checked), `revision int` (server-incremented), `previous_positions jsonb null`, `previous_revision int null`, `updated_at`. One small row per world. See 5.9.

**scenarios**: `id uuid pk`, `world_id`, `user_id`, `name`, `changes jsonb`, `flow_types text[]`, `revision`, `created_at`, `updated_at`. FK to worlds, cascade.

**scenario_results**: `id uuid pk`, `scenario_id` (FK cascade), `world_id`, `user_id`, `dataset_hash`, `result jsonb` (size-checked), `computed_at`. Insert-only.

**impact_reports**: `id uuid pk`, `scenario_result_id` (FK cascade), `world_id`, `user_id`, `report jsonb` (size-checked), `created_at`. Insert-only.

**provenance_events**: `id uuid pk`, `user_id`, `world_id uuid null` (composite FK `(world_id, user_id)` → `worlds(id, user_id)` with `on delete set null (world_id)`, which nulls only the world column and keeps `user_id`. The column-list form of `SET NULL` needs PostgreSQL 15 or later. P16.1 confirms the project's Postgres version and, if unsupported, uses a plain FK on `world_id` plus an owner-consistency trigger), `entity_key text null`, `event_type text` (check in the three types), `schema_version int`, `canonical_json text`, `salt text` (regex), `event_hash text` (regex), `created_at`. `unique (user_id, event_hash)`. **No UPDATE grant.**
The database cannot recompute Keccak-256, so the client verifies `event_hash = keccak256(canonical_json)` before insert and on every load. A mismatch on load is shown as a data-integrity error.

**anchor_transactions**: `id uuid pk`, `event_id` (FK cascade), `user_id`, `chain_id int check (chain_id = 84532)`, `contract_address text`, `submitter_address text`, `tx_hash text`, `submitted_at`, `receipt text` (`pending` | `success` | `reverted` | `dropped`), `block_number bigint null`, `confirmed_at null`. `unique (chain_id, tx_hash, user_id)`. A trigger allows UPDATE only while `receipt = 'pending'` and only to a terminal value, and only the receipt columns.

**verification_checks**: `id uuid pk`, `event_id` (FK cascade), `user_id`, `checked_at`, `chain_id`, `contract_address`, `submitter_address`, `block_number bigint`, `result text` (`match` | `mismatch` | `not_found`), `onchain_timestamp bigint null`. Insert-only.

**source_files**: `id uuid pk`, `world_id` (FK cascade), `user_id`, `role` (`entities` | `relationships` | `edge_list`), `original_name text`, `size_bytes int`, `sha256 text`, `storage_path text unique`, `upload_state text` (`reserved` | `uploaded`, default `reserved`), `created_at`. Unique `(world_id, sha256)` to prevent duplicates. A trigger allows UPDATE only of `upload_state` from `reserved` to `uploaded`.

**world_backups**: `id uuid pk`, `user_id`, `world_id uuid null` (set null on world delete), `world_name text`, `size_bytes int`, `sha256`, `storage_path text unique`, `upload_state` as above, `created_at`.

**app_notices** (the only non-user table): `id uuid pk`, `message text`, `severity text` (`info` | `warning`), `active boolean`, `created_at`. RLS: `authenticated` may SELECT rows where `active`. No INSERT, UPDATE or DELETE grant for any API role. The project administrator edits it in the dashboard or SQL editor. Used for R-14.7 AC8.

There is no `profiles` table, no email column, and no wallet-address-to-user mapping outside event and transaction rows.

### 4.3 Grants, RLS and triggers

Policy pattern for each user-owned table (illustrative):

```sql
alter table public.worlds enable row level security;
revoke all on public.worlds from anon;            -- explicit, because policies do not remove grants
revoke all on public.worlds from authenticated;   -- then grant only what is needed
grant select, insert, update, delete on public.worlds to authenticated;
create policy worlds_select on public.worlds for select to authenticated using ((select auth.uid()) = user_id);
create policy worlds_insert on public.worlds for insert to authenticated with check ((select auth.uid()) = user_id);
create policy worlds_update on public.worlds for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy worlds_delete on public.worlds for delete to authenticated using ((select auth.uid()) = user_id);
```

Requests that carry only the publishable key and no user session run as `anon`. `anon` receives no grants on any table, so those requests are denied by privileges before RLS applies. This is the database-level half of R-13.2 AC4.

Per-table privileges for `authenticated`:

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| worlds | yes | yes | yes (name, description, flow_types, import_status, dataset_hash, counts while uploading) | yes |
| entities | yes | yes (only while world `uploading`) | no | via cascade only |
| relationships | yes | yes (only while world `uploading`) | no | via cascade only |
| world_layouts | yes | yes | yes (positions; `revision` by trigger) | yes |
| scenarios | yes | yes | yes (revision check) | yes |
| scenario_results | yes | yes | no | yes |
| impact_reports | yes | yes | no | yes |
| provenance_events | yes | yes | no | yes |
| anchor_transactions | yes | yes | yes (receipt columns, pending only) | via cascade |
| verification_checks | yes | yes | no | via cascade |
| source_files | yes | yes | yes (`upload_state` only) | yes |
| world_backups | yes | yes | yes (`upload_state` only) | yes |
| app_notices | yes (active rows) | no | no | no |

Cascade deletes run as the table owner, so denying direct DELETE on entities and relationships does not block world deletion.

Triggers (all `SECURITY INVOKER`; each has tests):
1. `bump_revision`: before update on worlds and scenarios: `revision = old.revision + 1`, `updated_at = now()`.
2. `layout_versioning`: before update on `world_layouts`: `previous_positions = old.positions`, `previous_revision = old.revision`, `revision = old.revision + 1`, `updated_at = now()`.
3. `block_user_id_change`: before update, reject changes to `user_id`.
4. `world_import_guard`: before insert on entities and relationships, require the parent world to be `uploading`; before update on worlds, allow `uploading` → `complete` only if actual counts equal declared counts; reject changes to the import columns after `complete`.
5. `anchor_tx_guard`: restrict transaction updates as described.
6. `file_state_guard`: restrict `source_files` and `world_backups` updates to `reserved` → `uploaded`.

There is **no** counting trigger, per-user limit, or quota function (R-14.5 AC1). A migration lint test greps for per-user count patterns and fails if one appears.

`SECURITY DEFINER` functions: at most one, `delete_my_account()` **[PENDING Q2]**: `set search_path = ''`, deletes from `auth.users` where `id = auth.uid()` (cascade removes app data), `revoke execute ... from public, anon`, `grant execute ... to authenticated`. Storage objects must be removed beforehand through the Storage API, because Storage objects are not removed by database cascades.

### 4.4 Storage buckets and policies

| Bucket | public | file_size_limit | allowed_mime_types | Path |
|---|---|---|---|---|
| `source-csv` | false | 10 MB (matches the import safeguard) | `text/csv`, `text/plain`, `application/vnd.ms-excel` | `<user_id>/<world_id>/<file_id>.csv` |
| `backups` | false | platform maximum for the plan (50 MB on the free plan) | `application/json`, `application/gzip` | `<user_id>/<backup_id>.dataworld.json[.gz]` |

Policies on `storage.objects` (illustrative):

```sql
create policy "own files read" on storage.objects for select to authenticated
  using (bucket_id in ('source-csv','backups') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own files insert" on storage.objects for insert to authenticated
  with check (bucket_id in ('source-csv','backups')
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (exists (select 1 from public.source_files f where f.storage_path = name and f.user_id = (select auth.uid()))
      or exists (select 1 from public.world_backups b where b.storage_path = name and b.user_id = (select auth.uid()))));
create policy "own files delete" on storage.objects for delete to authenticated
  using (bucket_id in ('source-csv','backups') and (storage.foldername(name))[1] = (select auth.uid())::text);
-- no UPDATE policy: no overwrite, no upsert; no policy for anon.
```

The insert policy ties every upload to a pre-created metadata row (reserve-then-upload). This keeps files and metadata reconcilable (5.11). It is not a quota. Exact helper functions and policy shapes are validated against Storage documentation in P16.3.

Retained CSV flow: insert `source_files` row in `reserved` state → upload object → update `upload_state` to `uploaded`; on upload failure delete the reserved row (compensating action). Download: authenticated `download()` (no public URLs). A SHA-256 is computed client-side; duplicates are skipped via the unique `(world_id, sha256)`.

### 4.5 Row/object mapping
`adapters/cloud/mappers.ts` converts between core types and rows (`toRows(world)` / `fromRows(rows)`), with runtime validation of every row read (types, key lengths, hex formats). Failures produce typed `DataIntegrityError`s. Round-trip property tests apply (R-3.2 AC4).

## 5. Local cache and synchronization

### 5.1 IndexedDB layout
Database name: `dataworld:<userId>`, opened only per 3.5.1. There is no database for unauthenticated use. Stores:

`worlds`, `entities` (key `[worldId, key]`), `relationships`, `layouts`, `scenarios`, `scenarioResults`, `reports`, `events`, `transactions`, `verifications`, `outbox`, `importDraft` (parsed rows and mapping), `meta` (schema version, last pull markers, sync diagnostics).

Every cached record stores the server `revision` it was last confirmed at, and a `dirty` flag if there are unsynced local changes. Local drafts live in the same stores with `location: 'draft'`.

### 5.2 Outbox
Each operation: `{ id, seq, userId, worldId, kind, payload, baseRevision?, state: 'queued'|'in_progress'|'blocked'|'failed'|'quarantined', blockReason?, attempts, nextAttemptAt, lastError, createdAt }`.

Closed set of kinds and their idempotent cloud behaviour:

| Kind | Cloud call | Idempotency |
|---|---|---|
| `world.create` | insert `worlds` row with `import_status='uploading'` | primary key = client UUID; ignore duplicate |
| `world.upload_entities` (chunk n) | insert up to the current chunk size of `entities` rows | primary key `(world_id,key)`; ignore duplicates |
| `world.upload_relationships` (chunk n) | insert `relationships` rows | same |
| `world.complete` | update `import_status='complete'`, `dataset_hash`, counts | repeatable; DB checks counts |
| `world.update_meta` | update name, description, flow types with `where revision = base` | revision check |
| `world.delete` | delete world | deleting a missing row succeeds |
| `layout.apply` | compare-and-set merge of the layout overrides (5.9) | absolute positions, so replay is harmless |
| `layout.reset`, `layout.restore_previous` | as named, same compare-and-set | |
| `scenario.upsert` | insert, or update with `where revision = base` | UUID + revision |
| `scenario.delete` | delete | |
| `result.insert`, `report.insert` | insert, ignore duplicate id | |
| `event.insert` | insert, ignore duplicate id; unique `(user_id, event_hash)` | |
| `tx.insert`, `tx.update_receipt` | insert / terminal-only update | unique tx hash |
| `verification.insert` | insert, ignore duplicate id | |
| `event.delete`, `file.reserve`, `file.mark_uploaded`, `file.delete`, `backup.*` | as named | |

Ordering: operations are processed in `seq` order per world. A world's `world.create` and uploads precede all other operations for that world. Operations for different worlds are independent. A failed or blocked operation blocks only later operations that depend on it (same world and dependent kind).

### 5.3 Push, pull, triggers
- **Push:** the leader tab (5.12 stage 6) takes the next runnable operation, sends it, deletes it on success, updates the cached record's `revision` from the response.
- **Pull:** after push. Fetch the worlds list (id, revision, import_status, counts, dataset_hash), then per world compare against the cache. Entities and relationships are fetched once (paged 1,000 rows, ordered by key), because they are immutable. Scenarios, layouts, events, transactions and verifications are fetched where their `revision` or id set differs from the cache, plus an id listing to detect deletions. Results and reports are fetched on demand when opened and then cached.
- **Triggers:** login, `online` event, `visibilitychange` after 60 s, debounced local change, manual "Sync now". No Realtime.

### 5.4 Conflict rules (R-17.4)
| Class | Rule |
|---|---|
| Immutable rows | Duplicate id and equal content: ignore. Duplicate id and different content: `DataIntegrityError`, surfaced, never overwritten. |
| Append-only facts | Union. Receipt status monotonic from `pending` to terminal. |
| `worlds` metadata, `scenarios` | Optimistic revision check. On failure: fetch the cloud row, show both, user picks keep mine or use cloud. Scenarios also allow keep both. |
| `world_layouts` | Revision compare-and-set with per-node rebase and one previous version (5.9). |
| Provenance status | Not stored. Always derived (5.6). |
| Deleted in cloud, pending local ops | Hold ops, notify, offer export or discard. |

No rule compares a client clock with anything.

### 5.5 Failure recovery (R-17.5)
Classification of a failed cloud call, by `classifyCloudError(err)` in `adapters/cloud`:

| Class | Typical signals | Handling |
|---|---|---|
| `transient` | network error, timeout, HTTP 5xx, 429 | backoff 1 s, 2 s, 4 s … capped at 5 minutes with jitter; reset on success or `online` |
| `auth` | HTTP 401, JWT expired, refresh failure | pause the outbox; state `needs attention: sign in again`; operations kept; resume for the same user |
| `capacity` | database or Storage at its platform limit (5.10) | operation `blocked` with reason; no tight retry; retry on user request or every 15 minutes; message per R-14.7 |
| `too_large` | HTTP 413, "request entity too large" | halve chunk size (floor 25 rows) and retry; if still rejected, `failed` with a specific message |
| `permanent` | RLS denial (403 / 42501), constraint violation (23xxx), invalid payload | operation `failed`; readable reason; retry, discard (confirm) or export |
| `unknown` | anything else | treated as `transient` three times, then `failed` |

- Uploading worlds: on each sync, a world in `uploading` state with remaining local chunks gets those chunks enqueued. A cloud world in `uploading` state with no local copy, no outbox operations, and older than 24 hours is deleted by the owning client. A world blocked by capacity is never deleted for staleness.
- Paused or unreachable Supabase: the first failing request after `online` yields `cloud_unavailable`, distinct from `offline`.
- Corrupt outbox record: moved to `quarantined`, listed in the diagnostics panel.
- Persistent storage and quota handling per R-16.6.

### 5.6 Status derivation (provenance)
```
deriveStatus(event):
  txs = event.transactions
  latestCheck = last(event.verifications by checkedAt)
  if latestCheck?.result === 'match'                      -> 'verified' (with time and block)
  if latestCheck?.result === 'mismatch' | 'not_found'     -> that result shown alongside tx status
  if any tx.receipt === 'success'                         -> 'confirmed'
  if any tx.receipt === 'pending'                         -> 'submitted'
  if txs.length > 0 and all terminal-failed               -> 'failed'
  else                                                    -> 'local'
Restored transactions (restored = true) cap at 'submitted' until a receipt read in this environment (R-18.4).
A verification check marked restored is shown as historical and never as 'verified'.
```
`verified` is created only by `verifyEvent()` returning `match` (R-8.7). `checkedAt` here is the server-assigned order or the stored sequence, and is used only for display ordering of one user's own checks.

### 5.7 Offline app shell
Workbox (via vite-plugin-pwa) precaches only the public shell (landing and authentication pages). Protected bundles and the sample CSVs are cached by a runtime cache-first rule for same-origin static asset URLs only, after they are first loaded by an authenticated session. Runtime caching rules exclude every request to the Supabase host, the RPC host, and any `/auth/` path. Navigation requests fall back to the cached `index.html`. Update flow: "new version ready" toast; never auto-reload during sync. A test asserts there are no routes caching Supabase or RPC traffic.

### 5.8 Logout, expiry and user switching (R-13.3, R-16.5, R-16.7)
`SessionStore` owns the active user id. On logout: dialog if the outbox is non-empty (export backup, logout anyway, cancel). After confirmation, close the database, then delete `dataworld:<userId>` (default) or seal it (option). Clear in-memory stores and wallet state. A BroadcastChannel message makes other tabs close their databases and rerun the route guard. On login of a different user, open that user's database; the previous user's database is not opened. The app can detect that another `dataworld:*` database exists using the list of database names (a name list is not a read of its content) and shows a neutral notice with a delete action.

### 5.9 Layout conflict resolution (R-4.2, R-17.4)

**Data.** `world_layouts(world_id, positions, revision, previous_positions, previous_revision)`. `positions` holds only nodes the user dragged. Everything else comes from the deterministic automatic layout. The server increments `revision` on every accepted update (trigger `layout_versioning`) and copies the old positions into `previous_positions`.

**Local tracking.** The device stores `baseRevision` (the revision it last synced), `baseOverrides` (the overrides at that revision) and `localMoves` (nodes dragged since, with their new positions). The outbox operation `layout.apply` carries `localMoves` (absolute positions), not the whole map.

**Apply algorithm** (client, per attempt, at most 3):
```
current = select positions, revision from world_layouts where world_id = W
merged  = { ...current.positions, ...localMoves }          // this device's moved nodes override; others keep cloud values
result  = update world_layouts set positions = merged
           where world_id = W and revision = current.revision   // compare-and-set on the server-generated revision
          returning revision, positions
if no row returned: another device saved first -> repeat with the new current (rebase)
else: store baseRevision = result.revision, baseOverrides = result.positions, clear localMoves
after 3 failed attempts: keep localMoves, show "Layout changed elsewhere. Reload to merge", no data lost
```
Reset: `layout.reset` writes `positions = {}` with the same compare-and-set. Restore previous: write `previous_positions` as the new `positions`.

**Answers to the stated questions.**
- *Authoritative version:* the row with the highest server `revision`. Revisions are assigned by the database trigger, never by clients.
- *Detecting concurrent updates:* the `where revision = current.revision` clause. Zero rows returned means a concurrent accepted write.
- *Stale clients:* they rebase their own moves onto the fresh cloud layout. Their cached `baseRevision` is old, and they learn the current one from the failed attempt or the next pull. Nodes they did not move are never overwritten.
- *Same node moved on two devices:* the update the server accepts second wins for that node. The first value stays recoverable in `previous_positions` for exactly one step.
- *Recovery and inspection:* "Restore previous layout" shows a count of differing nodes, then restores. Deeper history is not kept (R-17.4 AC5).
- *Clocks:* none are used.

### 5.10 Technical safeguards and shared platform capacity (R-14.5, R-14.7)

**Technical safeguards (identical for every user; none is a quota).**

| Safeguard | Value | Reason |
|---|---|---|
| CSV file size | 10 MB | Browser memory during parsing |
| CSV rows | 50,000 | Main-thread and memory safety for graph construction |
| Cell length | 1,000 chars (truncate with warning) | Row and index size |
| Columns | 200 | Parser and mapping UI safety |
| Entity or relationship key | 200 chars | Primary key and index size |
| Attributes per row | 8 KB serialized | Row size, JSONB bloat |
| Layout positions | JSONB size check | Row size |
| Scenario result and report JSONB | size check chosen in P16.1 below the platform request limit **[VERIFY]**; larger results are not stored (recomputable) and larger reports are exported only | Request and row size |
| Upload chunk | 500 rows, adaptively halved down to 25 on request-too-large | Request-size limits |
| Source CSV bucket file limit | 10 MB | Same as import |
| Backup bucket file limit | platform maximum | Platform |
| Backup and bundle import size | 50 MB and 1 MB | Memory when parsing |
| Render threshold | 2,000 drawn nodes | Rendering performance |

None of these is described to users as an allowance. Messages name the reason ("this file is larger than the 10 MB the browser can parse safely").

**Shared platform capacity.** Supabase limits apply to the project, shared by all accounts. The client cannot measure aggregate usage, because that would need privileged access. The design therefore reacts, and does not meter:
1. `classifyCloudError` maps write failures to `capacity` using a provisional table (database refusing writes because it is at its size cap; Storage returning an over-quota error such as HTTP 402). The exact signals are unverified (1.3) and are confirmed in P16.13 with recorded error shapes. Anything unrecognised falls back to `unknown` handling, which ends in a visible `failed` state and never data loss.
2. A `capacity`-blocked operation stays in the outbox with `state: 'blocked'`, `blockReason: 'capacity'`. Local data stays fully usable. The sync indicator shows `needs attention: cloud storage full`, and the message from R-14.7 AC3 appears with "Export backup", "Delete data I no longer need" and "Retry".
3. Retrying is manual or every 15 minutes while the app is open. A successful write clears the block for all blocked operations and resumes interrupted uploads at the next chunk.
4. Deleting the user's own data may not immediately free space, and Storage deletion might itself be refused while a project is over its storage limit. The message then says the project administrator has to free space. Nothing is lost.
5. Approaching the limit: the administrator sets a row in `app_notices` (dashboard or SQL), and the app shows it as a banner at login and in Account. The README runbook says where to check usage and what to do at 80 percent. No scheduled job and no function are involved.
6. Uploads rejected for other platform reasons (file over the platform maximum, MIME type) get specific messages from the same classifier.

### 5.11 Storage reconciliation without background infrastructure (R-15.5)

Principles: only the signed-in user's own objects and rows; only the user's session; no service-role key; no scheduled job; every deletion confirmed by the user except the compensating action for the client's own failed upload; never remove a Storage object with SQL.

**A. Compensating action (automatic, local to the failing client).** `file.reserve` inserts the metadata row in `reserved` state. The upload runs. On success, `file.mark_uploaded`. On failure, the same handler tries `file.delete` for the reserved row. If it cannot (offline, crash), nothing else is done, and the row waits for B.

**B. "Check stored files" (explicit, user-started).** Steps:
1. Read the user's `source_files` and `world_backups` rows (RLS limits them to the user).
2. For each bucket, list objects under the prefix `<ownUserId>/` with paginated `list()` calls, descending into world sub-folders. Listings never use a prefix other than the user's own. A guard function `assertOwnPath(path)` throws for any path that does not start with `<ownUserId>/`, and is the only way the module builds paths.
3. Classify:
   - **Reserved without object:** row `upload_state = 'reserved'`, `created_at` (server time) older than a one-hour grace period, no object, and no outbox operation on this device for that file. Candidate: delete the row.
   - **Object without metadata:** an object under the user's prefix that has no row. Candidate: delete the object with `remove()`. Objects younger than the grace period are skipped, because their row may be on its way.
   - **Marked uploaded but object missing:** report. Candidate: delete the row or re-upload from a retained local copy if one exists.
4. Show the findings with counts. Nothing changes until the user clicks "Clean up selected".
5. Deletions use the user's session and the Storage API. Each result is reported. The routine is idempotent and safe to interrupt.

**C. World deletion.** Remove the world's objects first through the Storage API, then delete the world (metadata rows cascade). If any object removal fails, the world is still deleted, the user is told, and B later finds the orphan object.

**Not promised:** automatic or scheduled cleanup. Another device's in-flight upload is protected by the grace period. Server-side protection comes from the Storage policies (own folder only) and tests with two users (R-15.5 AC8). If the project is over its storage limit, deletions might be refused (5.10).

### 5.12 Staged synchronization delivery (R-17.8)

Each stage is a task group with its own tests. No stage starts before the previous one's tests pass. The product is usable after stage 2.

| Stage | Scope | Acceptance (summary) |
|---|---|---|
| 1. Authenticated local persistence and cache ownership | Per-user IndexedDB, repositories, local drafts, cache-through reads, logout purge, expiry sealing, account switching, foreign-database notice | R-16.2, R-16.5, R-16.7 tests; user B never reads user A's data; no database before a session |
| 2. Basic cloud persistence and retrieval | Online write-through saves and reads to Supabase (P16), chunked upload with `import_status`, row mappers, dataset hash check | Saves fail visibly when offline instead of queueing; integration tests on the test project |
| 3. Outbox and idempotent synchronization | Outbox store, operation registry, single-tab runner with "Sync now", push handlers, pull by revision, sync status UI | Replaying any operation twice leaves the same cloud state; offline edits appear after reconnect |
| 4. Retry and failure handling | Error classifier, backoff, auth pause, capacity block, adaptive chunking, quarantine, abandoned-upload rules | Fault-injection tests for each class |
| 5. Conflict detection and resolution | Revision CAS for metadata and scenarios, dialogs, layout rebase and previous-version recovery | Two-device tests for every class |
| 6. Multi-tab coordination and recovery | Web Locks leader election, BroadcastChannel, requeue of abandoned `in_progress` operations, cross-tab logout | Two-tab tests: single runner, leader handover, no duplicates |
| 7. Comprehensive integration testing | Fault injection end to end, two devices, account switching with queued operations, offline end-to-end, capacity scenarios | R-17.5 AC7, R-16.7 AC5, R-16.3 AC1 pass on the test project |

Stage 1 and stage 2 together deliver the "Supabase persistence" and "IndexedDB caching and offline behavior" milestones without the outbox. They must not contain any hidden queueing: a failed online save in stage 2 is reported, and the user's edit stays in the unsaved UI state or the local draft.

## 6. Ingestion pipeline

```
File ─► guards (size, type by content) ─► Papa Parse (worker) ─► rows
     ─► user-confirmed ColumnMapping ─► normalize ─► validate ─► IssueList
     ─► buildWorld ─► preview (state in the user's IndexedDB `importDraft`) ─► confirm
         └─► save as local draft in the user's database, then write to Supabase (stage 2: direct; stage 3 on: outbox)
              (+ optional source file reserve/upload)
```

- Limits: see 5.10.
- Papa config: `skipEmptyLines: 'greedy'`, header mode controlled by mapping step, `dynamicTyping: false` so ids like `007` survive.
- If Papa's built-in worker does not bundle under Vite 8, use a module worker that calls Papa (decided in P3.3).
- Export sanitizes formula-leading characters.

Sample dataset (R-2.7): about 50 entities in layers, all fictional, with designed conditions (dual-source battery path, single-source camera path, 5+ hop path). A test lists hand-computed outcomes for several disruptions. The CSVs live in `src/data/sample/` and are imported by protected code through dynamic `import('...?url')` or `fetch` after authentication.

## 7. Graph and algorithms

`GraphIndex` built once per world: `out`, `in` maps keyed by entity key, sorted for determinism. Flow filtering is a predicate. All traversals are iterative.

| Algorithm | Use | Complexity |
|---|---|---|
| Multi-source forward BFS with parent pointers | Affected set, hops, shortest dependency path | O(V+E) |
| BFS from source entities excluding disrupted | "Retains upstream path" for all entities in one pass | O(V+E) |
| Substitute candidates | Same-type siblings feeding the same direct downstream entity | O(deg) |
| Weak components | Before/after comparison | O(V+E) |
| Cycle detection (iterative DFS) | Warning, layout fallback | O(V+E) |
| Kahn's topological layering | Layout and tests | O(V+E) |
| Unweighted shortest path | Inspector | O(V+E) |

Semantics boundary: results are connectivity facts. No quantities, AND/OR component dependencies, or time. A single constants module supplies the limitations text used by UI and reports (R-6.7).

## 8. Visualization adapter
`adapters/flow` is a pure function `(world, layoutOverrides, viewState, scenarioResult|null) → nodes, edges`. dagre `rankdir: 'LR'` with fixed node dimensions and id-ordered input. Overrides replace the computed position for moved nodes. Performance tools: `onlyRenderVisibleElements`, memoized nodes, edge labels hidden below a zoom threshold, minimap off above 1,000 nodes, class-based restyling for selection. Targets and benchmarks per R-4.10.

## 9. Impact report
`buildReport(world, scenario, result)` is pure. Template-based plain-language summary with a glossary. Renderers: React view, Markdown, JSON, print CSS. Saved reports are stored in `impact_reports` and linked to the stored `scenario_results` row.

## 10. Blockchain design

### 10.1 Contract
```solidity
// Illustrative interface only; not an implementation.
contract ProvenanceRegistry {
    error ZeroHash();
    error AlreadyAnchored(address submitter, bytes32 eventHash);
    event EventAnchored(address indexed submitter, bytes32 indexed eventHash, uint64 timestamp);
    function anchor(bytes32 eventHash) external;
    function getAnchor(address submitter, bytes32 eventHash) external view returns (bool exists, uint64 timestamp);
}
```
Storage `mapping(address => mapping(bytes32 => uint64))`, timestamp 0 means unset. Per-submitter keying (approved) prevents front-running of a pending hash and squatting. Duplicates by the same submitter revert, so the first timestamp cannot change. No owner, pause, upgrade, payable function, or external call. Public data: event hash, submitter, block time, plus normal transaction information. A rogue submitter can anchor a hash of fabricated data. Verification therefore reports the submitter and does not claim the data is true (R-10.2).

### 10.2 Tooling and deployment (Hardhat 3)
- Contracts workspace: Hardhat 3 with `@nomicfoundation/hardhat-toolbox-viem`. Tests use Hardhat's simulated network with `chainType: 'op'` (R-11.1 AC6) and the test runner that the toolbox provides. P9.1 confirms which runner and how the viem helpers are used.
- Network entry for Base Sepolia: `type: 'http'`, `chainType: 'op'`, `chainId` set so Hardhat validates the target, `url: configVariable('BASE_SEPOLIA_RPC_URL')`, and `accounts` from a keystore-backed `configVariable` or a hardware wallet.
- Deployment: Hardhat Ignition module. **The user runs it.** Secrets are managed by the user through the Hardhat keystore (encrypted) or a Ledger. The agent never receives them (R-11.2 AC1).
- After the user reports the address and transaction hash, a verification script (read-only, in the repo) checks the transaction, receipt, contract address, chain id and runtime bytecode on a public RPC. Only if every check passes does `deployments/base-sepolia.json` get written from the script's output (R-11.2 AC3 and AC4).
- Source verification: a separate optional task using the Hardhat verify plugin. It is not on the critical path and whether an API key is needed is checked at that time (R-11.3).
- The app reads `VITE_REGISTRY_ADDRESS` and `VITE_BASE_RPC_URL` (both public). No secret has a `VITE_` prefix.

### 10.3 Wallet design (`adapters/chain`, R-9)

**Independence.** The wallet module has no import from `services/auth` and the auth module has none from the wallet. `WalletStore` is created with the protected application, holds the connection state in memory, and is reset by the session store on logout, expiry and user switch. No table, setting or token links an address to an account (R-9.5 AC4).

**Modules.**
- `walletDiscovery`: registers a listener for the `eip6963:announceProvider` event and dispatches `eip6963:requestProvider` when the user opens the wallet picker. Each announcement supplies the provider's name, icon, and identifier. If none announce within a short window, it falls back to `window.ethereum`. It runs only when the user opens the picker (not on load).
- `walletSession`: states `disconnected | connecting | connected | wrong_network`. `connect(provider)` calls `eth_requestAccounts` (the only account request), reads `eth_chainId`, subscribes to `accountsChanged`, `chainChanged`, `disconnect`. `ensureBaseSepolia()` explains the requirement and calls `wallet_switchEthereumChain`, falling back to `wallet_addEthereumChain` on 4902. `disconnect()` removes listeners, drops the provider reference, resets state, and offers `wallet_revokePermissions` as an extra step where supported (1.3). `switchWallet()` is `disconnect()` then the picker.
- `publicClient`: viem `http` transport; the source of truth for receipts and verification reads, with or without a wallet.
- `anchor`: precheck → simulate → write → persist transaction → wait receipt. `verify`: recompute → read → compare. `errors`: maps wallet and RPC errors to user-facing errors.

**Where wallet UI appears.** Header chip, Provenance view submit area, and Account > Wallet panel. All three read the same store.

**No implicit transactions.** Connecting performs only `eth_requestAccounts`, `eth_chainId`, and optional chain switch or add. `walletClient.writeContract` is reachable only from the submit handler for one event after the pre-sign dialog is confirmed. A test mocks the provider, connects, and asserts that no `eth_sendTransaction` happens. A second test asserts that exactly one occurs after one Submit click.

**Secrets.** No input in the app accepts a key or phrase. The wallet signs inside the wallet. The app sees only the public address and transaction hashes.

### 10.4 Persist-before-sign flow
```
1. Build payload (core/events), generate salt, canonicalize, hash   [client, no network, no wallet]
2. Save event row to Supabase (or the outbox if offline)
3. UI: "Saved to your account" appears only after step 2 reached the server
4. User connects a wallet if not already connected (explicit action)
5. User clicks Submit for this event (disabled until step 3 and until wallet connected on Base Sepolia, and when offline)
6. precheck: contract configured, getCode non-empty, wallet chain 84532
7. simulateContract(anchor(hash))     -> surfaces AlreadyAnchored without sending
8. pre-sign dialog shows contract, chain, hash, and the public-data statement; user confirms
9. wallet prompts the user; user approves   -> txHash
10. Immediately write tx fact (receipt='pending'): to Supabase; if that fails, to outbox with top priority and show the hash
11. waitForTransactionReceipt via own RPC -> update receipt (success/reverted/dropped) and block number
12. Status is derived from facts, never set directly
```
If the user rejects at step 9, nothing is persisted beyond step 2, and the event stays `local` (transient `rejected` message). If step 10 fails twice, the UI shows a prominent notice with the hash and copy button. Recovery (R-8.9 AC8) scans `EventAnchored` logs for the connected address and the event hash.

### 10.5 Canonical serialization and hashing
RFC 8785 JCS subset (integers only, NFC strings), envelope per R-8.2. `scenario_report.data`: scenario disrupted keys, sorted affected keys, sorted affected relationship keys, flow types, counts, dataset hash. `entity_state_change.data`: entity key, previous state, new state, optional note (at most 280 chars). `dataset_snapshot.data`: dataset hash and counts. The envelope contains no Supabase ids, names or emails. `core/events` receives `keccak256` by injection; `adapters/chain` supplies viem's.

### 10.6 Verification (`verifyEvent`) and the standalone verifier
Inputs: canonical JSON, salt, expected hash, submitter, chain id, contract address. Steps: recompute and compare; check the chain and contract match configuration or a displayed override; call `getAnchor`; return `match | mismatch | not_found | error`. Only `match` can produce `verified`.
- For the user's own event, a `verification_checks` row is written (queued if Supabase is unreachable).
- The standalone verifier at `/app/verify` is a protected route like any other, so a login is required. It accepts a verification bundle file and constructs no Supabase data request: the verifier module has no import from `adapters/cloud` repositories (dependency test), so it cannot read or write the original owner's records. A bundle from another account verifies for any logged-in user (R-10.1 AC6).

### 10.7 Verification bundle format
```
{ "format": "dataworld.verification-bundle", "version": 1, "eventType": "...", "canonicalJson": "<exact string>", "salt": "0x..", "eventHash": "0x..",
  "chainId": 84532, "contract": "0x..", "submitter": "0x..", "transactions": [{"txHash":"0x..","blockNumber":"..."}], "instructions": "..." }
```
No Supabase ids, user ids, names, emails or world ids (R-10.3 AC3). The importer validates strictly: size at most 1 MB, regex on hex fields, `canonicalJson` parsed with prototype-safe parsing.

## 11. Backup and restore

### 11.1 Format
```
{ "format": "dataworld.backup", "version": 1, "exportedAt": <int>, "appVersion": "...",
  "world": { name, description, sourceLabel, isSynthetic, flowTypes, datasetHash, schemaVersion },
  "entities": [...], "relationships": [...], "layout": { positions },
  "scenarios": [...], "scenarioResults": [...], "reports": [...],
  "provenance": [ { id, eventType, entityKey, schemaVersion, canonicalJson, salt, eventHash, createdAt,
                    transactions: [{ txHash, chainId, contract, submitter, blockNumber, receipt }],
                    verifications: [{ checkedAt, blockNumber, result, ... }] } ],
  "sourceFiles": [ optional { role, originalName, sha256, contentBase64 } ],
  "checksum": "<sha256 over the canonical JSON of everything above>" }
```
Optionally gzipped through the browser's `CompressionStream`. SHA-256 is for corruption detection, not authenticity. 50 MB maximum on import (technical safeguard); cloud backups at most the platform file maximum.

### 11.2 Restore
1. Require a session. Parse with prototype-safe parsing, validate schema, size and checksum.
2. Validate referential integrity and recompute `datasetHash` (R-18.3 AC4).
3. Preview with counts and issues.
4. Assign new UUIDs to the world, scenarios, results, reports and events. Keep keys, payloads, salts and hashes unchanged. Because payloads do not contain world ids (R-8.2), verification stays valid.
5. Save as a local draft in the user's database; it syncs like an import.
6. Mark every restored transaction `restored: true` (receipt shown as "restored, not yet checked"); previous verification checks are kept as historical records. The app then reads receipts via RPC when online.
7. Show the "nothing is restored on-chain" notice (R-18.4 AC4).

## 12. Security design

### 12.1 Supabase
| Threat | Mitigation |
|---|---|
| Publishable key is public by design | Every table has RLS plus explicit grants; `anon` has none; access-control test suite (R-19.1). |
| Secret or service-role key leak | Never in `src/`, never `VITE_`; CI secret scan for `sb_secret_` and service-role JWT shapes; test harness keys live outside the web build and target a non-production project. |
| Cross-tenant write via foreign keys | Composite FKs `(world_id, user_id)`; policies with `WITH CHECK`; tests insert into other users' worlds. |
| Privilege escalation via `SECURITY DEFINER` | At most one function; `search_path = ''`; execute revoked from `public`/`anon`; listed and reviewed. |
| Views bypassing RLS | No views; if any are added, `security_invoker = true`. |
| Storage path traversal or other-user folder access | First path segment equals `auth.uid()` in the policy; reserve-then-upload metadata check; no UPDATE policy; no public buckets; client `assertOwnPath` guard. |
| Resource exhaustion by one account | Technical safeguards (5.10) and platform limits. No per-user quota. A single account can still consume shared capacity. This is accepted and handled by 5.10, with an administrator runbook. |
| Token theft via XSS | CSP; React text rendering; no `dangerouslySetInnerHTML`; no third-party scripts; residual risk because supabase-js stores sessions in browser storage. |
| Auth abuse (email sending, credential stuffing) | Supabase rate limits; UI cooldown; generic login error; no CAPTCHA (not requested, would add a third-party service). |
| Account enumeration | Registration and recovery show identical outcomes; login error is generic. Supabase obfuscation is verified in P15.9. |
| Weak or breached passwords | Minimum length enforced by the project; leaked-password protection is paid and unavailable. Accepted and documented. |
| Redirect abuse | Auth redirect URL allow-list limited to the app's origins; `next` parameter limited to `/app/` paths. Review wildcard preview URLs carefully. |
| Free project paused or down | Cache-based offline use; "Cloud unavailable" state; backup exports. |
| Salt and payloads readable by project admins | Documented (Q4), private from other users and the public. |
| Data at rest on device | IndexedDB is unencrypted; sealed per user; documented; logout purges by default. |

### 12.2 CSV, backups and bundles
Limits before processing; worker parse; content-based file checks; prototype-safe parsing; text-only rendering; NFC and bidi stripping; formula-safe exports; schema-validated backups and bundles; size caps (R-19.3).

### 12.3 Wallet and transactions
No private keys or seed phrases in the app, and no field accepts them; wallet connect on explicit click; no arbitrary signing and no `personal_sign`; fixed contract target validated with `getCode`; chain checks before simulate and before send; pre-sign dialog shows true arguments; every transaction needs the user's click and wallet approval; receipt truth from own RPC; stale-account detection; EIP-6963 provider chosen by the user; documented RPC trust limitation; confirmation threshold as a named constant. The wallet identity is independent of the Supabase identity (R-9.5).

### 12.4 Contract and hashing
Minimal surface, custom errors, pinned compiler, tests for duplicates and front-running, Slither review. Immutable, so a mistake means redeploying to a new address. Each anchor transaction fact records the contract address it used, keeping older events verifiable against older contracts. Hashing: restricted canonical types, known-answer vectors, cross-implementation check, salt, domain separation, schema version.

### 12.5 Web delivery
CSP: `default-src 'self'`, `connect-src 'self' https://<project-ref>.supabase.co <rpc-host>`, `img-src 'self' data:`, `frame-ancestors 'none'`; plus `X-Content-Type-Options`, `Referrer-Policy`. Lockfile committed, exact pins, `npm audit` in CI. Environment variables with `VITE_` are public: only `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`.

### 12.6 Limits of client-side gating (documented contradiction, for review)
The requirement that no application functionality is anonymously accessible cannot be met literally by a static single-page app. What is enforced, and what is not:

| Layer | Enforced | Mechanism |
|---|---|---|
| Application data | Yes | RLS and Storage policies; `anon` has no grants; tests (R-19.1) |
| Application behaviour (UI) | Yes in the sense of the user interface | Route guard, lazy protected bundles, no database opened before a session (R-13.2, R-16.2) |
| Offline cache | Yes against other app users | Per-user databases, sealing (R-16.7) |
| Application code and bundled sample CSVs | **No** | Static files served by Vercel. Anyone with the URL can download them. They hold no user data. |

Mitigations: protected code is in lazy chunks the public pages do not load; the service worker does not precache them; the sample files are loaded only from protected code. Making the code itself private would need server-side logic or paid hosting features, both out of scope. This is open question Q5.

## 13. Testing strategy

| Layer | Tooling | What is tested | Requirements |
|---|---|---|---|
| Core unit and property | Vitest, fast-check | Normalize, validate, build, BFS, simulation, alternatives, compare, report, canonicalization, hash, status derivation, backup build/validate, layout merge | R-2, R-3, R-6, R-7, R-8, R-17.4, R-18 |
| Row mappers and error classifier | Vitest | Round trip core ↔ rows, hostile strings, size limits; classifier table with recorded error shapes | R-3.2 AC4, R-14, R-17.5 |
| Auth (mocked) | Component tests with the auth test double | Registration validation, verification code, resend cooldown, login errors, recovery states, session state machine, route guard, return-path sanitising, logout dialogs, account switching | R-13 |
| Auth (live) | Manual checklist plus Playwright where mail can be read, on the test project | Register, verify, login, logout, recovery, unverified login refused, duplicate registration outcome, password limits | R-13.1, R-13.6, R-13.7, R-13.9 |
| Anonymous denial | Playwright; supabase-js script | Every protected route without session redirects and renders no application UI; no IndexedDB database created; requests with only the publishable key are denied for every table and bucket | R-13.2, R-19.1 |
| Local storage | fake-indexeddb | Stores, per-user databases, schema guard, quota fallback, logout purge, sealing, foreign database notice | R-1.2, R-16 |
| Sync engine | Vitest with an in-memory fake of the Supabase repositories, fake-indexeddb; staged suites for stages 3 to 6 | Idempotent replay, chunk resume, dependency blocking, conflict classes with two simulated devices (including layout), backoff, auth expiry, capacity, too-large, quarantine, leader election and handover | R-17 |
| RLS and Storage | Test project (non-production), two users + publishable-key-only requests | Every table and bucket; forged `user_id`; immutability; catalog checks; cascade and set-null; no counting triggers | R-14, R-15, R-19.1 |
| Reconciliation | Vitest with a fake Storage; live test on the test project with two users | Classification, grace period, own-prefix guard, no cross-user effect | R-15.5 |
| Wallet (mocked) | Vitest + mocked EIP-1193/6963 providers | No wallet present, multiple providers, connect, wrong network, switch/add chain, disconnect, no transaction on connect, exactly one transaction after one Submit, account change, reset on logout | R-9 |
| Chain adapter (mocked) | Vitest | Reject 4001, insufficient funds, revert, timeout, tx persisted when Supabase write fails, persist-before-sign ordering | R-8.9, R-9 |
| Component | Testing Library | Mapping UI, preview, inspector, assumptions block, status text, sync indicator, XSS payloads, offline disabled states, capacity message wording | R-2, R-5, R-6.7, R-14.7, R-16.4, R-17.3 |
| E2E | Playwright | Login then sample flow with request recording; offline after sync (`setOffline`); second profile sees data; fresh-profile restore; bundle verification with Supabase data endpoints blocked while logged in; axe checks | R-1.1, R-13, R-16, R-18, R-10.1 AC6 |
| Contract | Hardhat 3 tests, Slither | R-11.1 ACs, gas | R-11.1 |
| Chain, live | Opt-in scripted run (`RUN_LIVE_TESTS=1`) by the user's key or via UI | Anchor, read, duplicate revert, logs, app verify | R-11.2, R-10.1 |
| Static checks | CI | Dependency boundaries, test doubles unreachable from production, secret scan, forbidden words, "Verified" gating, no runtime SW caching of Supabase/RPC, no quota patterns in migrations | R-3.1, R-13.5, R-1.4, R-8.7, R-16.1, R-14.5 |

Test environment: the access-control suite, live auth tests and sign-in E2E need a non-production Supabase project (Q3). A local Supabase stack needs Docker and may not be available in every environment. Until a test project exists, those suites are written but not run, and the task records that fact. A passing build is never accepted as evidence for any requirement.

## 14. Technical risks

| Risk | Impact | Mitigation |
|---|---|---|
| Built-in Supabase email cannot serve public users | Registration unusable beyond team members | SMTP sender (Q1); documented until then |
| Free plan shared capacity (500 MB DB, 1 GB storage) | One user can degrade others | No quota by decision; reactive handling and administrator banner (5.10); documented |
| Capacity error shapes unverified | Misclassified failures | Provisional classifier, `unknown` fallback ends visibly, recorded shapes in P16.13 |
| Deletion refused when over storage limit | User cannot free space | Message states administrator action; local work and exports unaffected |
| Free project pause after 7 days inactive | App cloud features fail | Cache and offline mode, "Cloud unavailable" state, documented; keep-alive not approved (Q3) |
| RLS or grants misconfiguration | Data exposure | Catalog checks, two-user test suite, migrations only, review per change |
| Client-side gating mistaken for server enforcement | False sense of access control | Section 12.6; RLS is the real control; tests |
| Sign-in flow differences (OTP type, recovery code, flow type, offline refresh) | Rework in auth UI | Verification list in 1.3, P15.3 spikes |
| Sync data loss through bugs | Lost user changes | Staged delivery with tests per stage; outbox never drops silently; export before destructive actions |
| Cached data exposed to another account | Privacy breach | Per-user databases, sealing, tests with two users; limits documented (Q4) |
| Salt or payload lost before anchoring | Unverifiable anchor | Persist-before-sign; bundle export; backup |
| Restore misunderstood as restoring chain state | False trust | Status cap and explicit notices (R-18.4) |
| Event hash mismatch from canonicalization bug | False mismatch or verification | Known-answer tests, cross-check, restricted types |
| React Flow at 2,000 nodes | Sluggish UI | Benchmarks, filter prompt |
| Service worker caching bugs | Stale app or cached private data | Static assets only, tests, update prompt |
| Plugin compatibility (vite-plugin-pwa with Vite 8, Hardhat plugins) | Delays | Spikes P1.6 and P9.1, fallbacks |
| TypeScript choice | Tooling issues | 6.0.3 selected from evidence; P1.1 verifies; 5.9.3 fallback |
| Public RPC rate limits | Receipt and verification failures | Configurable RPC, clear errors |
| Testnet reset | Anchors vanish | Documented; `not_found` reported honestly |
| Faucet access | Blocks live tests | User responsibility |
| Scope growth | Delays | Simplifications table in requirements |

## 15. Phase dependencies and milestones

Phase numbers are identifiers. The order of work follows these milestones:

| Milestone | Content | Phases |
|---|---|---|
| M1 Foundation | Scaffold, boundaries, CI, offline shell spike | P1 |
| M2 Authentication and protected shell | Registration, verification, login, logout, recovery, account settings, route guard, anonymous denial tests | P15 |
| M3 CSV import | Model, sample, import, mapping, validation | P2, P3 |
| M4 Graph and exploration | Algorithms, Explorer | P4, P5 |
| M5 Inspection | Entity Inspector | P6 |
| M6 Simulation and reports | Scenario Lab, comparison, Impact Report | P7, P8 |
| M7 Supabase persistence | Migrations, access-control tests, cloud repositories, files, reconciliation, capacity handling | P16 |
| M8 Local cache and offline | Sync stage 1, offline UX | P17 (stage 1 and offline UX tasks) |
| M9 Synchronization | Sync stages 3 to 7 | P17 |
| M10 Backup and restore | Backup, restore | P18 |
| M11 Wallet and anchoring | Contract, deployment, events, wallet, transactions | P9, P10, P11 (P9 can start earlier in parallel) |
| M12 Verification, hardening, deployment | Verification UI, security review, Vercel | P12, P13, P14 |

```
P1 ──► P15 (auth, mocked until a project exists) ──► [P3 import UI needs the protected shell]
P1 ──► P2 ──► P3 ; P2 ──► P4 ──► P5 ──► P6 ──► P7 ──► P8        (core modules and pure code need no Supabase)
P15 + P3 ──► P16 (needs the user-created project) ──► P17 stages 2→7 (stage 1 can start right after P15) ──► P18
P1 ──► P9 ──► P10 (user-controlled) ; P11.1–P11.3 after P2 ; P11 UI and pipeline need P16 persistence and P10 for live tests
P12 needs P11 ; P13 needs most ; P14 last
```

Core graph and simulation work is never blocked by infrastructure that needs your action: pure modules and UI development use the auth and Supabase test doubles in `src/testing` (never shipped), and the real project is wired in when it exists.
