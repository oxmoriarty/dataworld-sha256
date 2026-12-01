# Data World: Implementation Plan

Status: DRAFT for review. No task has been started.

Conventions
- Each task is small enough for one reviewable PR. `Deps:` lists prerequisite task IDs. `Req:` lists requirement IDs. `Done when:` lists the testable checks.
- A task is not complete because the build passes. Every task names the tests or manual checks that must pass.
- Tasks marked **[USER]** need an action or decision from you.
- Tasks marked **[GATE]** are review points where I stop and wait for your approval.
- Blockchain claims (README, UI) stay disabled until P10 is complete (R-11.2 AC6).

## P1. Project foundation and architecture

- [ ] P1.1 Scaffold Vite + React + TypeScript project; spike TypeScript 7 against Vite 8, Vitest 5, Tailwind 4; fall back to latest 5.x/6.x if anything fails. Record the decision.
  - Req: stack, Q11. Done when: `build`, `typecheck`, `test` scripts run on a trivial test; versions pinned; decision noted in `design.md`.
- [ ] P1.2 Configure Tailwind 4, Lucide, base theme tokens (blue/white/dark neutral), app shell with left rail and placeholder views, hash navigation.
  - Deps: P1.1. Req: §7 of brief, R-1.5. Done when: component test renders each view; keyboard focus order and visible focus check; axe passes on shell.
- [ ] P1.3 Add lint/format, dependency-boundary test (core must not import react, xyflow, viem, idb, papaparse), `.gitignore` covering `.env*`, secret-scan script.
  - Deps: P1.1. Req: R-3.1 AC1, §10.5. Done when: a deliberate violating import in a scratch branch makes the test fail (recorded in PR).
- [ ] P1.4 State management approach and local storage skeleton (idb wrapper, schema version, quota/unavailable fallback).
  - Deps: P1.1. Req: R-1.2. Done when: fake-indexeddb tests for create/read, unknown newer version refused, quota error falls back to memory with message.
- [ ] P1.5 CI workflow (typecheck, lint, unit tests, `npm audit` report) and README skeleton marking blockchain as "not yet live".
  - Deps: P1.3. Done when: CI green on PR.

## P2. Core data model and sample dataset

- [ ] P2.1 Define model types (Entity, Relationship, World, Scenario, ScenarioResult, ProvenanceRef) and JSON serialization with sorted entries and null-prototype maps.
  - Deps: P1.3. Req: R-3.1, R-3.2, R-2.5 AC2. Done when: round-trip property test; prototype-pollution test.
- [ ] P2.2 Graph builder and `GraphIndex` with referential-integrity checks.
  - Deps: P2.1. Req: R-3.2. Done when: unit tests for duplicate ids, dangling relationships, self-loops, determinism.
- [ ] P2.3 Author sample dataset CSVs (entities, relationships), README stating synthetic, type-pair validation table.
  - Deps: P2.1. Req: R-1.3, R-2.7. Done when: dataset tests (counts, no orphans, unique ids, allowed type pairs, brand denylist, designed conditions present).
- [ ] P2.4 **[GATE]** Review the sample dataset content and designed conditions with you.
  - Deps: P2.3.

## P3. CSV import, mapping, validation

- [ ] P3.1 Normalization functions (trim, NFC, whitespace, type slugs, control/bidi stripping, deterministic relationship ids).
  - Deps: P2.1. Req: R-2.5. Done when: unit tests including NFC/NFD equality and bidi characters.
- [ ] P3.2 Validation engine with issue model (severity, row, column, code) for both modes.
  - Deps: P3.1, P2.2. Req: R-2.4. Done when: fixtures for each error and warning listed in R-2.4; row numbers asserted; skip-invalid summary counts asserted.
- [ ] P3.3 File guards and Papa Parse worker adapter (size, rows, binary rejection, BOM, delimiter choice, header toggle).
  - Deps: P1.1. Req: R-2.2. Done when: tests for quoted fields, CRLF, BOM, limits; worker parse of a 50,000-row file keeps main thread responsive (measured and recorded).
- [ ] P3.4 `buildWorld` for Mode A and Mode B, producing identical worlds for equivalent data.
  - Deps: P3.2, P2.2. Req: R-2.1. Done when: equivalence test with the sample dataset in both modes; datasetHash input (canonical World) stable.
- [ ] P3.5 Import UI: mode choice, file pickers, column mapping with suggestions, preview, issue table, confirm/cancel, persistence on confirm only.
  - Deps: P3.3, P3.4, P1.4. Req: R-2.3, R-2.6. Done when: component tests for required-field blocking, duplicate column mapping blocked, preview counts, cancel writes nothing; manual import with a malformed file shows an error panel, no console errors.
- [ ] P3.6 "Load sample" action through the real importer path, and CSV export with formula-injection guard.
  - Deps: P3.5, P2.3. Req: R-2.7 AC6, R-2.8. Done when: sample loads in one click; export then re-import reproduces the same world; export test for `=`, `+`, `-`, `@`.
- [ ] P3.7 Stored worlds list and switcher (pending Q8).
  - Deps: P3.5. Req: R-1.2. Done when: create, switch, delete world; reload restores active world.

## P4. Graph processing and algorithms

- [ ] P4.1 Iterative BFS (multi-source, parent pointers), shortest path, deterministic neighbour ordering.
  - Deps: P2.2. Req: R-3.3, R-6.2, R-6.3. Done when: fixtures (chain, diamond, fan-out, cycle, disconnected) with hand-computed results; fast-check oracle against naive DFS reachability.
- [ ] P4.2 Weak components, cycle detection, topological layering, degree stats.
  - Deps: P2.2. Req: R-3.3. Done when: unit tests plus cyclic-input termination test.
- [ ] P4.3 Benchmark fixtures at 500, 2,000, 5,000 nodes and a performance test.
  - Deps: P4.1, P4.2. Req: R-3.3 AC3, R-6.8. Done when: measured timings recorded, thresholds enforced as tests with generous margins.

## P5. Interactive World Explorer

- [ ] P5.1 Flow adapter (core to React Flow view-model) and dagre layout wrapper.
  - Deps: P4.2, P1.2. Req: R-4.1, R-4.2. Done when: pure-function tests for counts, determinism, DAG left-to-right ordering, cycle tolerance.
- [ ] P5.2 Explorer canvas: custom node and edge components, arrowheads, zoom/pan/fit/minimap, type colours and icons, legend.
  - Deps: P5.1. Req: R-4.1, R-4.3, R-4.7. Done when: screenshot checks at 3 sizes; contrast check on palette; manual run on the sample.
- [ ] P5.3 Selection, relationship highlighting, dimming, Escape to clear.
  - Deps: P5.2. Req: R-4.4. Done when: component test asserts highlighted set equals neighbour set.
- [ ] P5.4 Search with result list, centre-on-select.
  - Deps: P5.2. Req: R-4.5. Done when: unit tests for matching; 5,000-entity timing test.
- [ ] P5.5 Filters by entity and relationship type with counts and reset.
  - Deps: P5.2. Req: R-4.6. Done when: tests for hidden nodes removing touching edges; filters do not affect simulation (checked later in P7).
- [ ] P5.6 Node dragging with persisted positions and "Reset layout".
  - Deps: P5.2, P1.4. Req: R-4.2 AC4. Done when: positions survive reload.
- [ ] P5.7 Keyboard navigation and accessible names; help popover.
  - Deps: P5.3. Req: R-4.9, R-1.5. Done when: Playwright keyboard-only selection test; axe has no serious violations.
- [ ] P5.8 Scale handling: visible-only rendering, edge-label zoom threshold, "too large" panel above 2,000 nodes.
  - Deps: P5.2, P4.3. Req: R-4.10. Done when: benchmark results at 500 and 2,000 nodes recorded in the PR.
- [ ] P5.9 Dashboard.
  - Deps: P3.6, P1.2. Req: R-12.1. Done when: counts equal graph counts (test); empty states; provenance section shows empty state until P11.

## P6. Entity Inspector

- [ ] P6.1 Inspector panel: identity, description, attributes, incoming/outgoing relationships, connected entities, empty states, collapse of long lists, navigation by click.
  - Deps: P5.3. Req: R-5.1. Done when: counts equal graph degrees; XSS payload attribute renders as text.
- [ ] P6.2 Inspector action hooks ("Disrupt this entity", "Anchor an event"), placeholders until P7/P11.
  - Deps: P6.1. Req: R-5.3.

## P7. Scenario Lab

- [ ] P7.1 `propagate`: affected entities, hops, paths, affected relationships, determinism.
  - Deps: P4.1. Req: R-6.2, R-6.3. Done when: fixture expectations; reset equality test (world deeply equal before and after); sink-disruption test.
- [ ] P7.2 Alternatives: remaining upstream path analysis and substitute candidates.
  - Deps: P7.1. Req: R-6.4. Done when: diamond and chain fixtures; sample-dataset expectations (dual-source battery, single-source camera); forbidden-wording test.
- [ ] P7.3 Compare data: before/after counts, components, diff table model.
  - Deps: P7.1. Req: R-6.5 AC2. Done when: unit tests with hand-computed values.
- [ ] P7.4 Assumptions/limitations constants and forbidden-term scan (shared by UI and report).
  - Deps: P1.3. Req: R-1.4, R-6.7. Done when: scan test passes; component test finds all six statements.
- [ ] P7.5 Scenario Lab UI: pick entities, select flow types, run, result summary, assumptions block, reset.
  - Deps: P7.1, P7.2, P7.4, P5.3. Req: R-6.1, R-6.6, R-6.7. Done when: component tests; Playwright flow "disable battery supplier then reset"; duplicates ignored.
- [ ] P7.6 Explorer integration: disrupted/affected/retains-path styling (colour, icon, text), edge styling, inspector scenario section (R-5.2).
  - Deps: P7.5, P6.1. Req: R-4.8, R-5.2. Done when: styled-set equals result sets (adapter test); path shown in inspector is valid.
- [ ] P7.7 Compare view: toggle Original/Simulated plus diff table. Side-by-side only if P5.8 benchmarks allow.
  - Deps: P7.3, P7.6. Req: R-6.5. Done when: switching to Original shows no disruption styling (test).
- [ ] P7.8 **[GATE]** Demo review of Scenario Lab on the sample, wording check with you.
  - Deps: P7.7.

## P8. Impact Report

- [ ] P8.1 `buildReport` and plain-language summary templates.
  - Deps: P7.2, P7.4. Req: R-7.1. Done when: every count equals list length (test); zero-affected scenario; wording scan.
- [ ] P8.2 Report view with glossary tooltips, entity links back to Explorer, print styles.
  - Deps: P8.1, P6.1. Req: R-7.1 AC2, R-7.2. Done when: click-through test selects the entity in the Explorer.
- [ ] P8.3 Deterministic JSON and Markdown export.
  - Deps: P8.1. Req: R-7.3. Done when: snapshot tests; byte-identical repeat export.

## P9. Solidity provenance contract (parallel with P3 to P8)

- [ ] P9.1 **[USER]** Confirm Q1 and Q4. Verify current Base documentation for chain id, RPC, explorer, faucet pointers, and Hardhat 3 (or Foundry) workflow. Record sources.
  - Deps: P1.1.
- [ ] P9.2 Contract workspace with pinned Solidity and toolchain, `ProvenanceRegistry` implementation.
  - Deps: P9.1. Req: R-11.1.
- [ ] P9.3 Contract tests: success and event args, duplicate revert, cross-sender independence, front-run scenario, zero hash, ETH rejection, timestamp, unknown getAnchor, gas report.
  - Deps: P9.2. Req: R-11.1 AC1, AC2, AC5. Done when: all pass locally on the toolchain's in-memory chain.
- [ ] P9.4 Static analysis (Slither or equivalent) and written review notes.
  - Deps: P9.2. Req: R-11.1 AC4. Done when: report committed; no unresolved high/medium.
- [ ] P9.5 Typed ABI export and compiled artifact checked in.
  - Deps: P9.3. Done when: TypeScript ABI compiles and a test calls `encodeFunctionData` and asserts calldata length is 36 bytes.

## P10. Base Sepolia deployment (blocked on user)

- [ ] P10.1 **[USER]** Answer Q2 and Q5; provide funded deployer approach; get testnet ETH.
- [ ] P10.2 Deployment script writing `deployments/base-sepolia.json` from real receipts; `.env.example` with no secrets.
  - Deps: P9.5, P10.1. Req: R-11.2 AC1, AC2. Done when: dry run on a local chain passes.
- [ ] P10.3 **[USER or me with your key]** Execute deployment to Base Sepolia, verify source on Basescan.
  - Deps: P10.2. Req: R-11.2 AC2, AC3. Done when: real address, tx hash, block recorded in file; Basescan page shows verified source; I paste the actual explorer link in the PR.
- [ ] P10.4 Live smoke script: anchor a test hash, read with `getAnchor`, attempt duplicate and confirm revert.
  - Deps: P10.3. Req: R-11.2 AC4. Done when: real transaction hashes recorded in `deployments/`; script output committed as a log.
- [ ] P10.5 Enable "live anchoring" copy in README and UI only after P10.4.
  - Deps: P10.4. Req: R-11.2 AC6.

## P11. Event model, wallet connectivity, transactions

- [ ] P11.1 Canonical JSON (JCS subset) with integer-only guard and NFC normalization; known-answer vectors.
  - Deps: P2.1. Req: R-8.2. Done when: key-order property test; NFC/NFD test; float/NaN rejection; fixed vectors.
- [ ] P11.2 Event types and payload builders (three types), salt generation, hashing via injected keccak.
  - Deps: P11.1, P7.1, P3.4. Req: R-8.1, R-8.3 to R-8.5. Done when: same data + different salt gives different hashes; cross-check with a second Keccak implementation; datasetHash equal for both import modes.
- [ ] P11.3 Status state machine with allowed/disallowed transition tests; persistence of events in IndexedDB.
  - Deps: P11.2, P1.4. Req: R-8.7. Done when: exhaustive transition test table; verified-gating type test.
- [ ] P11.4 Provenance UI (local only): create event for an entity, scenario report, dataset; payload viewer; status chips; salt warning; bundle export.
  - Deps: P11.3, P8.1, P6.2. Req: R-8.1 AC1, R-8.4 AC3, R-10.3. Done when: events can be created and exported with no wallet and are shown as `local`, never as anchored.
- [ ] P11.5 Chain config, public client, and read-only helpers (`getCode`, `getAnchor`) with typed errors.
  - Deps: P9.5. Req: R-8.8, R-9.3 AC3. Done when: mocked-client tests for each error mapping; unconfigured address disables anchoring with the right message.
- [ ] P11.6 Wallet module: EIP-6963 discovery, connect on click only, chain switch/add, event listeners, disconnect.
  - Deps: P11.5. Req: R-9.1, R-9.2. Done when: mocked provider tests for no wallet, wrong chain, 4902 add flow, accountsChanged, chainChanged, disconnect.
- [ ] P11.7 Anchor pipeline: precheck, simulate, write, persist `submitted` immediately, receipt wait, `confirmed`/`failed`; resume on reload.
  - Deps: P11.3, P11.6. Req: R-9.3, R-9.4, R-8.6. Done when: mocked tests for rejection 4001, insufficient funds, simulate revert, tx revert, timeout, wallet disconnect mid-flow, account change, reload resume; calldata test asserts exactly one 32-byte argument.
- [ ] P11.8 Anchoring UI: wallet chip, connect/switch buttons, pre-sign publication dialog, progress, tx hash, Basescan links, error messages.
  - Deps: P11.7, P11.4. Req: R-8.8, R-9.x. Done when: component tests; links use `rel="noopener noreferrer"`; non-wallet features unaffected when no wallet.
- [ ] P11.9 Live end-to-end anchor from the UI on Base Sepolia (manual with MetaMask), results recorded.
  - Deps: P11.8, P10.4. Req: R-9.4. Done when: manual checklist completed with real tx hash and explorer screenshot link.

## P12. Event integrity verification

- [ ] P12.1 Verification function (recompute, read `getAnchor`, compare, `VerificationResult` union).
  - Deps: P11.2, P11.5. Req: R-10.1. Done when: mocked-client tests for match, local tamper mismatch, not found, wrong chain, wrong contract, RPC error.
- [ ] P12.2 Verification UI: verify button, result view with submitter, block time, meaning/limits text; "Verified" label gating.
  - Deps: P12.1, P11.4. Req: R-8.7, R-10.2. Done when: static check that "Verified" renders only from `match`; text present.
- [ ] P12.3 Bundle import and verification without local state, including tampered-bundle test.
  - Deps: P12.1. Req: R-10.1 AC6, R-10.3. Done when: tampered payload gives mismatch; wrong chain rejected.
- [ ] P12.4 Live verification against the deployed contract for the P11.9 event; also after a page reload; also from an imported bundle in a fresh browser profile.
  - Deps: P12.3, P11.9. Done when: results recorded with real hashes.
- [ ] P12.5 Dashboard and Inspector provenance integration (R-5.1 provenance section, R-12.1 provenance summary).
  - Deps: P12.2, P5.9, P6.1.

## P13. Testing, error handling, security review

- [ ] P13.1 Global error boundary, error taxonomy audit, no raw stack traces in UI.
  - Deps: P11.8. Req: R-9.3 AC5, R-2.4 AC2.
- [ ] P13.2 Playwright E2E: sample to explore to disrupt to report to reset; import with errors; offline-with-no-network-requests check; keyboard path.
  - Deps: P8.2, P7.7. Req: R-1.1, R-1.5.
- [ ] P13.3 CSV security tests: prototype keys, HTML payloads, huge cells, bidi characters, formula export.
  - Deps: P3.6. Req: §10.1.
- [ ] P13.4 Security review pass: CSP, dependency audit, secrets scan, wallet flow review against §10.2, contract notes. Written findings in `docs/security-review.md`.
  - Deps: P12.5. 
- [ ] P13.5 Requirements traceability check: every R-x.y AC maps to a test or recorded manual check; gaps listed.
  - Deps: P13.2, P13.4.
- [ ] P13.6 **[GATE]** Review results with you; unresolved items listed honestly.

## P14. Interface refinement and deployment

- [ ] P14.1 Visual polish, responsive layout to 768 px, empty and loading states, copy review for wording rules.
  - Deps: P13.1.
- [ ] P14.2 Vercel configuration: static build, security headers/CSP, environment variables (`VITE_REGISTRY_ADDRESS`, `VITE_RPC_URL`).
  - Deps: P13.4. **[USER]** Q10 (account and repo connection).
- [ ] P14.3 Preview deployment test: wallet connect and anchor/verify on the deployed URL with CSP active.
  - Deps: P14.2, P11.9.
- [ ] P14.4 Documentation: README (what is real vs synthetic), user guide, limitations, contract and deployment record, "delete my local data".
  - Deps: P14.3.
- [ ] P14.5 **[GATE]** Final acceptance review against `requirements.md`.

## Suggested order and parallelism
1. P1 then P2, P4 in parallel with P3.
2. P9 can start right after P1.1 and P9.1, in parallel with everything through P8.
3. P5 to P8 follow P4. P11.1 to P11.3 can start after P2.
4. P10 starts when you answer Q1, Q2, Q5 and have testnet ETH.
5. P11.5 onward needs P9.5. Live tests (P11.9, P12.4) need P10.4.
6. P13 and P14 last.

## First review checkpoint
After you approve these three documents, I propose starting with P1.1 to P1.3, P2.1 to P2.3, and P9.1 (waiting on your answers to Q1, Q4).
