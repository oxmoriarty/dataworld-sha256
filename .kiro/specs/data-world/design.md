# Data World: Technical Design (Revision 4)

Status: DRAFT for review. Refers to requirement IDs in `requirements.md` and task IDs in `tasks.md`. No code, Supabase project, table, Gmail account, SMTP configuration, or contract exists yet. Decisions D1 to D5 are defined in `requirements.md` section 21, and open technical issues OT-1 to OT-5 in section 20. SQL and TypeScript shown here are illustrative design notes, not implementation, and have not been executed.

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
| Layout | @dagrejs/dagre | 3.1.4 | Verified in P5.1: ESM+CJS exports with bundled types, one dependency (@dagrejs/graphlib 4.0.8), no peers, deterministic output asserted in tests. Deterministic layered layout. ELK only if benchmarks fail. |
| CSV | papaparse (+ @types/papaparse 5.5.2) | 5.7.1 | Worker mode. |
| Backend platform | Supabase (free plan): Auth, Postgres, Storage | n/a | Via `@supabase/supabase-js` 2.120.0 (browser client, publishable key). |
| Local persistence | idb | 8.0.4 | Thin typed IndexedDB wrapper. |
| Offline app shell | vite-plugin-pwa (Workbox) | 2.0.0 | Peer `vite` includes `^8`, peers `workbox-build` and `workbox-window` `^7.4.1`. Verified in P1.6: builds and runs on Vite 8.4.0 with the `injectManifest` strategy and a hand-written worker (see 5.7). |
| Routing | Small History-API router written in-house (decided in P1.2: kept) | n/a | Path-based routes (see 3.6). `react-router` was evaluated in P1.2 and not adopted: the need is exact path matching, redirects, a guard hook and lazy loading, about 150 lines in `src/app/router/`, with no nested layouts, path parameters, loaders or actions. Revisit only if those appear.|
| Blockchain client | viem | 2.58.8 | Public/wallet clients, `simulateContract`, `keccak256`. Advisory GHSA-37g9-w4hg-h9qr (`ws` 8.21.0): no compatible patched path as of P11.2, see `docs/security-checks.md`. |
| Wallet | EIP-1193 and EIP-6963 injected providers | n/a | MetaMask documented. No wallet SDK. |
| Tests | vitest 5.1.2, @testing-library/react 16.3.3, fast-check 4.11.0, fake-indexeddb 6.2.8, Playwright 1.65.1 | | Vitest peers `vite ^6.4 \|\| ^7 \|\| ^8`. |
| Contracts | Solidity 0.8.34 (pinned, EVM target cancun), Hardhat 3.24.0 (see 10.2, P9.1) | | |
| Hardhat plugins | @nomicfoundation/hardhat-toolbox-viem 5.0.7 | | Its peers include `hardhat ^3.8.0`, `viem ^2.47.6`, hardhat-viem, ignition (+viem), verify, keystore, network-helpers, viem-assertions, node-test-runner. |
| Static analysis | Slither | | Run locally. |
| Database tooling | Supabase CLI (`supabase` 3.4.0 on npm) | | Optional. Migrations are plain SQL that the project owner applies with this CLI or the dashboard SQL editor (D3). No CI job or deployment holds database credentials. |
| Web deploy | Vercel (static, with SPA rewrite to `index.html`), default Vercel domain | | No server functions. No custom domain is purchased. Output directory is the build output only. |
| Auth email | Gmail SMTP (`smtp.gmail.com`, port 587, STARTTLS) configured in Supabase Auth | n/a | No package and no code. The project owner enters the settings in the dashboard (D1, R-13.10). |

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
| Gmail outgoing SMTP: `smtp.gmail.com` port 465 with implicit SSL/TLS, or port 587 with STARTTLS. Gmail's daily sending limit is up to 500 messages for a personal account (2,000 for a paid Workspace account), up to 100 recipients per message over SMTP, over a rolling 24 hours, per user and shared across all clients using the account. | [Google: IMAP, POP and SMTP for Gmail](https://developers.google.com/workspace/gmail/imap/imap-smtp) |
| After a send limit is reached, sending can resume within about 1 to 24 hours. | [Google: Limits for sending and getting mail](https://support.google.com/mail/answer/22839) |
| An app password is a 16-digit passcode that needs 2-Step Verification. Google says app passwords are not recommended and unnecessary in most cases (it recommends "Sign in with Google"). They cannot be created for accounts with 2-Step Verification only for security keys, work or school accounts, or accounts with Advanced Protection. They are revoked when the Google account password changes. Each is shown once. | [Google: Sign in with app passwords](https://support.google.com/accounts/answer/185833) |
| Supabase custom SMTP takes host, port, user, password and sender (also settable through the Management API). After custom SMTP is enabled a project limit of 30 messages per hour applies and can be changed. Supabase advises short transactional emails, avoiding user-provided data and application or blockchain wording (spam classification), and recommends CAPTCHA against sign-up abuse (not adopted here because it adds a third-party service). | [Supabase: custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) |

**Not yet verified, to check at the task shown:**

| Item | Where verified |
|---|---|
| ~~Whether the signup confirmation OTP uses `type: 'email'` or `type: 'signup'` in the installed supabase-js, and whether `resend` is the correct call for a new code~~ SDK and mocked-network parts verified in P15.3 (see the P15.3 results below). Which type the live Auth server accepts is confirmed in P15.9 | P15.9 |
| Whether the recovery email can carry a code accepted by `verifyOtp` (`type: 'recovery'`) or recovery is link-only. The event is verified in P15.3 (`PASSWORD_RECOVERY`) and the SDK accepts the code form. Whether the live server and template deliver a usable code is confirmed in P15.9 and P15.14 | P15.9, P15.14 |
| ~~Behaviour of `getSession()` and auto-refresh when offline with an expired access token~~ Verified against a mocked network in P15.3 (see below). Behaviour against a real paused project is confirmed in P15.9 | P15.9 |
| Maximum password length accepted by Supabase Auth (a secondary source says 72 characters) and the minimum-length setting | P15.9 |
| Whether a duplicate registration returns an obfuscated success | P15.9 |
| ~~Default implicit versus PKCE flow in the installed supabase-js, and redirect behaviour with path routing~~ Verified in the SDK and a mocked jsdom page in P15.3 (see below). The redirect allow-list and the real emailed link are confirmed in P15.8 and P15.9 | P15.8, P15.9 |
| Postgres version of the project (the `ON DELETE SET NULL (column)` form needs 15 or later) | P16.1 |
| Storage policy helper syntax and `list()` pagination parameters | P16.3, P16.11 |
| The exact errors returned when the database or Storage is at its platform limit (the classifier table in 5.10 is provisional) | P16.13 |
| `wallet_revokePermissions` availability beyond MetaMask | P11.6 |
| ~~Base Sepolia chain id (84532), public RPC URL, explorer URL, faucet pointers~~ Verified in P9.1 (see 10.2) | P9.1 |
| ~~vite-plugin-pwa runtime behaviour with Vite 8~~ Verified in P1.6 (see 5.7 and `docs/offline-shell.md`) | done |
| Wrapping `auth.uid()` as `(select auth.uid())` in policies | P16.2 |
| Supabase Auth's SMTP client completes STARTTLS with `smtp.gmail.com:587` and accepts a Google App Password (OT-3) | P15.12 |
| Exact Supabase Auth error codes and messages for rate limit, unauthorized address and SMTP failure on `signUp`, `resend` and `resetPasswordForEmail` (the table in 3.5.2 is provisional) (OT-3) | P15.10, P15.13 |
| Expiry of verification codes and recovery links | P15.9 |
| Whether authentication mail from a free Gmail sender reaches the inbox, and typical delay (OT-2) | P15.13, P15.14 |
| Whether the chosen Google account is eligible for an App Password and the current Google guidance (OT-1) | P15.11 |
| Free-plan pause and restore window, any backup or export, and what counts as activity (OT-4) | P16.16, P14.5 |
| Order of the administrator account-removal procedure, in particular that removing the Auth user cascades to application rows and leaves Storage objects (R-19.8 AC5) | P14.7 |

**P15.3 results (installed `@supabase/supabase-js` and `@supabase/auth-js` 2.120.0).** Evidence level: **types** = installed type declarations and source; **mocked** = the real client over a stubbed `fetch` and in-memory storage in `src/adapters/cloud/auth/sdkSpike.test.ts`; **live** = needs a real project, not yet verified.

| Item | Result | Evidence |
|---|---|---|
| `verifyOtp` type for signup confirmation | `EmailOtpType` lists `'signup'`, `'invite'`, `'magiclink'`, `'recovery'`, `'email_change'` and `'email'`, plus `(string & {})`, so the compiler accepts any string. The SDK sends `type` unchanged in the POST body to `/verify` and does no client-side check. The adapter uses `'email'`, as in the verifyOtp reference quoted above. | types, mocked |
| Which type the server accepts for a signup code | Not confirmed. If the server rejects `'email'`, switching to `'signup'` is a one-word change in `SupabaseAuthService.verifyEmailCode`. | live (P15.9) |
| `resend` for signup | `ResendParams.type` is `'signup' \| 'email_change'` for an email address (`'email'` does not compile). The adapter calls `resend({ type: 'signup', email, options: { emailRedirectTo } })`. | types, mocked |
| Result of a successful `verifyOtp` | `{ data: { user, session }, error }`. When the server returns tokens, the session is stored and `SIGNED_IN` is emitted. When it returns only a user, `session` is null and no event fires, so the adapter reports `verified` and the UI routes to login. | mocked |
| Recovery event | `PASSWORD_RECOVERY` (the full `AuthChangeEvent` set is `INITIAL_SESSION`, `PASSWORD_RECOVERY`, `SIGNED_IN`, `SIGNED_OUT`, `TOKEN_REFRESHED`, `USER_UPDATED` and MFA events). It fires instead of `SIGNED_IN` for a recovery link or recovery code. | types, mocked |
| Recovery by code | Supported by the SDK: `verifyOtp({ email, token, type: 'recovery' })` stores the session and emits `PASSWORD_RECOVERY`. Whether the recovery email template delivers a code is a server and template matter. P15.3 implements the link flow only. `AuthService` has no recovery-code method, and adding one is a decision for P15.7 after P15.9. | types, mocked, live for the template |
| Recovery link and session | With the implicit flow the link carries `#access_token=...&refresh_token=...&type=recovery`. On load the client reads the fragment, calls `GET /user` with the access token, saves the session, emits `PASSWORD_RECOVERY` (not `SIGNED_IN`) and clears the fragment. The path is not touched. The password is then set with `updateUser({ password })` on that session. | mocked |
| Expired or used link | The server redirects with `#error=access_denied&error_code=otp_expired&error_description=...`. The SDK emits no event, `initialize()` returns an `AuthImplicitGrantRedirectError`, and the fragment stays in the address bar. The reset page must read `error_code` itself (P15.7). | mocked |
| Default flow type | `implicit`, and `detectSessionInUrl` is `true`. `createSupabaseClient` in P15.2 sets neither, so the project uses both defaults. No explicit PKCE configuration is needed for the approved flows: signup uses a typed code, and recovery works as a link. PKCE would need the link to be opened in the same browser profile that requested it (the code verifier is in browser storage). | types, mocked |
| PKCE, if it is ever enabled | The client sends a `code_challenge`, reads `?code=` from the current URL on any path, calls `POST /token?grant_type=pkce` and emits `PASSWORD_RECOVERY` for a recovery request. An implicit client ignores `?code=` when it has no stored verifier. | mocked |
| Redirect URLs | `emailRedirectTo` (`signUp`, `resend`) and `redirectTo` (`resetPasswordForEmail`) become the `redirect_to` query parameter, unchanged. The adapter sends `<origin>/verify-email` and `<origin>/reset-password`. The server must have both in its redirect allow-list. | mocked, live (P15.8, P15.9) |
| Path routing | The callback is read from the fragment (implicit) or the query (PKCE) of whatever path is open. Detection worked on `/reset-password` and `/verify-email`, and the pathname was unchanged afterwards. The in-house router matches on the path, so it is not affected by the fragment. | mocked |
| `signOut` default scope | `global` when no argument is given. The adapter always passes `local` or `global`, and `others` after a password reset. A `local` sign-out removes the stored session before it contacts the server, so it succeeds offline. A `global` sign-out offline returns a retryable error and keeps the session. | types, mocked |
| `getSession()`, valid access token, network blocked | Returns the stored session, with no request. | mocked |
| `getSession()`, expired access token, network blocked | Returns `{ session: null, error }` with an `AuthRetryableFetchError` of status 0. It retries with exponential backoff first, so the call takes about 25 s to answer. The stored record is kept. A 5xx answer gives the same error with the HTTP status, with the same delay. | mocked |
| `getSession()`, rejected refresh token | `{ session: null, error }` with an `AuthApiError` of status 400 (`refresh_token_not_found`, `refresh_token_already_used`, `session_expired`). It is not retried. The stored record is removed and `SIGNED_OUT` is emitted. | mocked |
| Access token still valid, refresh rejected | When the access token is inside the 90 s refresh margin but not yet expired, the session is returned and kept, so a dead refresh token shows up only when the access token has actually expired. | mocked |
| Failed refresh cooldown | After a failed refresh the SDK returns the cached failure for 60 s for the same refresh token and sends no new request. | mocked |
| SDK logging | The SDK writes failed-refresh errors to `console.warn` or `console.error`. They carry the status and a short message and no token (checked in a test). The adapter logs nothing. | mocked |
| Classification used by `SupabaseAuthService.currentSession` | Stored record plus `AuthRetryableFetchError` status 0, or no answer within `readTimeoutMs` (default 8 s): `unreachable` (`network`). Stored record plus a 5xx: `unreachable` (`cloud_unavailable`). Stored record plus HTTP 400, 401 or 403 `AuthApiError`: `rejected`. Anything else with a stored record (429, 404, unknown errors, a thrown read): `unreachable` (`cloud_unavailable`). No stored record: `none`. Only `rejected` becomes `expired`. | mocked |
| Limitation of the read timeout | Because the timeout ends the wait before the SDK finishes its 25 s retry loop, an outage that answers with 5xx can be reported as `network` for that read. The next revalidation corrects it. | mocked |
| Ownership of an unreachable session | A failed read returns no session, so the adapter reads the owner id from the SDK's own storage entry (`sb-*-auth-token`, user id only) without a network call. | mocked |
| Unrequested `SIGNED_OUT` | The SDK emits the same event for a user logout, a logout in another tab and a rejected refresh. `SessionStore` treats it as `expired` unless its own `logout()` is in progress. | mocked |
| Not verified | Live Auth server behaviour for every row marked live above, the exact error codes in a real response (including `email_exists` and `user_already_exists` for a duplicate sign-up, which the adapter maps to the neutral "check your email" outcome), and the real email link format. | live (P15.8 to P15.14) |

### 1.4 Libraries deliberately not used
wagmi, RainbowKit, WalletConnect (one wallet type suffices), Redux (small state), react-router (evaluated and rejected in P1.2, see 1.2 and 3.6), a UI kit, Zod (hand-written validators at boundaries), `@supabase/ssr` (server-side rendering helpers, not needed for a static SPA), Supabase Realtime, Edge Functions, any ORM, any third-party auth provider, any breach-check API, any CAPTCHA service, any email API or SDK (authentication email goes only through the SMTP setting in Supabase Auth).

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

**Outbound email.** Supabase Auth sends verification and recovery emails over SMTP (port 587, STARTTLS) through the dedicated Gmail account entered in the project's protected Auth SMTP settings. The browser never talks to Gmail, and the credentials exist only in that Supabase configuration and the owner's password manager (D1, R-13.10).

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
    memory/              # in-memory test and development implementation of the repositories
    cloud/               # supabase client, auth, repositories, row mappers, storage, error classifier
    local/               # IndexedDB schema, per-user databases, repositories, outbox store
    chain/               # chain config, wallet discovery + session, publicClient, anchor, verify, errors
    csv/ layout/ flow/
  state/                 # stores (session, world, scenario, view, provenance, wallet, sync) and React bindings
  services/
    repositories/        # World, Scenario and Provenance repository interfaces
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
  auth-configuration.md  # dashboard settings that SQL cannot express, no credentials (R-13.9)
  smtp-operations.md     # Gmail SMTP limits, restrictions, App Password rotation runbook (R-13.10 AC11)
  migrations.md          # review checklist and application log kept by the project owner (R-14.6)
  support-and-account-removal.md  # administrator procedure and user-facing guidance (R-19.8)
scripts/
  scan-dist              # public-asset scan of the build output (R-19.7)
```

Enforced rules: a dependency test blocks forbidden imports in `core/**` (R-3.1). A build check fails if anything under `src/testing/` is reachable from the production entry point (R-13.5 AC4). `adapters/cloud` and `adapters/local` expose the same repository interfaces defined in `services`. Only `services/sync` imports both. UI code never imports `supabase-js` or `idb`. `app/public` never imports `app/protected`.

**Checks (P1.3).** The rules above, the secret scan and the migration lint are implemented in `scripts/` and documented in `docs/security-checks.md` (commands, rule ids, tools, and the limits of static analysis). Lint is ESLint 10 with `typescript-eslint` strict type-checked rules and `eslint-plugin-react-hooks`; formatting is Prettier 3. `eslint-plugin-react` is not used because it does not yet support ESLint 10. Migration files are named `NNNN_snake_case.sql` (four digits from `0001`, no gaps).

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
Small context stores with `useSyncExternalStore` (decided in P1.4: no state library, since the stores are small and plain external stores cover the need; see `docs/state-and-repositories.md`): `SessionStore`, `WorldStore` (list of worlds with location and sync state, active world), `ScenarioStore`, `ViewStore`, `ProvenanceStore`, `WalletStore`, `SyncStore`. The core graph is immutable. Scenario results are derived: `simulate(world, disruptions, options)`. Protected stores are created only after the session store reports a user, and are destroyed when it does not.

### 3.2 Navigation
Single-page app. Public pages: landing, registration, verify email, login, forgot password, reset password, privacy notice. Protected area under `/app/`: Dashboard, Explorer, Import, Scenario Lab, Reports, Provenance, Verify (standalone verifier), Backup & Data, Account. A world switcher in the header lists the bundled sample, cloud worlds (with sync badge) and local drafts. A global sync indicator and a wallet chip sit in the header.

### 3.3 Explorer screen
Centre canvas. Top bar: search, filters, fit, compare, sync indicator, wallet chip. Left: legend and filters. Right: inspector. Bottom drawer: scenario summary strip.

**Decision (P7.7, R-6.5 AC1, recorded 2026-12-02):** the compare control is an Original / Simulated toggle plus a diff table. A side-by-side view is not shipped: layout runs on the main thread (6.2 s at 500 nodes, 138.6 s at 2,000), selection restyles every node and edge (134 ms to 397 ms median), and the R-4.10 AC2 target is not verified on a mid-range laptop. Pan and zoom measured 60 fps on a server CPU and drag is outside the AC2 target, so the decision rests on that cost and the missing laptop run, not on a measured miss. Measurements and reasoning are in `docs/compare-view.md` and `docs/explorer-performance.md`.

### 3.4 Visual language
Dark neutral canvas (slate 900 to 950), blue accent, white light theme. Nodes: rounded rectangle, Lucide icon per type, type colour stripe, state badge. Entity states: disrupted (red ring, power-off icon), affected (amber dashed ring, alert icon), retains alternative (blue dot, git-branch icon). Sync, wallet and provenance statuses: icon plus text.

### 3.5 Authentication and session design (R-13)

**AuthService** (in `services/auth`, implemented by `adapters/cloud/auth` over `supabase-js`; a test double lives in `src/testing`):

```ts
// Every method except currentSession and onChange resolves to Result<T, AuthFailure>.
// AuthFailure is { kind, message } with a fixed message. No SDK error, token or Session leaves the adapter.
interface AuthService {
  register(i: { fullName: string; email: string; password: string }): Promise<AuthResult<RegisterOutcome>>; // signUp, options.data.full_name, emailRedirectTo
  verifyEmailCode(email: string, code: string): Promise<AuthResult<VerifyOutcome>>;              // verifyOtp, type 'email'
  resendVerification(email: string): Promise<AuthResult<void>>;                                  // resend
  login(email: string, password: string): Promise<AuthResult<LoginOutcome>>;                     // signInWithPassword
  logout(scope: 'local' | 'global'): Promise<AuthResult<void>>;                                  // signOut({ scope }), scope required
  requestPasswordReset(email: string): Promise<AuthResult<void>>;                                // resetPasswordForEmail, always same outcome
  completePasswordReset(newPassword: string): Promise<AuthResult<void>>;                         // updateUser({ password }) then signOut({ scope: 'others' })
  updateProfile(i: { fullName: string }): Promise<AuthResult<void>>;                             // updateUser({ data: { full_name } })
  changePassword(newPassword: string): Promise<AuthResult<void>>;                                // updateUser({ password })
  currentSession(): Promise<SessionRead>;                                                        // getSession, reduced to a user id
  onChange(cb: (e: AuthEvent) => void): Unsubscribe;                                             // onAuthStateChange
}
// SessionRead = none | session(userId) | unreachable(userId, 'network' | 'cloud_unavailable') | rejected(userId | null)
```

**Session states** held by `SessionStore`:

| State | Meaning | Workspace access |
|---|---|---|
| `initializing` | Reading stored session | none (neutral splash) |
| `unauthenticated` | No session | public pages only |
| `authenticated` | Valid session for user U | yes; opens `dataworld:U` |
| `authenticated-offline` | Stored session for U, refresh not possible because the network is down or the Auth endpoint answers with server errors (`cloudUnavailable` flag) | yes, for U only; banner; re-validates when online |
| `expired` | Refresh failed for an authentication reason (revoked, signed out elsewhere, invalid refresh token) | none; "Sign in again"; database for U sealed |
| `recovery` | Arrived from a password-recovery email | only the "Choose a new password" form |

Transitions are driven by `onAuthStateChange` events, network status, and explicit actions. With an expired access token and no network, `getSession()` returns no session and a retryable error after about 25 s, and keeps the stored record (verified against a mocked network, 1.3). `SessionStore` therefore keeps `authenticated-offline` provided a stored session record exists, and otherwise `unauthenticated`. A refresh that fails because the Auth endpoint is unreachable or answers with server errors (outage, or a paused project) is treated like a network failure: the state stays `authenticated-offline` with a "Cloud unavailable" notice, and the cache is untouched. Only a definitive rejection (invalid or revoked refresh token) moves to `expired` (R-13.3 AC9, R-14.8 AC4).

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
`openUserDatabase(userId)` is the only way to open IndexedDB and requires a `SessionStore` value of `authenticated` or `authenticated-offline` for that exact id. No code path opens a database before a session exists (test: R-16.2 AC1). The database name is `dataworld:<userId>` (user ids are UUIDs, never emails or names). The outbox is inside it, each operation stamped with `userId`. The runner compares the stamp with the session user before executing (R-17.1 AC4). Sealing means "the app will not open this database". It is not encryption (D4).

#### 3.5.2 Authentication email delivery (R-13.10, D1)

**Configuration (a human action by the project owner, not performed by the app or the agent).** In the Supabase dashboard (Authentication, SMTP settings) the owner enters: host `smtp.gmail.com`, port `587`, STARTTLS, username `<dedicated-gmail-address>`, password the Google App Password, sender address `<dedicated-gmail-address>`, and a sender name. The Management API route is not used, because it would need an access token outside the dashboard. After saving, the owner reviews the Auth email rate limit in the dashboard (a default of 30 messages per hour applies and is adjustable) and keeps it low enough for the Gmail daily limit. The non-secret facts (which settings are on, the values of host, port and sender placeholder, the rate limit) are recorded in `docs/auth-configuration.md`. The App Password is never written there.

**Prerequisites that Google controls (OT-1).** The Gmail account is an ordinary personal account with 2-Step Verification by phone or authenticator (not security-key-only, no Advanced Protection), and the App Password is created from the Google Account security page. Changing that Google account's password revokes the App Password, so the runbook (`docs/smtp-operations.md`) says to create a new one and update the Supabase setting. Nothing here works around a Google restriction. If Google stops offering app passwords or the account is ineligible, the issue is escalated as a new decision.

**Message content.** Two templates only (confirmation and recovery), each short and neutral. Illustrative confirmation text: "Your verification code is {{ .Token }}. It expires soon. If you did not ask for this, ignore this email." plus one link to the app's verification page. No full name or other user data, no tagline, no marketing, no mention of blockchain or application features, and a short subject. The templates change rarely and in one step (Supabase guidance). Template text lives in `docs/auth-configuration.md` and is pasted into the dashboard by the owner.

**Capacity.** The Gmail limit (about 500 messages per day for a personal account, shared across all clients) and Supabase's rate limit bound registrations and recoveries. Each registration uses one message, and each resend or recovery request uses another. The client cooldown (60 s) limits repeat requests from one browser. No CAPTCHA is added (Supabase recommends it against bots, but it would add a third-party service). The accepted consequence is that a burst of sign-up attempts can exhaust the day's allowance and delay legitimate users. The runbook states this and what to do.

**Failure mapping** (`mapAuthEmailError`, in `adapters/cloud/auth`; the table is provisional until P15.10 and P15.13 confirm the real shapes, OT-3):

| Signal | Applies to | Message shown | Notes |
|---|---|---|---|
| HTTP 429 or `over_email_send_rate_limit` | register, resend, recovery | "Too many emails have been sent right now. Wait a few minutes and try again." | Safe to show: not account dependent |
| `email_address_not_authorized` or "Email address not authorized" | register, resend, recovery | "Registration is not open for this address yet." | Occurs only while custom SMTP is not configured |
| No response (network error) | all | "We could not reach the service. Check your connection and try again." | Distinct from "Cloud unavailable" when the project answers with 5xx |
| HTTP 5xx or SMTP failure (for example "Error sending confirmation email") | register, resend, recovery | "We could not confirm that the email was sent. If it does not arrive within a few minutes, use Resend or try again later. If it keeps failing, contact the administrator." | **Same text whether or not the account exists**, so a failure never acts as an account-existence oracle |
| Invalid, expired or reused code | verify | specific message per case | |
| Anything else | all | the same neutral text as the 5xx row | The raw error is never shown |

The verification and recovery screens always show Resend (60 s cooldown), a line that the email can take a few minutes and may be in the spam folder, and no success claim until a valid code or link is used. Administrators see delivery failures in Supabase Auth logs and in notices sent to the Gmail account, and the runbook lists both.

**Live tests** (P15.13, P15.14): register and recover with an address outside the project team and with an address at a different mail provider; record arrival time, spam placement, and the error shapes observed when a rate limit or a bad setting is provoked. Results are observations, not guarantees (OT-2).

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

**Router decision (P1.2).** The in-house History-API router is kept. Requirements are exact path matching for 16 static routes, redirects, a guard for `/app/*`, lazy views, back/forward and direct navigation, and a not-found view. None needs path parameters, nested routes, data loaders or actions, so `react-router` would add a dependency and a larger public bundle without removing code we would otherwise write. The router is under `src/app/router/` (`match.ts` pure matching, redirect and guard resolution; `history.ts` History API store and `useLocation`; `Router.tsx`; `Link.tsx`; `NotFound.tsx`).

**Implemented route table (P1.2)**, in `src/app/routes.ts`. Every view is loaded with `import()`. Public views live in `src/app/public/`, protected views in `src/app/protected/`; the build output shows no static import of any view chunk from the entry chunk.

| Route | Access | View module | Title |
|---|---|---|---|
| `/` | public | `public/Landing` | Data World |
| `/register` | public | `public/Register` | Create an account |
| `/verify-email` | public | `public/VerifyEmail` | Verify your email |
| `/login` | public | `public/Login` | Log in |
| `/forgot-password` | public | `public/ForgotPassword` | Forgot your password |
| `/reset-password` | public | `public/ResetPassword` | Reset your password |
| `/privacy` | public | `public/Privacy` | Privacy notice |
| `/app` | protected | `protected/Dashboard` | Dashboard |
| `/app/explorer` | protected | `protected/Explorer` | Explorer |
| `/app/import` | protected | `protected/Import` | Import |
| `/app/scenarios` | protected | `protected/ScenarioLab` | Scenario Lab |
| `/app/reports` | protected | `protected/Reports` | Reports |
| `/app/provenance` | protected | `protected/Provenance` | Provenance |
| `/app/verify` | protected | `protected/Verify` | Verify |
| `/app/backup` | protected | `protected/Backup` | Backup & Data |
| `/app/account` | protected | `protected/Account` | Account |

Trailing slashes are ignored. Unknown paths show a not-found view; unknown `/app/*` paths go through the guard first, so a denied visitor cannot probe which protected paths exist. Until P15.4 the router uses a placeholder guard (`denyProtectedGuard`) that denies every protected path and redirects to `/login?next=<path>`. There is no flag or mode that opens protected routes; tests inject an allow guard through the `guard` prop. P15.4 replaces it with `AuthGate` and adds `next` sanitising. The shell (`src/app/shell/`) shows the world switcher, sync and wallet placeholders only in its `app` variant. Theme tokens are in `src/index.css` (`@theme`); text and indicator contrast is asserted in `src/app/theme.test.ts`.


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
interface VerificationCheck { id: string; checkedAt: number; chainId: 84532; contract: Address; submitter: Address; blockNumber: string; result: 'match'|'mismatch'|'not_found'; onchainTimestamp?: string; restored?: boolean; /* absent = false */ }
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

**verification_checks**: `id uuid pk`, `event_id` (FK cascade), `user_id`, `checked_at`, `chain_id`, `contract_address`, `submitter_address`, `block_number bigint`, `result text` (`match` | `mismatch` | `not_found`), `onchain_timestamp bigint null`, `restored boolean not null default false`. Insert-only (no UPDATE grant, so `restored` is immutable without a trigger). `false` is the default for a check made in this environment. `true` marks a historical record imported by a restore. A restored check is never equivalent to a fresh, independently confirmed verification, and restoring it does not re-verify its transaction against Base Sepolia.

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
1. `bump_revision`: before update on scenarios, and on worlds only `when (old.import_status = 'complete')`: `revision = old.revision + 1`, `updated_at = now()`. The update that completes an upload (and any update while uploading) does not bump, so a new world is at revision 1 in every adapter. A complete world cannot return to `uploading` (`world_import_guard`), and `revision` is not in the UPDATE grant, so a client cannot skip a bump on a complete world.
2. `layout_versioning`: before update on `world_layouts`: `previous_positions = old.positions`, `previous_revision = old.revision`, `revision = old.revision + 1`, `updated_at = now()`.
3. `block_user_id_change`: before update, reject changes to `user_id`.
4. `world_import_guard`: before insert on entities and relationships, require the parent world to be `uploading`; before update on worlds, allow `uploading` → `complete` only if actual counts equal declared counts; reject changes to the import columns after `complete`.
5. `anchor_tx_guard`: restrict transaction updates as described.
6. `file_state_guard`: restrict `source_files` and `world_backups` updates to `reserved` → `uploaded`.

There is **no** counting trigger, per-user limit, or quota function (R-14.5 AC1). A migration lint test greps for per-user count patterns and fails if one appears.

`SECURITY DEFINER` functions: none in version one. Account removal is administrator-handled (D2, R-19.8, procedure in 12.9). Removing the `auth.users` row cascades to every user-owned table through the `user_id` foreign keys, but Storage objects are not removed by database cascades, so the procedure removes objects through the Storage API first. Any later function with elevated privileges needs a design change, a listing here with its purpose, `set search_path = ''`, execute revoked from `public` and `anon`, and review.

### 4.4 Storage buckets and policies

| Bucket | public | file_size_limit | allowed_mime_types | Path |
|---|---|---|---|---|
| `source-csv` | false | 10 MB (matches the import safeguard) | `text/csv`, `text/plain`, `application/vnd.ms-excel` | `<user_id>/<world_id>/<file_id>.csv` |
| `backups` | false | 50,000,000 bytes, within the 50 MB free-plan maximum under either reading of "MB" | `application/json`, `application/gzip` | `<user_id>/<backup_id>.dataworld.json[.gz]` |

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
| `transient` | network error, timeout, HTTP 408, 429, 5xx other than 502/503/504 | backoff 1 s, 2 s, 4 s … capped at 5 minutes with jitter; reset on success or `online` |
| `auth` | HTTP 401, JWT expired, refresh failure | pause the outbox; state `needs attention: sign in again`; operations kept; resume for the same user |
| `capacity` | database or Storage at its platform limit (5.10) | operation `blocked` with reason; no tight retry; retry on user request or every 15 minutes; message per R-14.7 |
| `too_large` | HTTP 413, "request entity too large" | halve chunk size (floor 25 rows) and retry; if still rejected, `failed` with a specific message |
| `permanent` | RLS denial (403 / 42501), constraint violation (23xxx), invalid payload | operation `failed`; readable reason; retry, discard (confirm) or export |
| `unknown` | anything else | treated as `transient` three times, then `failed` |

- Class names and handling today (P16.6 `classifyCloudError`): HTTP 502, 503, 504, PostgREST `PGRST000`-`PGRST002`, connection errors (class 08) and a failed request while the browser is online map to `cloud_unavailable`. 429, 408 and every other 5xx map to `transient`. Both back off the same way; only the user message differs. `offline` is returned only when the caller reports the browser offline and there was no HTTP response.
- Partial create (P16.6 skeleton): `createWorld` inserts the world as `uploading`, writes entities, then relationships, then completes it. A failure after the world row exists returns the classified error and leaves the world as it is. Reads (`getWorld`, `listWorlds`) return only `complete` worlds, so it is invisible. The skeleton never deletes an `uploading` world, because a completion whose response was lost may have committed. P16.7's resumable upload resumes such a world (compare counts, finish missing chunks, complete) or removes it explicitly, as in the rule below.
- Uploading worlds: on each sync, a world in `uploading` state with remaining local chunks gets those chunks enqueued. A cloud world in `uploading` state with no local copy, no outbox operations, and older than 24 hours is deleted by the owning client. A world blocked by capacity is never deleted for staleness.
- Paused or unreachable Supabase: the first failing request after `online` yields `cloud_unavailable`, distinct from `offline`. The same classification applies to Auth refresh failures that are network errors or server errors, so a paused project never turns into `expired` and never seals or purges the cache (3.5, R-13.3 AC9, R-14.8 AC4). While `cloud_unavailable`, the runner backs off as for `transient` and the UI shows "Cloud unavailable. The project may be paused or down."
- Corrupt outbox record: moved to `quarantined`, listed in the diagnostics panel.
- Persistent storage and quota handling per R-16.6.
- Cloud read order: the original import order is not stored (no ordinal column). The cloud repository returns entities and relationships sorted by key (code-unit order). The dataset hash sorts by key too, so hash verification on load is not affected. A view that needs the upload order (CSV preview, export) differs from the local copy.
- Mapper validation (P16.6, `adapters/cloud/mappers.ts`): the mappers enforce the SQL constraints, which are stricter than the core validators: lower-case hex hashes and addresses, lengths in code points, a 64-hex salt, canonical decimal block-number strings, and no NUL or lone surrogate in text. A violation is a `validation` result before any request. Core is not broadened or tightened to match. Restore (P18) must lower-case addresses before calling the repository.
- Restored transactions: core `validateAnchorTx` rejects `restored: true` with any receipt other than `pending` (`receipt`, `restored_must_be_pending`) in every adapter, and the cloud mapper repeats the check. A restored transaction starts pending and moves only through `updateTransactionReceipt` after independent verification. Non-restored terminal transactions are stored by insert-pending then update, because the insert policy accepts only `pending`.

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
Restored transactions (restored = true) cap at 'submitted' until a receipt read in this environment (R-18.4). The cap is enforced at the import boundary (`validateAnchorTx` rejects a restored transaction with a terminal receipt, and the cloud mapper repeats the check); `deriveStatus` counts a restored transaction's stored receipt, because a restored transaction settled by a receipt read here also has `restored = true`.
A verification check marked restored is shown as historical and never as 'verified'.
P11.3 requirement: `latestCheck` and the `'verified'` rule above consider only checks with `restored !== true` (absent means false). A restored check never produces `'verified'`, never satisfies a condition that needs current independent on-chain verification, and is displayed only as history with its original time and result. Restoring does not re-verify anything on Base Sepolia. The TypeScript field is `VerificationCheck.restored?: boolean`.
```
`verified` is created only by `verifyEvent()` returning `match` (R-8.7). `checkedAt` here is the server-assigned order or the stored sequence, and is used only for display ordering of one user's own checks.

### 5.7 Offline app shell
**Decision (P1.6, recorded 2026-12-01 against the installed packages):** `vite-plugin-pwa` 2.0.0 is compatible with Vite 8.4.0 (peer range includes `^8`; type-checks; builds the worker with Vite 8; its only symptom is a harmless deprecation warning about `inlineDynamicImports`). It is used with the `injectManifest` strategy and a small hand-written worker (`src/sw/sw.ts`, rules in `src/sw/policy.ts`), so Vite is unchanged. Full details, test results and limits are in `docs/offline-shell.md`.

The worker precaches only the public shell: `index.html`, the entry chunk and its static imports, and the chunks of `src/app/public/**`. The list is built from the Rollup bundle (`scripts/lib/shell-manifest.ts`), and the build fails if a protected, testing or sample module lands in it. Protected bundles and the sample CSVs (plain files at `samples/entities.csv` and `samples/relationships.csv`, not in any chunk) are cached by a runtime cache-first rule for same-origin `assets/*.js|css` and `samples/*.csv` only, and only when the requesting window has announced an authenticated session (`dw/session` message, held in worker memory, failing closed). Only complete same-origin 200 responses of the expected content type are stored. Cross-origin traffic, the Supabase and RPC hosts, and any `auth`, `rest`, `rpc`, `storage`, `functions`, `realtime`, `graphql`, `api` or `v1` path segment are never intercepted or cached. Navigation requests go to the network first and fall back to the cached public `index.html`, after which the route guard applies. No protected HTML is cached. Update flow: the new worker waits; a prompt offers "Update now" or "Later"; only the user's choice activates it and reloads once. Caches are `dw-shell-<buildId>` and `dw-runtime-<buildId>`; obsolete ones are deleted on activation and nothing else is touched. Tests (Playwright on the production build) assert that no route caches Supabase or RPC traffic. This is public-shell availability only, not offline application functionality.

### 5.8 Logout, expiry and user switching (R-13.3, R-16.5, R-16.7)
`SessionStore` owns the active user id. On logout: dialog if the outbox is non-empty (export backup, logout anyway, cancel). If the cloud is unreachable (offline, outage or a paused project), the dialog changes the default from purge to "keep on this device (sealed)", states that a purged cache cannot be rebuilt until the cloud returns, and purges only after explicit confirmation of that (R-16.5 AC5). After confirmation, close the database, then delete `dataworld:<userId>` (default) or seal it (option). Clear in-memory stores and wallet state. A BroadcastChannel message makes other tabs close their databases and rerun the route guard. On login of a different user, open that user's database; the previous user's database is not opened. The app can detect that another `dataworld:*` database exists using the list of database names (a name list is not a read of its content) and shows a neutral notice with a delete action.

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
   - **Reserved with object (owner decision, December 2026):** row `upload_state = 'reserved'` older than the grace period whose object exists. Candidate: mark the row uploaded (no deletion). Like the others it changes nothing until the user confirms.
4. Show the findings with counts. Nothing changes until the user clicks "Clean up selected".
5. Deletions use the user's session and the Storage API. Each result is reported. The routine is idempotent and safe to interrupt.

**C. World deletion.** Remove the world's objects first through the Storage API, then delete the world (metadata rows cascade). If any object removal fails, the world is still deleted, the user is told, and B later finds the orphan object.

**Not promised:** automatic or scheduled cleanup. Another device's in-flight upload is protected by the grace period. Server-side protection comes from the Storage policies (own folder only) and tests with two users (R-15.5 AC8). If the project is over its storage limit, deletions might be refused (5.10).

### 5.12 Staged synchronization delivery (R-17.8)

Each stage is a task group with its own tests. No stage starts before the previous one's tests pass. The product is usable after stage 2.

| Stage | Scope | Acceptance (summary) |
|---|---|---|
| 1. Authenticated local persistence and cache ownership | Per-user IndexedDB, repositories, local drafts, cache-through reads, logout purge, expiry sealing, account switching, foreign-database notice | R-16.2, R-16.5, R-16.7 tests; user B never reads user A's data; no database before a session |
| 2. Basic cloud persistence and retrieval | Online write-through saves and reads to Supabase (P16), chunked upload with `import_status`, row mappers, dataset hash check | Saves fail visibly when offline instead of queueing; integration tests on the project with namespaced test accounts |
| 3. Outbox and idempotent synchronization | Outbox store, operation registry, single-tab runner with "Sync now", push handlers, pull by revision, sync status UI | Replaying any operation twice leaves the same cloud state; offline edits appear after reconnect |
| 4. Retry and failure handling | Error classifier, backoff, auth pause, capacity block, adaptive chunking, quarantine, abandoned-upload rules | Fault-injection tests for each class |
| 5. Conflict detection and resolution | Revision CAS for metadata and scenarios, dialogs, layout rebase and previous-version recovery | Two-device tests for every class |
| 6. Multi-tab coordination and recovery | Web Locks leader election, BroadcastChannel, requeue of abandoned `in_progress` operations, cross-tab logout | Two-tab tests: single runner, leader handover, no duplicates |
| 7. Comprehensive integration testing | Fault injection end to end, two devices, account switching with queued operations, offline end-to-end, capacity scenarios | R-17.5 AC7, R-16.7 AC5, R-16.3 AC1 pass on the project with namespaced test accounts; includes a simulated multi-day project outage (R-14.8) |

Stage 1 and stage 2 together deliver the "Supabase persistence" and "IndexedDB caching and offline behavior" milestones without the outbox. They must not contain any hidden queueing: a failed online save in stage 2 is reported, and the user's edit stays in the unsaved UI state or the local draft.

### 5.13 Single Supabase project, migrations and project pausing (R-14.6, R-14.8, D3)

**One project.** Auth, PostgreSQL, Storage and the SMTP setting live in a single free-plan project. There is no second environment to rehearse in, so risk is handled by process:
- **Test accounts on the live project.** The access-control suite (R-19.1) runs on the project from the owner's machine. It creates users with the Auth admin API using a secret key that exists only in the owner's environment (never shared with the agent, never in CI), behind an explicit confirmation flag. Every account it creates has a recognizable prefix, every row and object it creates belongs to those accounts, and cleanup runs in a `finally` block. It records the ids it created and touches nothing else. It runs before real users exist and afterwards on demand around migrations.
- **Optional rehearsal.** A local Supabase stack (needs Docker) may be used by the owner to rehearse a migration. It is optional and no task depends on it.

**Migration process (no automation).**
1. A migration file is written in `supabase/migrations/` and reviewed in a pull request. CI runs only static checks that need no database: RLS statements present for every new table, no `anon` grants, no counting trigger or constant, no `SECURITY DEFINER`, and a numeric order prefix.
2. The owner reads the SQL against the checklist in `docs/migrations.md` (R-14.6 AC3).
3. If the migration drops or rewrites data, the owner first exports the affected data (the app's "Export backup", or a database dump) and records that it exists. Whether the free plan has automatic backups is not assumed (OT-4).
4. The owner applies it with the Supabase CLI or the dashboard SQL editor, in order, one migration at a time, and notes the result in the log in `docs/migrations.md`.
5. The owner runs the access-control suite and records the result. Only then is the migration marked applied.
6. Migrations are forward-only. A mistake is corrected by a new reviewed migration. No credential that can change the database is stored in CI, the repository, or the Vercel project.

**Project pausing.** A free project pauses after a week of inactivity (R-14.7 AC1). Effects and behaviour:

| Capability | While the project is paused | App behaviour |
|---|---|---|
| Registration, email verification, login, password recovery | Unavailable; no email is sent | Specific message; "Cloud unavailable" (not "Offline") |
| Existing session | Refresh fails | State stays `authenticated-offline`; the user is not logged out and the cache is not sealed or purged (3.5) |
| Cloud reads and writes, Storage, sync | Unavailable | Outbox waits; classification `cloud_unavailable`; cloud operations disabled with a reason (R-16.4) |
| Local compute on cached worlds, reports, backup export | Works | Unchanged |
| Event record creation | Works locally (queued) | Submit to Base Sepolia stays disabled, because persist-before-sign needs the cloud (R-8.9 AC2) |
| Bundle verification | Works | Needs only the RPC |
| Logout | Works | Default becomes keep-sealed (R-16.5 AC5) |
| IndexedDB cache | Preserved | Shown as a local copy that is not backed up; the browser may evict it; "Export backup" is offered; `navigator.storage.persist` is requested (R-16.6) |

The local cache is never presented as a replacement for the cloud backend. When the owner restores the project in the dashboard, sessions refresh (refresh tokens do not expire, 1.3), sync resumes, and the outbox drains with idempotent operations (R-17.1). If a project cannot be restored, the only copies are the user's exports and the cache. No keep-alive, scheduled ping or job is added (D3). The restore window is not promised (OT-4).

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
- Export sanitizes formula-leading characters: a leading `'` on cells starting with `= + - @` tab or CR (`src/core/export`). To keep re-import exact, cells that are quotes followed by such a character are also prefixed, and the CSV reader strips exactly one leading quote from cells of that shape (R-2.8 AC2).

Sample dataset (R-2.7): about 50 entities in layers, all fictional, with designed conditions (dual-source battery path, single-source camera path, 5+ hop path). A test lists hand-computed outcomes for several disruptions. The CSVs live in `src/data/sample/` as the source of truth. A Vite plugin (`dataworld:sample-files`) publishes only `entities.csv` and `relationships.csv` as plain files at `<base>samples/` (and serves them in dev); `?url` hashed assets are not used, because they would land under `assets/` and miss the service worker `samples/*.csv` rule. Protected code fetches them on demand and loads them through the regular importer path (parse, mapping, validation, `commitImport`); the world is `isSynthetic` with `sourceLabel` "Sample". They are public by design (D5), never in a JavaScript chunk, never precached, and runtime-cached only after an authenticated session announce (`npm run check:chunks` enforces this).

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

**Verified (P9.1).** Checked against the official documentation and a throwaway project (npm install, `hardhat build`, a `node:test` test on an `op` simulated network, and `--help` of the keystore, ignition and verify tasks) on Node 22.23.4.
- **Versions (exact pins).** `hardhat` **3.24.0**. Deviation: the spec said 3.23; npm `latest` is 3.24.0 and 3.23.0 has the same dependency ranges apart from `hardhat-utils`, so the current release is pinned instead. `@nomicfoundation/hardhat-toolbox-viem` 5.0.7 (peer ranges: `hardhat ^3.8.0`, `viem ^2.47.6`, and the plugins below). The toolbox lists its plugins as peer dependencies, so they are also pinned explicitly in `contracts/package.json`: `hardhat-viem` 3.1.0, `hardhat-viem-assertions` 3.1.5, `hardhat-node-test-runner` 3.1.3, `hardhat-network-helpers` 3.0.12, `hardhat-ignition` 3.1.10, `hardhat-ignition-viem` 3.1.6, `ignition-core` 3.1.12, `hardhat-keystore` 3.1.3, `hardhat-verify` 3.1.5, `viem` 2.58.8 (same as the app), `typescript` 6.0.3 and `@types/node` 22.20.7 (same as the app). Sources: [npm hardhat](https://www.npmjs.com/package/hardhat), [npm hardhat-toolbox-viem](https://www.npmjs.com/package/@nomicfoundation/hardhat-toolbox-viem), [toolbox-viem docs](https://hardhat.org/docs/plugins/hardhat-toolbox-viem).
- **Compile.** `hardhat build` (alias `compile`) works with `solidity: { version, settings }`. Configuration reference: [Hardhat configuration](https://hardhat.org/docs/reference/configuration).
- **Test runner.** The toolbox provides the Node.js test runner (`node:test`) through `hardhat-node-test-runner`, with `hardhat-viem-assertions` and `hardhat-network-helpers`. Mocha is not part of the viem toolbox (it belongs to the ethers toolbox). Decision: `node:test` with viem, run as `hardhat test nodejs`. Tests set `paths.tests.nodejs`. Source: [Testing with viem and node:test](https://hardhat.org/docs/guides/testing/using-viem).
- **OP-type simulated network.** Networks of `type: 'edr-simulated'` accept `chainType: 'op'` (hardforks bedrock to isthmus, default isthmus). A test created the network with `network.create({ network, chainType: 'op' })` and deployed and called a contract. Source: [Hardhat configuration, network options](https://hardhat.org/docs/reference/configuration).
- **Solidity version.** solc **0.8.34** (the version used in the Hardhat 3 documentation examples) was downloaded and compiled by Hardhat 3.24.0. Newer releases exist (0.8.39 is the latest on the [solc binaries list](https://binaries.soliditylang.org/bin/list.json)), but 0.8.34 is pinned for consistency with the Hardhat documentation. Its default EVM target is `osaka`. Decision: set `evmVersion: 'cancun'` explicitly, with optimizer enabled (200 runs), so the runtime bytecode does not depend on a newer opcode set than Base Sepolia certainly supports. Base's current hardfork line includes the Pectra EIPs ([Base Isthmus overview](https://docs.base.org/upgrades/isthmus/overview)), which is a superset of Cancun. Recorded in the deployment record (R-11.2 AC4).
- **Ignition.** `hardhat ignition deploy <module> --network <name>` writes `ignition/deployments/chain-<chainId>/` (journal and `deployed_addresses.json`). Without `--network` the in-process simulated network is used and nothing is written unless `--write-localhost-deployment` is passed. Also `ignition deployments|status|transactions|verify|wipe`. Source: [Deploying a module](https://hardhat.org/ignition/docs/guides/deploy).
- **Keystore and `configVariable`.** `hardhat keystore set|get|list|delete|rename|path|change-password` store values encrypted in a file in the user's home config directory, after a password prompt. `configVariable('NAME')` resolves from the keystore or from the environment variable of the same name. `http` networks take `url` and `accounts: [configVariable(...)]`. Source: [Configuration variables](https://hardhat.org/docs/guides/configuration-variables). Hardhat needs a writable config directory (`XDG_CONFIG_HOME`); in a restricted sandbox without `$HOME/.config` every task fails until it is set.
- **Verify plugin.** `hardhat verify --network <name> <address>`; Ignition deployments also use the `production` build profile. An Etherscan API key (API v2, one key for all chains) is needed for Etherscan-family explorers. Blockscout and Sourcify need no key. Whether Base Sepolia is served by an Etherscan-family or Blockscout explorer, and whether the free key tier covers it, is left to P10.6. Source: [Smart contract verification](https://hardhat.org/docs/guides/smart-contract-verification).
- **Base Sepolia.** Chain id **84532**. Public RPC `https://sepolia.base.org` (free, rate limited, best effort, no `debug`, `trace` or `txpool` namespaces; not for production). Transaction submission endpoint `https://sepolia-sequencer.base.org` (send only). Explorer `https://sepolia.basescan.org`. Currency ETH. Source: [Connect to Base](https://docs.base.org/base-chain/quickstart/connecting-to-base).
- **Faucets.** Listed by Base: [Coinbase Developer Platform faucet](https://portal.cdp.coinbase.com/onchain-tools/faucet) (up to 0.1 ETH per 24 hours), [thirdweb](https://thirdweb.com/base-sepolia-testnet), [Alchemy](https://www.alchemy.com/faucets/base-sepolia) (free account), [QuickNode](https://faucet.quicknode.com/base/sepolia), [Chainstack](https://faucet.chainstack.com/) (API key), [ethfaucet.com](https://ethfaucet.com/networks/base). Source: [Get Funds](https://docs.base.org/get-started/get-funds). Each faucet rate-limits claims; the user chooses one (P10.1).
- **No secrets** were involved. Nothing was deployed or sent to a network.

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
RFC 8785 JCS subset (integers only, NFC strings), envelope per R-8.2. `scenario_report.data`: scenario disrupted keys, sorted affected keys, sorted affected relationship keys, flow types, counts, dataset hash. `entity_state_change.data`: entity key, previous state, new state, optional note (at most 280 Unicode code points after NFC). `dataset_snapshot.data`: dataset hash and counts. The envelope contains no Supabase ids, names or emails. `core/events` receives `keccak256` by injection; `adapters/chain` supplies viem's.

**Fixed v1 payload schema (P11.2).** These names, orders and omission rules are part of the hash. Changing any of them needs a new `schemaVersion`. Keys are sorted by the canonical JSON; lists are NFC-normalized, sorted by UTF-16 code units, and duplicates are rejected.
- `scenario_report.data`: `{ affected: string[], affectedRelationships: string[], counts: { affected, affectedRelationships, disrupted }, datasetHash, disrupted: string[], flowTypes: string[] }`. Counts are derived from the lists. `flowTypes` is sorted (it is a set). Unknown disrupted keys are not recorded.
- `entity_state_change.data`: `{ entityKey, newState, previousState, note? }`. States are `operational` or `offline`; equal states are rejected. `note` is omitted when absent (never `null`), must be 1 to 280 Unicode code points after NFC, and is rejected, never truncated, when longer.
- `dataset_snapshot.data`: `{ counts: { entities, relationships }, datasetHash }`.
- `datasetHash` inside `data` repeats the envelope's `worldDatasetHash`. Builders accept keys, states, hashes and counts only, so names, descriptions, source labels, emails and Supabase ids cannot enter a payload.

**Dataset hash, format version 1 (R-8.5, P11.2).** `datasetHash = keccak256(utf8(canonicalJson(doc)))` where `doc` is exactly `{ "domain": "dataworld.dataset", "schemaVersion": 1, "entities": [...], "relationships": [...] }`. The canonical form (P11.1 JCS subset, strings NFC) sorts the top-level keys as `domain`, `entities`, `relationships`, `schemaVersion`, so the hashed text starts `{"domain":"dataworld.dataset","entities":` and ends `"schemaVersion":1}`. Both fields are in the hashed bytes (a test captures the bytes passed to keccak). Core exports `DATASET_HASH_DOMAIN` and `DATASET_HASH_SCHEMA_VERSION`. `computeDatasetHash` produces v1 only; `verifyDatasetHash(world, expected, keccak, schemaVersion?)` recomputes v1 and, when a version is stated, rejects anything other than `1` with the typed error `schemaVersion:unsupported_version` (no silent default).
- Hashed entity: `{ key, type, typeLabel, name, description?, attributes }`. Hashed relationship: `{ key, type, typeLabel, source, destination, attributes }`. `typeLabel` is hashed for both (owner decision). `description` is omitted when absent (never `null`; an empty string differs from absent). Attribute values must be strings (checked at runtime).
- Sorting: entities and relationships by `key`, UTF-16 code units after NFC. Duplicate keys (compared after NFC) are rejected with `entities:duplicate_key` or `relationships:duplicate_key`.
- Excluded, with reasons: World `id`, `createdAt`, `revision` (differ per import and per restore, R-2.5 AC1, R-18.3); World `datasetHash` (circular); `name`, `description`, `sourceLabel`, `isSynthetic` (metadata the user may edit, so renaming must not read as corruption; R-14.4 AC4 and R-18.3 AC4 recompute the hash from entities and relationships); `flowTypes` (owner decision: excluded; it is edited as world metadata and is recorded separately in `scenario_report.data`); the World record's own `schemaVersion` (storage schema, unrelated to the hash format version).
- Both import modes give the same hash on the data both can express (Mode B carries no entity descriptions or attributes).
- Salt: 32 bytes from `crypto.getRandomValues`, private, only inside the event envelope. It is never part of the dataset hash.
- Immutability: v1 is frozen once hashes are persisted. Any incompatible change (field set, domain, sort or canonicalization rule) needs `schemaVersion` 2. Strategy for that: store the version next to each persisted hash, recompute with the stored version, and never reinterpret a v1 hash as v2. Until then no version is stored, because only v1 exists.

**Payload shapes and rules (P11.2).** Field names above are pinned by tests (key sets of all three payloads). Naming: camelCase, `datasetHash` inside `data`, counts keyed by the list they count. Note rule: NFC first, then count Unicode code points (not UTF-16 units); 1 to 280 accepted, empty or longer rejected, never truncated; the stored note is the NFC form. A no-op state change is rejected (`newState:unchanged`). Duplicate keys in `disrupted`, `affected`, `affectedRelationships` (and `flowTypes`) are rejected after NFC with `<field>:duplicate`.

**Known advisory.** `ws` 8.21.0, pulled in by viem 2.58.8, is flagged by GHSA-37g9-w4hg-h9qr (memory exhaustion through unbounded automatic pong replies; patched in ws 8.23.0). No compatible fix exists today, so the pins stay; see `docs/security-checks.md`, "Known advisories". Reassess before viem enters the browser build.

**Injection.** `core/events` defines `Keccak256 = (bytes) => 0x + 64 hex` and `RandomBytes = (n) => Uint8Array`. `adapters/chain/keccak.ts` supplies `viemKeccak256` (viem's `keccak256`) and `webCryptoRandomBytes` (`crypto.getRandomValues`). Core validates both outputs (lower-case `0x` + 64 hex, exactly 32 salt bytes) and reports typed validation errors. UTF-8 uses the standard `TextEncoder`. The test-only second implementation is `js-sha3` (devDependency, `src/testing/referenceKeccak.ts`).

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
6. Mark every restored transaction `restored: true` (receipt shown as "restored, not yet checked"); previous verification checks are kept as historical records and inserted with `restored: true` (never `false`, and never re-verified: restoring does not re-check anything against Base Sepolia). The app then reads receipts via RPC when online.
7. Show the "nothing is restored on-chain" notice (R-18.4 AC4).

## 12. Security design

### 12.1 Supabase
| Threat | Mitigation |
|---|---|
| Publishable key is public by design | Every table has RLS plus explicit grants; `anon` has none; access-control test suite (R-19.1). |
| Secret or service-role key leak | Never in `src/`, never `VITE_`; CI secret scan for `sb_secret_` and service-role JWT shapes; test harness keys live only in the owner's environment, outside the web build and CI, behind a confirmation flag, because there is one project (5.13). |
| Cross-tenant write via foreign keys | Composite FKs `(world_id, user_id)`; policies with `WITH CHECK`; tests insert into other users' worlds. |
| Privilege escalation via `SECURITY DEFINER` | None in version one; migration lint rejects any. A later function needs a design change, `search_path = ''`, execute revoked from `public`/`anon`, listing and review. |
| Views bypassing RLS | No views; if any are added, `security_invoker = true`. |
| Storage path traversal or other-user folder access | First path segment equals `auth.uid()` in the policy; reserve-then-upload metadata check; no UPDATE policy; no public buckets; client `assertOwnPath` guard. |
| Resource exhaustion by one account | Technical safeguards (5.10) and platform limits. No per-user quota. A single account can still consume shared capacity. This is accepted and handled by 5.10, with an administrator runbook. |
| Token theft via XSS | CSP; React text rendering; no `dangerouslySetInnerHTML`; no third-party scripts; residual risk because supabase-js stores sessions in browser storage. |
| Auth abuse (email sending, credential stuffing) | Supabase rate limits; UI cooldown; generic login error; no CAPTCHA (not requested, would add a third-party service). |
| Account enumeration | Registration and recovery show identical outcomes; login error is generic. Supabase obfuscation is verified in P15.9. |
| Weak or breached passwords | Minimum length enforced by the project; leaked-password protection is paid and unavailable. Accepted and documented. |
| Redirect abuse | Auth redirect URL allow-list limited to the app's origins; `next` parameter limited to `/app/` paths. Review wildcard preview URLs carefully. |
| Free project paused or down | Cache-based offline use; "Cloud unavailable" state; backup exports. |
| Salt and payloads readable by project admins | Accepted and disclosed (D4, 12.7): private from other users and the public, readable by authorized project administrators and the platform. No end-to-end encryption claim. |
| SMTP credential exposure (Gmail address password, App Password) | Entered only in Supabase's protected Auth SMTP settings and the owner's password manager; never in repo, `VITE_` variables, CI, logs, docs, screenshots or messages to the agent; secret scan includes SMTP credential patterns (R-13.5 AC5, R-19.7). |
| Compromise of the dedicated Gmail account | Dedicated to Auth email only, 2-Step Verification on, App Password revocable from the Google Account page, runbook for rotation (`docs/smtp-operations.md`). The account holds the recipient addresses of recent auth emails in its sent mail, which the privacy notice discloses. |
| Auth email exhaustion by sign-up abuse | Supabase rate limits, UI cooldown, Gmail daily limit as a ceiling. No CAPTCHA (third-party). Accepted: a burst can delay legitimate registrations. Runbook explains how to respond without disabling email confirmation. |
| Secrets or private data in public build output | `scan-dist` in CI and on the deployed site; allowlist of public `VITE_` values; no source maps; only the build output directory is deployed (12.8). |
| Enumeration through email failures | One neutral message for server-side email failures, identical for existing and new accounts (3.5.2). |
| Data at rest on device | IndexedDB is unencrypted; sealed per user; documented; logout purges by default. |

### 12.2 CSV, backups and bundles
Limits before processing; worker parse; content-based file checks; prototype-safe parsing; text-only rendering; NFC and bidi stripping; formula-safe exports; schema-validated backups and bundles; size caps (R-19.3).

### 12.3 Wallet and transactions
No private keys or seed phrases in the app, and no field accepts them; wallet connect on explicit click; no arbitrary signing and no `personal_sign`; fixed contract target validated with `getCode`; chain checks before simulate and before send; pre-sign dialog shows true arguments; every transaction needs the user's click and wallet approval; receipt truth from own RPC; stale-account detection; EIP-6963 provider chosen by the user; documented RPC trust limitation; confirmation threshold as a named constant. The wallet identity is independent of the Supabase identity (R-9.5).

### 12.4 Contract and hashing
Minimal surface, custom errors, pinned compiler, tests for duplicates and front-running, Slither review. Immutable, so a mistake means redeploying to a new address. Each anchor transaction fact records the contract address it used, keeping older events verifiable against older contracts. Hashing: restricted canonical types, known-answer vectors, cross-implementation check, salt, domain separation, schema version.

### 12.5 Web delivery
CSP: `default-src 'self'`, `connect-src 'self' https://<project-ref>.supabase.co <rpc-host>`, `img-src 'self' data:`, `frame-ancestors 'none'`; plus `X-Content-Type-Options`, `Referrer-Policy`. Lockfile committed, exact pins, `npm audit` in CI. Environment variables with `VITE_` are public: only `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`.

### 12.6 Limits of client-side gating (accepted limitation, D5)
The requirement that no application functionality is anonymously accessible cannot be met literally by a static single-page app. What is enforced, and what is not:

| Layer | Enforced | Mechanism |
|---|---|---|
| Application data | Yes | RLS and Storage policies; `anon` has no grants; tests (R-19.1) |
| Application behaviour (UI) | Yes in the sense of the user interface | Route guard, lazy protected bundles, no database opened before a session (R-13.2, R-16.2) |
| Offline cache | Yes against other app users | Per-user databases, sealing (R-16.7) |
| Application code and bundled sample CSVs | **No** | Static files served by Vercel. Anyone with the URL can download them. They hold no user data. |

Mitigations: protected code is in lazy chunks the public pages do not load; the service worker does not precache them; the sample files are loaded only from protected code. These reduce casual exposure and are not security controls. Making the code itself private would need server-side logic or paid hosting features, both out of scope. The limitation is accepted (D5): frontend assets and synthetic sample files are public, hold no secrets or private data, and no control relies on their secrecy.

### 12.7 Privacy notice design (R-19.5, D4)

Each statement in the notice has a source in this design, and P14.2 checks each one before release. A statement with no source is removed.

| Notice statement | Source in this design |
|---|---|
| Account email and password hash held by Supabase Auth; full name in user metadata; no `profiles` table | 3.5, 4.2 |
| Worlds, entities, relationships, layouts, scenarios, results, reports in Supabase | 4.2 |
| Provenance event payloads and salts in Supabase, readable by the owner and by authorized project administrators | 4.2, 12.1 |
| Optional original CSV files and cloud backups in private buckets | 4.4 |
| Session in browser storage; per-user IndexedDB cache including salts, outbox and import state; not end-to-end encrypted; sealing and purge limits | 3.5.1, 5.1, 5.8 |
| Static application files cached by the service worker; no private data in the service worker cache | 5.7 |
| On Base Sepolia: only the 32-byte event hash plus the submitting address, contract address, transaction hash and block time | 10.1, 10.4 |
| Public, permanent, undeletable chain data; address linkability across anchors; dedicated wallet advice; verification bundles reveal payload and salt | 10.1, 10.7 |
| HTTPS in transit; authentication, RLS and private Storage between users; no end-to-end encryption; no claim that administrators or hosts cannot read data | 12.1, 12.5 |
| Verification and recovery emails sent through a Gmail account run by the administrator, so Google sees the recipient and content | 3.5.2 |
| Hosting, Supabase and RPC providers may log IP addresses | 12.5, 10.3 |
| Logout cache behaviour, data deletion, and the difference between deleting data and removing the account | 5.8, 12.9 |

### 12.8 Public assets (R-19.7, D5)

- **What ships.** Only the build output directory is deployed. It contains the HTML, JavaScript, CSS, fonts, images, the service worker, and the synthetic sample CSVs. It never contains `docs/`, `supabase/`, `contracts/` sources or artifacts, `src/testing/`, `.env`-style files, or source maps (not published, by decision).
- **Public configuration.** The only environment values compiled into the bundle are `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS` and `VITE_BASE_RPC_URL`. A public support-contact string may be added once the owner supplies it (OT-5). It is not a secret.
- **Scan.** `scripts/scan-dist` walks the build output and fails on: the secret patterns used by the repository scan (`sb_secret_`, service-role JWT shape, private-key blocks, mnemonic shapes), SMTP credential keys and values (`smtp_pass`, `SMTP_PASSWORD`, app-password assignments), any `VITE_` value outside the allowlist, any path from the excluded directories, any `.env`-style or `.map` file. CI runs it after each build. P14.8 runs the same checks by crawling the deployed site's HTML and linked assets.
- **No reliance on obscurity.** Every control that protects private data sits in the data layer (RLS, Storage policies) or in the wallet, never in the secrecy of client code.

### 12.9 Account removal procedure (R-19.8, D2)

Application data and the authentication account are separate. The user deletes application data (5.11, R-19.6). Only the administrator removes the account. Documented in `docs/support-and-account-removal.md`:

1. The user runs "Delete all my data". This removes Storage objects through the Storage API, then database rows. The UI states that the account remains.
2. The administrator removes the user in the Supabase dashboard (Authentication, Users), or with the Auth admin API from the administrator's own protected environment using the secret key. The cascade removes any remaining user-owned rows through the `user_id` foreign keys. Provenance events are included, because they carry `user_id`.
3. The administrator checks Storage for leftover objects under `<user_id>/` and removes them through the Storage API or dashboard, never by SQL (SQL deletes orphan objects, 1.3).
4. The administrator confirms to the user, and reminds them that on-chain anchors, backups and bundles they hold, and browser caches remain (the user can run "Clear local data").

No Edge Function, Cloud Function, or database function is involved. P14.7 exercises this once on a throwaway account and corrects the document if the real behaviour differs.

## 13. Testing strategy

| Layer | Tooling | What is tested | Requirements |
|---|---|---|---|
| Core unit and property | Vitest, fast-check | Normalize, validate, build, BFS, simulation, alternatives, compare, report, canonicalization, hash, status derivation, backup build/validate, layout merge | R-2, R-3, R-6, R-7, R-8, R-17.4, R-18 |
| Row mappers and error classifier | Vitest | Round trip core ↔ rows, hostile strings, size limits; classifier table with recorded error shapes | R-3.2 AC4, R-14, R-17.5 |
| Auth (mocked) | Component tests with the auth test double | Registration validation, verification code, resend cooldown, login errors, recovery states, session state machine, route guard, return-path sanitising, logout dialogs, account switching | R-13 |
| Auth (live) | Manual checklist (owner-assisted) plus Playwright where mail can be read, on the project | Register, verify, login, logout, recovery, unverified login refused, duplicate registration outcome, password limits | R-13.1, R-13.6, R-13.7, R-13.9 |
| Email delivery (live) | Manual checklist, owner-assisted | Verification and recovery emails to an address outside the team and to a different mail provider; arrival time, spam placement; rate-limit and failure messages; observations only, no guarantees | R-13.10 |
| Email failure mapping | Component tests with the auth double | Each mapped error shows the specified message; server-side failures show the same neutral text for existing and new accounts; no raw error is rendered | R-13.10 AC8, AC9 |
| Public assets | `scripts/scan-dist` in CI and against the deployed site | No secret patterns, no SMTP credentials, only allowlisted `VITE_` values, no testing code, no source maps, no excluded directories | R-19.7 |
| Deletion wording | Component tests | No control or message implies that deleting application data deletes the account, or the reverse | R-19.8 AC3 |
| Anonymous denial | Playwright; supabase-js script | Every protected route without session redirects and renders no application UI; no IndexedDB database created; requests with only the publishable key are denied for every table and bucket | R-13.2, R-19.1 |
| Local storage | fake-indexeddb | Stores, per-user databases, schema guard, quota fallback, logout purge, sealing, foreign database notice | R-1.2, R-16 |
| Sync engine | Vitest with an in-memory fake of the Supabase repositories, fake-indexeddb; staged suites for stages 3 to 6 | Idempotent replay, chunk resume, dependency blocking, conflict classes with two simulated devices (including layout), backoff, auth expiry, capacity, too-large, quarantine, leader election and handover | R-17 |
| RLS and Storage | The single project, owner-run, namespaced test accounts, two users + publishable-key-only requests | Every table and bucket; forged `user_id`; immutability; catalog checks; cascade and set-null; no counting triggers | R-14, R-15, R-19.1 |
| Reconciliation | Vitest with a fake Storage; live test on the project with two namespaced test accounts | Classification, grace period, own-prefix guard, no cross-user effect | R-15.5 |
| Wallet (mocked) | Vitest + mocked EIP-1193/6963 providers | No wallet present, multiple providers, connect, wrong network, switch/add chain, disconnect, no transaction on connect, exactly one transaction after one Submit, account change, reset on logout | R-9 |
| Chain adapter (mocked) | Vitest | Reject 4001, insufficient funds, revert, timeout, tx persisted when Supabase write fails, persist-before-sign ordering | R-8.9, R-9 |
| Component | Testing Library | Mapping UI, preview, inspector, assumptions block, status text, sync indicator, XSS payloads, offline disabled states, capacity message wording | R-2, R-5, R-6.7, R-14.7, R-16.4, R-17.3 |
| E2E | Playwright | Login then sample flow with request recording; offline after sync (`setOffline`); second profile sees data; fresh-profile restore; bundle verification with Supabase data endpoints blocked while logged in; axe checks | R-1.1, R-13, R-16, R-18, R-10.1 AC6 |
| Contract | Hardhat 3 tests, Slither | R-11.1 ACs, gas | R-11.1 |
| Chain, live | Opt-in scripted run (`RUN_LIVE_TESTS=1`) by the user's key or via UI | Anchor, read, duplicate revert, logs, app verify | R-11.2, R-10.1 |
| Static checks | CI | Dependency boundaries, test doubles unreachable from production, secret scan (including SMTP credential patterns), forbidden words, "Verified" gating, no runtime SW caching of Supabase/RPC, no quota patterns in migrations, migration lint (RLS present, no `anon` grants, no `SECURITY DEFINER`) | R-3.1, R-13.5, R-1.4, R-8.7, R-16.1, R-14.5 |

Test environment: there is one Supabase project (D3). The access-control suite, live auth tests, email delivery tests and sign-in E2E run on that project from the owner's machine with namespaced test accounts (5.13). CI runs only suites that need no Supabase project. A local Supabase stack needs Docker, is optional, and no task depends on it. Until the project exists, those suites are written but not run, and the task records that fact. A passing build is never accepted as evidence for any requirement.

## 14. Technical risks

| Risk | Impact | Mitigation |
|---|---|---|
| Built-in Supabase email cannot serve public users | Registration unusable beyond team members | Gmail SMTP (D1); documented until it is configured |
| Gmail limits and restrictions (about 500 messages per day, shared; temporary restrictions) | Delayed or refused verification and recovery emails | Documented limits, Supabase rate limit, UI cooldown, runbook, no delivery guarantee (OT-2) |
| Google discourages app passwords and may withdraw them or exclude the account type | Configuration cannot work | Dedicated ordinary personal account with 2-Step Verification; check at P15.11; escalate as a new decision, no workaround (OT-1) |
| Changing the Gmail account password revokes the App Password | Auth email stops | Runbook step: create a new App Password and update Supabase (P15.15) |
| Test accounts and data live in the only project | Test residue or accidental effect on real data | Namespaced accounts, confirmation flag, cleanup in `finally`, run before onboarding and on demand (5.13) |
| A migration error in the only project | Data or access-control damage with no staging copy | Owner review checklist, export before destructive changes, forward-only fixes, suite after each migration (5.13) |
| Free plan shared capacity (500 MB DB, 1 GB storage) | One user can degrade others | No quota by decision; reactive handling and administrator banner (5.10); documented |
| Capacity error shapes unverified | Misclassified failures | Provisional classifier, `unknown` fallback ends visibly, recorded shapes in P16.13 |
| Deletion refused when over storage limit | User cannot free space | Message states administrator action; local work and exports unaffected |
| Free project pause after 7 days inactive | Auth, persistence, Storage and sync fail | Cache preserved, session kept, "Cloud unavailable" state, keep-sealed logout default, Export backup, documented; no keep-alive (D3, 5.13); restore window unconfirmed (OT-4) |
| RLS or grants misconfiguration | Data exposure | Catalog checks, two-user test suite, migrations only, review per change |
| Client-side gating mistaken for server enforcement | False sense of access control | Section 12.6; RLS is the real control; tests |
| Sign-in flow differences (OTP type, recovery code, flow type, offline refresh) | Rework in auth UI | Verification list in 1.3, P15.3 spikes |
| Sync data loss through bugs | Lost user changes | Staged delivery with tests per stage; outbox never drops silently; export before destructive actions |
| Cached data exposed to another account | Privacy breach | Per-user databases, sealing, tests with two users; limits documented (D4) |
| Public frontend assets mistaken for private, or secrets shipped in them | Credential or data leak | `scan-dist` in CI and on the deployed site; allowlisted public values; no source maps; no reliance on obscurity (D5, 12.8) |
| Users confuse deleting data with deleting the account | False expectation of erasure | Distinct wording and wording tests; administrator procedure documented (D2, 12.9) |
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

Core graph and simulation work is never blocked by infrastructure that needs your action: pure modules and UI development use the auth and Supabase test doubles in `src/testing` (never shipped), and the real project is wired in when it exists. The Gmail account and SMTP setup (P15.11 to P15.15), migration administration (P16.16) and privacy and support documentation (P14.2, P14.7) are owner-action or documentation tasks. They never block M3 to M6.

## 16. Owner decisions log (December 2026)

These decisions were made by the owner after Revision 4 was approved. They take precedence over any earlier text they contradict.

1. **Cloud mode is always on.** Signed-in users' worlds are saved to Supabase. There is no build switch to turn cloud saving off (the interim `VITE_CLOUD_WORLDS` switch is removed). Stage 3 (P17.5 to P17.7) is active: every world is kept on the device and synced to Supabase. Writes go to the device and queue outbox operations, offline saves are accepted, and a save is shown as "Saved on this device, will sync" until the push succeeded. The stage 2 write-through described in 5.12 remains only as the fallback of `createCloudStores` for tests that mount without a local data service. Automated tests use the in-repo fake backend.
2. **The sample world** stays session-only in cloud mode; provenance records are not offered for it (the form is disabled with a reason). "Save a copy of the sample to my account" creates a cloud world that does take records.
3. **Inspector record creation (R-5.3 AC2)** opens the provenance form prefilled with the entity. The user picks the previous and new state and presses "Create record". There is no one-click creation, because the states are part of the hash.
4. **No contract override in the verifier.** A bundle naming a contract other than the configured one is rejected with a reason (R-10.1 AC1 allows an override; none is offered).
5. **Stored-file check, fourth finding:** "reserved with object" is marked uploaded after confirmation (5.11 B).
6. **Damaged provenance records are skipped and flagged.** A provenance list load returns the records that pass the hash check plus a list of the ids that failed it. A failing record is never shown as valid; the UI shows a warning with the count ("1 record failed its integrity check").
7. **Persisted scenario results and reports** (used by P16.9, the device cache and the backup):
   - Result record: `{ id, worldId, scenarioId, datasetHash, computedAt, result }`. Report record: `{ id, worldId, scenarioResultId, createdAt, report }`. These mirror `scenario_results` and `impact_reports` in migration 0001 (a report always links to a result).
   - `result` and `report` are JSON objects of at most 1 MiB (the column checks), each with a top-level `format: 1`. `Map` and `Set` values from the in-memory types are written as arrays sorted by UTF-16 code units. The JSON content is defined by a core codec with round-trip tests.
8. **Backup format v1 details (11.1):**
   - `worldId` is omitted from results and reports in the file (the file holds one world).
   - Each provenance transaction and verification check carries every field the model validators require (`AnchorTx`, `VerificationCheck`), not only the fields listed in 11.1. On restore every transaction is still forced to `restored: true` with receipt `pending`, and every check to `restored: true`.
   - Restore assigns new ids to the world, scenarios, results, reports and events and rewrites the links (`scenarioId`, `scenarioResultId`, `worldId`).
   - `sourceFiles` is not part of v1: the builder never writes it and the validator rejects a file that contains it. A later format version may add it.
   - `appVersion` is injected at build time as the package version plus the short git commit hash (for example `0.0.0+56a6d91`). It is a label, not a security check.
9. **Layout positions in backups are rounded to whole numbers** (the checksum uses the integer-only canonical JSON). The builder reports a position outside the safe integer range as a named per-node `out_of_range` issue, not a generic checksum failure. The validator rejects fractional positions.
10. **`exportedAt` is epoch milliseconds**, like the model's other times. Event `createdAt` stays as stored.
11. **Skip and flag applies to every list load**, not only provenance hash mismatches: provenance rows the mappers reject, and saved scenario results and reports that fail validation or decoding, are left out of the list and reported with their id and a reason. A rejected record is never shown as valid.
12. **Offline banner wording** must not promise device copies before sync exists; in stage 2 it says that saving needs a connection. With stage 3 active the banner says that changes are saved on this device and will sync, and shows the last synced time.
13. **Re-selecting a world after a failed load retries the load.**
14. **Precache size:** the startup precache includes the cloud builder and the chain library (about 340 kB more). Accepted for now; trimming it is a later optimisation.
15. **Base Sepolia deployment by the assistant (deviation from R-11.2 AC1).** For P10.3 the owner funded a testnet-only wallet and gave its private key to the assistant, which deployed `ProvenanceRegistry` with the env-var route in `docs/contract-deployment.md`. The key was kept only in the gitignored `contracts/.env`, never printed, logged or committed, and deleted after the deployment, verification and smoke test. The key is treated as exposed: it must never hold real funds. R-11.2 AC1 otherwise stands: future deployments are user-run and no secret is shared.
16. **Outbox kinds for backups and reports.** The closed registry (5.2) keeps `backup.reserve`, `backup.mark_uploaded` and `backup.delete` under those names (mirroring `file.*` on `world_backups` and the `backups` bucket; they outlive a world's deletion) and gains `report.delete` (deleting a saved report the cloud holds, offline-capable like the other deletes). No other kinds are added.

