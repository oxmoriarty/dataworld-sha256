# Data World: Implementation Plan (Revision 3)

Status: DRAFT for review. No task has been started. Nothing in this file has been executed.

Phases P1 to P18 keep their identifiers. Phase numbers are not the order of work. The order follows twelve milestones (last section) that put the core graph and simulation experience ahead of peripheral infrastructure.

Conventions
- Each task is one reviewable PR. `Deps:` lists prerequisite tasks. `Req:` lists requirement IDs. `Done when:` lists testable checks.
- A passing build is not evidence that a task is done. Each task names the tests or checks that must pass.
- **[USER]** needs an action or decision from you. **[AUTH]** needs your explicit authorization before I touch a real Supabase project or network. **[GATE]** is a review point where I stop and wait.
- Tasks that need a real Supabase project are split into "write" (files only) and "run" (needs the project). If the project does not exist yet, a "write" task is complete when the files and tests exist, and its PR states that the tests were not run.
- Until the real Supabase project exists, UI and pure-code work uses the auth and Supabase test doubles in `src/testing/`. They are never reachable from the production entry point (P1.3, R-13.5 AC4).
- Until P10.4 and P10.5 are complete, no README or UI text claims live blockchain anchoring (R-11.2 AC6).
- There is no task that adds a per-user quota, a cloud function, a scheduled job, Realtime, or a third-party auth provider.

## P1. Project foundation and architecture (M1)

- [ ] P1.1 Scaffold Vite + React + TypeScript with the selected versions; verify TypeScript 6.0.3 with a clean install, `typecheck`, `build`, `lint` and `test` on a trivial test. Fall back to 5.9.3 only if a concrete failure is recorded. Update `design.md` section 1.1 with the result.
  - Deps: none. Req: stack, R-1.6. Done when: all five scripts pass on a clean clone; versions pinned in the lockfile; Node 22 recorded in `.nvmrc`/`engines`.
- [ ] P1.2 Tailwind 4, Lucide, theme tokens (blue, white, dark neutral); in-house History-API router with path routes, public and protected route trees, lazy loading, redirects (see `design.md` 3.6); header with world switcher, sync indicator and wallet chip placeholders; view stubs. Decide whether to keep the in-house router or adopt `react-router` and record why.
  - Deps: P1.1. Req: R-1.5. Done when: component tests render every route stub; router tests for matching, redirects and lazy loading; keyboard focus order; axe clean on the shell.
- [ ] P1.3 Lint/format; dependency-boundary tests (core must not import react, @xyflow/react, viem, @supabase/*, idb, papaparse, DOM or network globals; `app/public` must not import `app/protected`; the standalone verifier must not import cloud repositories; `src/testing/**` must not be reachable from the production entry point); `.gitignore` for `.env*`; secret-scan script (patterns: `sb_secret_`, service-role JWT shape, private-key and mnemonic shapes, `VITE_` variables holding secrets).
  - Deps: P1.1. Req: R-3.1 AC1, R-13.5 AC2 and AC4, R-9.1 AC7. Done when: deliberate violations on a scratch branch make each check fail (recorded in the PR).
- [ ] P1.4 Application state approach (context stores), `Result` and typed error conventions, and the repository interfaces (`WorldRepository`, `ScenarioRepository`, `ProvenanceRepository`) with an in-memory implementation and a shared contract test suite.
  - Deps: P1.1. Req: R-1.2. Done when: the contract tests pass against the in-memory implementation (reused later by local and cloud implementations).
- [ ] P1.5 CI workflow: typecheck, lint, unit tests, boundary tests, secret scan, `npm audit` report. README skeleton stating blockchain is "not yet live" and listing the platform limits as platform limits, not quotas.
  - Deps: P1.3. Req: R-19.4. Done when: CI green.
- [ ] P1.6 Spike: offline app shell with vite-plugin-pwa 2.0.0 on Vite 8. Precache only the public shell. Runtime cache-first for same-origin static assets of lazy protected bundles and sample files after an authenticated load. No caching of Supabase, RPC, or auth traffic. Update prompt that never forces reload. Fall back to a hand-written service worker if incompatible.
  - Deps: P1.2. Req: R-16.1. Done when: Playwright test loads the built app, goes offline, reloads, and sees the public shell; a test asserts the precache list contains no protected chunk or sample file and no route caches external hosts; decision recorded.

## P15. Authentication and protected shell (M2)

- [ ] P15.1 **[GATE] [USER]** Decide Q1 (email delivery), Q2 (account deletion), Q3 (environments, who applies migrations, project pausing), Q4 (plaintext at rest), Q5 (static delivery of code and sample).
  - Deps: none. Done when: answers recorded in `requirements.md` section 20 as decisions.
- [ ] P15.2 Supabase client module, config validation (project URL and publishable key only), and key guard that fails the build if a secret key appears.
  - Deps: P1.3. Req: R-13.5 AC1 and AC2. Done when: unit tests; secret-scan test with planted secrets.
- [ ] P15.3 `AuthService` interface, Supabase implementation, test double, and `SessionStore` state machine (`initializing`, `unauthenticated`, `authenticated`, `authenticated-offline`, `expired`, `recovery`). Spike tests against the installed supabase-js types and a mocked network settle the [VERIFY] items: signup OTP type, resend, recovery event and whether recovery accepts a code, offline `getSession()` behaviour, flow type and redirect behaviour with path routing. Record results in `design.md` 1.3.
  - Deps: P15.2, P1.2. Req: R-13.1, R-13.3, R-13.6, R-13.7. Done when: state-machine tests for every transition; spike results recorded; no live project needed.
- [ ] P15.4 Route guard and public/protected split: `AuthGate`, lazy protected bundle, `next` return-path sanitising (same-origin `/app/` paths only), redirects for signed-in visitors on public pages. Anonymous-denial tests.
  - Deps: P15.3, P1.2. Req: R-13.2, R-16.2 AC1, R-19.1 AC6. Done when: Playwright visits every protected route without a session and asserts redirect and no application UI; the build output shows public entry chunks do not import protected chunks; a test asserts no IndexedDB database is created or opened before a session; `next=https://evil.example` and `next=//evil` are rejected.
- [ ] P15.5 Registration and email verification UI: full name, email, password, confirmation, field validation, uniform "check your email" outcome, verification screen with code entry, resend with 60 s cooldown, error mapping. Wallet is never mentioned or requested.
  - Deps: P15.3, P15.4. Req: R-13.1, R-9.5 AC1, R-1.5 AC4. Done when: component tests with the auth double for success, wrong, expired and reused code, rate limit, existing email, name and password validation; axe clean.
- [ ] P15.6 Login and logout UI: email and password login with generic error, unverified path, `signOut` with explicit `local` scope, "sign out of all devices", expired-session lock screen, offline-with-session banner, cross-tab session propagation (BroadcastChannel). Cache purge and sealing arrive in P17.2.
  - Deps: P15.5. Req: R-13.3, R-13.6. Done when: component tests for each session state and error; two-tab test shows logout reaching the second tab; test asserts the default `signOut` scope is never used.
- [ ] P15.7 Password recovery and Account page: forgot-password request with uniform message, reset screen that acts only in `recovery` state, new password form, `signOut` of other sessions after reset, expired-link handling. Account page with name edit, change password, sign out controls, placeholder Wallet and Data and Storage panels, public privacy page skeleton.
  - Deps: P15.6. Req: R-13.7, R-13.8. Done when: component tests with the auth double for every recovery outcome; reset form not shown without recovery state; Account page never renders passwords or tokens.
- [ ] P15.8 **[USER] [AUTH]** Create the Supabase test project (and a production project if Q3 says so). Configure Auth per `docs/auth-configuration.md` (email provider on, confirm email on, templates with `{{ .Token }}`, minimum password length, Site URL and redirect allow-list, SMTP per Q1). Provide the project URL and publishable key. Secrets go only in your own environment.
  - Deps: P15.1, P15.7. Req: R-13.9, R-13.5 AC3.
- [ ] P15.9 Live auth verification on the test project: register, verify by code, login, logout, wrong password, unverified login refused, duplicate registration outcome, password length limits, recovery (link and code if supported), sign out others, session refresh. Record results and update the [VERIFY] list.
  - Deps: P15.8. Req: R-13.1, R-13.6, R-13.7, R-13.9. Done when: checklist completed with results in `docs/auth-configuration.md`; any difference from the design is fed back into the spec before proceeding.

## P2. Core data model and sample dataset (M3)

- [ ] P2.1 Core model types and JSON serialization (sorted entries, null-prototype maps).
  - Deps: P1.3. Req: R-3.1, R-3.2, R-2.5 AC2. Done when: round-trip property test; prototype-pollution test.
- [ ] P2.2 Graph builder and `GraphIndex` with integrity checks.
  - Deps: P2.1. Req: R-3.2. Done when: tests for duplicate keys, dangling relationships, self-loops, determinism.
- [ ] P2.3 Author sample dataset CSVs, README stating synthetic, type-pair table.
  - Deps: P2.1. Req: R-1.3, R-2.7. Done when: dataset tests (counts, no orphans, unique keys, allowed type pairs, brand denylist, designed conditions).
- [ ] P2.4 **[GATE]** Review sample dataset content with you.
  - Deps: P2.3.

## P3. CSV import, mapping, validation (M3)

- [ ] P3.1 Normalization (trim, NFC, whitespace, type slugs, control/bidi stripping, deterministic relationship keys, key and attribute size safeguards).
  - Deps: P2.1. Req: R-2.5. Done when: unit tests incl. NFC/NFD and bidi characters, key length and attribute size rules.
- [ ] P3.2 Validation engine with issue model for both modes.
  - Deps: P3.1, P2.2. Req: R-2.4. Done when: fixtures per issue code; row numbers asserted; skip-invalid counts asserted.
- [ ] P3.3 File guards (size, row count, content-based text check, binary rejection) and Papa Parse worker adapter (BOM, delimiter, header toggle). Messages state the technical reason, never "quota".
  - Deps: P1.1. Req: R-2.2, R-14.5 AC3, R-19.3 AC4. Done when: tests for quoted fields, CRLF, BOM, limits, binary file with a `.csv` name; 50,000-row parse keeps the main thread responsive (recorded).
- [ ] P3.4 `buildWorld` for Mode A and Mode B with equivalence.
  - Deps: P3.2, P2.2. Req: R-2.1, R-8.5 AC1. Done when: same World (and same dataset hash input) from both modes on the sample.
- [ ] P3.5 Import UI inside the protected shell: mode choice, file pickers, column mapping with suggestions, preview, issue table, confirm/cancel. Commit goes through `WorldRepository` (in-memory first, then the user's database in P17.3, then Supabase in P16.7). "Keep original CSV" option is shown (default off) and wired in P16.11.
  - Deps: P3.3, P3.4, P1.4, P15.4. Req: R-2.3, R-2.6 AC1 to AC3 and AC5. Done when: component tests for required-field blocking, duplicate mapping blocked, preview counts, cancel persists nothing; malformed file shows an error panel; not reachable without a session.
- [ ] P3.6 "Load sample" through the real importer path (protected, after login); CSV export with formula-injection guard.
  - Deps: P3.5, P2.3. Req: R-2.7 AC6 and AC7, R-2.8. Done when: one-click sample load after login; sample files are not in the public entry chunks; export then re-import equals original; `=`, `+`, `-`, `@` test.
- [ ] P3.7 World switcher shell: sample plus in-session worlds (cloud and local draft sources plug in later); location badge.
  - Deps: P3.5. Req: R-1.2 AC5. Done when: switching worlds updates Explorer and Dashboard.

## P4. Graph processing and algorithms (M4)

- [ ] P4.1 Iterative BFS (multi-source, parent pointers), shortest path, deterministic ordering.
  - Deps: P2.2. Req: R-3.3, R-6.2, R-6.3. Done when: hand-computed fixtures; fast-check oracle against naive DFS.
- [ ] P4.2 Weak components, cycle detection, topological layering, degree stats.
  - Deps: P2.2. Req: R-3.3. Done when: unit tests, cyclic termination test.
- [ ] P4.3 Benchmark fixtures at 500, 2,000 and 5,000 nodes and performance tests.
  - Deps: P4.1, P4.2. Req: R-3.3 AC3, R-6.8, R-4.10. Done when: timings recorded; thresholds enforced with margins.

## P5. Interactive World Explorer (M4)

- [ ] P5.1 Flow adapter and dagre layout wrapper (verify dagre package and version here).
  - Deps: P4.2, P1.2. Req: R-4.1, R-4.2. Done when: pure-function tests for counts, determinism, DAG ordering, cycle tolerance, override application.
- [ ] P5.2 Canvas: custom nodes/edges, arrowheads, zoom/pan/fit/minimap, type colours/icons, legend.
  - Deps: P5.1. Req: R-4.1, R-4.3, R-4.7. Done when: screenshots at 3 sizes; palette contrast check.
- [ ] P5.3 Selection, highlighting, dimming, Escape to clear.
  - Deps: P5.2. Req: R-4.4. Done when: highlighted set equals neighbour set.
- [ ] P5.4 Search with results list and centre-on-select.
  - Deps: P5.2. Req: R-4.5. Done when: matching tests; 5,000-entity timing.
- [ ] P5.5 Filters by entity and relationship type.
  - Deps: P5.2. Req: R-4.6. Done when: hidden nodes remove touching edges; reset works.
- [ ] P5.6 Node dragging with override tracking (`localMoves`, base overrides), kept through the repository interface; "Reset layout". Persistence arrives with P17.3 (local) and P16.9 (cloud).
  - Deps: P5.2, P1.4. Req: R-4.2 AC4. Done when: overrides applied on top of the computed layout; reset removes them; unit tests for override bookkeeping.
- [ ] P5.7 Keyboard navigation and accessible names; help popover.
  - Deps: P5.3. Req: R-4.9, R-1.5. Done when: Playwright keyboard-only selection; axe clean.
- [ ] P5.8 Scale handling and benchmarks at 500 and 2,000 nodes (visible-only rendering, edge-label threshold, "too large to draw" panel worded as a rendering safeguard).
  - Deps: P5.2, P4.3. Req: R-4.10. Done when: measurements recorded in the PR with method and hardware; panel never blocks saving or export.
- [ ] P5.9 Dashboard (counts, types, scenario status, location and sync status placeholders, provenance and wallet summary placeholders, empty states).
  - Deps: P3.6, P1.2. Req: R-12.1 AC1, AC3 and AC4. Done when: counts equal graph counts.

## P6. Entity Inspector (M5)

- [ ] P6.1 Inspector panel (identity, description, attributes, relationships, connected entities, empty states, long lists).
  - Deps: P5.3. Req: R-5.1 AC1 to AC5. Done when: counts equal degrees; XSS payload renders as text.
- [ ] P6.2 Action hooks ("Disrupt", "Create provenance record") with enabled and disabled logic and messages; provenance section placeholder.
  - Deps: P6.1. Req: R-5.3. Done when: component tests for each condition; the create action never mentions or needs a wallet.

## P7. Scenario Lab (M6)

- [ ] P7.1 `propagate`: affected entities, hops, paths, affected relationships.
  - Deps: P4.1. Req: R-6.2, R-6.3. Done when: fixture expectations; baseline equality after reset; sink test.
- [ ] P7.2 Alternatives: remaining upstream path and substitute candidates.
  - Deps: P7.1. Req: R-6.4. Done when: diamond and chain fixtures; sample dataset expectations; forbidden-wording test.
- [ ] P7.3 Compare data model.
  - Deps: P7.1. Req: R-6.5 AC2. Done when: hand-computed values.
- [ ] P7.4 Assumptions/limitations constants and forbidden-term scan.
  - Deps: P1.3. Req: R-1.4, R-6.7. Done when: scan test; six statements asserted.
- [ ] P7.5 Scenario Lab UI: select entities, flow types, run, result summary, limitations block, reset. Runs on any world the user can open, offline included.
  - Deps: P7.1, P7.2, P7.4, P5.3, P15.4. Req: R-6.1, R-6.6. Done when: component tests; Playwright "disable battery supplier then reset" after login and offline; duplicates ignored.
- [ ] P7.6 Explorer integration: disrupted/affected/retains-path styling and inspector scenario section.
  - Deps: P7.5, P6.1. Req: R-4.8, R-5.2. Done when: styled sets equal result sets; path valid.
- [ ] P7.7 Compare view: toggle plus diff table; side-by-side only if P5.8 allows.
  - Deps: P7.3, P7.6. Req: R-6.5. Done when: Original shows no disruption styling.
- [ ] P7.8 **[GATE]** Review Scenario Lab on the sample, wording check.
  - Deps: P7.7.

## P8. Impact Report (M6)

- [ ] P8.1 `buildReport` and plain-language summary templates.
  - Deps: P7.2, P7.4. Req: R-7.1. Done when: counts equal list lengths; zero-affected report; wording scan.
- [ ] P8.2 Report view with glossary tooltips, links back to Explorer, print styles.
  - Deps: P8.1, P6.1. Req: R-7.1 AC2, R-7.2. Done when: click-through selects the entity.
- [ ] P8.3 Deterministic JSON and Markdown export.
  - Deps: P8.1. Req: R-7.3. Done when: snapshot and byte-identical repeat export.

## P16. Supabase database, storage and cloud persistence (M7, sync stage 2)

Everything here is online write-through. There is no outbox until P17.5. A save made offline is refused with a reason, and the work stays in the user's local draft or UI state.

- [ ] P16.1 Write schema migrations (files only): tables, enumerations and CHECKs, composite FKs, `set null (world_id)` with the documented fallback, indexes, JSONB size checks (bounds chosen below the platform request limit), `upload_state` columns, `world_layouts` with previous-version columns, `app_notices`. No counting constraints.
  - Deps: P15.1. Req: R-14.1, R-14.5 AC2, R-14.6. Done when: SQL reviewed against `design.md` 4.2; documented apply order.
- [ ] P16.2 Write RLS, grants and trigger migrations (files only): RLS enabled, `anon` revoked, per-table grants, policies with `(select auth.uid())`, `bump_revision`, `layout_versioning`, `block_user_id_change`, `world_import_guard`, `anchor_tx_guard`, `file_state_guard`. A lint test fails on any per-user counting trigger, constant or policy.
  - Deps: P16.1. Req: R-14.2, R-14.3, R-14.4, R-14.5 AC1. Done when: matrix in `design.md` 4.3 matches the SQL, reviewed table by table; lint test passes and is shown to fail on a planted counting trigger.
- [ ] P16.3 Write Storage migration (files only): private buckets, limits, MIME types, `storage.objects` policies with path-folder rule and reserve-then-upload. Verify policy and helper syntax against current Supabase Storage documentation.
  - Deps: P16.1. Req: R-15.1, R-15.2. Done when: SQL reviewed against documentation, with sources noted.
- [ ] P16.4 Write the access-control test suite (files only): requests with only the publishable key (denied everywhere), two authenticated users across every table and both buckets, forged `user_id`, immutability, cascade and set-null, layout versioning trigger, no counting triggers, catalog checks, two-user reconciliation tests. Harness reads URL and keys from non-committed environment and refuses to run against a URL not on an allow-list.
  - Deps: P16.2, P16.3. Req: R-19.1, R-13.4, R-13.2 AC4 and AC7, R-13.5 AC3, R-15.5 AC8. Done when: suite compiles; dry-run mode lists every case; marked "not yet run".
- [ ] P16.5 **[AUTH]** Apply migrations to the test project, confirm the Postgres version (and switch to the fallback trigger if `SET NULL (column)` is unsupported), run the suite, record results.
  - Deps: P16.4, P15.8. Req: R-14.6 AC1, R-19.1 AC5. Done when: all cases pass; migrations apply cleanly from an empty project; output attached to the PR.
- [ ] P16.6 Row mappers (`toRows` / `fromRows`) with runtime validation, typed `DataIntegrityError`, cloud repository skeleton, and `classifyCloudError` with the provisional capacity table and unit tests using synthetic error shapes.
  - Deps: P15.2, P1.4. Req: R-3.2 AC4, R-19.3 AC3, R-14.7 AC2. Done when: round-trip property tests incl. hostile strings; repository contract tests pass against a fake client; classifier table tests.
- [ ] P16.7 Cloud world upload (online): create as `uploading`, chunked entity then relationship inserts (500 rows, adaptive halving to 25 on request-too-large), completion with counts and dataset hash, resumable by re-running.
  - Deps: P16.6, P3.4, P16.5. Req: R-14.4, R-17.1 AC3. Done when: integration test uploads a 2,000-node world; interruption then re-run test; count mismatch rejected by the database; request-too-large path tested with a fake.
- [ ] P16.8 Cloud world read: list complete worlds, paged fetch, dataset hash verification on load.
  - Deps: P16.7. Req: R-8.5 AC2, R-14.4 AC3. Done when: world loads equal to the uploaded one; a doctored hash blocks event creation (fake or test project).
- [ ] P16.9 Scenario, result, report and layout repositories with Save UI (online). Layout writes use the compare-and-set merge in `core/layout` (rebase of local moves, 3 attempts) and "Restore previous layout".
  - Deps: P16.6, P7.5, P8.1, P5.6, P16.5. Req: R-6.9, R-7.5, R-4.2 AC4 to AC6, R-17.4 AC2 to AC5. Done when: saved scenario recomputes to its stored result; oversized result stores the scenario only; layout merge unit tests incl. same-node and different-node concurrency; integration test with two clients on the test project.
- [ ] P16.10 Provenance repositories (events, transactions, verification checks) with insert-only semantics and client-side hash check on every load.
  - Deps: P16.6, P11.2. Req: R-8.9 AC1, AC3, AC4, AC6, R-14.3. Done when: integration tests: other user and key-only requests see nothing; update attempts fail; canonical JSON round-trips byte for byte.
- [ ] P16.11 Optional original CSV retention and storage consistency: reserve metadata row, upload, mark uploaded, compensating delete on failure, SHA-256 dedupe, download, delete; "Check stored files" reconciliation (own prefix only, grace period, explicit confirmation); world deletion removes objects first.
  - Deps: P16.7, P16.5. Req: R-15.3, R-15.4, R-15.5. Done when: unit tests with a fake Storage for each classification and the grace period; `assertOwnPath` rejects foreign paths; live two-user test shows user A's check never lists or deletes user B's objects; world delete leaves a reported orphan when removal is forced to fail.
- [ ] P16.12 World switcher with cloud worlds, "Save a copy of the sample to my account", rename, delete world (with provenance retention warning).
  - Deps: P16.8, P3.7, P6.2. Req: R-2.7 AC8, R-8.9 AC6, R-1.3 AC3. Done when: component tests; delete leaves events listed with no world.
- [ ] P16.13 Capacity handling: verify the classifier against real error shapes where obtainable (documentation, recorded responses), capacity message and actions, `app_notices` banner, README runbook with platform limits. No metering and no counters.
  - Deps: P16.7, P16.5. Req: R-14.7, R-14.5 AC3. Done when: tests simulate capacity rejection on upload, event insert and file upload: nothing lost, message correct, no per-user wording; banner shows an `app_notices` row on the test project; unverified signals are listed in the PR.
- [ ] P16.14 Data deletion: delete scenario/report/event/file; "Delete all my data" (Storage first, then rows); account deletion only if Q2 approved. Data and Storage panel in Account.
  - Deps: P16.11, P16.10, P15.7. Req: R-19.6, R-13.8 AC4. Done when: tests on the test project; on-chain notice shown wherever event deletion is offered.
- [ ] P16.15 **[GATE]** Stage 2 acceptance: online persistence works end to end (import, save, reload on another browser profile, scenario, report, layout), no outbox exists, offline saves are refused with reasons, access-control suite passes. Review with you.
  - Deps: P16.9, P16.10, P16.12, P16.13. Req: R-17.8.

## P17. Local persistence, offline behaviour and synchronization (M8 and M9, stages 1 and 3 to 7)

Stages follow R-17.8 and must be accepted in order: stage 1 (P17.1 to P17.4), stage 2 (P16), stage 3 (P17.5 to P17.10), stage 4 (P17.11 to P17.12), stage 5 (P17.13 to P17.15), stage 6 (P17.16 to P17.17), stage 7 (P17.18 to P17.19).

### Stage 1: authenticated local persistence and cache ownership

- [ ] P17.1 IndexedDB layer: `openUserDatabase(userId)` gated by the session store, per-user databases, stores, schema version guard, memory-only fallback, local repositories passing the shared contract tests.
  - Deps: P1.4, P15.3. Req: R-1.2 AC3 and AC4, R-16.2. Done when: fake-indexeddb tests; contract tests pass against the local implementation; opening a database without a matching session throws; a different user's id cannot open another user's database.
- [ ] P17.2 Cache ownership: logout purge by default and "keep" option (sealing), outbox warning dialog, expiry lock, account switching, foreign-database neutral notice, "Clear local data", persistent-storage request and usage display, wallet-state reset hook.
  - Deps: P17.1, P15.6. Req: R-13.3, R-16.5, R-16.6, R-16.7. Done when: tests for purge, keep, sealed-on-expiry, same-user resume, user B never reads user A's data or outbox, no database exists before a session, exporting a backup is offered when the outbox is non-empty.
- [ ] P17.3 Local drafts and import-in-progress in the user's database; import commit saves a local draft; layouts persist locally; compute (explore, simulate, report) works on local drafts offline.
  - Deps: P17.1, P3.5, P5.6. Req: R-2.6 AC4 and AC6, R-16.3, R-1.1. Done when: reload during mapping restores the parsed file; a local draft survives reload; offline Playwright test explores and simulates a draft with no network requests.
- [ ] P17.4 **[GATE]** Stage 1 acceptance: R-16.2, R-16.5, R-16.7 tests all pass; review with you.
  - Deps: P17.2, P17.3. Req: R-17.8.

### Stage 3: outbox and idempotent synchronization (after the stage 2 gate P16.15)

- [ ] P17.5 Outbox store, closed operation registry, ordering and dependency rules, single-tab runner with "Sync now", push handlers for `world.*` operations (create, chunked upload, complete, update meta, delete).
  - Deps: P17.4, P16.15. Req: R-17.1, R-17.8. Done when: replaying each handler twice leaves the same cloud state (fake and test project); an operation with a different `userId` is refused; the registry test lists exactly the closed set.
- [ ] P17.6 Push handlers for the remaining kinds: scenarios, results, reports, layouts (compare-and-set), events, transactions, verification checks, files, backups, deletes.
  - Deps: P17.5. Req: R-17.1 AC1. Done when: replay-twice tests for every kind; layout handler uses the merge from P16.9.
- [ ] P17.7 Pull: cache-through reads, revision comparison, immutable content fetched once, deletion detection, deleted-in-cloud with pending operations, "Last synced" metadata.
  - Deps: P17.6, P16.8. Req: R-17.6, R-16.3 AC3. Done when: tests for changed, unchanged, deleted-in-cloud, deleted-in-cloud with pending ops; a world cached online opens offline; an uncached world gives the stated message.
- [ ] P17.8 Sync status UI (global and per world), diagnostics panel with pending operations and last errors, connectivity detection, triggers (login, online, visibility, debounce, manual).
  - Deps: P17.7. Req: R-17.2 AC1 and AC3, R-17.3, R-1.5. Done when: each state rendered with icon and text; `synced` only after a completed pull with an empty outbox; axe clean.
- [ ] P17.9 Offline UX: disabled-with-reason states for every connectivity-only operation (R-16.4), pending-sync labels, no copy claiming offline cloud or chain operations.
  - Deps: P17.8, P15.6. Req: R-16.3 AC2, R-16.4. Done when: component test lists each operation and its message.
- [ ] P17.10 **[GATE]** Stage 3 acceptance: edits made offline appear on a second browser profile after reconnect; replay safety shown; no retry or conflict logic beyond "keep in outbox and show state". Review with you.
  - Deps: P17.9. Req: R-17.8.

### Stage 4: retry and failure handling

- [ ] P17.11 Failure handling: classifier wired into the runner, exponential backoff with jitter, auth pause and resume for the same user, `capacity` block with message and actions, adaptive chunk size, `failed` and `quarantined` states with retry, discard (confirmed) and export, abandoned-upload rules.
  - Deps: P17.10, P16.13. Req: R-17.5, R-14.7. Done when: unit tests per class; blocked operations stay in the outbox; a blocked world is never deleted for staleness; a world with no local copy and no operations and older than 24 hours is removed.
- [ ] P17.12 Stage 4 fault-injection tests: network drop mid-chunk, session expiry mid-sync, permission denial, capacity rejection, duplicate delivery, tab close mid-upload, request too large, corrupt outbox record.
  - Deps: P17.11. Req: R-17.5 AC7. Done when: all pass with the fake; the live subset passes on the test project.

### Stage 5: conflict detection and resolution

- [ ] P17.13 Revision compare-and-set for world metadata and scenarios, conflict dialogs ("Keep mine", "Use cloud version", "Keep both" for scenarios).
  - Deps: P17.12. Req: R-17.4 AC1, AC6. Done when: two-simulated-device tests; no code path compares a client clock.
- [ ] P17.14 Layout conflicts in the sync path: stale-client rebase, three-attempt limit with "layout changed elsewhere", previous-layout restore wiring.
  - Deps: P17.12, P16.9. Req: R-4.2 AC5 and AC6, R-17.4 AC2 to AC5. Done when: tests for different-node edits (both preserved), same-node edits (later accepted wins, earlier recoverable once), restore previous, stale client after offline period.
- [ ] P17.15 Stage 5 acceptance suite: every conflict class with two simulated devices, plus the pull-time handling of immutable-content mismatch as a `DataIntegrityError`.
  - Deps: P17.13, P17.14. Req: R-17.4 AC7, AC8.

### Stage 6: multi-tab coordination and recovery

- [ ] P17.16 Web Locks leader election per user, BroadcastChannel notifications (writes, sync done, session changes), requeue of `in_progress` operations when a new leader starts, cross-tab logout closing databases.
  - Deps: P17.15. Req: R-17.2 AC2, R-17.7, R-13.3 AC7. Done when: unit tests with a fake Web Locks and BroadcastChannel; logout in one tab closes the others.
- [ ] P17.17 Stage 6 tests: two tabs on one fake database run exactly one sync; killing the leader hands over without duplicates; a tab enqueuing while another syncs is safe.
  - Deps: P17.16. Req: R-17.7 AC6.

### Stage 7: comprehensive integration testing

- [ ] P17.18 Integration suite on the test project: offline and sync end to end (sync, offline explore, simulate, create scenario and event record, reconnect, sync, verify on a second profile); account switching with queued operations (A queues, logs out with keep, B logs in, A returns); capacity and too-large scenarios; two-device conflicts; session expiry with pending operations.
  - Deps: P17.17, P15.9. Req: R-16.3 AC1, R-16.7 AC5, R-1.2 AC2, R-17.5 AC7, R-1.1. Done when: Playwright and script runs recorded in the PR.
- [ ] P17.19 **[GATE]** Stage 7 acceptance and review with you.
  - Deps: P17.18. Req: R-17.8.

## P18. World backup and restore (M10)

- [ ] P18.1 Backup format, builder, validator, checksum (pure `core/backup`), size safeguards and prototype-safe parsing.
  - Deps: P2.1, P11.2. Req: R-18.1 AC1, R-18.2 AC1, R-19.3 AC1. Done when: round-trip tests; checksum corruption detected; hostile file tests.
- [ ] P18.2 Export UI: from cloud, cache or local drafts, offline capable, pending records marked, size shown, salt warning, "Export all my provenance records".
  - Deps: P18.1, P17.3. Req: R-18.1 AC2 to AC4, R-18.2 AC3 and AC4. Done when: component tests; offline export works from cache.
- [ ] P18.3 Restore flow (protected): validation, preview, integrity checks, dataset hash recomputation, new ids, restored-fact flags, save as local draft that syncs like an import.
  - Deps: P18.1, P17.3. Req: R-18.3. Done when: fresh-profile restore test after login; restore never overwrites an existing world; hash mismatch warning test; restore without a session is impossible.
- [ ] P18.4 Provenance guarantees: bundle extraction from a backup verifies against a mocked chain with no other state; restored statuses capped; restore never claims on-chain state; verification after restore performs a contract read.
  - Deps: P18.3, P12.1. Req: R-18.2 AC2, R-18.4. Done when: tests assert the status cap, historical labelling, and the notice text.
- [ ] P18.5 Optional cloud backup in `backups`: reserve, upload, mark uploaded, list, download, delete. No count limit.
  - Deps: P18.2, P16.3, P16.11. Req: R-18.5, R-15.2 AC2. Done when: integration tests on the test project incl. cross-user denial; a backup over the platform maximum is refused for cloud save with a reason and still downloadable.

## P9. Solidity provenance contract (M11, parallel stream)

- [ ] P9.1 Verify against official docs and a throwaway local check: Hardhat 3.23 with `hardhat-toolbox-viem` 5.0.7 workflow (compile, test runner choice, Ignition, keystore, verify plugin), a supported Solidity version, and Base Sepolia parameters (chain id, public RPC, explorer, faucet pointers) from Base documentation. Record sources and versions in `design.md` section 10.2.
  - Deps: P1.1. Req: R-11.1 AC3, R-11.3 AC2. Done when: documented list of verified facts and any deviations; no secrets involved.
- [ ] P9.2 Contracts workspace and `ProvenanceRegistry`.
  - Deps: P9.1. Req: R-11.1.
- [ ] P9.3 Contract tests: success and event args, duplicate revert, cross-sender independence, front-run scenario, zero hash, ETH rejection, timestamp, unknown `getAnchor`, gas report, OP-type simulated network.
  - Deps: P9.2. Req: R-11.1 AC1, AC2, AC5, AC6. Done when: all pass locally.
- [ ] P9.4 Static analysis (Slither or equivalent) and review notes.
  - Deps: P9.2. Req: R-11.1 AC4. Done when: report committed; no unresolved high/medium.
- [ ] P9.5 Typed ABI export.
  - Deps: P9.3. Done when: `encodeFunctionData` test asserts calldata is 4 + 32 bytes.

## P10. Base Sepolia deployment, user-controlled (M11)

- [ ] P10.1 **[USER]** Choose deployment method (Hardhat keystore or Ledger or another wallet-based route) and obtain Base Sepolia test ETH. No secrets are shared with me.
  - Deps: P9.5.
- [ ] P10.2 Ignition module, `hardhat.config` network entry using `configVariable`, step-by-step deployment instructions, and a read-only deployment verification script (checks tx, receipt, chain id, code at address, runtime bytecode match).
  - Deps: P10.1. Req: R-11.2 AC1, AC2. Done when: dry run on a local simulated network passes; verification script tested against a local deployment; scan shows no secrets.
- [ ] P10.3 **[USER]** Run the deployment on Base Sepolia and give me the contract address and transaction hash.
  - Deps: P10.2.
- [ ] P10.4 Run the verification script against Base Sepolia, then write `deployments/base-sepolia.json` from its output.
  - Deps: P10.3. Req: R-11.2 AC3, AC4. Done when: all checks pass; file contains only script-produced values; explorer links included in the PR.
- [ ] P10.5 Smoke test: anchor a test hash and read it back (user via the app or a user-run script), including a duplicate attempt reverting. Record real transaction hashes.
  - Deps: P10.4 (script) and P11.8 (if via app). Req: R-11.2 AC5. Done when: transaction hashes and read-back results recorded.
- [ ] P10.6 Optional explorer source verification (separate; key requirement checked at the time).
  - Deps: P10.4. Req: R-11.3. Does not block anything.
- [ ] P10.7 Enable "live anchoring" wording in README and UI.
  - Deps: P10.5. Req: R-11.2 AC6.

## P11. Provenance events, wallet connectivity, transactions (M11)

- [ ] P11.1 Canonical JSON (JCS subset), integer-only guard, NFC; known-answer vectors.
  - Deps: P2.1. Req: R-8.2. Done when: key-order property test; NFC/NFD; float/NaN rejection; fixed vectors; the envelope contains no Supabase identifiers, names or emails.
- [ ] P11.2 Event types, payload builders for the three types, salt generation, injected keccak, dataset hash.
  - Deps: P11.1, P7.1, P3.4. Req: R-8.1, R-8.3, R-8.4, R-8.5 AC1. Done when: same data with different salts gives different hashes; cross-check against a second Keccak implementation; equal dataset hash from both import modes; hashing works with no wallet and no network.
- [ ] P11.3 Status derivation (pure) over events, transactions, verification checks, including restored-fact capping.
  - Deps: P11.2. Req: R-8.7, R-18.4 AC2. Done when: exhaustive table test; "Verified" text gating test; no path renders a transaction hash or result not read from the wallet, RPC or contract.
- [ ] P11.4 Provenance UI (protected): create event for an entity, report or dataset without a wallet; payload viewer; status chips; salt warning; save through `ProvenanceRepository` (direct in stage 2, outbox from stage 3); verification bundle export with warning.
  - Deps: P11.3, P8.1, P6.2, P16.10. Req: R-7.4, R-8.1 AC1, R-8.4 AC3, R-8.9 AC1, R-10.3 AC3 and AC4, R-5.3 AC2. Done when: event saved and shown as `local`; bundle contains no Supabase identifiers or names; creating records works with no wallet provider present.
- [ ] P11.5 Chain config, public client, read helpers (`getCode`, `getAnchor`), typed errors.
  - Deps: P9.5. Req: R-8.8, R-9.3 AC3. Done when: mocked-client tests for each error; unset address disables anchoring with the right message.
- [ ] P11.6 Wallet module: EIP-6963 discovery on user action with `window.ethereum` fallback, provider picker, connect (`eth_requestAccounts` only), chain check, switch or add chain, listeners, disconnect (with optional permission revocation where supported), switch wallet, in-memory state, reset hook for logout and user switch.
  - Deps: P11.5, P15.3. Req: R-9.1, R-9.2, R-9.5 AC4 and AC6. Done when: mocked provider tests for no wallet, several wallets, connect, wrong network, 4902 add flow, account and chain change, disconnect, reload returns to disconnected, state reset on logout; revoke-permissions support recorded; no code path stores an address against an account.
- [ ] P11.7 Anchor pipeline with persist-before-sign: precheck, simulate, pre-sign confirmation, write, persist transaction fact (outbox fallback), receipt wait, resume after reload.
  - Deps: P11.3, P11.6, P16.10, P17.6. Req: R-8.6, R-8.9 AC2, AC7, R-9.3, R-9.4. Done when: mocked tests: wallet never asked to sign before the event is saved; rejection 4001; insufficient funds; simulate revert; tx revert; timeout; wallet disconnect; account change; reload resume; Supabase failure after broadcast puts the hash in the outbox and the UI; calldata is exactly selector plus one 32-byte argument.
- [ ] P11.8 Anchoring UI and Account wallet panel: wallet chip, picker, connect, network switch explanation, pre-sign dialog, per-event Submit with "needs a connected wallet" text, progress, tx hash, explorer links, error messages, offline disabled state, log-scan recovery action.
  - Deps: P11.7, P11.4, P15.7. Req: R-8.8, R-8.9 AC8, R-9, R-9.5 AC3 and AC5, R-16.4, R-13.8 AC4. Done when: component tests; links have `rel="noopener noreferrer"`; core features unaffected without a wallet.
- [ ] P11.9 Wallet independence tests: complete registration, login, import, simulation, report, event creation, backup and restore, bundle verification with no wallet provider; connecting a wallet sends no transaction (assert no `eth_sendTransaction`); exactly one transaction request after one Submit click; logout resets the wallet.
  - Deps: P11.8, P12.3. Req: R-9.4 AC7, R-9.5 AC1 to AC3 and AC6 and AC7, R-9.1 AC1 and AC7. Done when: Playwright and unit suites pass.
- [ ] P11.10 Live end-to-end anchor from the UI on Base Sepolia (manual with MetaMask), recorded.
  - Deps: P11.9, P10.4, P16.5. Req: R-9.4. Done when: manual checklist with real transaction hash and explorer link.

## P12. Event integrity verification (M12)

- [ ] P12.1 `verifyEvent` (recompute, chain/contract check, `getAnchor`, compare) returning a discriminated result.
  - Deps: P11.2, P11.5. Req: R-10.1 AC1 to AC5. Done when: mocked tests for match, tamper mismatch, not found, wrong chain, wrong contract, RPC error.
- [ ] P12.2 Verification UI for own events with meaning text (including "does not prove the event happened"); writes `verification_checks`; "Verified" gating.
  - Deps: P12.1, P11.4. Req: R-8.7 AC2 to AC4 and AC7, R-10.1 AC7, R-10.2. Done when: static check for "Verified"; offline shows disabled reason.
- [ ] P12.3 Standalone verifier at `/app/verify` (protected): import a verification bundle and verify with no Supabase data request. The module has no cloud repository import.
  - Deps: P12.1, P15.4. Req: R-10.1 AC6, R-10.3 AC1, AC2 and AC5, R-13.2. Done when: tampered bundle gives mismatch; wrong chain rejected; unauthenticated visit redirects to login; Playwright run with the Supabase data endpoints blocked while logged in verifies a bundle and records zero data requests; a bundle from another account verifies.
- [ ] P12.4 Live verification against the deployed contract: own event, after reload, imported bundle on a fresh browser profile using a different account.
  - Deps: P12.3, P11.10. Done when: real hashes and results recorded.
- [ ] P12.5 Dashboard and inspector provenance integration (summary and per-entity records).
  - Deps: P12.2, P5.9, P6.1. Req: R-5.1 AC6, R-12.1 AC2 and AC4.

## P13. Testing, error handling, security review (M12)

- [ ] P13.1 Global error boundary and error taxonomy audit; no raw stack traces; logs exclude tokens, passwords, salts, payloads, emails.
  - Deps: P11.8, P17.8. Req: R-9.3 AC5, R-2.4 AC2, R-19.2 AC3.
- [ ] P13.2 Playwright E2E suite: register or login, sample flow with request recording; import with errors; keyboard path; offline flows; two-profile sync check; fresh-profile restore; anonymous route denial.
  - Deps: P8.2, P7.7, P17.18, P18.4, P15.9. Req: R-1.1, R-1.5, R-16.3, R-13.2.
- [ ] P13.3 CSV, backup and bundle hostile-input tests: prototype keys, HTML, huge cells and files, bidi characters, content-type spoofing, formula export, oversized and malformed backups and bundles.
  - Deps: P3.6, P18.3, P12.3. Req: R-19.3, R-2.8.
- [ ] P13.4 Security review: RLS and grants matrix against the migrations, Storage policies, auth lifecycle against design 3.5, cache isolation, CSP, secret scan, `npm audit`, wallet flow against design 12.3, client-gating limits (12.6), contract notes. Findings in `docs/security-review.md`.
  - Deps: P16.5, P12.5, P17.19. Req: R-19.1, R-19.2, R-13.5.
- [ ] P13.5 Requirement traceability check: each AC maps to a test or a recorded manual check; gaps listed.
  - Deps: P13.2, P13.4.
- [ ] P13.6 **[GATE]** Review results with you; list unresolved items.

## P14. Interface refinement and deployment (M12)

- [ ] P14.1 Visual polish, responsive layout to 768 px, empty and loading states, copy review for wording rules, sync, offline, capacity and wallet wording.
  - Deps: P13.1. Req: R-1.4, R-16.4 AC2, R-14.5 AC3.
- [ ] P14.2 Privacy and data notice content (what is stored where, who can read it, unencrypted device cache, not end-to-end encrypted, full name and email held by Supabase Auth, what is public on-chain).
  - Deps: P16.14, P15.7. Req: R-19.5.
- [ ] P14.3 Vercel configuration: static build, SPA rewrite of non-asset paths to `index.html`, security headers and CSP (including the Supabase project host and RPC host), environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`), Supabase Site URL and redirect allow-list for the production origin.
  - Deps: P13.4. **[USER]** Vercel account and repo connection. Req: R-19.2 AC1, R-13.3 AC8, R-13.5 AC1, R-13.9 AC1.
- [ ] P14.4 Preview deployment test: register or login, sync, offline reload, recovery link return path, anchor and verify on the deployed URL with CSP active.
  - Deps: P14.3, P11.10, P15.9.
- [ ] P14.5 Documentation: README (real vs synthetic, platform limits and administrator runbook, backup, restore, how to delete data, no recovery for a lost email), `docs/auth-configuration.md` final, user guide, limitations, deployment record.
  - Deps: P14.4. Req: R-19.4 AC4, R-13.7 AC7, R-13.9 AC2, R-14.7 AC1 and AC9.
- [ ] P14.6 **[GATE]** Final acceptance review against `requirements.md`.

## Recommended order (milestones)

| Milestone | Tasks | Notes |
|---|---|---|
| M1 Foundation | P1.1 to P1.6 | |
| M2 Authentication and protected shell | P15.1 to P15.7, then P15.8 and P15.9 when the project exists | Built against the auth test double. P15.1 can be answered in parallel. |
| M3 CSV import | P2, P3 | Needs the protected shell (P15.4). Pure parts (P2, P3.1 to P3.4) can start right after P1. |
| M4 Graph and exploration | P4, P5 | Pure parts need nothing else. |
| M5 Inspection | P6 | |
| M6 Simulation and reports | P7, P8 | |
| M7 Supabase persistence | P16.1 to P16.4 (files) anytime after P15.1; P16.5 onward after P15.8 | **Gate P16.15** closes sync stage 2. |
| M8 Local cache and offline | P17.1 to P17.4 (stage 1) may start right after P15.6 | Stage 1 gate P17.4 precedes stage 3. |
| M9 Synchronization | P17.5 to P17.19 (stages 3 to 7) | Each stage gated. |
| M10 Backup and restore | P18 | After P17.3. P18.4 needs P12.1. |
| M11 Wallet and anchoring | P9, P10, P11 | P9 can run in parallel with M3 to M6 (it needs only P1). P11.1 to P11.3 after P2. P11.4 after P16.10. P11.7 after P17.6. Live tests after P10.4. |
| M12 Verification, hardening, deployment | P12, P13, P14 | |

Core graph and simulation work (M3 to M6) never waits for infrastructure that needs your action. Everything that touches a real Supabase project or Base Sepolia waits for your explicit go-ahead ([USER] and [AUTH] tasks).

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
| R-13.1 | P15.3, P15.5, P15.9 |
| R-13.2 | P15.4, P16.4, P12.3, P13.2 |
| R-13.3 | P15.3, P15.6, P17.2, P17.16 |
| R-13.4 | P16.4, P16.5 |
| R-13.5 | P1.3, P15.2, P16.4 |
| R-13.6 | P15.3, P15.6, P15.9 |
| R-13.7 | P15.3, P15.7, P15.9, P14.5 |
| R-13.8 | P15.7, P11.8, P16.14 |
| R-13.9 | P15.8, P15.9, P14.3, P14.5 |
| R-14.1 to R-14.4 | P16.1, P16.2, P16.5, P16.7, P16.8 |
| R-14.5 | P3.3, P16.1, P16.2, P16.6, P16.13, P14.1 |
| R-14.6 | P16.1 to P16.5 |
| R-14.7 | P16.13, P17.11, P14.5 |
| R-15.1 to R-15.4 | P16.3, P16.11, P18.5 |
| R-15.5 | P16.11 |
| R-16.1 | P1.6, P15.4 |
| R-16.2 | P17.1, P17.2, P15.4 |
| R-16.3 | P17.3, P17.7, P17.9, P17.18 |
| R-16.4 | P17.9, P11.8, P14.1 |
| R-16.5 | P17.2 |
| R-16.6 | P17.2 |
| R-16.7 | P17.1, P17.2, P17.18 |
| R-17.1 | P17.5, P17.6, P16.7 |
| R-17.2 | P17.8, P17.16 |
| R-17.3 | P17.8 |
| R-17.4 | P16.9, P17.13, P17.14, P17.15 |
| R-17.5 | P17.11, P17.12, P17.18 |
| R-17.6 | P17.7 |
| R-17.7 | P17.16, P17.17 |
| R-17.8 | P16.15, P17.4, P17.10, P17.12, P17.15, P17.17, P17.19 |
| R-18.1 to R-18.5 | P18.1 to P18.5 |
| R-19.1 | P16.4, P16.5, P13.4, P15.4 |
| R-19.2 | P14.3, P13.1, P13.4 |
| R-19.3 | P13.3, P16.6, P18.1, P3.3 |
| R-19.4 | P1.5, P14.5 |
| R-19.5 | P14.2 |
| R-19.6 | P16.14 |

## First checkpoint after approval
After you approve and answer Q1 to Q5, I propose to start with P1.1 to P1.6, then P15.2 to P15.7 against the auth test double, then P2 and P3.1 to P3.4. P9.1 can run alongside. File-only database work (P16.1 to P16.4) can proceed once Q3 is answered. Anything touching a real Supabase project or Base Sepolia waits for your explicit authorization.
