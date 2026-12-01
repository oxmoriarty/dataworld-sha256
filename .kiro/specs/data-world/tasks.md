# Data World: Implementation Plan (Revision 2)

Status: DRAFT for review. No task has been started. Revision 2 keeps phases P1 to P14 and adds P15 to P18 for Supabase, persistence, synchronization, and backup. Phase numbers are identifiers, not execution order. The recommended order is in the last section.

Conventions
- Each task is one reviewable PR. `Deps:` lists prerequisite tasks. `Req:` lists requirement IDs. `Done when:` lists testable checks.
- A passing build is not evidence that a task is done. Each task names the tests or checks that must pass.
- **[USER]** needs an action or decision from you. **[GATE]** is a review point where I stop. **[AUTH]** needs your explicit authorization before I act (for example touching a real Supabase project).
- Until P10.4 and P10.5 are complete, no README or UI text claims live blockchain anchoring (R-11.2 AC6).
- Tasks that need a real Supabase project are split into "write" (files only) and "run" (needs the project). If the project does not exist yet, the "write" task is complete when the files and tests exist, and the task says that the tests were not run.
- Nothing in this file has been executed.

## P1. Project foundation and architecture

- [ ] P1.1 Scaffold Vite + React + TypeScript with the selected versions; verify TypeScript 6.0.3 with a clean install, `typecheck`, `build`, `lint` and `test` on a trivial test. Fall back to 5.9.3 only if a concrete failure is recorded. Update `design.md` section 1.1 with the result.
  - Deps: none. Req: stack, R-1.1. Done when: all five scripts pass on a clean clone; versions pinned in the lockfile; Node 22 recorded in `.nvmrc`/`engines`.
- [ ] P1.2 Tailwind 4, Lucide, theme tokens (blue, white, dark neutral), app shell with left rail, header (world switcher, sync indicator, wallet chip placeholders), hash navigation.
  - Deps: P1.1. Req: R-1.5. Done when: component test renders every view; keyboard focus order; axe clean on the shell.
- [ ] P1.3 Lint/format, dependency-boundary test (core must not import react, @xyflow/react, viem, @supabase/*, idb, papaparse, DOM or network globals), `.gitignore` for `.env*`, and a secret-scan script (patterns: `sb_secret_`, service-role JWT shape, private-key and mnemonic shapes, `VITE_` variables holding secrets).
  - Deps: P1.1. Req: R-3.1 AC1, R-13.5 AC2. Done when: deliberate violations on a scratch branch make each check fail (recorded in the PR).
- [ ] P1.4 Application state approach (context stores), `Result`/typed error conventions, and the repository interfaces (`WorldRepository`, `ScenarioRepository`, `ProvenanceRepository`) with an in-memory implementation.
  - Deps: P1.1. Req: R-1.2. Done when: contract tests for the repository interface pass against the in-memory implementation (reused later by cloud and local implementations).
- [ ] P1.5 CI workflow: typecheck, lint, unit tests, boundary test, secret scan, `npm audit` report. README skeleton stating blockchain is "not yet live" and listing free-plan limits.
  - Deps: P1.3. Req: R-19.4 AC4. Done when: CI green.
- [ ] P1.6 Spike: offline app shell with vite-plugin-pwa 2.0.0 on Vite 8 (precache assets, SPA fallback, update prompt, no runtime caching of Supabase or RPC hosts). Fall back to a hand-written service worker if incompatible.
  - Deps: P1.2. Req: R-16.1. Done when: Playwright test loads the built app, goes offline, reloads, and sees the shell; a test asserts no runtime caching routes for external hosts; decision recorded.

## P2. Core data model and sample dataset

- [ ] P2.1 Core model types and JSON serialization (sorted entries, null-prototype maps).
  - Deps: P1.3. Req: R-3.1, R-3.2, R-2.5 AC2. Done when: round-trip property test; prototype-pollution test.
- [ ] P2.2 Graph builder and `GraphIndex` with integrity checks.
  - Deps: P2.1. Req: R-3.2. Done when: tests for duplicate keys, dangling relationships, self-loops, determinism.
- [ ] P2.3 Author sample dataset CSVs, README stating synthetic, type-pair table.
  - Deps: P2.1. Req: R-1.3, R-2.7. Done when: dataset tests (counts, no orphans, unique keys, allowed type pairs, brand denylist, designed conditions).
- [ ] P2.4 **[GATE]** Review sample dataset content with you.
  - Deps: P2.3.

## P3. CSV import, mapping, validation

- [ ] P3.1 Normalization (trim, NFC, whitespace, type slugs, control/bidi stripping, deterministic relationship keys, key and attribute size limits).
  - Deps: P2.1. Req: R-2.5. Done when: unit tests incl. NFC/NFD and bidi characters, key length and attribute size rules.
- [ ] P3.2 Validation engine with issue model for both modes.
  - Deps: P3.1, P2.2. Req: R-2.4. Done when: fixtures per issue code; row numbers asserted; skip-invalid counts asserted.
- [ ] P3.3 File guards and Papa Parse worker adapter (size, rows, binary rejection, BOM, delimiter, header toggle).
  - Deps: P1.1. Req: R-2.2. Done when: tests for quoted fields, CRLF, BOM, limits; 50,000-row parse keeps main thread responsive (recorded).
- [ ] P3.4 `buildWorld` for Mode A and Mode B with equivalence.
  - Deps: P3.2, P2.2. Req: R-2.1, R-8.5 AC1. Done when: same World (and same dataset hash input) from both modes on the sample.
- [ ] P3.5 Import UI: mode choice, file pickers, column mapping with suggestions, preview, issue table, confirm/cancel. Commit goes through `WorldRepository` (in-memory first). Options: "Save to my account" and "Keep original CSV" are shown only when signed in (wired in P16).
  - Deps: P3.3, P3.4, P1.4. Req: R-2.3, R-2.6 AC1 to AC3. Done when: component tests for required-field blocking, duplicate mapping blocked, preview counts, cancel persists nothing; malformed file shows an error panel.
- [ ] P3.6 "Load sample" through the real importer path; CSV export with formula-injection guard.
  - Deps: P3.5, P2.3. Req: R-2.7 AC6, R-2.8. Done when: one-click sample load without sign-in; export then re-import equals original; `=`, `+`, `-`, `@` test.
- [ ] P3.7 World switcher shell: sample plus in-session worlds (cloud and draft sources plug in later).
  - Deps: P3.5. Req: R-1.2 AC5. Done when: switching worlds updates Explorer and Dashboard; location badge shown.

## P4. Graph processing and algorithms

- [ ] P4.1 Iterative BFS (multi-source, parent pointers), shortest path, deterministic ordering.
  - Deps: P2.2. Req: R-3.3, R-6.2, R-6.3. Done when: hand-computed fixtures; fast-check oracle against naive DFS.
- [ ] P4.2 Weak components, cycle detection, topological layering, degree stats.
  - Deps: P2.2. Req: R-3.3. Done when: unit tests, cyclic termination test.
- [ ] P4.3 Benchmark fixtures at 500, 2,000 and 5,000 nodes and performance tests.
  - Deps: P4.1, P4.2. Req: R-3.3 AC3, R-6.8, R-4.10. Done when: timings recorded; thresholds enforced with margins.

## P5. Interactive World Explorer

- [ ] P5.1 Flow adapter and dagre layout wrapper (verify dagre package and version here).
  - Deps: P4.2, P1.2. Req: R-4.1, R-4.2. Done when: pure-function tests for counts, determinism, DAG ordering, cycle tolerance.
- [ ] P5.2 Canvas: custom nodes/edges, arrowheads, zoom/pan/fit/minimap, type colours/icons, legend.
  - Deps: P5.1. Req: R-4.1, R-4.3, R-4.7. Done when: screenshots at 3 sizes; palette contrast check.
- [ ] P5.3 Selection, highlighting, dimming, Escape to clear.
  - Deps: P5.2. Req: R-4.4. Done when: highlighted set equals neighbour set.
- [ ] P5.4 Search with results list and centre-on-select.
  - Deps: P5.2. Req: R-4.5. Done when: matching tests; 5,000-entity timing.
- [ ] P5.5 Filters by entity and relationship type.
  - Deps: P5.2. Req: R-4.6. Done when: hidden nodes remove touching edges; reset works.
- [ ] P5.6 Node dragging with positions kept in the repository (`layout`); "Reset layout". Cloud persistence arrives in P16.4.
  - Deps: P5.2, P1.4. Req: R-4.2 AC4. Done when: positions survive a reload for drafts (P17.1) and sample session.
- [ ] P5.7 Keyboard navigation and accessible names; help popover.
  - Deps: P5.3. Req: R-4.9, R-1.5. Done when: Playwright keyboard-only selection; axe clean.
- [ ] P5.8 Scale handling and benchmarks at 500 and 2,000 nodes (visible-only rendering, edge-label threshold, "too large" panel).
  - Deps: P5.2, P4.3. Req: R-4.10. Done when: measurements recorded in the PR with method and hardware.
- [ ] P5.9 Dashboard (counts, types, scenario status, location and sync status placeholders, provenance summary placeholders, empty states).
  - Deps: P3.6, P1.2. Req: R-12.1 AC1, AC3, AC5. Done when: counts equal graph counts.

## P6. Entity Inspector

- [ ] P6.1 Inspector panel (identity, description, attributes, relationships, connected entities, empty states, long lists).
  - Deps: P5.3. Req: R-5.1 AC1 to AC5. Done when: counts equal degrees; XSS payload renders as text.
- [ ] P6.2 Action hooks ("Disrupt", "Anchor an event") with enabled/disabled logic by sign-in and world location; provenance section placeholder.
  - Deps: P6.1. Req: R-5.3. Done when: component tests for each enabled and disabled condition and message.

## P7. Scenario Lab

- [ ] P7.1 `propagate`: affected entities, hops, paths, affected relationships.
  - Deps: P4.1. Req: R-6.2, R-6.3. Done when: fixture expectations; baseline equality after reset; sink test.
- [ ] P7.2 Alternatives: remaining upstream path and substitute candidates.
  - Deps: P7.1. Req: R-6.4. Done when: diamond and chain fixtures; sample dataset expectations; forbidden-wording test.
- [ ] P7.3 Compare data model.
  - Deps: P7.1. Req: R-6.5 AC2. Done when: hand-computed values.
- [ ] P7.4 Assumptions/limitations constants and forbidden-term scan.
  - Deps: P1.3. Req: R-1.4, R-6.7. Done when: scan test; six statements asserted.
- [ ] P7.5 Scenario Lab UI: select entities, flow types, run, result summary, limitations block, reset. Runs offline and signed out.
  - Deps: P7.1, P7.2, P7.4, P5.3. Req: R-6.1, R-6.6, R-6.9 AC3. Done when: component tests; Playwright "disable battery supplier then reset" signed out and offline; duplicates ignored.
- [ ] P7.6 Explorer integration: disrupted/affected/retains-path styling and inspector scenario section.
  - Deps: P7.5, P6.1. Req: R-4.8, R-5.2. Done when: styled sets equal result sets; path valid.
- [ ] P7.7 Compare view: toggle plus diff table; side-by-side only if P5.8 allows.
  - Deps: P7.3, P7.6. Req: R-6.5. Done when: Original shows no disruption styling.
- [ ] P7.8 **[GATE]** Review Scenario Lab on the sample, wording check.
  - Deps: P7.7.

## P8. Impact Report

- [ ] P8.1 `buildReport` and plain-language summary templates.
  - Deps: P7.2, P7.4. Req: R-7.1. Done when: counts equal list lengths; zero-affected report; wording scan.
- [ ] P8.2 Report view with glossary tooltips, links back to Explorer, print styles.
  - Deps: P8.1, P6.1. Req: R-7.1 AC2, R-7.2. Done when: click-through selects the entity.
- [ ] P8.3 Deterministic JSON and Markdown export.
  - Deps: P8.1. Req: R-7.3. Done when: snapshot and byte-identical repeat export.

## P9. Solidity provenance contract (parallel stream)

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

## P10. Base Sepolia deployment (user-controlled)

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

## P11. Provenance events, wallet connectivity, transactions

- [ ] P11.1 Canonical JSON (JCS subset), integer-only guard, NFC; known-answer vectors.
  - Deps: P2.1. Req: R-8.2. Done when: key-order property test; NFC/NFD; float/NaN rejection; fixed vectors; the envelope contains no Supabase identifiers.
- [ ] P11.2 Event types, payload builders for the three types, salt generation, injected keccak, dataset hash.
  - Deps: P11.1, P7.1, P3.4. Req: R-8.1, R-8.3, R-8.4, R-8.5 AC1. Done when: same data with different salts gives different hashes; cross-check against a second Keccak implementation; equal dataset hash from both import modes.
- [ ] P11.3 Status derivation (pure) over events, transactions, verification checks, including restored-fact capping.
  - Deps: P11.2. Req: R-8.7, R-18.4 AC2. Done when: exhaustive table test; "Verified" text gating test.
- [ ] P11.4 Provenance UI (signed-in only): create event for an entity, report or dataset; payload viewer; status chips; salt warning; save through `ProvenanceRepository`; verification bundle export with warning.
  - Deps: P11.3, P8.1, P6.2, P16.5. Req: R-7.4, R-8.1 AC1, R-8.4 AC3, R-8.9 AC1, R-10.3 AC3 and AC4. Done when: event saved and shown as `local`; bundle contains no Supabase identifiers; anonymous user sees the sign-in message.
- [ ] P11.5 Chain config, public client, read helpers (`getCode`, `getAnchor`), typed errors.
  - Deps: P9.5. Req: R-8.8, R-9.3 AC3. Done when: mocked-client tests for each error; unset address disables anchoring with the right message.
- [ ] P11.6 Wallet module (EIP-6963, connect on click, chain switch/add, listeners, disconnect).
  - Deps: P11.5. Req: R-9.1, R-9.2. Done when: mocked provider tests for no wallet, wrong chain, 4902, account/chain change, disconnect; wallet connect does not touch the Supabase session.
- [ ] P11.7 Anchor pipeline with persist-before-sign: precheck, simulate, write, write transaction fact (outbox fallback), receipt wait, resume after reload.
  - Deps: P11.3, P11.6, P16.5, P17.3. Req: R-8.6, R-8.9 AC2, AC7, R-9.3, R-9.4. Done when: mocked tests: wallet never asked to sign before the event is saved; rejection 4001; insufficient funds; simulate revert; tx revert; timeout; wallet disconnect; account change; reload resume; Supabase failure after broadcast puts the hash in the outbox and the UI; calldata contains exactly one 32-byte argument.
- [ ] P11.8 Anchoring UI: wallet chip, connect/switch, pre-sign publication dialog, progress, tx hash, explorer links, error messages, offline disabled state, log-scan recovery action.
  - Deps: P11.7, P11.4. Req: R-8.8, R-8.9 AC8, R-9, R-16.4. Done when: component tests; links have `rel="noopener noreferrer"`; core features unaffected without a wallet.
- [ ] P11.9 Live end-to-end anchor from the UI on Base Sepolia (manual with MetaMask), recorded.
  - Deps: P11.8, P10.4, P15.7. Req: R-9.4. Done when: manual checklist with real transaction hash and explorer link.

## P12. Event integrity verification

- [ ] P12.1 `verifyEvent` (recompute, chain/contract check, `getAnchor`, compare) returning a discriminated result.
  - Deps: P11.2, P11.5. Req: R-10.1 AC1 to AC5. Done when: mocked tests for match, tamper mismatch, not found, wrong chain, wrong contract, RPC error.
- [ ] P12.2 Verification UI for own events with meaning text; writes `verification_checks`; "Verified" gating.
  - Deps: P12.1, P11.4. Req: R-8.7 AC2 to AC4, R-10.1 AC7, R-10.2. Done when: static check for "Verified"; offline shows disabled reason.
- [ ] P12.3 Standalone `#/verify` page: import a verification bundle, verify without any account or Supabase request.
  - Deps: P12.1. Req: R-10.1 AC6, R-10.3 AC1, AC2, AC5. Done when: tampered bundle gives mismatch; wrong chain rejected; Playwright test with the Supabase host blocked passes and records zero Supabase requests.
- [ ] P12.4 Live verification against the deployed contract: own event, after reload, imported bundle in a fresh browser profile.
  - Deps: P12.3, P11.9. Done when: real hashes and results recorded.
- [ ] P12.5 Dashboard and inspector provenance integration (summary and per-entity records).
  - Deps: P12.2, P5.9, P6.1. Req: R-5.1 AC6, R-12.1 AC2, AC4.

## P13. Testing, error handling, security review

- [ ] P13.1 Global error boundary and error taxonomy audit; no raw stack traces; logs exclude tokens, salts, payloads, emails.
  - Deps: P11.8, P17.7. Req: R-9.3 AC5, R-2.4 AC2, R-19.2 AC3.
- [ ] P13.2 Playwright E2E suite: signed-out sample flow with request recording; import with errors; keyboard path; offline flows; two-profile sync check; fresh-profile restore.
  - Deps: P8.2, P7.7, P17.10, P18.4. Req: R-1.1, R-1.5, R-16.3.
- [ ] P13.3 CSV, backup and bundle hostile-input tests: prototype keys, HTML, huge cells and files, bidi characters, formula export, oversized and malformed backups and bundles.
  - Deps: P3.6, P18.3, P12.3. Req: R-19.3, R-2.8.
- [ ] P13.4 Security review: RLS and grants matrix against the migrations, Storage policies, CSP, secret scan, `npm audit`, wallet flow vs design 12.3, contract notes. Findings in `docs/security-review.md`.
  - Deps: P15.7, P12.5, P17.8. Req: R-19.1, R-19.2, R-13.5.
- [ ] P13.5 Requirement traceability check: each AC maps to a test or a recorded manual check; gaps listed.
  - Deps: P13.2, P13.4.
- [ ] P13.6 **[GATE]** Review results with you; list unresolved items.

## P14. Interface refinement and deployment

- [ ] P14.1 Visual polish, responsive layout to 768 px, empty and loading states, copy review for wording rules and sync/offline wording.
  - Deps: P13.1. Req: R-1.4, R-16.4 AC2.
- [ ] P14.2 Privacy and data notice page (what is stored where, who can read it, unencrypted device cache, not end-to-end encrypted, what is public on-chain).
  - Deps: P16.9. Req: R-19.5.
- [ ] P14.3 Vercel configuration: static build, security headers and CSP (including the Supabase project host and RPC host), environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`), Supabase auth redirect allow-list for the production origin.
  - Deps: P13.4. **[USER]** Vercel account and repo connection. Req: R-19.2 AC1, R-13.3 AC5, R-13.5 AC1.
- [ ] P14.4 Preview deployment test: sign-in, sync, offline reload, anchor and verify on the deployed URL with CSP active.
  - Deps: P14.3, P11.9, P15.10.
- [ ] P14.5 Documentation: README (real vs synthetic, free-plan limits, backup, restore), user guide, limitations, deployment record, how to delete data.
  - Deps: P14.4. Req: R-19.4 AC4.
- [ ] P14.6 **[GATE]** Final acceptance review against `requirements.md`.

## P15. Supabase foundation and authentication

- [ ] P15.1 **[GATE] [USER]** Decide Q1 (email delivery), Q2 (quotas), Q3 (anonymous drafts), Q4 (account deletion), Q5 (environments, who applies migrations, pause handling), Q6 (plaintext at rest).
  - Deps: none. Done when: answers recorded in `requirements.md` section 20 as decisions.
- [ ] P15.2 Write schema migrations (files only): tables, types and checks, composite FKs, indexes, `set null (world_id)` behaviour (confirm Postgres version, fallback trigger), size checks on JSONB. No project is touched.
  - Deps: P15.1. Req: R-14.1, R-14.6. Done when: SQL reviewed; schema matches `design.md` 4.2; documented apply order.
- [ ] P15.3 Write RLS, grants and trigger migrations (files only): RLS enabled, `anon` revoked, per-table grants, policies with `(select auth.uid())`, revision, user-id-change, import guard, transaction guard, quota guard and constants.
  - Deps: P15.2. Req: R-14.2, R-14.3, R-14.4, R-14.5. Done when: matrix in `design.md` 4.3 matches the SQL, reviewed table by table.
- [ ] P15.4 Write Storage migration (files only): private buckets, limits, MIME types, `storage.objects` policies with path-folder rule and reserve-then-upload. Verify policy syntax against current Supabase Storage docs.
  - Deps: P15.2. Req: R-15.1, R-15.2. Done when: SQL reviewed against documentation, with sources noted.
- [ ] P15.5 Write the access-control test suite (R-19.1): two users + anon across every table and both buckets; catalog checks; immutability, cascade, set-null, quota, forged `user_id`. Harness reads URL and keys from non-committed environment and refuses to run against a URL not on an allow-list.
  - Deps: P15.3, P15.4. Req: R-19.1, R-13.4, R-13.5 AC3. Done when: suite compiles; dry-run mode lists every case; marked "not yet run".
- [ ] P15.6 **[USER] [AUTH]** Create the Supabase test project (and production project if Q5 says so). Provide project URL and publishable key. Authorize applying migrations. If the test harness needs a secret key to create test users, you provide it through your own non-committed environment, never to me in chat.
  - Deps: P15.1.
- [ ] P15.7 **[AUTH]** Apply migrations to the test project and run the access-control suite; record results. Fix any gap before proceeding.
  - Deps: P15.5, P15.6. Req: R-14.6 AC1, R-19.1 AC5. Done when: all cases pass on the test project; output attached to the PR; the migrations apply cleanly from empty.
- [ ] P15.8 Supabase client module, config validation (URL and publishable key only), and key guard that fails the build if a secret key appears.
  - Deps: P1.3, P15.6. Req: R-13.5. Done when: unit tests; secret-scan test with planted secrets.
- [ ] P15.9 Auth module and UI: email OTP code flow, optional magic link, session store, cooldowns, error mapping, sign-out dialog skeleton, and anonymous flows untouched.
  - Deps: P15.8, P1.2. Req: R-13.1, R-13.2, R-13.3. Done when: mocked-client component tests for success, wrong code, expired code, rate limit, resend cooldown; anonymous sample flow makes no Supabase data requests.
- [ ] P15.10 **[USER]** Configure Auth email delivery per Q1 (custom SMTP or alternative), email template with the code, redirect URL allow-list.
  - Deps: P15.1, P15.6. Req: R-13.1 AC5, R-13.3 AC5. Done when: a real sign-in with a non-team email address succeeds on the test project.

## P16. Cloud persistence

- [ ] P16.1 Cloud repository implementations skeleton, row mappers (`toRows` / `fromRows`) with runtime validation, typed `DataIntegrityError`.
  - Deps: P15.8, P1.4. Req: R-3.2 AC4, R-19.3 AC3. Done when: round-trip property tests incl. hostile strings; repository contract tests pass against the mapper with a fake client.
- [ ] P16.2 Cloud world upload: create as `uploading`, chunked entity then relationship inserts (at most 500 rows), completion update with counts and dataset hash, resumable.
  - Deps: P16.1, P3.4, P15.7. Req: R-14.4, R-17.1 AC3. Done when: integration test on the test project uploads a 2,000-node world; interruption and resume test; count mismatch rejected by the database; quota rejection surfaces a readable error.
- [ ] P16.3 Cloud world read: list complete worlds, paged fetch, dataset hash verification on load.
  - Deps: P16.2. Req: R-8.5 AC2, R-14.4 AC3. Done when: world loads equal to uploaded world; tampered hash blocks event creation (test with a doctored row on the test project or fake).
- [ ] P16.4 Scenario, result, report and layout repositories with Save UI (scenario save, report save, layout save).
  - Deps: P16.1, P7.5, P8.1, P5.6. Req: R-6.9, R-7.5, R-4.2 AC4. Done when: saved scenario recomputes to its stored result; signed-out Save shows the explanation.
- [ ] P16.5 Provenance repositories (events, transactions, verification checks) with insert-only semantics and client-side hash check on every load.
  - Deps: P16.1, P11.2. Req: R-8.9 AC1, AC3, AC4, AC6, R-14.3. Done when: integration tests on the test project: other user and anon see nothing; update attempts fail; canonical JSON round-trips byte for byte.
- [ ] P16.6 Optional original CSV retention: reserve metadata row, upload, SHA-256 dedupe, download, delete; reconciliation routine.
  - Deps: P16.2, P15.7. Req: R-15.3, R-15.4, R-15.5. Done when: opt-in only; duplicate not stored twice; deleting a world removes objects; orphans reconciled.
- [ ] P16.7 World switcher with cloud worlds, "Save a copy of the sample to my account", "Save draft to my account", rename, delete world (with provenance retention warning).
  - Deps: P16.3, P3.7, P6.2. Req: R-2.7 AC8, R-2.6 AC4, R-8.9 AC6. Done when: component tests; delete leaves events listed with no world.
- [ ] P16.8 Quota messaging and "Storage usage" view.
  - Deps: P16.2, P16.5. Req: R-14.5 AC2 to AC4. Done when: quota errors map to readable messages; the view shows counts against limits.
- [ ] P16.9 Data deletion: delete scenario/report/event/file; "Delete all my data" (Storage first, then rows); account deletion only if Q4 approved.
  - Deps: P16.6, P16.5. Req: R-19.6. Done when: tests on the test project; on-chain notice shown wherever event deletion is offered.

## P17. Local cache, offline behaviour and synchronization

- [ ] P17.1 IndexedDB layer: per-user databases, stores, schema version guard, drafts, import-in-progress state, memory-only fallback.
  - Deps: P1.4. Req: R-1.2 AC3, AC4, R-16.2, R-2.6 AC6. Done when: fake-indexeddb tests; the repository contract tests pass against the local implementation; a different user cannot open another user's database.
- [ ] P17.2 Outbox store and runner: operation kinds (closed set), ordering and dependency rules, single-flight Web Lock per user.
  - Deps: P17.1. Req: R-17.1, R-17.2 AC2. Done when: two runners on one user never run concurrently; kind registry test.
- [ ] P17.3 Push handlers for each kind using cloud repositories, with idempotency.
  - Deps: P17.2, P16.2, P16.4, P16.5. Req: R-17.1 AC1. Done when: each handler replayed twice yields the same cloud state (test on fake and test project).
- [ ] P17.4 Pull and staleness: revision/updated-at comparison, immutable content fetched once, deletion detection, "Last synced" metadata.
  - Deps: P17.3, P16.3. Req: R-17.6. Done when: tests for changed, unchanged, deleted-in-cloud, deleted-in-cloud with pending ops.
- [ ] P17.5 Conflict handling per class, with dialogs for world metadata and scenarios.
  - Deps: P17.4. Req: R-17.4. Done when: two-simulated-device tests for each class; layout last-write wins; scenario keep-both creates a copy.
- [ ] P17.6 Failure classification, backoff, auth pause, permanent failure handling, quarantine, abandoned upload cleanup, "Cloud unavailable" detection.
  - Deps: P17.3. Req: R-17.5. Done when: fault-injection tests: network drop mid-chunk, session expiry, RLS denial, quota error, duplicate delivery, tab closed mid-upload, corrupt outbox record.
- [ ] P17.7 Sync status UI (global and per world), diagnostics panel with pending/failed operations and retry/discard/export, connectivity detection, triggers (sign-in, online, visibility, debounce, manual).
  - Deps: P17.4, P17.6. Req: R-17.2, R-17.3. Done when: each state rendered with icon and text; `synced` only after a completed pull with an empty outbox; axe clean.
- [ ] P17.8 Sign-out and user switching: confirmation with outbox warning, default cache purge, keep option, "Clear local data", persistent storage request and usage display, eviction recovery.
  - Deps: P17.1, P15.9. Req: R-13.3 AC2 to AC4, R-16.5, R-16.6. Done when: tests for purge, keep, outbox warning, switching users on one browser.
- [ ] P17.9 Offline UX: disabled-with-reason states for every connectivity-only operation; no copy claims offline cloud or chain operations; cached world open; non-cached world message.
  - Deps: P17.7, P11.8. Req: R-16.3, R-16.4. Done when: component tests list each operation and message.
- [ ] P17.10 Offline and sync end-to-end tests: sync, go offline, explore, simulate, create scenario and event, come online, sync, verify in a second browser profile.
  - Deps: P17.9, P15.10. Req: R-16.3 AC1, R-1.2 AC2. Done when: Playwright run recorded on the test project.

## P18. World backup and restore

- [ ] P18.1 Backup format, builder, validator, checksum (pure `core/backup`), strict size limits and prototype-safe parsing.
  - Deps: P2.1, P11.2. Req: R-18.1 AC1, R-18.2 AC1, R-19.3 AC1. Done when: round-trip tests; checksum corruption detected; hostile file tests.
- [ ] P18.2 Export UI: from cloud, cache or drafts, offline capable, pending records marked, size shown, salt warning, "Export all my provenance records".
  - Deps: P18.1, P17.1. Req: R-18.1 AC2 to AC4, R-18.2 AC3, AC4. Done when: component tests; offline export works from cache.
- [ ] P18.3 Restore flow: validation, preview, quota and integrity checks, dataset hash recomputation, new ids, restored-fact flags, save as draft or to account.
  - Deps: P18.1, P16.2, P17.1. Req: R-18.3. Done when: fresh-profile restore test; restore never overwrites an existing world; hash mismatch warning test.
- [ ] P18.4 Provenance guarantees: bundle extraction from a backup verifies against a mocked chain with no other state; restored statuses capped; restore never claims on-chain state; verification after restore performs a contract read.
  - Deps: P18.3, P12.1. Req: R-18.2 AC2, R-18.4. Done when: tests assert the status cap, historical labelling, and the notice text.
- [ ] P18.5 Optional cloud backup in `backups`: reserve, upload, list, download, delete; limit 3 files, 40 MB.
  - Deps: P18.2, P15.7. Req: R-18.5, R-15.2 AC2. Done when: integration tests on the test project incl. cross-user denial.

## Recommended order and parallelism
1. P1 first (P1.6 spike runs in parallel with P2).
2. After P1, three streams:
   - Stream A (product core): P2 → P3, P4 → P5 → P6 → P7 → P8.
   - Stream B (platform): P15.1 gate → P15.2 to P15.5 (files only) → [USER] P15.6 → P15.7 → P15.8 to P15.10 → P17.1 (can start after P1.4) → P16 → rest of P17.
   - Stream C (chain): P9 → [USER] P10.1 to P10.3 → P10.4 → P10.5.
3. P11.1 to P11.3 start after P2. P11.4 onward needs P16.5. P11.7 needs P17.3. P11.9 and P12.4 need P10.4 and P15.7.
4. P18 after P16.2 and P17.1.
5. P13 and P14 last.
6. Everything that touches a real Supabase project or Base Sepolia waits for your explicit go-ahead ([AUTH] / [USER] tasks).

## Requirement traceability (summary)

| Requirement | Tasks |
|---|---|
| R-1.1 | P1.1, P1.6, P7.5, P13.2 |
| R-1.2 | P1.4, P3.7, P17.1, P17.10 |
| R-1.3 | P2.3, P16.7 |
| R-1.4 | P7.4, P14.1 |
| R-1.5 | P1.2, P5.7, P13.2, P17.7 |
| R-1.6 | P1.6, P14.1 |
| R-2.1 to R-2.8 | P3.1 to P3.6, P16.6, P16.7, P17.1 |
| R-3.1 to R-3.4 | P1.3, P2.1, P2.2, P4.1 to P4.3, P7.5, P16.1 |
| R-4.1 to R-4.11 | P5.1 to P5.8, P7.6, P7.7, P16.4 |
| R-5.1 to R-5.3 | P6.1, P6.2, P7.6, P12.5 |
| R-6.1 to R-6.9 | P7.1 to P7.7, P4.3, P16.4 |
| R-7.1 to R-7.5 | P8.1 to P8.3, P11.4 (R-7.4), P16.4 (R-7.5) |
| R-8.1 to R-8.9 | P11.1 to P11.8, P16.3, P16.5, P18.4 |
| R-9.1 to R-9.4 | P11.6 to P11.9 |
| R-10.1 to R-10.3 | P11.4, P12.1 to P12.4 |
| R-11.1 | P9.2 to P9.5 |
| R-11.2 | P10.2 to P10.5, P10.7 |
| R-11.3 | P10.6 |
| R-12.1 | P5.9, P12.5 |
| R-13.1 to R-13.5 | P1.3, P15.5 and P15.7 (R-13.4), P15.8 to P15.10, P17.8, P14.3 |
| R-14.1 to R-14.6 | P15.2, P15.3, P16.2, P16.8 |
| R-15.1 to R-15.5 | P15.4, P16.6 |
| R-16.1 to R-16.6 | P1.6, P17.1, P17.8, P17.9, P17.10 |
| R-17.1 to R-17.6 | P17.2 to P17.7, P16.2 |
| R-18.1 to R-18.5 | P18.1 to P18.5 |
| R-19.1 | P15.5, P15.7, P13.4 |
| R-19.2 | P14.3, P13.1, P13.4 |
| R-19.3 | P13.3, P16.1, P18.1 |
| R-19.4 | P1.5, P14.5 |
| R-19.5 | P14.2 |
| R-19.6 | P16.9 |

## First checkpoint after approval
After you approve and answer Q1 to Q6, I propose to start with P1.1 to P1.3 and P1.6, P2.1 to P2.3, P9.1, and the file-only parts of P15 (P15.2 to P15.5). Anything touching a real Supabase project or Base Sepolia waits for your explicit authorization.
