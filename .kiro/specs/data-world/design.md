# Data World: Technical Design

Status: DRAFT for review. Refers to requirement IDs in `requirements.md`. No code exists yet.

## 1. Stack recommendation

Versions below were read from the npm registry on 2026-12-01. Peer ranges were checked where noted. They must be re-checked at install time.

| Concern | Choice | Version seen | Notes |
|---|---|---|---|
| UI | React | 19.3.1 | Function components, hooks. |
| Language | TypeScript | 7.0.2 latest | **Unverified toolchain fit.** Task P1.1 tests it. Fallback: newest 5.x/6.x. Strict mode on. |
| Build | Vite | 8.4.0 | Requires Node `^20.19 || >=22.12`. Sandbox has Node 22.23. |
| React plugin | @vitejs/plugin-react | 6.3.0 | Peer: `vite ^8`. Matches. |
| Styling | Tailwind CSS + @tailwindcss/vite | 4.3.5 | Plugin peer includes Vite 8. |
| Icons | lucide-react | 1.85.0 | Import icons individually for tree-shaking. |
| Graph rendering | @xyflow/react | 13.0.3 | Peer `react >=18`. Package name changed from `reactflow`; use the new one. |
| Layout | dagre (`@dagrejs/dagre`) | to verify | Small, deterministic layered layout. Alternative: ELK (larger, async). Pick dagre unless benchmarks at 2,000 nodes fail. |
| CSV | papaparse | 5.7.1 | Worker mode. |
| Blockchain client | viem | 2.58.8 | Public/wallet clients, `simulateContract`, `keccak256`. |
| Wallet | EIP-1193 / EIP-6963 injected provider | n/a | MetaMask is the documented wallet. No wallet SDK (wagmi, RainbowKit, WalletConnect) to avoid dependencies; viem's `custom(window.ethereum)` transport is enough. |
| Local storage | idb | 8.0.4 | Thin typed wrapper over IndexedDB. |
| Tests | vitest | 5.1.2 | Peer vite `^6.4 || ^7 || ^8`. Matches. |
| Component tests | @testing-library/react, jsdom or happy-dom | to verify | |
| Browser/E2E | Playwright | to verify | For no-network test, accessibility (axe), perf notes. |
| IndexedDB tests | fake-indexeddb | 6.2.8 | |
| Contracts | Solidity 0.8.x (pin latest stable at implementation; solc 0.8.39 seen) | | |
| Contract tooling | Hardhat 3 + viem toolbox (**pending Q1**) | 3.23.0 | Alternative Foundry. |
| Static analysis | Slither | | Run locally; results recorded in the repo. |
| Deploy (web) | Vercel static hosting | | No server functions. |

### Deviations from the proposed stack
None are major. Differences from the brief: (1) dagre added for layout because React Flow does not lay out nodes; (2) idb added as a small IndexedDB wrapper; (3) Playwright and fake-indexeddb added as dev tools; (4) Slither for contract analysis. Each is justified by a requirement.

### Libraries deliberately not used
wagmi/RainbowKit/WalletConnect (extra weight; one wallet type suffices), Redux (state is small), react-router (see 3.2), a UI kit (Tailwind plus small components), Zod (hand-written validators keep the core dependency-free; revisit if validation grows).

## 2. Architecture

Layered modules with one-way dependencies. Arrows mean "may import".

```
 ui (React) ──► state (hooks/stores) ──► services ──► core
                                   │          │
                                   │          ├─► chain (viem)   ──► core/events
                                   │          └─► storage (idb)  ──► core
 viz (React Flow adapter) ──► core (read only)
```

```
src/
  core/                 # pure TS, no React, no viem, no DOM
    model/              # Entity, Relationship, World, Scenario types, schema versions
    graph/              # build, index, bfs, shortestPath, components, layering, cycles
    ingest/             # normalize, validate, mapping, buildWorldFromRows (no Papa, no File)
    simulation/         # propagate, alternatives, compare
    impact/             # buildReport, renderMarkdown, summary text
    events/             # event types, canonicalize (JCS), hash inputs, status state machine
  adapters/
    csv/                # Papa Parse worker wrapper, file guards
    layout/             # dagre wrapper -> positions
    flow/               # core graph -> React Flow nodes/edges view-model
    storage/            # IndexedDB repositories (worlds, positions, scenarios, events)
    chain/              # viem clients, wallet discovery, registry ABI, tx pipeline, verification
  app/                  # React: routes/views, components, hooks, stores
  contracts/            # Solidity, tests, deploy scripts, deployments/*.json (separate package)
  data/sample/          # sample entities.csv, relationships.csv, README (synthetic)
```

Enforced rules (R-3.1): an automated dependency test fails if `core/**` imports `react`, `@xyflow/react`, `viem`, `idb`, `papaparse`, or any DOM global. `core/events` takes `keccak256` through an injected function so hashing logic is testable and the viem import stays in `adapters/chain`. (viem is still the only implementation used at runtime.)

## 3. Application design

### 3.1 State
- `WorldStore` (active world, list of stored worlds), `ScenarioStore` (draft disruptions, last result), `ViewStore` (filters, selection, search, layout positions), `ProvenanceStore` (events, tx progress), `WalletStore` (account, chain, availability).
- Implementation: small React context plus `useSyncExternalStore`-style stores, or Zustand if boilerplate grows. Default: no extra library; decide in task P1.4.
- The core graph is immutable. Scenario results are derived values (`simulate(world, disruptions, options) -> ScenarioResult`) memoized by input. The Explorer's "simulated" view is `world + ScenarioResult`, never a mutated copy.

### 3.2 Navigation
Single-page app with a left rail: Dashboard, World Explorer, Import, Scenario Lab, Reports, Provenance. The Explorer is the default. Use simple state-driven view switching with hash URLs (`#/explorer`); no router library. Entity selection is shared state so the inspector (right panel) works across views.

### 3.3 Layout of the Explorer screen
Centre: canvas. Top bar: search, filters button, fit, compare toggle, wallet chip. Left: type legend and filters. Right: inspector (collapsible). Bottom drawer: Scenario Lab summary strip when a scenario is active. Scenario Lab configuration is a panel in the Explorer's right area or its own view; the Impact Report opens as a full view with "Show in Explorer" links.

### 3.4 Visual language
Dark neutral base (slate 900 to 950) for the canvas with blue (accent) primary; light theme using white surfaces and the same blue. Node style: rounded rectangle, icon from Lucide per type, type colour on a left stripe. State encoding: disrupted = red ring plus "power-off" icon; affected = amber dashed ring plus "alert" icon; retains alternative = blue dot with "git-branch" icon; baseline = none. Colour plus icon plus text label in the inspector (R-1.5 AC3). The type palette is a fixed, contrast-checked list.

## 4. Data model

```ts
type EntityId = string; type RelId = string;

interface Entity {
  id: EntityId;
  type: string;                // normalized slug, e.g. "battery_supplier"
  typeLabel: string;           // original display label
  name: string;
  description?: string;
  attributes: Record<string, string>;  // stored as Map-like plain object created with Object.create(null) or as [k,v][] in serialization
  state: 'operational';        // baseline always operational; other states exist only in scenario results
}

interface Relationship {
  id: RelId;
  type: string; typeLabel: string;
  source: EntityId; destination: EntityId;
  attributes: Record<string,string>;
}

interface World {
  id: string; name: string; sourceLabel: string; isSynthetic: boolean;
  createdAt: number; schemaVersion: 1;
  entities: Entity[]; relationships: Relationship[];   // sorted by id for determinism
  datasetHash?: Hex;
  flowTypes: string[];         // relationship types that propagate
}

interface Scenario {
  id: string; worldId: string; createdAt: number;
  changes: ScenarioChange[];   // v1: { kind: 'set_state', entityId, state: 'offline' }
  options: { flowTypes: string[] };
}

interface ScenarioResult {
  scenarioId: string; worldDatasetHash: Hex;
  disrupted: EntityId[];
  affected: { id: EntityId; hops: number; path: EntityId[]; viaRelationships: RelId[]; upstream: 'has_remaining_path' | 'no_remaining_path' }[];
  affectedRelationships: RelId[];
  substitutes: { disrupted: EntityId; downstream: EntityId; candidates: EntityId[] }[];
  diff: { reachableFromSourcesBefore: number; reachableFromSourcesAfter: number; componentsBefore: number; componentsAfter: number };
  assumptions: string[]; limitations: string[];
}

interface ProvenanceEvent {
  id: string; type: 'scenario_report'|'entity_state_change'|'dataset_snapshot';
  worldId: string; entityId?: EntityId;
  payload: CanonicalPayload; canonicalJson: string; salt: Hex; eventHash: Hex;
  status: 'local'|'submitted'|'confirmed'|'verified'|'rejected'|'failed'|'mismatch'|'not_found';
  chain?: { chainId: 84532; contract: Address; submitter: Address; txHash?: Hex; blockNumber?: string; anchoredAt?: number };
  lastVerification?: { at: number; block: string; result: 'match'|'mismatch'|'not_found' };
}
```

Notes:
- `state: 'operational'` in the World is fixed. Disruptions live in the Scenario, so "reset" cannot leave residue (R-6.2 AC5). The brief's "operational states" are satisfied by baseline `operational` and scenario states `offline`, `affected`, and derived `retains path`. The data model keeps `state` as a union so later states (degraded) can be added.
- Attribute maps: parsing uses `Object.create(null)` or `Map`, and serialization uses sorted entry arrays, to avoid prototype issues (R-2.5 AC2).
- Block numbers and big values stored as decimal strings (no JS float/BigInt JSON problems).
- IndexedDB stores: `worlds`, `positions` (worldId, entityId, x, y), `scenarios`, `events`, `meta` (schema version, config).

## 5. Ingestion pipeline

```
File ─► guards (size, type) ─► Papa Parse (worker, header option) ─► rows[]
     ─► mapping (user-confirmed ColumnMapping) ─► normalize ─► validate ─► IssueList
     ─► buildWorld (dedupe, ids, derive entities in Mode B) ─► preview ─► commit to storage
```

- `ColumnMapping` is a plain object: `{ mode: 'entities+relationships'|'edge-list', entities?: {...}, relationships?: {...} }`.
- Validation is a pure function `validate(rows, mapping) -> { world | null, issues }`. Issues carry `severity`, `file`, `row`, `column`, `code`, `message`.
- Limits: 10 MB, 50,000 rows, 1,000 characters per cell (truncate with warning), 200 columns.
- Papa Parse is configured with `skipEmptyLines: 'greedy'`, `header: true` or generated headers, and `dynamicTyping: false`: every cell stays a string so ids like `007` survive.
- The Papa Parse worker is created by Papa's built-in `worker: true`. If this conflicts with Vite bundling in task P3, use a module worker wrapping the parse call. Note: Papa's worker mode may not support streaming callbacks the same way; confirm in the task.
- Export sanitizes formula-leading characters (R-2.8).

Sample dataset design (R-2.7): about 50 entities, layered: raw material suppliers (lithium, cobalt, silicon, rare earths, aluminium) to component makers (display panels x2, batteries x3, processors x2, camera modules x2, memory, chassis) to assembly facilities (x3) to warehouses (x3) to distribution centres (x4) to retail destinations (x8) with 2 product entities (models) linked by `assembles` from assembly facilities. Deliberate conditions: dual-source battery path, single-source camera path, one multi-hop path of 5+ edges. A test file lists expected outcomes for several disruptions (computed by hand and then asserted), so changing the dataset forces a conscious test update.
All names are fictional ("Northfield Cells Ltd (synthetic)"); a test checks a brand denylist.

## 6. Graph and algorithms

Data structure: `GraphIndex` built once per world: `out: Map<EntityId, RelId[]>`, `in: Map<...>`, id lookup `Map`, all sorted by id for determinism. Flow-filtered views are produced by a predicate, not by copying.

| Algorithm | Use | Complexity | Notes |
|---|---|---|---|
| BFS multi-source forward | Affected set, hop distance, shortest dependency path (parent pointers) | O(V+E) | Neighbours visited in id order, giving deterministic tie-breaks (R-6.3 AC2). Disrupted nodes are enqueued with distance 0 and are not re-added to affected. |
| BFS from sources, excluding disrupted | "Remaining upstream path": every entity reachable from source entities (in-degree 0 over flow edges) without entering a disrupted entity | O(V+E) | One pass gives the answer for all affected entities. A source entity that is itself disrupted is excluded. |
| Substitute candidates | For each disrupted D and each direct out-neighbour X (flow), list in-neighbours of X that are non-disrupted and have the same `type` as D | O(deg) | Pure structure. Reported as "candidates", never as "backup". |
| Weak components | Compare network before and after removing disrupted nodes | O(V+E) | Union-find or BFS over undirected view. |
| Cycle detection | Warn when graph is cyclic; layout fallback | O(V+E) | Iterative DFS (no recursion depth issues at 50,000 nodes). |
| Topological layering | Layer assignment for layout fallback and tests | O(V+E) | Kahn's algorithm; leftover nodes (cycles) get placed by dagre's own feedback arc handling. |
| Unweighted shortest path | Inspector paths, user "path between" later | O(V+E) | |

Iterative implementations only (explicit queues/stacks) to avoid stack overflow. Sources with in-degree 0 may include isolated nodes; isolated entities are excluded from "reachable from sources" counts only if they have no edges, and the report states this definition.

Semantics boundary (R-6.4, R-1.4): the simulation outputs *connectivity facts*. It deliberately has no concept of quantity, AND/OR component dependency, or time. This is stated in the result type's `assumptions`/`limitations`, sourced from one constants file used by both the UI and the report so wording cannot drift.

## 7. Visualization adapter

- `adapters/flow` converts `(World, ViewState, ScenarioResult | null)` to React Flow `nodes` and `edges`. It is a pure function covered by tests (counts, styles, filter behaviour).
- Custom node component renders icon, name, type stripe, and state badge. Custom edge style via `style`/`className` props and `markerEnd` arrowheads.
- Layout: `dagre` run with `rankdir: 'LR'`, fixed node dimensions, deterministic ordering by id. Runs in the main thread under 500 nodes; for 2,000 nodes, measure and, if over about 300 ms, move to a worker. Manual drag positions override computed ones and are saved.
- Performance: `onlyRenderVisibleElements`, memoized custom nodes, edge labels hidden below a zoom threshold, minimap off above 1,000 nodes, selection changes only restyle affected nodes (via class names derived from sets) rather than rebuilding the arrays.
- Comparison view: two React Flow instances with synchronized viewport state, or a single instance with a toggle (R-6.5 AC1 fallback).
- Accessibility: nodes get `tabIndex`, `role`, `aria-label` including state. React Flow's built-in keyboard handling is used where available. The inspector's neighbour list is the primary non-pointer navigation path.

## 8. Impact report

`buildReport(world, scenario, result) -> ImpactReport` is pure and structured (JSON). Renderers: Markdown, HTML view (React), print CSS. The plain-language summary is template-based (no AI): sentences assembled from counts and entity names, with numbers taken from the result and verified by tests (R-7.1 AC1). Jargon map ("downstream", "reachable", "source entity") is a glossary rendered as tooltips and as a footer in Markdown.

## 9. Blockchain design

### 9.1 Why anchoring hashes
The chain provides a timestamped, tamper-evident, third-party-checkable commitment to an event record. The record stays local or is shared by the user as a bundle. The chain stores nothing else.

### 9.2 Contract

```solidity
// Illustrative interface only; this is not the implementation.
contract ProvenanceRegistry {
    error ZeroHash();
    error AlreadyAnchored(address submitter, bytes32 eventHash);
    event EventAnchored(address indexed submitter, bytes32 indexed eventHash, uint64 timestamp);
    function anchor(bytes32 eventHash) external;
    function getAnchor(address submitter, bytes32 eventHash) external view returns (bool exists, uint64 timestamp);
}
```

Design choices:
- Storage: `mapping(address => mapping(bytes32 => uint64))`, timestamp 0 means unset (block timestamps are never 0). One storage slot write per anchor.
- Per-submitter keying: defeats front-running of a pending anchor and squatting on someone's hash (Q4). Duplicates by the same submitter revert with `AlreadyAnchored`, so the first timestamp can never be overwritten.
- No owner, no pause, no upgrade, no payable functions, no external calls, no loops: removes whole attack classes. Reentrancy is not applicable because there are no external calls.
- The `EventAnchored` event enables log scanning; `getAnchor` is the primary verification read.
- Not stored: event type, entity ids, URIs. Those would leak business structure and add nothing to integrity.
- Residual risk: a rogue submitter can anchor a hash for fabricated data. Verification therefore states what it does and does not prove (R-10.2). Submitter identity matters, and bundles include the expected submitter.
- Replay or cross-chain: hashes are not signed messages, so replay is not an issue. The payload envelope includes a `domain` string so a hash from some other system is unlikely to collide.

### 9.3 Contract tooling and deployment
Pending Q1/Q2. Plan: tests in the toolchain's test runner; `deployments/base-sepolia.json` written by the deploy script from real receipt data; ABI exported as a `const` JSON typed with `as const` for viem; source verification on Basescan using the user's API key. Network parameters: chain id 84532, public RPC `https://sepolia.base.org` (rate-limited and for testing, so the RPC URL is configurable), explorer `https://sepolia.basescan.org`. These values must be re-confirmed against the Base documentation in task P9.1 before use.

The deployed address reaches the app through `VITE_REGISTRY_ADDRESS` (public, not secret). No private key ever enters the web app, its build, or its repo.

### 9.4 Client modules (`adapters/chain`)
- `chainConfig.ts`: chain definition, registry address, RPC, explorer URLs, confirmation count.
- `wallet.ts`: EIP-6963 discovery, `connect()` using `eth_requestAccounts` only on user action, listeners for `accountsChanged`, `chainChanged`, `disconnect`; `ensureChain()`.
- `publicClient.ts`: viem `createPublicClient` with `http(rpcUrl)` for reads and receipts. Used even when a wallet is connected, for status truth.
- `anchor.ts`: pipeline `precheck → simulate → write → watch receipt`.
  1. Precheck: configured address, `getCode` non-empty at address, wallet chain == 84532, account present.
  2. `simulateContract` (reveals reverts such as `AlreadyAnchored`).
  3. `walletClient.writeContract`; persist `submitted` with tx hash immediately on return.
  4. `waitForTransactionReceipt` with timeout; success → `confirmed` with block number; `reverted` → `failed`.
  5. On reload, `resume()` re-reads receipts for persisted `submitted` events.
- `verify.ts`: recompute from stored payload, call `getAnchor`, compare, return a discriminated `VerificationResult` (`match | mismatch | not_found | error`). Only `match` can produce `verified`.
- `errors.ts`: maps viem/wallet errors (4001, 4902, `InsufficientFundsError`, `ContractFunctionRevertedError`, timeouts, network) to typed `UserFacingError`s.

### 9.5 Event serialization and hashing (`core/events`)
- Canonical form: RFC 8785 JCS subset, integers only (validated by a type guard that rejects floats), strings NFC.
- Envelope contains `domain`, `schemaVersion`, `type`, `worldDatasetHash`, `createdAt`, `salt`, `data`.
- `scenario_report.data`: scenario id, disrupted ids, sorted affected ids, sorted affected relationship ids, flow types, and the counts (not the report prose, which is localized text). Rationale: the hash covers structured results, which are reproducible by re-running the simulation on the same dataset.
- `entity_state_change.data`: entity id, previous state, new state, optional note up to 280 chars.
- `dataset_snapshot.data`: datasetHash and counts.
- Known-answer tests fix bytes and hashes. Bumping `schemaVersion` is required for any change in canonicalization.

### 9.6 Status state machine
```
local ──submit──► submitted ──receipt ok──► confirmed ──verify match──► verified
  │                  │ reverted/dropped ─► failed
  └─ user rejects ─► rejected (retry returns to local)
any state ──verify mismatch──► mismatch       any state ──verify not found──► not_found
verified ──re-verify──► verified | mismatch | not_found
```
The verifier may run from `local` too: if an anchor already exists for the submitter (for example, imported bundle), the result is `verified` with the check details. `verified` is produced by exactly one function whose input is a `match` result (R-8.7 AC4).

### 9.7 UI states for blockchain
Provenance view lists events with status chips (icon plus text). Each event detail shows: hash, canonical payload viewer (so users see what was hashed), salt (hidden by default), network, contract, tx hash, block, explorer links, a "Verify on-chain" button, and export bundle. A confirmation dialog before signing shows the exact publication statement (R-8.6 AC2).

## 10. Security design

### 10.1 CSV and user data
| Threat | Mitigation |
|---|---|
| Huge or crafted files (DoS) | Size/row/column/cell limits before processing; worker parse; cancel button. |
| Prototype pollution via `__proto__`/`constructor` keys | Null-prototype or `Map` storage; reject these as attribute keys with a warning; test. |
| XSS from cell content | All values rendered by React as text; no `dangerouslySetInnerHTML`; strict CSP; test with HTML payloads. |
| CSV/formula injection on export | Prefix risky leading characters (R-2.8). |
| Encoding tricks, bidirectional control characters, zero-width characters in ids | Normalize NFC, strip control and bidi override characters from ids/names, warn. |
| Id collisions via case or whitespace | Ids trimmed and compared exactly; warn on ids differing only by case or whitespace. |
| Sensitive data accidentally imported then anchored | Anchoring posts only a hash; the confirmation dialog states that; no dataset content leaves the browser. |
| Data at rest | IndexedDB is unencrypted browser storage; documented. Offer "delete all local data". |

### 10.2 Wallet and transaction
- No private keys, seed phrases, or signing outside the wallet. The app never asks for them.
- Connection only on click. Request only `eth_requestAccounts`; no `personal_sign` or arbitrary signing needed.
- The transaction target is a constant from configuration, validated as a checksummed address with non-empty code. Calldata is generated from the ABI, not from strings.
- Chain id checked before simulate and again before send; mismatch aborts.
- The pre-sign dialog shows the real arguments the app will send.
- Status truth comes from the app's RPC reads, not from wallet claims.
- Handle `accountsChanged` mid-flow; do not reuse a stale account.
- Rejections and errors never leave the app in a half-state: persist before and after each step.
- No unlimited approvals exist because there are no tokens.
- Phishing/spoofed provider: EIP-6963 lists providers by name and icon; the user chooses; app displays the selected provider name.
- RPC trust: a malicious RPC could lie about reads. Mitigation: display the RPC host, allow changing it, and show the explorer link so users can cross-check. Documented limitation.
- Reorgs: on Base L2 at 1 confirmation a shallow reorg is conceivable; the confirmation threshold is a constant, and `verified` re-reads at verification time.

### 10.3 Smart contract
Minimal surface (see 9.2), custom errors, Solidity pinned, checks-effects-interactions trivially satisfied, no external calls, tests for duplicate handling and front-running, Slither run, optional second-reviewer pass by you. The contract is immutable, so a mistake means redeploying a new address and updating configuration; the app records the contract address with each event so old events stay verifiable against the old contract. Event bundles must carry the contract address.

### 10.4 Event hashing
Canonicalization bugs are integrity bugs. Mitigations: restricted type set, known-answer vectors, cross-implementation check, property tests, schema versioning, domain separation string, salt for guess resistance. The hash covers `worldDatasetHash`, so changes to the dataset after anchoring are detectable.

### 10.5 Web app and supply chain
- Strict CSP on Vercel (`default-src 'self'`; `connect-src 'self' <rpc host>` plus wallet is not subject to CSP; `img-src 'self' data:`; no inline script), `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`.
- Commit lockfile, run `npm audit` in CI, pin exact versions, review new dependencies, no postinstall-script packages without review.
- Environment variables with the `VITE_` prefix are public by design. Only the contract address and RPC URL use that prefix. The deployer key and Basescan key live in a non-committed `.env` outside the web build, and `.gitignore` plus a secret-scan check in CI protect them.
- Third-party RPC URLs with API keys would be public in a static app; use the keyless public endpoint or accept that limitation.

## 11. Testing strategy

| Layer | Tooling | What is tested | Requirements |
|---|---|---|---|
| Core unit | Vitest | Normalize, validate, graph build, BFS, shortest path, components, cycles, simulation, alternatives, compare, report, canonicalization, hash, state machine | R-2.x, R-3.x, R-6.x, R-7.x, R-8.x |
| Property-based | Vitest + fast-check (dev dep, to verify) | Serialization round trip, key-order independence, BFS invariants (affected = reachable set from naive DFS oracle), reset equality | R-3.2, R-6.2, R-8.2 |
| Fixtures | Hand-built graphs (chain, diamond, fan-out, cycle, disconnected, self-loop, single-source) with expected sets | Disruption propagation and alternatives | R-6.2 to R-6.4 |
| Sample dataset | Vitest | Counts, integrity, type-pair table, brand denylist, expected disruption outcomes | R-2.7 |
| Storage | Vitest + fake-indexeddb | Persistence, version guard, quota fallback | R-1.2 |
| Component | Testing Library | Mapping UI, preview, inspector, assumptions block, status chips, "Verified" label gating, XSS payload rendering | R-2.3, R-5.1, R-6.7, R-8.7 |
| E2E | Playwright | Load sample, explore, search, filter, disrupt battery supplier, compare, reset, report, offline mode no network requests; axe checks | R-1.1, R-1.5, R-4.x, R-6.x |
| Contract | Toolchain tests | All R-11.1 ACs, gas report, Slither | R-11.1 |
| Chain adapter, mocked | Vitest with a mocked EIP-1193 provider and mocked public client | Rejection (4001), wrong chain, switch/add chain, insufficient funds, revert, timeout, account change, disconnect mid-flow, resume after reload | R-9.x |
| Chain, live | Scripted test run by you or me with your funded key; opt-in (`RUN_LIVE_TESTS=1`), never in default CI | Deploy, anchor, `getAnchor` read, duplicate revert, event log read, app-level verify against the real contract | R-11.2, R-10.1 |
| Manual wallet check | Checklist with MetaMask | Connect, switch network, reject, confirm, reload during pending, disconnect | R-9.x |

"Build succeeds" is not accepted as evidence of any requirement. Each task lists the specific tests that must pass. Live-chain claims in the README and UI are made only after the live test records real transaction hashes in `deployments/` and a test-run log.

## 12. Technical risks

| Risk | Impact | Mitigation |
|---|---|---|
| TypeScript 7 and tooling compatibility | Build or type-check failures | Spike in P1.1, fallback to 5.x/6.x |
| React Flow performance at 2,000 nodes | Sluggish UI | Visible-only rendering, cheap nodes, benchmarks in P5, threshold panel |
| Layout quality on dense graphs | Unreadable canvas | dagre first, filtering, measured fallback to ELK |
| Meaning of "alternative paths" is ambiguous | Overclaiming | Structural definitions R-6.4 plus fixed limitation text |
| Hash canonicalization mistakes | False mismatch or false verification | Restricted types, known-answer tests, cross-check |
| User loses local record (salt) | Cannot verify later | Bundle export, prominent warning, backup button |
| Base Sepolia public RPC rate limits or outages | Verification and receipts fail | Configurable RPC, clear error with retry, no silent success |
| Testnet resets or deprecation | Anchors could disappear | Documented. This is a testnet, not durable storage. Verification surfaces `not_found` honestly |
| Faucet access | Blocks deployment | User responsibility (Q2); free faucets are rate limited |
| Wallet differences | Fewer wallets work | MetaMask is the supported one; others "best effort" |
| Papa Parse worker and Vite | Build issue | Fallback to module worker, validated in P3 |
| Vercel CSP vs. wallet and RPC | Blocked connects | Allowlist RPC host in `connect-src`; test on preview deployment |
| Scope growth | Delays | Section 12 simplifications in requirements and a change log in the spec |

## 13. Dependency graph between phases

```
P1 Foundation ─► P2 Model+Sample ─► P3 Import ─┐
                      │                       │
                      └──► P4 Graph algos ────┼─► P5 Explorer ─► P6 Inspector ─► P7 Scenario Lab ─► P8 Impact Report
                                              │                                             │
P9 Solidity contract (independent of P3–P8, depends only on P1) ─► P10 Deploy (needs user, Q2)
                                                                      │
P2/P4 (canonical model) ─► P11a Event model & hashing (pure) ───────────┤
                                                                      ▼
                    P11b Wallet+tx ─► P12 Verification ─► P13 Test/security review ─► P14 Polish + deploy
```
P9 and P11a can proceed in parallel with P3 to P8. P10 is blocked on your answers to Q1, Q2, and Q5.
