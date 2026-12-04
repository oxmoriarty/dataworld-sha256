# Data World: Implementation Plan (Revision 4)

Status: DRAFT for review. No task has been started. Nothing in this file has been executed. No Gmail account, SMTP setting, Supabase project or database object has been created or configured.

Phases P1 to P18 keep their identifiers. Phase numbers are not the order of work. The order follows twelve milestones (last section) that put the core graph and simulation experience ahead of peripheral infrastructure.

Conventions
- Each task is one reviewable PR. `Deps:` lists prerequisite tasks. `Req:` lists requirement IDs. `Done when:` lists testable checks.
- A passing build is not evidence that a task is done. Each task names the tests or checks that must pass.
- **[USER]** needs an action or decision from you. **[AUTH]** needs your explicit authorization before I touch a real Supabase project or network. **[GATE]** is a review point where I stop and wait.
- Tasks that need a real Supabase project are split into "write" (files only) and "run" (needs the project). If the project does not exist yet, a "write" task is complete when the files and tests exist, and its PR states that the tests were not run.
- Until the real Supabase project exists, UI and pure-code work uses the auth and Supabase test doubles in `src/testing/`. They are never reachable from the production entry point (P1.3, R-13.5 AC4).
- Until P10.4 and P10.5 are complete, no README or UI text claims live blockchain anchoring (R-11.2 AC6).
- There is no task that adds a per-user quota, a cloud function, a scheduled job, Realtime, or a third-party auth provider.
- There is one Supabase project (D3). Wherever a task says "the project", it means that single project, used with namespaced test accounts and under the owner's control. No task needs a second project.
- **[USER]** also marks human configuration steps (Gmail account, App Password, Supabase dashboard, SMTP settings, applying migrations, Vercel). The agent never configures these, and no credential is ever sent to, stored by, or logged by the agent. Documents use placeholders such as `<dedicated-gmail-address>`.
- Email setup (P15.11 to P15.15), migration administration (P16.16) and privacy and support documentation (P14.2, P14.7) never block the core CSV, graph and simulation work (M3 to M6).

## P1. Project foundation and architecture (M1)

- [x] P1.1 Scaffold Vite + React + TypeScript with the selected versions; verify TypeScript 6.0.3 with a clean install, `typecheck`, `build`, `lint` and `test` on a trivial test. Fall back to 5.9.3 only if a concrete failure is recorded. Update `design.md` section 1.1 with the result.
  - Deps: none. Req: stack, R-1.6. Done when: all five scripts pass on a clean clone; versions pinned in the lockfile; Node 22 recorded in `.nvmrc`/`engines`.
- [x] P1.2 Tailwind 4, Lucide, theme tokens (blue, white, dark neutral); in-house History-API router with path routes, public and protected route trees, lazy loading, redirects (see `design.md` 3.6); header with world switcher, sync indicator and wallet chip placeholders; view stubs. Decide whether to keep the in-house router or adopt `react-router` and record why.
  - Deps: P1.1. Req: R-1.5. Done when: component tests render every route stub; router tests for matching, redirects and lazy loading; keyboard focus order; axe clean on the shell.
- [x] P1.3 Lint/format; dependency-boundary tests (core must not import react, @xyflow/react, viem, @supabase/*, idb, papaparse, DOM or network globals; `app/public` must not import `app/protected`; the standalone verifier must not import cloud repositories; `src/testing/**` must not be reachable from the production entry point); `.gitignore` for `.env*`; secret-scan script (patterns: `sb_secret_`, service-role JWT shape, private-key and mnemonic shapes, SMTP credential keys and values such as `smtp_pass`, `SMTP_PASSWORD` and app-password assignments, `VITE_` variables holding secrets); migration lint (RLS present for new tables, no `anon` grants, no `SECURITY DEFINER`, no per-user counting trigger, ordered file names).
  - Deps: P1.1. Req: R-3.1 AC1, R-13.5 AC2, AC4 and AC5, R-9.1 AC7, R-14.6 AC3, R-14.2 AC6. Done when: deliberate violations on a scratch branch make each check fail (recorded in the PR), including a planted SMTP password-like value and a planted `SECURITY DEFINER`.
- [x] P1.4 Application state approach (context stores), `Result` and typed error conventions, and the repository interfaces (`WorldRepository`, `ScenarioRepository`, `ProvenanceRepository`) with an in-memory implementation and a shared contract test suite.
  - Deps: P1.1. Req: R-1.2. Done when: the contract tests pass against the in-memory implementation (reused later by local and cloud implementations).
- [x] P1.5 CI workflow: typecheck, lint, unit tests, boundary tests, secret scan, `npm audit` report. README skeleton stating blockchain is "not yet live" and listing the platform limits as platform limits, not quotas.
  - Deps: P1.3. Req: R-19.4. Done when: CI green.
- [x] P1.6 Spike: offline app shell with vite-plugin-pwa 2.0.0 on Vite 8. Precache only the public shell. Runtime cache-first for same-origin static assets of lazy protected bundles and sample files after an authenticated load. No caching of Supabase, RPC, or auth traffic. Update prompt that never forces reload. Fall back to a hand-written service worker if incompatible.
  - Deps: P1.2. Req: R-16.1. Done when: Playwright test loads the built app, goes offline, reloads, and sees the public shell; a test asserts the precache list contains no protected chunk or sample file and no route caches external hosts; decision recorded.
- [x] P1.7 Public asset scan (`scripts/scan-dist`): scans the production build output for the P1.3 secret patterns, SMTP credential keys and values, private-key blocks, any `VITE_` value outside the allowlist (Supabase URL, publishable key, registry address, RPC URL), any file from `src/testing`, `supabase/`, `docs/`, any `.env`-style file, and any source map. Runs in CI after the build.
  - Deps: P1.1, P1.3. Req: R-19.7 AC2 to AC4, R-13.5 AC2. Done when: passes on a clean build; fails on each planted violation (recorded in the PR); source maps are not emitted.

## P15. Authentication and protected shell (M2)

- [x] P15.1 **[GATE]** Approve Revision 4, which records decisions D1 to D5 (Gmail SMTP, administrator-handled account removal, one Supabase project, accepted security and privacy model, public static assets). Owner inputs needed later: P15.8, P15.11, P15.12, P16.5, P14.7 (support contact).
  - Deps: none. Done when: your approval is recorded. No setup is performed by approving.
- [x] P15.2 Supabase client module, config validation (project URL and publishable key only), and key guard that fails the build if a secret key appears.
  - Deps: P1.3. Req: R-13.5 AC1 and AC2. Done when: unit tests; secret-scan test with planted secrets.
- [x] P15.3 `AuthService` interface, Supabase implementation, test double, and `SessionStore` state machine (`initializing`, `unauthenticated`, `authenticated`, `authenticated-offline`, `expired`, `recovery`). Spike tests against the installed supabase-js types and a mocked network settle the [VERIFY] items: signup OTP type, resend, recovery event and whether recovery accepts a code, offline `getSession()` behaviour, flow type and redirect behaviour with path routing. Record results in `design.md` 1.3.
  - Deps: P15.2, P1.2. Req: R-13.1, R-13.3, R-13.6, R-13.7. Done when: state-machine tests for every transition; spike results recorded; no live project needed.
- [x] P15.4 Route guard and public/protected split: `AuthGate`, lazy protected bundle, `next` return-path sanitising (same-origin `/app/` paths only), redirects for signed-in visitors on public pages. Anonymous-denial tests.
  - Deps: P15.3, P1.2. Req: R-13.2, R-16.2 AC1, R-19.1 AC6. Done when: Playwright visits every protected route without a session and asserts redirect and no application UI; the build output shows public entry chunks do not import protected chunks; a test asserts no IndexedDB database is created or opened before a session; `next=https://evil.example` and `next=//evil` are rejected.
- [x] P15.5 Registration and email verification UI: full name, email, password, confirmation, field validation, uniform "check your email" outcome, verification screen with code entry, resend with 60 s cooldown, error mapping. Wallet is never mentioned or requested.
  - Deps: P15.3, P15.4. Req: R-13.1, R-9.5 AC1, R-1.5 AC4. Done when: component tests with the auth double for success, wrong, expired and reused code, rate limit, existing email, name and password validation; axe clean.
- [x] P15.6 Login and logout UI: email and password login with generic error, unverified path, `signOut` with explicit `local` scope, "sign out of all devices", expired-session lock screen, offline-with-session banner, "Cloud unavailable" handling that keeps the session when the Auth endpoint is unreachable or failing (a paused project is not an expiry), cross-tab session propagation (BroadcastChannel). Cache purge and sealing arrive in P17.2.
  - Deps: P15.5. Req: R-13.3 (including AC9), R-13.6, R-14.8 AC4. Done when: component tests for each session state and error; a simulated unreachable or 5xx Auth refresh keeps `authenticated-offline` and a definitive refresh-token rejection gives `expired`; two-tab test shows logout reaching the second tab; test asserts the default `signOut` scope is never used.
- [x] P15.7 Password recovery and Account page: forgot-password request with uniform message, reset screen that acts only in `recovery` state, new password form, `signOut` of other sessions after reset, expired-link handling. Account page with name edit, change password, sign out controls, placeholder Wallet and Data and Storage panels, public privacy page skeleton.
  - Deps: P15.6. Req: R-13.7, R-13.8. Done when: component tests with the auth double for every recovery outcome; reset form not shown without recovery state; Account page never renders passwords or tokens.
- [ ] P15.8 **[USER] [AUTH]** Create the single Supabase project (D3). Configure Auth per `docs/auth-configuration.md` (email provider on, confirm email on, minimum password length of at least 8, confirmation and recovery templates with neutral content and `{{ .Token }}`, Site URL and redirect allow-list for the default Vercel domain and local development). SMTP is configured separately in P15.12. Provide the project URL and publishable key. Secrets go only in your own environment.
  - Deps: P15.1, P15.7. Req: R-13.9 AC1 and AC2, R-13.5 AC3, R-14.8 AC1.
- [ ] P15.9 Live auth verification on the project, using the owner's own team-member address only until SMTP is configured (the built-in sender is limited to team members and a few messages per hour): register, verify by code, login, logout, wrong password, unverified login refused, duplicate registration outcome, password length limits, recovery (link, and code if supported), sign out others, session refresh. Record results and update the [VERIFY] list.
  - Deps: P15.8. Req: R-13.1, R-13.6, R-13.7, R-13.9. Done when: checklist completed with results in `docs/auth-configuration.md`; any difference from the design is fed back into the spec before proceeding.
- [ ] P15.10 Authentication email failure handling: `mapAuthEmailError` and UI for registration, resend and recovery. Specific messages for rate limit, not-authorized address and network failure; one neutral message for server-side or SMTP failures, identical for existing and new accounts; Resend with 60 s cooldown; spam-folder hint; no success claim before a valid code; no raw error shown. Written against the auth test double and the provisional table in `design.md` 3.5.2.
  - Deps: P15.5, P15.7. Req: R-13.10 AC8 and AC9, R-13.1 AC5 to AC7, R-13.7 AC1. Done when: component tests for every row of the mapping table; a test shows the 5xx message is byte-identical for an existing and a new address; no test renders a raw error. Real error shapes are confirmed in P15.13 and P15.14.
- [ ] P15.11 **[USER]** Prepare the dedicated Gmail account (human action; nothing is done by the agent). Create an ordinary personal Gmail account used only for Data World authentication emails; turn on 2-Step Verification by phone or authenticator (not security-key-only, no Advanced Protection); create a Google App Password for this use. Before doing so, the agent re-reads the current Google App Password and sending-limit pages and tells you if anything conflicts (OT-1, OT-2). Keep the account address and App Password in your own password manager only. Do not send them to the agent.
  - Deps: P15.1. Req: R-13.10 AC1 and AC7, R-13.5 AC5. Done when: you confirm the account exists with 2-Step Verification and an App Password; any conflict with Google's current guidance is recorded as an open technical issue.
- [ ] P15.12 **[USER] [AUTH]** Configure Supabase Auth custom SMTP in the dashboard: host `smtp.gmail.com`, port `587`, STARTTLS, username and sender address `<dedicated-gmail-address>`, password the App Password. Review the Auth email rate limit. Paste the neutral templates from `docs/auth-configuration.md`. Record only non-secret facts in `docs/auth-configuration.md` (the credential is never written there). Confirm STARTTLS works with Gmail on 587 (OT-3).
  - Deps: P15.8, P15.11. Req: R-13.10 AC2, AC3 and AC5, R-13.9 AC3. Done when: Supabase accepts the SMTP settings and a first test email is sent to an address outside the project team; the result is recorded; a secret scan of the repository finds no credential.
- [ ] P15.13 **[USER]** Live test of registration verification email delivery: register with an address outside the project team and with an address at a different mail provider; record arrival time, inbox or spam placement, and the template rendering; provoke and record the rate-limit and a deliberately wrong SMTP setting behaviour to confirm the real error shapes against `design.md` 3.5.2 (OT-3). Observations only, no guarantees (OT-2).
  - Deps: P15.10, P15.12. Req: R-13.10 AC8, AC9 and AC10, R-13.1. Done when: results recorded in `docs/auth-configuration.md`; the mapping table in `design.md` 3.5.2 is corrected where reality differs; any difference is fed back into the spec.
- [ ] P15.14 **[USER]** Live test of password recovery email delivery: request recovery for an account on the project team's address and on an outside address; follow the link and, if supported, use a code; test an expired or reused link; confirm the uniform message for an unknown address; record delivery observations (OT-2).
  - Deps: P15.10, P15.12. Req: R-13.10 AC10, R-13.7. Done when: results recorded; the recovery flow in `design.md` 3.5 is corrected where reality differs.
- [ ] P15.15 SMTP operations runbook `docs/smtp-operations.md`: the Gmail and Supabase limits stated accurately, where to see delivery failures (Supabase Auth logs, Gmail account notices), what to do after a Google limit or restriction (wait, lower the Supabase rate limit, never disable email confirmation), App Password rotation after a Google password change, what a sign-up burst looks like, and that changing the sender is a new decision. No credentials, no promise of throughput.
  - Deps: P15.12. Req: R-13.10 AC6 and AC11. Done when: the document exists, contains only placeholders, and passes the secret scan; each statement is traceable to `design.md` 1.3 or to a recorded observation.

## P2. Core data model and sample dataset (M3)

- [x] P2.1 Core model types and JSON serialization (sorted entries, null-prototype maps).
  - Deps: P1.3. Req: R-3.1, R-3.2, R-2.5 AC2. Done when: round-trip property test; prototype-pollution test.
- [x] P2.2 Graph builder and `GraphIndex` with integrity checks.
  - Deps: P2.1. Req: R-3.2. Done when: tests for duplicate keys, dangling relationships, self-loops, determinism.
- [x] P2.3 Author sample dataset CSVs, README stating synthetic, type-pair table.
  - Deps: P2.1. Req: R-1.3, R-2.7. Done when: dataset tests (counts, no orphans, unique keys, allowed type pairs, brand denylist, designed conditions).
- [x] P2.4 **[GATE]** Review sample dataset content with you.
  - Deps: P2.3.

## P3. CSV import, mapping, validation (M3)

- [x] P3.1 Normalization (trim, NFC, whitespace, type slugs, control/bidi stripping, deterministic relationship keys, key and attribute size safeguards).
  - Deps: P2.1. Req: R-2.5. Done when: unit tests incl. NFC/NFD and bidi characters, key length and attribute size rules.
- [x] P3.2 Validation engine with issue model for both modes.
  - Deps: P3.1, P2.2. Req: R-2.4. Done when: fixtures per issue code; row numbers asserted; skip-invalid counts asserted.
- [x] P3.3 File guards (size, row count, content-based text check, binary rejection) and Papa Parse worker adapter (BOM, delimiter, header toggle). Messages state the technical reason, never "quota".
  - Deps: P1.1. Req: R-2.2, R-14.5 AC3, R-19.3 AC4. Done when: tests for quoted fields, CRLF, BOM, limits, binary file with a `.csv` name; 50,000-row parse keeps the main thread responsive (recorded).
- [x] P3.4 `buildWorld` for Mode A and Mode B with equivalence.
  - Deps: P3.2, P2.2. Req: R-2.1, R-8.5 AC1. Done when: same World (and same dataset hash input) from both modes on the sample.
- [x] P3.5 Import UI inside the protected shell: mode choice, file pickers, column mapping with suggestions, preview, issue table, confirm/cancel. Commit goes through `WorldRepository` (in-memory first, then the user's database in P17.3, then Supabase in P16.7). "Keep original CSV" option is shown (default off) and wired in P16.11.
  - Deps: P3.3, P3.4, P1.4, P15.4. Req: R-2.3, R-2.6 AC1 to AC3 and AC5. Done when: component tests for required-field blocking, duplicate mapping blocked, preview counts, cancel persists nothing; malformed file shows an error panel; not reachable without a session.
- [x] P3.6 "Load sample" through the real importer path (protected, after login); CSV export with formula-injection guard.
  - Deps: P3.5, P2.3. Req: R-2.7 AC6 and AC7, R-2.8. Done when: one-click sample load after login; sample files are not in the public entry chunks; export then re-import equals original; `=`, `+`, `-`, `@` test.
- [x] P3.7 World switcher shell: sample plus in-session worlds (cloud and local draft sources plug in later); location badge.
  - Deps: P3.5. Req: R-1.2 AC5. Done when: switching worlds updates Explorer and Dashboard.

## P4. Graph processing and algorithms (M4)

- [x] P4.1 Iterative BFS (multi-source, parent pointers), shortest path, deterministic ordering.
  - Deps: P2.2. Req: R-3.3, R-6.2, R-6.3. Done when: hand-computed fixtures; fast-check oracle against naive DFS.
- [x] P4.2 Weak components, cycle detection, topological layering, degree stats.
  - Deps: P2.2. Req: R-3.3. Done when: unit tests, cyclic termination test.
- [x] P4.3 Benchmark fixtures at 500, 2,000 and 5,000 nodes and performance tests.
  - Deps: P4.1, P4.2. Req: R-3.3 AC3, R-6.8, R-4.10. Done when: timings recorded; thresholds enforced with margins.

## P5. Interactive World Explorer (M4)

- [x] P5.1 Flow adapter and dagre layout wrapper (verify dagre package and version here).
  - Deps: P4.2, P1.2. Req: R-4.1, R-4.2. Done when: pure-function tests for counts, determinism, DAG ordering, cycle tolerance, override application.
- [x] P5.2 Canvas: custom nodes/edges, arrowheads, zoom/pan/fit/minimap, type colours/icons, legend.
  - Deps: P5.1. Req: R-4.1, R-4.3, R-4.7. Done when: screenshots at 3 sizes; palette contrast check.
- [x] P5.3 Selection, highlighting, dimming, Escape to clear.
  - Deps: P5.2. Req: R-4.4. Done when: highlighted set equals neighbour set.
- [x] P5.4 Search with results list and centre-on-select.
  - Deps: P5.2. Req: R-4.5. Done when: matching tests; 5,000-entity timing.
- [x] P5.5 Filters by entity and relationship type.
  - Deps: P5.2. Req: R-4.6. Done when: hidden nodes remove touching edges; reset works.
- [x] P5.6 Node dragging with override tracking (`localMoves`, base overrides), kept through the repository interface; "Reset layout". Persistence arrives with P17.3 (local) and P16.9 (cloud).
  - Deps: P5.2, P1.4. Req: R-4.2 AC4. Done when: overrides applied on top of the computed layout; reset removes them; unit tests for override bookkeeping.
- [x] P5.7 Keyboard navigation and accessible names; help popover.
  - Deps: P5.3. Req: R-4.9, R-1.5. Done when: Playwright keyboard-only selection; axe clean.
- [x] P5.8 Scale handling and benchmarks at 500 and 2,000 nodes (visible-only rendering, edge-label threshold, "too large to draw" panel worded as a rendering safeguard). Known limits: opening a 2,000-node world freezes the tab for about 139 s (layout on the main thread) and R-4.10 AC2 is unverified on a laptop; see docs/explorer-performance.md.
  - Deps: P5.2, P4.3. Req: R-4.10. Done when: measurements recorded in the PR with method and hardware; panel never blocks saving or export.
- [x] P5.9 Dashboard (counts, types, scenario status, location and sync status placeholders, provenance and wallet summary placeholders, empty states).
  - Deps: P3.6, P1.2. Req: R-12.1 AC1, AC3 and AC4. Done when: counts equal graph counts.

## P6. Entity Inspector (M5)

- [x] P6.1 Inspector panel (identity, description, attributes, relationships, connected entities, empty states, long lists).
  - Deps: P5.3. Req: R-5.1 AC1 to AC5. Done when: counts equal degrees; XSS payload renders as text.
- [x] P6.2 Action hooks ("Disrupt", "Create provenance record") with enabled and disabled logic and messages; provenance section placeholder.
  - Deps: P6.1. Req: R-5.3. Done when: component tests for each condition; the create action never mentions or needs a wallet.

## P7. Scenario Lab (M6)

- [x] P7.1 `propagate`: affected entities, hops, paths, affected relationships.
  - Deps: P4.1. Req: R-6.2, R-6.3. Done when: fixture expectations; baseline equality after reset; sink test.
- [x] P7.2 Alternatives: remaining upstream path and substitute candidates.
  - Deps: P7.1. Req: R-6.4. Done when: diamond and chain fixtures; sample dataset expectations; forbidden-wording test.
- [x] P7.3 Compare data model.
  - Deps: P7.1. Req: R-6.5 AC2. Done when: hand-computed values.
- [x] P7.4 Assumptions/limitations constants and forbidden-term scan.
  - Deps: P1.3. Req: R-1.4, R-6.7. Done when: scan test; six statements asserted.
- [x] P7.5 Scenario Lab UI: select entities, flow types, run, result summary, limitations block, reset. Runs on any world the user can open, offline included.
  - Deps: P7.1, P7.2, P7.4, P5.3, P15.4. Req: R-6.1, R-6.6. Done when: component tests; Playwright "disable battery supplier then reset" after login and offline; duplicates ignored.
- [x] P7.6 Explorer integration: disrupted/affected/retains-path styling and inspector scenario section.
  - Deps: P7.5, P6.1. Req: R-4.8, R-5.2. Done when: styled sets equal result sets; path valid.
- [x] P7.7 Compare view: toggle plus diff table; side-by-side only if P5.8 allows.
  - Deps: P7.3, P7.6. Req: R-6.5. Done when: Original shows no disruption styling.
- [x] P7.8 **[GATE]** Review Scenario Lab on the sample, wording check.
  - Deps: P7.7.

## P8. Impact Report (M6)

- [x] P8.1 `buildReport` and plain-language summary templates.
  - Deps: P7.2, P7.4. Req: R-7.1. Done when: counts equal list lengths; zero-affected report; wording scan.
- [x] P8.2 Report view with glossary tooltips, links back to Explorer, print styles.
  - Deps: P8.1, P6.1. Req: R-7.1 AC2, R-7.2. Done when: click-through selects the entity.
- [x] P8.3 Deterministic JSON and Markdown export.
  - Deps: P8.1. Req: R-7.3. Done when: snapshot and byte-identical repeat export.

## P16. Supabase database, storage and cloud persistence (M7, sync stage 2)

Everything here is online write-through. There is no outbox until P17.5. A save made offline is refused with a reason, and the work stays in the user's local draft or UI state.

- [x] P16.1 Write schema migrations (files only): tables, enumerations and CHECKs, composite FKs, `set null (world_id)` with the documented fallback, indexes, JSONB size checks (bounds chosen below the platform request limit), `upload_state` columns, `world_layouts` with previous-version columns, `app_notices`. No counting constraints.
  - Deps: P15.1. Req: R-14.1, R-14.5 AC2, R-14.6. Done when: SQL reviewed against `design.md` 4.2; documented apply order.
- [x] P16.2 Write RLS, grants and trigger migrations (files only): RLS enabled, `anon` revoked, per-table grants, policies with `(select auth.uid())`, `bump_revision`, `layout_versioning`, `block_user_id_change`, `world_import_guard`, `anchor_tx_guard`, `file_state_guard`. A lint test fails on any per-user counting trigger, constant or policy.
  - Deps: P16.1. Req: R-14.2, R-14.3, R-14.4, R-14.5 AC1. Done when: matrix in `design.md` 4.3 matches the SQL, reviewed table by table; lint test passes and is shown to fail on a planted counting trigger.
- [x] P16.3 Write Storage migration (files only): private buckets, limits, MIME types, `storage.objects` policies with path-folder rule and reserve-then-upload. Verify policy and helper syntax against current Supabase Storage documentation.
  - Deps: P16.1. Req: R-15.1, R-15.2. Done when: SQL reviewed against documentation, with sources noted.
- [x] P16.4 Write the access-control test suite (files only): requests with only the publishable key (denied everywhere), two authenticated users across every table and both buckets, forged `user_id`, immutability, cascade and set-null, layout versioning trigger, no counting triggers, catalog checks, two-user reconciliation tests. The harness is owner-run on the owner's machine: URL and keys come from a non-committed environment, it requires an explicit confirmation flag because there is one project, it creates and removes only namespaced test accounts it records, cleans up in a `finally` block, and refuses to touch anything it did not create. It is never run by CI.
  - Deps: P16.2, P16.3. Req: R-19.1 AC1 to AC4, R-13.4, R-13.2 AC4 and AC7, R-13.5 AC3, R-15.5 AC8, R-14.8 AC2. Done when: suite compiles; dry-run mode lists every case; a unit test shows the harness refuses to run without the confirmation flag; marked "not yet run".
- [ ] P16.5 **[USER] [AUTH]** The project owner reviews the migrations with the P16.16 checklist and applies them, in order and one at a time, to the single project (Supabase CLI or dashboard SQL editor), confirms the Postgres version (switching to the fallback trigger if `SET NULL (column)` is unsupported), logs each application in `docs/migrations.md`, runs the access-control suite, and shares the output. The agent applies nothing without your explicit authorization for that migration.
  - Deps: P16.4, P16.16, P15.8. Req: R-14.6 AC1 and AC4, R-19.1 AC5, R-14.8. Done when: all cases pass; migrations apply cleanly from an empty project; output attached to the PR.
- [x] P16.6 Row mappers (`toRows` / `fromRows`) with runtime validation, typed `DataIntegrityError`, cloud repository skeleton, and `classifyCloudError` with the provisional capacity table and unit tests using synthetic error shapes.
  - Deps: P15.2, P1.4. Req: R-3.2 AC4, R-19.3 AC3, R-14.7 AC2. Done when: round-trip property tests incl. hostile strings; repository contract tests pass against a fake client; classifier table tests.
- [ ] P16.7 Cloud world upload (online): create as `uploading`, chunked entity then relationship inserts (500 rows, adaptive halving to 25 on request-too-large), completion with counts and dataset hash, resumable by re-running.
  - Deps: P16.6, P3.4, P16.5. Req: R-14.4, R-17.1 AC3. Done when: integration test uploads a 2,000-node world; interruption then re-run test; count mismatch rejected by the database; request-too-large path tested with a fake.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.8 Cloud world read: list complete worlds, paged fetch, dataset hash verification on load.
  - Deps: P16.7. Req: R-8.5 AC2, R-14.4 AC3. Done when: world loads equal to the uploaded one; a doctored hash blocks event creation (fake, or the project with a namespaced test account).
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.9 Scenario, result, report and layout repositories with Save UI (online). Layout writes use the compare-and-set merge in `core/layout` (rebase of local moves, 3 attempts) and "Restore previous layout".
  - Deps: P16.6, P7.5, P8.1, P5.6, P16.5. Req: R-6.9, R-7.5, R-4.2 AC4 to AC6, R-17.4 AC2 to AC5. Done when: saved scenario recomputes to its stored result; oversized result stores the scenario only; layout merge unit tests incl. same-node and different-node concurrency; integration test with two clients on the project (namespaced test accounts).
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.10 Provenance repositories (events, transactions, verification checks) with insert-only semantics and client-side hash check on every load.
  - Deps: P16.6, P11.2. Req: R-8.9 AC1, AC3, AC4, AC6, R-14.3. Done when: integration tests: other user and key-only requests see nothing; update attempts fail; canonical JSON round-trips byte for byte.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.11 Optional original CSV retention and storage consistency: reserve metadata row, upload, mark uploaded, compensating delete on failure, SHA-256 dedupe, download, delete; "Check stored files" reconciliation (own prefix only, grace period, explicit confirmation); world deletion removes objects first.
  - Deps: P16.7, P16.5. Req: R-15.3, R-15.4, R-15.5. Done when: unit tests with a fake Storage for each classification and the grace period; `assertOwnPath` rejects foreign paths; live two-user test shows user A's check never lists or deletes user B's objects; world delete leaves a reported orphan when removal is forced to fail.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.12 World switcher with cloud worlds, "Save a copy of the sample to my account", rename, delete world (with provenance retention warning).
  - Deps: P16.8, P3.7, P6.2. Req: R-2.7 AC8, R-8.9 AC6, R-1.3 AC3. Done when: component tests; delete leaves events listed with no world.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.13 Capacity handling: verify the classifier against real error shapes where obtainable (documentation, recorded responses), capacity message and actions, `app_notices` banner, README runbook with platform limits. No metering and no counters.
  - Deps: P16.7, P16.5. Req: R-14.7, R-14.5 AC3. Done when: tests simulate capacity rejection on upload, event insert and file upload: nothing lost, message correct, no per-user wording; banner shows an `app_notices` row on the project (the owner adds the row in the dashboard); unverified signals are listed in the PR.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.14 Application data deletion: delete scenario/report/event/file; "Delete all my data" (Storage first, then rows); Data and Storage panel and "Account removal" notice in Account. There is no account deletion control, call or function (D2). Every deletion control and message states that the account is unaffected.
  - Deps: P16.11, P16.10, P15.7. Req: R-19.6, R-19.8 AC1 to AC3, R-13.8 AC4. Done when: tests on the project with namespaced test accounts; on-chain notice shown wherever event deletion is offered; wording test fails on text implying that data deletion removes the account; a grep-style check finds no account-deletion call in `src/`.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P16.15 **[GATE]** Stage 2 acceptance: online persistence works end to end (import, save, reload on another browser profile, scenario, report, layout), no outbox exists, offline saves are refused with reasons, access-control suite passes. Review with you.
  - Deps: P16.9, P16.10, P16.12, P16.13. Req: R-17.8.

- [x] P16.16 Migration review and application process: `docs/migrations.md` with the review checklist (RLS on new tables, minimal grants, no `anon` grants, no counting trigger, no `SECURITY DEFINER`, no destructive statement without a recorded export, ordering, idempotency), the application log template (migration id, reviewer, date, applied by, result, suite result), the forward-only rule, the pre-migration export step, and what the free plan does and does not provide for backups and project restore, checked against current Supabase documentation (OT-4). Files only. No CI job holds database credentials.
  - Deps: P16.2. Req: R-14.6 AC3 to AC8, R-14.8 AC7, R-14.2 AC6. Done when: the document exists with placeholders only; each plan-limit statement cites the documentation page read or says it is unconfirmed; the P1.3 migration lint implements the checklist items that can be automated.

## P17. Local persistence, offline behaviour and synchronization (M8 and M9, stages 1 and 3 to 7)

Stages follow R-17.8 and must be accepted in order: stage 1 (P17.1 to P17.4), stage 2 (P16), stage 3 (P17.5 to P17.10), stage 4 (P17.11 to P17.12), stage 5 (P17.13 to P17.15), stage 6 (P17.16 to P17.17), stage 7 (P17.18 to P17.19).

### Stage 1: authenticated local persistence and cache ownership

- [x] P17.1 IndexedDB layer: `openUserDatabase(userId)` gated by the session store, per-user databases, stores, schema version guard, memory-only fallback, local repositories passing the shared contract tests.
  - Deps: P1.4, P15.3. Req: R-1.2 AC3 and AC4, R-16.2. Done when: fake-indexeddb tests; contract tests pass against the local implementation; opening a database without a matching session throws; a different user's id cannot open another user's database.
- [x] P17.2 Cache ownership: logout purge by default and "keep" option (sealing), with the default switching to keep-sealed and an explicit confirmation to purge while the cloud is unreachable (R-16.5 AC5), outbox warning dialog, expiry lock, account switching, foreign-database neutral notice, "Clear local data", persistent-storage request and usage display, wallet-state reset hook.
  - Deps: P17.1, P15.6. Req: R-13.3, R-16.5 (including AC5), R-16.6, R-16.7. Done when: tests for purge, keep, purge refused by default while the cloud is unreachable, sealed-on-expiry, same-user resume, user B never reads user A's data or outbox, no database exists before a session, exporting a backup is offered when the outbox is non-empty.
- [x] P17.3 Local drafts and import-in-progress in the user's database; import commit saves a local draft; layouts persist locally; compute (explore, simulate, report) works on local drafts offline.
  - Deps: P17.1, P3.5, P5.6. Req: R-2.6 AC4 and AC6, R-16.3, R-1.1. Done when: reload during mapping restores the parsed file; a local draft survives reload; offline Playwright test explores and simulates a draft with no network requests.
- [x] P17.4 **[GATE]** Stage 1 acceptance: R-16.2, R-16.5, R-16.7 tests all pass; review with you.
  - Deps: P17.2, P17.3. Req: R-17.8.

### Stage 3: outbox and idempotent synchronization (after the stage 2 gate P16.15)

- [ ] P17.5 Outbox store, closed operation registry, ordering and dependency rules, single-tab runner with "Sync now", push handlers for `world.*` operations (create, chunked upload, complete, update meta, delete).
  - Deps: P17.4, P16.15. Req: R-17.1, R-17.8. Done when: replaying each handler twice leaves the same cloud state (fake, and the project with namespaced test accounts); an operation with a different `userId` is refused; the registry test lists exactly the closed set.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P17.6 Push handlers for the remaining kinds: scenarios, results, reports, layouts (compare-and-set), events, transactions, verification checks, files, backups, deletes.
  - Deps: P17.5. Req: R-17.1 AC1. Done when: replay-twice tests for every kind; layout handler uses the merge from P16.9.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [ ] P17.7 Pull: cache-through reads, revision comparison, immutable content fetched once, deletion detection, deleted-in-cloud with pending operations, "Last synced" metadata.
  - Deps: P17.6, P16.8. Req: R-17.6, R-16.3 AC3. Done when: tests for changed, unchanged, deleted-in-cloud, deleted-in-cloud with pending ops; a world cached online opens offline; an uncached world gives the stated message.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.
- [x] P17.8 Sync status UI (global and per world), diagnostics panel with pending operations and last errors, connectivity detection, triggers (login, online, visibility, debounce, manual).
  - Deps: P17.7. Req: R-17.2 AC1 and AC3, R-17.3, R-1.5. Done when: each state rendered with icon and text; `synced` only after a completed pull with an empty outbox; axe clean.
- [x] P17.9 Offline UX: disabled-with-reason states for every connectivity-only operation (R-16.4), pending-sync labels, no copy claiming offline cloud or chain operations.
  - Deps: P17.8, P15.6. Req: R-16.3 AC2, R-16.4. Done when: component test lists each operation and its message.
- [ ] P17.10 **[GATE]** Stage 3 acceptance: edits made offline appear on a second browser profile after reconnect; replay safety shown; no retry or conflict logic beyond "keep in outbox and show state". Review with you.
  - Deps: P17.9. Req: R-17.8.

### Stage 4: retry and failure handling

- [x] P17.11 Failure handling (including `cloud_unavailable` for outages and a paused project, which never expires the session or touches the cache, R-14.8): classifier wired into the runner, exponential backoff with jitter, auth pause and resume for the same user, `capacity` block with message and actions, adaptive chunk size, `failed` and `quarantined` states with retry, discard (confirmed) and export, abandoned-upload rules.
  - Deps: P17.10, P16.13. Req: R-17.5, R-14.7, R-14.8 AC3 to AC6, R-13.3 AC9. Done when: unit tests per class; blocked operations stay in the outbox; a blocked world is never deleted for staleness; a world with no local copy and no operations and older than 24 hours is removed.
- [ ] P17.12 Stage 4 fault-injection tests: network drop mid-chunk, session expiry mid-sync, permission denial, capacity rejection, duplicate delivery, tab close mid-upload, request too large, corrupt outbox record, and a project unreachable for days (paused): session and cache stay, outbox grows without loss, operations resume without duplicates when the project returns.
  - Deps: P17.11. Req: R-17.5 AC7. Done when: all pass with the fake; the live subset passes on the project with namespaced test accounts.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.

### Stage 5: conflict detection and resolution

- [x] P17.13 Revision compare-and-set for world metadata and scenarios, conflict dialogs ("Keep mine", "Use cloud version", "Keep both" for scenarios).
  - Deps: P17.12. Req: R-17.4 AC1, AC6. Done when: two-simulated-device tests; no code path compares a client clock.
- [x] P17.14 Layout conflicts in the sync path: stale-client rebase, three-attempt limit with "layout changed elsewhere", previous-layout restore wiring.
  - Deps: P17.12, P16.9. Req: R-4.2 AC5 and AC6, R-17.4 AC2 to AC5. Done when: tests for different-node edits (both preserved), same-node edits (later accepted wins, earlier recoverable once), restore previous, stale client after offline period.
- [x] P17.15 Stage 5 acceptance suite: every conflict class with two simulated devices, plus the pull-time handling of immutable-content mismatch as a `DataIntegrityError`.
  - Deps: P17.13, P17.14. Req: R-17.4 AC7, AC8.

### Stage 6: multi-tab coordination and recovery

- [x] P17.16 Web Locks leader election per user, BroadcastChannel notifications (writes, sync done, session changes), requeue of `in_progress` operations when a new leader starts, cross-tab logout closing databases.
  - Deps: P17.15. Req: R-17.2 AC2, R-17.7, R-13.3 AC7. Done when: unit tests with a fake Web Locks and BroadcastChannel; logout in one tab closes the others.
- [x] P17.17 Stage 6 tests: two tabs on one fake database run exactly one sync; killing the leader hands over without duplicates; a tab enqueuing while another syncs is safe.
  - Deps: P17.16. Req: R-17.7 AC6.

### Stage 7: comprehensive integration testing

- [ ] P17.18 Integration suite on the project (owner-run, namespaced test accounts, confirmation flag): offline and sync end to end (sync, offline explore, simulate, create scenario and event record, reconnect, sync, verify on a second profile); account switching with queued operations (A queues, logs out with keep, B logs in, A returns); capacity and too-large scenarios; two-device conflicts; session expiry with pending operations.
  - Deps: P17.17, P15.9. Req: R-16.3 AC1, R-16.7 AC5, R-1.2 AC2, R-17.5 AC7, R-1.1. Done when: Playwright and script runs recorded in the PR.
- [ ] P17.19 **[GATE]** Stage 7 acceptance and review with you.
  - Deps: P17.18. Req: R-17.8.

## P18. World backup and restore (M10)

- [x] P18.1 Backup format, builder, validator, checksum (pure `core/backup`), size safeguards and prototype-safe parsing.
  - Deps: P2.1, P11.2. Req: R-18.1 AC1, R-18.2 AC1, R-19.3 AC1. Done when: round-trip tests; checksum corruption detected; hostile file tests.
- [x] P18.2 Export UI: from cloud, cache or local drafts, offline capable, pending records marked, size shown, salt warning, "Export all my provenance records".
  - Deps: P18.1, P17.3. Req: R-18.1 AC2 to AC4, R-18.2 AC3 and AC4. Done when: component tests; offline export works from cache.
- [x] P18.3 Restore flow (protected): validation, preview, integrity checks, dataset hash recomputation, new ids, restored-fact flags, save as local draft that syncs like an import.
  - Deps: P18.1, P17.3. Req: R-18.3. Done when: fresh-profile restore test after login; restore never overwrites an existing world; hash mismatch warning test; restore without a session is impossible.
- [x] P18.4 Provenance guarantees: bundle extraction from a backup verifies against a mocked chain with no other state; restored statuses capped; restore never claims on-chain state; verification after restore performs a contract read.
  - Deps: P18.3, P12.1. Req: R-18.2 AC2, R-18.4. Done when: tests assert the status cap, historical labelling, and the notice text.
- [ ] P18.5 Optional cloud backup in `backups`: reserve, upload, mark uploaded, list, download, delete. No count limit.
  - Deps: P18.2, P16.3, P16.11. Req: R-18.5, R-15.2 AC2. Done when: integration tests on the project with two namespaced test accounts incl. cross-user denial; a backup over the platform maximum is refused for cloud save with a reason and still downloadable.
  - Status: built and tested against the in-repo fakes; the live checks are listed in `docs/pending-live-checks.md`.

## P9. Solidity provenance contract (M11, parallel stream)

- [x] P9.1 Verify against official docs and a throwaway local check: Hardhat 3.23 with `hardhat-toolbox-viem` 5.0.7 workflow (compile, test runner choice, Ignition, keystore, verify plugin), a supported Solidity version, and Base Sepolia parameters (chain id, public RPC, explorer, faucet pointers) from Base documentation. Record sources and versions in `design.md` section 10.2.
  - Deps: P1.1. Req: R-11.1 AC3, R-11.3 AC2. Done when: documented list of verified facts and any deviations; no secrets involved.
- [x] P9.2 Contracts workspace and `ProvenanceRegistry`.
  - Deps: P9.1. Req: R-11.1.
- [x] P9.3 Contract tests: success and event args, duplicate revert, cross-sender independence, front-run scenario, zero hash, ETH rejection, timestamp, unknown `getAnchor`, gas report, OP-type simulated network.
  - Deps: P9.2. Req: R-11.1 AC1, AC2, AC5, AC6. Done when: all pass locally.
- [x] P9.4 Static analysis (Slither or equivalent) and review notes.
  - Deps: P9.2. Req: R-11.1 AC4. Done when: report committed; no unresolved high/medium.
- [x] P9.5 Typed ABI export.
  - Deps: P9.3. Done when: `encodeFunctionData` test asserts calldata is 4 + 32 bytes.

## P10. Base Sepolia deployment, user-controlled (M11)

- [x] P10.1 **[USER]** Choose deployment method (Hardhat keystore or Ledger or another wallet-based route) and obtain Base Sepolia test ETH. No secrets are shared with me. (Done: the owner chose to hand a testnet-only key for the deployment instead; see design 16 item 15.)
  - Deps: P9.5.
- [x] P10.2 Ignition module, `hardhat.config` network entry using `configVariable`, step-by-step deployment instructions, and a read-only deployment verification script (checks tx, receipt, chain id, code at address, runtime bytecode match).
  - Deps: P10.1. Req: R-11.2 AC1, AC2. Done when: dry run on a local simulated network passes; verification script tested against a local deployment; scan shows no secrets.
- [x] P10.3 **[USER]** Run the deployment on Base Sepolia and give me the contract address and transaction hash. (Done by the assistant with the owner's testnet key; see design 16 item 15.)
  - Deps: P10.2.
- [x] P10.4 Run the verification script against Base Sepolia, then write `deployments/base-sepolia.json` from its output.
  - Deps: P10.3. Req: R-11.2 AC3, AC4. Done when: all checks pass; file contains only script-produced values; explorer links included in the PR.
- [x] P10.5 Smoke test: anchor a test hash and read it back (user via the app or a user-run script), including a duplicate attempt reverting. Record real transaction hashes.
  - Deps: P10.4 (script) and P11.8 (if via app). Req: R-11.2 AC5. Done when: transaction hashes and read-back results recorded.
- [x] P10.6 Optional explorer source verification (separate; key requirement checked at the time).
  - Deps: P10.4. Req: R-11.3. Does not block anything.
- [x] P10.7 Enable "live anchoring" wording in README and UI.
  - Deps: P10.5. Req: R-11.2 AC6.

## P11. Provenance events, wallet connectivity, transactions (M11)

- [x] P11.1 Canonical JSON (JCS subset), integer-only guard, NFC; known-answer vectors.
  - Deps: P2.1. Req: R-8.2. Done when: key-order property test; NFC/NFD; float/NaN rejection; fixed vectors; the envelope contains no Supabase identifiers, names or emails.
- [x] P11.2 Event types, payload builders for the three types, salt generation, injected keccak, dataset hash.
  - Deps: P11.1, P7.1, P3.4. Req: R-8.1, R-8.3, R-8.4, R-8.5 AC1. Done when: same data with different salts gives different hashes; cross-check against a second Keccak implementation; equal dataset hash from both import modes; hashing works with no wallet and no network.
- [x] P11.3 Status derivation (pure) over events, transactions, verification checks, including restored-fact capping.
  - Deps: P11.2. Req: R-8.7, R-18.4 AC2. Done when: exhaustive table test; "Verified" text gating test; no path renders a transaction hash or result not read from the wallet, RPC or contract.
- [x] P11.4 Provenance UI (protected): create event for an entity, report or dataset without a wallet; payload viewer; status chips; salt warning; save through `ProvenanceRepository` (direct in stage 2, outbox from stage 3); verification bundle export with warning.
  - Deps: P11.3, P8.1, P6.2, P16.10. Req: R-7.4, R-8.1 AC1, R-8.4 AC3, R-8.9 AC1, R-10.3 AC3 and AC4, R-5.3 AC2. Done when: event saved and shown as `local`; bundle contains no Supabase identifiers or names; creating records works with no wallet provider present.
- [x] P11.5 Chain config, public client, read helpers (`getCode`, `getAnchor`), typed errors.
  - Deps: P9.5. Req: R-8.8, R-9.3 AC3. Done when: mocked-client tests for each error; unset address disables anchoring with the right message.
- [x] P11.6 Wallet module: EIP-6963 discovery on user action with `window.ethereum` fallback, provider picker, connect (`eth_requestAccounts` only), chain check, switch or add chain, listeners, disconnect (with optional permission revocation where supported), switch wallet, in-memory state, reset hook for logout and user switch.
  - Deps: P11.5, P15.3. Req: R-9.1, R-9.2, R-9.5 AC4 and AC6. Done when: mocked provider tests for no wallet, several wallets, connect, wrong network, 4902 add flow, account and chain change, disconnect, reload returns to disconnected, state reset on logout; revoke-permissions support recorded; no code path stores an address against an account.
- [x] P11.7 Anchor pipeline with persist-before-sign: precheck, simulate, pre-sign confirmation, write, persist transaction fact (outbox fallback), receipt wait, resume after reload.
  - Deps: P11.3, P11.6, P16.10, P17.6. Req: R-8.6, R-8.9 AC2, AC7, R-9.3, R-9.4. Done when: mocked tests: wallet never asked to sign before the event is saved; rejection 4001; insufficient funds; simulate revert; tx revert; timeout; wallet disconnect; account change; reload resume; Supabase failure after broadcast puts the hash in the outbox and the UI; calldata is exactly selector plus one 32-byte argument.
- [x] P11.8 Anchoring UI and Account wallet panel: wallet chip, picker, connect, network switch explanation, pre-sign dialog, per-event Submit with "needs a connected wallet" text, progress, tx hash, explorer links, error messages, offline disabled state, log-scan recovery action.
  - Deps: P11.7, P11.4, P15.7. Req: R-8.8, R-8.9 AC8, R-9, R-9.5 AC3 and AC5, R-16.4, R-13.8 AC4. Done when: component tests; links have `rel="noopener noreferrer"`; core features unaffected without a wallet.
- [x] P11.9 Wallet independence tests: complete registration, login, import, simulation, report, event creation, backup and restore, bundle verification with no wallet provider; connecting a wallet sends no transaction (assert no `eth_sendTransaction`); exactly one transaction request after one Submit click; logout resets the wallet.
  - Deps: P11.8, P12.3. Req: R-9.4 AC7, R-9.5 AC1 to AC3 and AC6 and AC7, R-9.1 AC1 and AC7. Done when: Playwright and unit suites pass.
- [ ] P11.10 Live end-to-end anchor from the UI on Base Sepolia (manual with MetaMask), recorded.
  - Deps: P11.9, P10.4, P16.5. Req: R-9.4. Done when: manual checklist with real transaction hash and explorer link.

## P12. Event integrity verification (M12)

- [x] P12.1 `verifyEvent` (recompute, chain/contract check, `getAnchor`, compare) returning a discriminated result.
  - Deps: P11.2, P11.5. Req: R-10.1 AC1 to AC5. Done when: mocked tests for match, tamper mismatch, not found, wrong chain, wrong contract, RPC error.
- [x] P12.2 Verification UI for own events with meaning text (including "does not prove the event happened"); writes `verification_checks`; "Verified" gating.
  - Deps: P12.1, P11.4. Req: R-8.7 AC2 to AC4 and AC7, R-10.1 AC7, R-10.2. Done when: static check for "Verified"; offline shows disabled reason.
- [x] P12.3 Standalone verifier at `/app/verify` (protected): import a verification bundle and verify with no Supabase data request. The module has no cloud repository import.
  - Deps: P12.1, P15.4. Req: R-10.1 AC6, R-10.3 AC1, AC2 and AC5, R-13.2. Done when: tampered bundle gives mismatch; wrong chain rejected; unauthenticated visit redirects to login; Playwright run with the Supabase data endpoints blocked while logged in verifies a bundle and records zero data requests; a bundle from another account verifies.
- [ ] P12.4 Live verification against the deployed contract: own event, after reload, imported bundle on a fresh browser profile using a different account.
  - Deps: P12.3, P11.10. Done when: real hashes and results recorded.
- [x] P12.5 Dashboard and inspector provenance integration (summary and per-entity records).
  - Deps: P12.2, P5.9, P6.1. Req: R-5.1 AC6, R-12.1 AC2 and AC4.

## P13. Testing, error handling, security review (M12)

- [x] P13.1 Global error boundary and error taxonomy audit; no raw stack traces; logs exclude tokens, passwords, salts, payloads, emails.
  - Deps: P11.8, P17.8. Req: R-9.3 AC5, R-2.4 AC2, R-19.2 AC3.
- [x] P13.2 Playwright E2E suite: register or login, sample flow with request recording; import with errors; keyboard path; offline flows; two-profile sync check; fresh-profile restore; anonymous route denial.
  - Deps: P8.2, P7.7, P17.18, P18.4, P15.9. Req: R-1.1, R-1.5, R-16.3, R-13.2.
- [x] P13.3 CSV, backup and bundle hostile-input tests: prototype keys, HTML, huge cells and files, bidi characters, content-type spoofing, formula export, oversized and malformed backups and bundles.
  - Deps: P3.6, P18.3, P12.3. Req: R-19.3, R-2.8.
- [x] P13.4 Security review: RLS and grants matrix against the migrations, Storage policies, auth lifecycle against design 3.5, cache isolation, CSP, secret scan, `npm audit`, wallet flow against design 12.3, client-gating limits and the accepted public-asset position (12.6, 12.8), SMTP credential handling (no credential in repo, CI, deployment, logs or docs), account-removal and deletion wording, contract notes. Findings in `docs/security-review.md`.
  - Deps: P16.5, P12.5, P17.19. Req: R-19.1, R-19.2, R-13.5, R-19.7, R-19.8.
- [ ] P13.7 Private data protection verification against the deployed configuration (owner-run, on the single project): with the deployed URL and publishable key, requests without a session are denied for every table and bucket; a second namespaced test account cannot read, change or delete the first account's rows or objects; private buckets refuse unauthenticated downloads; the standalone verifier and public pages expose no application data; results recorded in `docs/security-review.md`.
  - Deps: P16.5, P14.3. Req: R-19.1 AC7, R-13.2 AC4 and AC7, R-13.4, R-15.1, R-15.2. Done when: all checks pass and the output is attached to the PR; any failure blocks release.
- [x] P13.5 Requirement traceability check: each AC maps to a test or a recorded manual check; gaps listed.
  - Deps: P13.2, P13.4, P13.7.
- [ ] P13.6 **[GATE]** Review results with you; list unresolved items.
  - Status: review summary prepared in `docs/review-gate-p13.md`; waiting for the owner's review and decisions D-1 to D-10.

## P14. Interface refinement and deployment (M12)

- [x] P14.1 Visual polish, responsive layout to 768 px, empty and loading states, copy review for wording rules, sync, offline, capacity and wallet wording.
  - Deps: P13.1. Req: R-1.4, R-16.4 AC2, R-14.5 AC3.
- [x] P14.2 Privacy and data notice content, written from `design.md` 12.7: what is stored in Supabase; what is stored locally (session, per-user IndexedDB cache with salts, outbox, service worker files); exactly what is written to Base Sepolia and the implications of public, permanent, linkable chain data; the security model without overclaiming (HTTPS, authentication, RLS, private Storage; no end-to-end encryption; administrators and hosts can access stored data; the browser cache is not end-to-end encrypted); verification and recovery email sent through the administrator's Gmail account; provider logs; logout cache behaviour; deletion of application data versus administrator-handled account removal. Every statement is checked against the design and unsupported ones are removed.
  - Deps: P16.14, P15.7. Req: R-19.5, R-19.8 AC4, R-16.5 AC3. Done when: a table maps each notice statement to its design source; a review confirms no sentence claims end-to-end encryption or that administrators cannot read data; the page is static, linked from registration and Account, and shows no application data.
- [ ] P14.3 Vercel configuration: static build, SPA rewrite of non-asset paths to `index.html`, security headers and CSP (including the Supabase project host and RPC host), environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`), Supabase Site URL and redirect allow-list for the default Vercel domain (no custom domain is purchased). Only the build output directory is deployed, no source maps, no `docs/`, `supabase/` or secrets. No database credential is stored in Vercel or CI.
  - Deps: P13.4. **[USER]** Vercel account and repo connection. Req: R-19.2 AC1, R-13.3 AC8, R-13.5 AC1, R-13.9 AC1, R-19.7 AC1 and AC4, R-14.6 AC5.
  - Status: `vercel.json`, headers, CSP and `docs/vercel.md` are done and tested locally. Still open: narrowing `connect-src` from `*.supabase.co` to the project host, the Supabase Site URL and redirect allow-list, and connecting the Vercel account (owner).
- [ ] P14.4 Preview deployment test: register or login, sync, offline reload, recovery link return path, anchor and verify on the deployed URL with CSP active.
  - Deps: P14.3, P11.10, P15.9, P15.13, P15.14.
- [x] P14.5 Documentation: README (real vs synthetic, platform limits and administrator runbook, backup, restore, how to delete data, no recovery for a lost email, what a paused free project means and how the owner restores one without a promised window, Gmail and Supabase email limits without throughput promises, that the cache is not a replacement for the cloud), `docs/auth-configuration.md` final, link to `docs/migrations.md`, `docs/smtp-operations.md` and `docs/support-and-account-removal.md`, user guide, limitations, deployment record.
  - Deps: P14.4. Req: R-19.4 AC4, R-13.7 AC7, R-13.9 AC2, R-14.7 AC1 and AC9, R-14.8 AC3 and AC7, R-13.10 AC6.
- [ ] P14.7 Support and account-removal guidance `docs/support-and-account-removal.md` and the matching text in the app: the difference between deleting application data and removing the authentication account; the administrator procedure from `design.md` 12.9; what remains afterwards (on-chain anchors, backups and bundles the user holds, browser caches); how to reach the administrator. **[USER]** supplies the support contact text (OT-5), which is shown as public configuration and is never invented. The procedure is exercised once on a throwaway account by the owner, and the document is corrected to match what actually happens, including the Storage clean-up step.
  - Deps: P16.14, P15.8. Req: R-19.8, R-19.5 AC7. Done when: document exists with placeholders; owner confirms the dry run on a throwaway account; wording tests from P16.14 pass; no secret key appears anywhere in the repository.
  - Status: guide and in-app text done; the administrator contact is a placeholder (`ADMIN_CONTACT` in `src/services/support/adminContact.ts`) until the owner supplies it.
- [ ] P14.8 Deployed public-asset verification: run `scripts/scan-dist` logic against the deployed site (index, linked scripts, styles, service worker, sample files): no secret patterns, no SMTP credentials, only allowlisted public values, no source maps, no testing code, no excluded directories. Record the result.
  - Deps: P14.3, P1.7. Req: R-19.7 AC1 to AC5. Done when: result recorded in `docs/security-review.md`; any hit blocks release and the secret involved is rotated by its owner.
- [ ] P14.6 **[GATE]** Final acceptance review against `requirements.md`.
  - Deps: P14.5, P14.7, P14.8, P13.5.

## Recommended order (milestones)

| Milestone | Tasks | Notes |
|---|---|---|
| M1 Foundation | P1.1 to P1.6 | |
| M2 Authentication and protected shell | P15.1 to P15.7 and P15.10 against the auth test double; P1.7 alongside; P15.8 and P15.9 when you create the single project; P15.11 to P15.15 (Gmail account, SMTP, email tests, runbook) whenever you are ready | Email setup never blocks M3 to M6. Until P15.12 is done only team-member addresses can register. |
| M3 CSV import | P2, P3 | Needs the protected shell (P15.4). Pure parts (P2, P3.1 to P3.4) can start right after P1. |
| M4 Graph and exploration | P4, P5 | Pure parts need nothing else. |
| M5 Inspection | P6 | |
| M6 Simulation and reports | P7, P8 | |
| M7 Supabase persistence | P16.1 to P16.4 and P16.16 (files and documents) anytime after P15.1; P16.5 (owner review and application of migrations) after P15.8 | **Gate P16.15** closes sync stage 2. |
| M8 Local cache and offline | P17.1 to P17.4 (stage 1) may start right after P15.6 | Stage 1 gate P17.4 precedes stage 3. |
| M9 Synchronization | P17.5 to P17.19 (stages 3 to 7) | Each stage gated. |
| M10 Backup and restore | P18 | After P17.3. P18.4 needs P12.1. |
| M11 Wallet and anchoring | P9, P10, P11 | P9 can run in parallel with M3 to M6 (it needs only P1). P11.1 to P11.3 after P2. P11.4 after P16.10. P11.7 after P17.6. Live tests after P10.4. |
| M12 Verification, hardening, deployment | P12, P13 (including P13.7), P14 (including P14.7 and P14.8) | Privacy and support documentation, public-asset verification and private-data verification are release checks. |

Core graph and simulation work (M3 to M6) never waits for infrastructure that needs your action, or for email setup, migration administration, or privacy and support documentation. Everything that touches a real Supabase project, Gmail or SMTP, or Base Sepolia waits for your explicit go-ahead and your own action ([USER] and [AUTH] tasks).

## Requirement traceability (summary)

| Requirement | Tasks |
|---|---|
| R-1.1 | P1.1, P7.5, P17.3, P17.18 |
| R-1.2 | P1.4, P3.7, P17.1, P17.18 |
| R-1.3 | P2.3, P16.12 |
| R-1.4 | P7.4, P14.1 |
| R-1.5 | P1.2, P5.7, P13.2, P15.5, P17.8 |
| R-1.6 | P1.1, P1.6, P14.1 |
| R-2.1 to R-2.8 | P3.1 to P3.6, P16.7, P16.11, P17.3 |
| R-3.1 to R-3.4 | P1.3, P2.1, P2.2, P4.1 to P4.3, P7.5, P16.6 |
| R-4.1 to R-4.11 | P5.1 to P5.8, P7.6, P7.7, P16.9, P17.14 |
| R-5.1 to R-5.3 | P6.1, P6.2, P7.6, P11.4, P12.5 |
| R-6.1 to R-6.9 | P7.1 to P7.7, P4.3, P16.9 |
| R-7.1 to R-7.5 | P8.1 to P8.3, P11.4 (R-7.4), P16.9 (R-7.5) |
| R-8.1 to R-8.9 | P11.1 to P11.8, P12.2, P16.8, P16.10, P18.4 |
| R-9.1 to R-9.4 | P11.6 to P11.10 |
| R-9.5 | P11.6, P11.8, P11.9, P15.5 |
| R-10.1 to R-10.3 | P11.4, P12.1 to P12.4 |
| R-11.1 | P9.2 to P9.5 |
| R-11.2 | P10.2 to P10.5, P10.7 |
| R-11.3 | P10.6 |
| R-12.1 | P5.9, P12.5 |
| R-13.1 | P15.3, P15.5, P15.9, P15.10, P15.13 |
| R-13.2 | P15.4, P16.4, P12.3, P13.2 |
| R-13.3 | P15.3, P15.6, P17.2, P17.11, P17.16 |
| R-13.4 | P16.4, P16.5 |
| R-13.5 | P1.3, P1.7, P15.2, P15.11, P15.12, P16.4 |
| R-13.6 | P15.3, P15.6, P15.9 |
| R-13.7 | P15.3, P15.7, P15.9, P15.10, P15.14, P14.5 |
| R-13.8 | P15.7, P11.8, P16.14 |
| R-13.9 | P15.8, P15.9, P15.12, P14.3, P14.5 |
| R-13.10 | P15.10, P15.11, P15.12, P15.13, P15.14, P15.15, P14.5 |
| R-14.1 to R-14.4 | P16.1, P16.2, P16.5, P16.7, P16.8 |
| R-14.5 | P3.3, P16.1, P16.2, P16.6, P16.13, P14.1 |
| R-14.6 | P16.1 to P16.5, P16.16, P1.3, P14.3 |
| R-14.7 | P16.13, P17.11, P14.5 |
| R-14.8 | P15.6, P16.4, P16.5, P16.16, P17.2, P17.11, P17.12, P14.5 |
| R-15.1 to R-15.4 | P16.3, P16.11, P18.5 |
| R-15.5 | P16.11 |
| R-16.1 | P1.6, P15.4 |
| R-16.2 | P17.1, P17.2, P15.4 |
| R-16.3 | P17.3, P17.7, P17.9, P17.18 |
| R-16.4 | P17.9, P11.8, P14.1 |
| R-16.5 | P17.2, P14.2 |
| R-16.6 | P17.2 |
| R-16.7 | P17.1, P17.2, P17.18 |
| R-17.1 | P17.5, P17.6, P16.7 |
| R-17.2 | P17.8, P17.16 |
| R-17.3 | P17.8 |
| R-17.4 | P16.9, P17.13, P17.14, P17.15 |
| R-17.5 | P17.11, P17.12, P17.18 (AC5 also P17.12 paused-project case) |
| R-17.6 | P17.7 |
| R-17.7 | P17.16, P17.17 |
| R-17.8 | P16.15, P17.4, P17.10, P17.12, P17.15, P17.17, P17.19 |
| R-18.1 to R-18.5 | P18.1 to P18.5 |
| R-19.1 | P16.4, P16.5, P13.4, P13.7, P15.4 |
| R-19.2 | P14.3, P13.1, P13.4 |
| R-19.3 | P13.3, P16.6, P18.1, P3.3 |
| R-19.4 | P1.5, P14.5 |
| R-19.5 | P14.2, P14.7 |
| R-19.6 | P16.14 |
| R-19.7 | P1.7, P14.3, P14.8, P13.4 |
| R-19.8 | P16.14, P14.7, P14.2, P13.4 |

## First checkpoint after approval
After you approve Revision 4, I propose to start with P1.1 to P1.7, then P15.2 to P15.7 and P15.10 against the auth test double, then P2 and P3.1 to P3.4. P9.1 can run alongside. File-only database and documentation work (P16.1 to P16.4, P16.16) can proceed immediately because the single-project decision is made. Gmail and SMTP setup (P15.11 to P15.15), creating the project (P15.8), applying migrations (P16.5), and anything touching Base Sepolia wait for your own action and your explicit authorization. None of them blocks the core CSV, graph and simulation work.
