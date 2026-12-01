# Data World: Requirements

Status: DRAFT for review. No application code, contract, or deployment exists yet.

## 0. How to read this document

- Requirement IDs (R-x.y) are referenced by `design.md` and `tasks.md`.
- "SHALL" marks a testable requirement. Each has numbered acceptance criteria (AC).
- Items marked **[DECISION]** are choices I made that you should confirm. Items marked **[QUESTION]** are listed in section 13 and need your answer before the affected work starts.

## 1. Glossary

| Term | Meaning |
|---|---|
| World | One loaded dataset converted to the internal graph model. |
| Entity | A node. Has id, type, name, attributes, operational state. |
| Relationship | A directed edge from a source entity to a destination entity, with a type and attributes. |
| Flow direction | Edge direction. For supply relationships, source supplies/ships to destination. "Downstream" means following edges forward. "Upstream" means following them backward. |
| Scenario | A set of disruptions applied to a World, plus the computed result. The World's stored baseline is never mutated by a scenario. |
| Disruption | Marking an entity `offline` inside a scenario. |
| Affected entity | An entity reachable downstream from a disrupted entity through traversable relationships. It is *exposed* to the disruption by graph connectivity. It is not a claim of shortage or delay. |
| Provenance event | A supported record (see R-8.1) that can be hashed and anchored. |
| Anchor | A hash stored in the provenance contract on Base Sepolia. |
| Salt | Random 32-byte value stored locally and included in the hashed payload so low-entropy events cannot be guessed from the on-chain hash. |

## 2. Scope statement

In scope: everything in the product brief, including real Base Sepolia anchoring. Nothing has been removed. Section 12 lists simplifications within scope, each with its exact boundary.

Out of scope (per brief): tokens, NFTs, payments, multi-chain, 3D, user accounts, paid backend or paid APIs, claims of inventory, production, delay or financial impact.

## 3. Cross-cutting requirements

**R-1.1 Local-first operation.** The app SHALL run all import, graph, simulation, and reporting features with no backend and no wallet.
- AC1: With network disabled after initial load and no wallet extension, a user can load the sample world, explore, run a scenario, and view the report.
- AC2: Core features make zero network requests (verified in an automated browser test by asserting no outbound requests other than static assets).

**R-1.2 Persistence.** The app SHALL persist worlds, scenarios (optional save), and provenance records in IndexedDB.
- AC1: After a page reload the last active world and its provenance records are restored.
- AC2: If IndexedDB is unavailable or quota is exceeded, the app shows a clear message and continues in memory-only mode.
- AC3: A schema version is stored; an unknown newer version is refused with a message rather than corrupted.

**R-1.3 Synthetic data labelling.** The bundled dataset SHALL be labelled as synthetic demonstration data everywhere its name is shown.
- AC1: The dataset name, dashboard header, and sample CSV metadata contain "Synthetic demo data".
- AC2: No real company, brand, or product name appears in the dataset (checked by a test against a denylist of well-known brand names).

**R-1.4 Honest simulation language.** The UI and reports SHALL NOT use the words "shortage", "loss", "delay", "revenue", or "cost" as computed results.
- AC1: A test scans report templates and UI strings for those words in result contexts. Words appear only inside the limitations text.
- AC2: Every scenario result view and report shows an assumptions-and-limitations block (R-6.7).

**R-1.5 Accessibility.** Interactive controls SHALL be keyboard operable with visible focus and accessible names.
- AC1: All nodes can be reached and selected by keyboard (see R-4.9).
- AC2: Automated axe checks report no serious or critical violations on each main view.
- AC3: Status is never conveyed by colour alone (icon or text accompanies colour).

**R-1.6 Browser support.** Latest two versions of Chrome, Edge, Firefox, Safari on desktop. Layout works down to 768 px width. Wallet features require a browser with an injected EIP-1193 wallet.

## 4. Data import (module 4.2)

**R-2.1 Input modes. [DECISION]** The importer SHALL support two modes:
- Mode A: an entities CSV plus a relationships CSV.
- Mode B: a single edge-list CSV where each row is a relationship; entities are derived from the source and destination columns, with optional type/name columns for each side.

- AC1: Both modes produce the same internal World for equivalent data (test with the sample dataset expressed both ways).
- AC2: The user must choose the mode explicitly. No auto-detection of mode.

**R-2.2 Parsing.** The importer SHALL parse CSV with Papa Parse in a worker.
- AC1: Handles quoted fields, embedded commas and newlines, CRLF/LF, UTF-8 with or without BOM.
- AC2: Delimiter is comma by default; the user may pick semicolon, tab, or pipe.
- AC3: Files over 10 MB or over 50,000 rows are rejected before processing, with the limits stated in the message. **[DECISION]** limits are configurable constants.
- AC4: Parsing a 50,000-row file does not freeze the UI (main thread stays responsive; verified by a long-task measurement test).
- AC5: Non-text or binary files are rejected with a clear message.

**R-2.3 Column mapping.** The importer SHALL present a mapping step.
- Mode A entities: required `id`, `name` (optional falls back to id), `type`; optional `description`; any remaining columns selectable as attributes.
- Mode A relationships: required `source id`, `destination id`; optional `relationship type`, `relationship id`; remaining columns as attributes.
- Mode B: required `source id`, `destination id`; optional `source type`, `destination type`, `source name`, `destination name`, `relationship type`, `relationship id`; remaining columns as attributes.

- AC1: A header-name suggestion is shown per field using case-insensitive exact or simple synonym matches (e.g. "id", "source", "from"). Suggestions are editable and never silently applied without being visible.
- AC2: Import is blocked until all required fields are mapped; the unmapped fields are listed.
- AC3: One column cannot be mapped to two different required fields.
- AC4: A file with no header row can be handled by a "first row is header" toggle that generates `column_1...`.

**R-2.4 Validation.** The importer SHALL validate before import and report problems with row numbers.
- Errors (block import unless the user chooses "skip invalid rows"): empty id, duplicate entity id with conflicting content, relationship referencing an unknown entity (Mode A), empty source or destination, row column-count mismatch.
- Warnings (do not block): self-loop, duplicate relationship (same source, destination, type), unused entity (no relationships), unknown/blank type defaulted to `unknown`, over-length values truncated, numeric parse failures on attributes kept as strings.
- AC1: Each issue lists severity, 1-based CSV row number, column name, and message. Issues can be exported as text.
- AC2: A malformed file never throws an unhandled exception; the user sees an error panel.
- AC3: With "skip invalid rows" the summary states exactly how many rows were skipped.
- AC4: Identical duplicate rows are merged with a warning; conflicting duplicates are errors.

**R-2.5 Normalization.** Values SHALL be normalized deterministically.
- Trim whitespace, Unicode NFC, collapse internal whitespace in ids and types.
- Ids are case-sensitive and kept as given. Types are matched case-insensitively and stored in lower-case slug form with the original label retained for display.
- Relationship ids are generated deterministically (`rel:<source>|<type>|<destination>|<n>`) when not supplied.
- AC1: Importing the same file twice yields a byte-identical serialized World (excluding the world id and import timestamp).
- AC2: Fields named `__proto__`, `constructor`, or `prototype` as column headers or ids cannot alter object prototypes (test).

**R-2.6 Preview.** The importer SHALL show a preview before commit.
- AC1: Shows first 20 parsed rows, counts of entities, relationships, types, issues by severity.
- AC2: Nothing is written to storage until the user confirms.
- AC3: Cancel discards the in-progress import.

**R-2.7 Sample dataset.** A bundled synthetic dataset SHALL load with one action.
- AC1: Contains at least these entity types: raw material supplier, component manufacturer, display supplier, battery supplier, processor supplier, camera module supplier, assembly facility, warehouse, distribution centre, retail destination, product.
- AC2: Contains at least these relationship types: supplies, manufactures, assembles, stores, distributes, delivers.
- AC3: About 40 to 60 entities; at least 60 relationships; no orphan entities; ids unique.
- AC4: Includes designed test conditions: at least one component with two alternative suppliers, at least one single-source component supplier, at least one assembly facility fed by multiple suppliers of the same type, and at least one multi-hop path of 5 or more edges.
- AC5: Internally consistent: every relationship type connects entity types that make sense (a validation table in the test suite asserts allowed type pairs).
- AC6: Shipped as CSV files in the repo and importable through the normal importer. It is not special-cased.

**R-2.8 Export.** Users SHALL be able to export the current World as the same CSV pair, and the impact report (R-7) as JSON and Markdown.
- AC1: Exported cells beginning with `=`, `+`, `-`, `@`, tab or CR are prefixed with a single quote to prevent spreadsheet formula injection.
- AC2: Re-importing exported CSVs reproduces the same World.

## 5. Graph model and processing (module 6)

**R-3.1 Graph model.** The core model SHALL be independent of React, React Flow, and viem and SHALL contain: Entity (id, type, name, description, attributes, state), Relationship (id, type, source, destination, attributes), World (id, name, source label, isSynthetic, createdAt, schemaVersion, datasetHash), Scenario, ScenarioChange, ProvenanceRef.
- AC1: A lint rule or dependency test fails if `src/core/**` imports from `react`, `@xyflow/react`, or `viem`.
- AC2: All model types are serializable to JSON with no functions or class instances.

**R-3.2 Graph integrity.** The graph builder SHALL guarantee referential integrity.
- AC1: Every relationship's source and destination exist in the entity set.
- AC2: Entity ids unique; relationship ids unique.
- AC3: Property-based test: for random valid inputs, `build(parse(serialize(world)))` equals the world.

**R-3.3 Graph operations.** The graph module SHALL provide: adjacency lookup (in/out), neighbours, subgraph by type filters, shortest path (unweighted, BFS), connected components (weak), cycle detection, topological layering where acyclic, degree statistics.
- AC1: Each operation has unit tests with hand-computed expected values on small fixtures.
- AC2: Cycles do not cause infinite loops in any traversal (test with cyclic fixture).
- AC3: Operations run in O(V+E) except where noted; a 5,000-node, 15,000-edge benchmark fixture completes traversal in under 200 ms in Node.

**R-3.4 Traversable relationship types.** Traversal for simulation SHALL consider only relationship types marked as "flow" types. **[DECISION]** Default: all relationship types are flow. The user can toggle types in Scenario Lab.
- AC1: Un-marking a type removes it from propagation and the result updates.

## 6. World Explorer (module 4.3)

**R-4.1 Rendering.** The Explorer SHALL render entities as nodes and relationships as directed edges with arrowheads using React Flow (`@xyflow/react`), consuming a view-model derived from the core graph.
- AC1: Node and edge counts shown on screen equal the filtered core graph counts.
- AC2: Changing view state (zoom, selection) never modifies core graph data.

**R-4.2 Layout.** Nodes SHALL be positioned automatically using a layered left-to-right layout, deterministic for the same input.
- AC1: Same input yields identical positions on repeated runs.
- AC2: For a DAG, every edge points left to right.
- AC3: Cyclic input still renders (back edges are drawn but do not break layout).
- AC4: User may drag nodes; positions persist per world; "Reset layout" restores the computed layout.

**R-4.3 Navigation.** Zoom, pan, fit-to-view, minimap, and zoom controls SHALL be available.
- AC1: Fit-to-view includes all visible nodes.
- AC2: Mouse wheel/pinch zoom and drag pan work; keyboard shortcuts documented in a help popover.

**R-4.4 Selection and highlighting.** Selecting a node SHALL highlight its incoming and outgoing edges and neighbours and dim everything else.
- AC1: Selecting a node with k neighbours highlights exactly k neighbour nodes and their connecting edges.
- AC2: Clicking empty canvas or pressing Escape clears the selection.

**R-4.5 Search.** Search SHALL match entity name, id, and type, case-insensitive, with results list.
- AC1: Choosing a result selects the node, centres the viewport on it, and opens the inspector.
- AC2: No-result state is shown. Search handles 5,000 entities within 100 ms of input after debounce.

**R-4.6 Filtering.** Users SHALL filter by entity type and relationship type.
- AC1: Hiding an entity type hides its nodes and all edges touching them.
- AC2: Hiding a relationship type hides those edges only.
- AC3: Filters show per-type counts. "Show all" resets.
- AC4: Filters are view-only: they do not change simulation results.

**R-4.7 Categories.** Each entity type SHALL have a distinct colour and icon assigned from a fixed accessible palette; types beyond the palette cycle with distinct icon shapes. A legend is shown.
- AC1: Palette meets WCAG AA contrast for node labels.

**R-4.8 State visualisation.** Disrupted and affected entities SHALL be visually distinct from normal ones, in addition to colour (icon and label).
- AC1: Baseline, disrupted, affected, and "retains alternative path" are four visibly distinct states.
- AC2: Affected edges are drawn distinctly (style plus colour).

**R-4.9 Keyboard and connected navigation.**
- AC1: Tab moves focus among nodes; Enter selects.
- AC2: From a selected node, a "Connected entities" list in the inspector (R-5) lets the user jump to any neighbour; arrow-key shortcuts jump to the first upstream/downstream neighbour. **[DECISION]** Shortcuts limited to list navigation if canvas keyboard support in React Flow proves limited.

**R-4.10 Scale. [DECISION]** Target: smooth interaction (>= 30 fps pan/zoom on a mid-range laptop) at 500 nodes / 1,500 edges; usable (with only-visible-elements rendering and a performance notice) at 2,000 nodes / 6,000 edges; above 2,000 nodes, import is allowed up to the 50,000-row limit but the Explorer asks the user to filter before rendering.
- AC1: Benchmark fixtures at 500 and 2,000 nodes exist; a manual or Playwright performance check is recorded in the PR.
- AC2: Above the render threshold, the Explorer shows a "too large to draw, apply a filter" panel; table views (Dashboard and inspector) still work.

**R-4.11 Compare view (Explorer-integrated).** See R-6.5.

## 7. Entity Inspector (module 4.4)

**R-5.1 Content.** On selection, the inspector SHALL show: name, id, type, description, attributes (key/value list), operational state, incoming relationships, outgoing relationships, connected entities, scenario changes affecting this entity, provenance records for this entity.
- AC1: Counts in the inspector equal the core graph's in/out degree for that entity.
- AC2: Each relationship row shows the other entity, type, and is clickable to navigate.
- AC3: Sections with no data show an explicit empty state.
- AC4: All imported strings are rendered as text, never as HTML (test with `<img onerror>` payload in an attribute).
- AC5: Long lists (over 25 rows) are collapsed with "show all".

**R-5.2 Scenario context.** If a scenario is active, the inspector SHALL show for the entity: its scenario role (disrupted / affected / unaffected), the disrupting entity or entities causing exposure, and one shortest dependency path from the disruption.
- AC1: The path shown is a valid path in the graph and no longer than any other path from the same disruption.

**R-5.3 Actions.** The inspector SHALL offer "Disrupt this entity" (opens Scenario Lab with it preselected) and "Anchor an event for this entity" (opens provenance flow).

## 8. Scenario Lab and simulation (module 4.5)

**R-6.1 Disruption model. [DECISION]** v1 supports one disruption type: **Entity offline**. Multiple entities may be disrupted in one scenario.
- AC1: The user can select one or more entities and apply. The baseline world is not modified.
- AC2: Disrupting an entity already disrupted has no effect and is not duplicated.

**R-6.2 Propagation.** The simulation SHALL compute, with breadth-first search over flow relationships from all disrupted entities, the set of downstream affected entities and the set of affected relationships.
- Affected entity: reachable from at least one disrupted entity and not itself disrupted.
- Affected relationship: any flow relationship whose source is disrupted or affected.
- AC1: On hand-built fixtures (chain, diamond, fan-out, cycle, disconnected), computed sets equal the expected sets.
- AC2: Disrupted entities themselves are listed separately from affected.
- AC3: Result is deterministic: same input gives identical ordered output.
- AC4: Disrupting a sink entity yields an empty affected set and a message saying so.
- AC5: The baseline World object is deeply equal before and after running and resetting a scenario.

**R-6.3 Dependency paths.** For every affected entity, the simulation SHALL provide one shortest path from the nearest disrupted entity (by hop count).
- AC1: Paths are valid, start at a disrupted entity, end at the affected entity, and use only flow relationships.
- AC2: Ties are broken deterministically (lexicographic by entity id).

**R-6.4 Alternative detection. [DECISION: definitions below]** The simulation SHALL report, based on graph structure only:
1. **Retained upstream path:** for each affected entity, whether it can still be reached from at least one *source entity* (an entity with no incoming flow relationships) without passing through any disrupted entity. If so, status is "has remaining upstream path"; otherwise "no remaining upstream path".
2. **Substitute candidates:** for each disrupted entity D and each direct downstream entity X of D, the other non-disrupted entities of the same type as D that also have a flow relationship into X.

- AC1: In a diamond fixture where X has two suppliers, disrupting one yields "has remaining upstream path" and lists the other as a substitute candidate.
- AC2: In a chain fixture, disrupting the middle gives "no remaining upstream path" for all downstream entities.
- AC3: The report states these are structural findings: the graph does not encode capacity, lead time, qualification, or whether a part is interchangeable.
- AC4: Results never use the term "backup", "redundancy guaranteed", or equivalents.

**R-6.5 Compare original vs simulated.**
- AC1: A toggle switches the Explorer between "Original" and "Simulated" views, and a split view shows both side by side with synchronized viewport. **[DECISION]** If the split view proves too heavy, ship the toggle plus a diff list and record the change.
- AC2: A diff table lists: entities changed state, relationships affected, counts before/after of entities with a path from a source, and count of components (weak) before/after removal of disrupted entities.
- AC3: Switching to Original shows no disruption styling.

**R-6.6 Reset.**
- AC1: Reset clears disruptions, affected sets, and result view; the Explorer returns to baseline styling.
- AC2: Reset is available at all times when a scenario exists and via keyboard shortcut.
- AC3: Changing the traversable-types setting recomputes the result.

**R-6.7 Assumptions and limitations block.** Every simulation result SHALL display: (a) "Results reflect network connectivity only." (b) "No inventory, capacity, lead time, demand, or financial data is modelled." (c) "All outgoing relationships of an offline entity are treated as unavailable." (d) "Affected means reachable downstream; it does not mean production or deliveries will stop." (e) Whether any entity types or relationship types were excluded from propagation. (f) Dataset is synthetic, if applicable.
- AC1: A component test asserts each statement is present in the Scenario Lab result and in the report.

**R-6.8 Performance.** Propagation on 5,000 nodes / 15,000 edges SHALL complete in under 200 ms in Node and under 500 ms in the browser, executed off the main thread only if it exceeds 100 ms. **[DECISION]** Start on the main thread; move to a worker only if measurement demands it.

## 9. Impact Report (module 4.6)

**R-7.1 Content.** The report SHALL contain: scenario id and timestamp, dataset name and datasetHash, disrupted entities with type, disruption type, assumptions block, affected entities grouped by type with hop distance, affected relationships, dependency paths, alternative findings (R-6.4), summary of network changes, and limitations.
- AC1: Every count in the summary equals the length of the corresponding list (test).
- AC2: Plain-language summary opens the report. Example form: "Taking Battery Supplier X offline cuts the network connection to N entities, of which M still have another route from a source entity." No graph jargon without a one-line explanation (glossary tooltips).
- AC3: A scenario with zero affected entities produces a valid report saying so.

**R-7.2 Navigation.** Each entity in the report SHALL link back to the Explorer and select that node.
- AC1: Clicking an affected entity closes or docks the report, centres it, and opens the inspector.

**R-7.3 Output.** The report is viewable in the app, exportable as JSON and Markdown, and printable.
- AC1: Exports are deterministic (same scenario gives byte-identical JSON, ignoring a generation timestamp that is excluded from the hashed payload).

**R-7.4 Anchorable.** A report SHALL be anchorable as a provenance event of type `scenario_report` (R-8).

## 10. Blockchain provenance (module 4.7)

### 10.1 Events and hashing

**R-8.1 Supported event types. [DECISION, see Q3]**
1. `scenario_report`: a scenario's inputs and computed results.
2. `entity_state_change`: a user-declared state change on one entity (for example "marked offline on date X") with an optional short note.
3. `dataset_snapshot`: fingerprint of the full canonical World.

- AC1: The user can create each type from the UI. Local creation requires no wallet.
- AC2: Each event has: id (UUID), type, worldId, entityId (if applicable), createdAt, payload, salt, canonical bytes, eventHash, status, and (when applicable) tx hash, block number, chain id, contract address, submitter.

**R-8.2 Canonical serialization.** The event payload SHALL be serialized deterministically.
- Format: JSON Canonicalization Scheme (RFC 8785) restricted to strings, integers, booleans, null, arrays, objects. Floats and `undefined` are rejected.
- All strings NFC-normalized. Object keys sorted by UTF-16 code unit as per JCS.
- Payload envelope: `{ "domain": "dataworld.event", "schemaVersion": 1, "type": ..., "worldDatasetHash": ..., "createdAt": <integer unix seconds>, "salt": "0x..", "data": {...} }`.
- Timestamps are integer Unix seconds. No timezone-dependent text.
- AC1: Key insertion order never changes output (property test).
- AC2: Known-answer tests with published fixtures: fixed payload gives fixed bytes and fixed hash.
- AC3: A payload containing `NaN`, `Infinity`, `undefined`, or a float throws a typed error.
- AC4: Unicode equivalents (NFC vs NFD input) produce the same hash.
- AC5: Two different events never share canonical bytes (changing any field changes the hash).

**R-8.3 Hashing.** `eventHash = keccak256(utf8(canonicalJson))` using viem's `keccak256` and `toBytes`.
- AC1: Hash matches an independent Keccak-256 implementation for fixtures (cross-check against a second library in test, kept as a dev dependency only).
- AC2: Hash is displayed as 0x-prefixed 66-char hex.

**R-8.4 Salt.** Each event SHALL include a random 32-byte salt from `crypto.getRandomValues`.
- AC1: Two events with identical data have different hashes.
- AC2: The salt is stored locally with the event and included in exports.
- AC3: The UI explains that losing the local event record (including the salt) makes later verification impossible.

**R-8.5 Dataset hash.** `datasetHash` SHALL be keccak256 of the canonical World (entities and relationships sorted by id; attributes as strings).
- AC1: Same data from either import mode gives the same datasetHash.

**R-8.6 Privacy rules.** Only the 32-byte hash (plus the transaction's submitter address and block time inherent to chains) SHALL go on-chain.
- AC1: A test inspects the calldata encoded for `anchor` and asserts it contains exactly one 32-byte argument and the 4-byte selector.
- AC2: Before signing, the UI shows exactly what will be published: contract address, chain, hash, and the statement "Only this hash and your wallet address become public."
- AC3: No dataset names, entity names, or notes appear in any transaction field (test).

### 10.2 Lifecycle and status

**R-8.7 Status model.** Each event SHALL have exactly one status from:
| Status | Meaning | Entered when |
|---|---|---|
| `local` | Exists only in local data | Event created |
| `submitted` | Transaction broadcast, not yet confirmed | Wallet returned a tx hash |
| `confirmed` | Transaction receipt found by the app's own RPC with `status = success` | Receipt read and succeeded |
| `verified` | On-chain read matches a recomputed local hash | Verification run succeeded |

Plus failure states shown separately and never styled as success: `rejected` (user rejected in wallet), `failed` (tx reverted or dropped), `mismatch` (on-chain data does not match), `not_found` (hash not on-chain).

- AC1: Status transitions are enforced by a pure state machine with tests for every allowed and disallowed transition.
- AC2: `verified` is only reachable from `confirmed` or `submitted` or `local` via an actual contract read that returned a match, and stores the block number and time of check.
- AC3: `verified` is shown as "Verified at <time> against block <n>". It is not persistent trust, and can be re-run.
- AC4: A static-analysis test asserts the string "Verified" cannot be rendered from any path that does not go through the verification result type.
- AC5: Persisted `submitted` events are re-checked on startup (receipt lookup) so a refresh does not strand them.

**R-8.8 Transparency.** For every on-chain action the UI SHALL show: network name and chain id, contract address, tx hash, current status, block number once confirmed, and a Basescan link (`https://sepolia.basescan.org/tx/<hash>`).
- AC1: Links open in a new tab with `rel="noopener noreferrer"`.
- AC2: Contract address links to its address page.
- AC3: Links use values read back from the receipt, not only from user-entered values.

### 10.3 Wallet

**R-9.1 Connection.** Wallet connection SHALL be optional and user-initiated, using EIP-6963 discovery with `window.ethereum` fallback, with MetaMask as the primary documented wallet.
- AC1: App never requests accounts on load.
- AC2: If no wallet is found, a message explains and links to install guidance; all non-wallet features still work.
- AC3: Connected address (shortened with copy) and chain are visible in the header.

**R-9.2 Network handling.**
- AC1: If the wallet is on another chain, the UI offers to switch to Base Sepolia (chain id 84532) using `wallet_switchEthereumChain`, falling back to `wallet_addEthereumChain` on error 4902.
- AC2: Submission is disabled until the wallet chain is 84532, and re-checked immediately before sending.
- AC3: Chain or account change events update the UI; a pending submission whose account changed is flagged.

**R-9.3 Rejection and errors.**
- AC1: User rejection (code 4001) sets state `rejected` with a neutral message and a retry button; no error toast scares the user.
- AC2: Insufficient funds shows a message with a pointer to Base Sepolia faucet guidance.
- AC3: RPC outage, timeout, nonce errors, and reverts each map to a distinct, user-readable message.
- AC4: Disconnecting the wallet mid-flow aborts cleanly, and existing events retain their statuses.
- AC5: No raw stack traces or provider objects are shown to the user.

**R-9.4 Transactions.**
- AC1: The app simulates the call (`simulateContract`) before asking for a signature and surfaces the revert reason (for example "already anchored by this address") without sending.
- AC2: Confirmation is determined by reading the receipt via the app's own public RPC client, not by trusting wallet-reported state.
- AC3: A pending transaction can be watched across reload (tx hash persisted).
- AC4: The confirmation threshold is 1 block by default and a named constant. **[DECISION]**
- AC5: Dropped/replaced transactions are detected after a timeout and move to `failed` with an explanation.

### 10.4 Verification

**R-10.1 On-chain verification.** The user SHALL be able to verify an event.
Steps performed by the app: load the stored payload and salt, re-canonicalize, recompute keccak256, read the contract `getAnchor(submitter, hash)`, compare.
- AC1: Success requires: recomputed hash equals stored hash, and the contract returns `exists = true` for (submitter, hash), and the contract address and chain id match the app's configuration.
- AC2: Recomputed hash different from stored hash (local tampering) gives `mismatch` with explanation "local record has changed since it was anchored".
- AC3: Hash absent on-chain gives `not_found`.
- AC4: Verification works without a wallet using a read-only public client. The submitter address is taken from the stored event record (or entered by the user).
- AC5: Verification shows the on-chain submitter and block timestamp, and what they do and do not prove (see R-10.2).
- AC6: Verification of an *imported* event bundle (JSON with payload, salt, submitter) from someone else works without any local state.

**R-10.2 Meaning of verification.** The UI SHALL state that verification proves: the exact record existed, was unchanged, and was anchored by this address no later than this block time. It does not prove the record's content is true.
- AC1: The text is present in the verification result view.

**R-10.3 Event bundles.** Users SHALL be able to export an event as a JSON "anchor bundle" (payload, salt, hash, chain, contract, submitter, tx hash) and import one for verification.
- AC1: Importing a bundle with a modified payload gives `mismatch`.
- AC2: Importing a bundle with the wrong chain id or unknown contract address is rejected with a warning.

### 10.5 Smart contract

**R-11.1 Contract interface. [DECISION, see Q4]** A single immutable Solidity contract `ProvenanceRegistry` SHALL:
- `anchor(bytes32 eventHash)`: records `anchors[msg.sender][eventHash] = block.timestamp`; reverts on zero hash or if already anchored by the same sender; emits `EventAnchored(address indexed submitter, bytes32 indexed eventHash, uint64 timestamp)`.
- `getAnchor(address submitter, bytes32 eventHash) view returns (bool exists, uint64 timestamp)`.
- No owner, no admin, no upgrade path, no payable functions, no receive/fallback, no external calls, no token logic.

- AC1: Foundry/Hardhat tests cover: first anchor succeeds and emits event with right args; duplicate by same sender reverts with custom error; same hash by different sender succeeds independently; zero hash reverts; getAnchor returns false for unknown; timestamp equals block timestamp; sending ETH to the contract reverts.
- AC2: A front-running test shows another account anchoring the same hash first does not block the honest submitter.
- AC3: Compiled with a pinned Solidity version (0.8.x latest at implementation time) with optimizer settings recorded.
- AC4: Static analysis (Slither or equivalent) is run and results recorded; no high or medium findings unresolved.
- AC5: Gas used for `anchor` is recorded in test output.

**R-11.2 Deployment.**
- AC1: The contract is deployed to Base Sepolia only through a documented script run by the user's funded key, which is supplied via environment variable or hardware/Remix flow and never committed.
- AC2: After deployment the address, deployment tx hash, block, and compiler settings are recorded in `deployments/base-sepolia.json` from actual output (not hand-typed).
- AC3: The source is verified on Basescan (requires a Basescan API key from the user, see Q5) so users can read it.
- AC4: A smoke script anchors a test hash on the deployed contract and reads it back; its real tx hash is recorded.
- AC5: The app's contract address comes from configuration. If unset or if a code check (`getCode`) at that address returns empty, anchoring is disabled with the message "Provenance contract not configured", and no "live anchoring" claim is shown.
- AC6: Until AC1 to AC4 are complete, the UI and README MUST NOT describe anchoring as live.

## 11. Dashboard (module 4.1)

**R-12.1 Content.** The Dashboard SHALL show: dataset name with synthetic badge when applicable, entity and relationship counts, counts per entity type and relationship type, scenario status (none / active with disrupted count and affected count), provenance summary (counts by status, most recent 5 events with links), wallet/network status, import date, datasetHash (shortened).
- AC1: All counts equal graph counts (test).
- AC2: Provenance counts equal stored event counts by status.
- AC3: With no world loaded, the Dashboard offers "Load sample" and "Import CSV".
- AC4: Empty provenance shows an explanatory empty state and does not imply anything has been anchored.

## 12. Simplifications within scope

| Area | Simplification | What is NOT simplified |
|---|---|---|
| Import | Two explicit modes, manual mapping with simple suggestions, no fuzzy schema inference | Mapping, validation, normalization, preview |
| Scenario | One disruption type (entity offline), connectivity only | Multi-entity disruption, BFS propagation, alternative detection, compare, reset |
| Alternatives | Structural definitions in R-6.4 | Reporting of alternative paths |
| Compare | Toggle plus diff first; side-by-side if time permits | Ability to compare original and simulated |
| Layout | One deterministic layered layout | Interactive positioning |
| Events | Three event types | Hashing, anchoring, verification flow |
| Contract | Hash-only anchoring, no event type or metadata on-chain | On-chain event emission, duplicate handling, submitter identification, verification |
| Chain access | One chain (Base Sepolia), one public RPC default, user-configurable RPC URL | Real transactions |
| Storage | IndexedDB with simple repositories, no sync | Persistence |
| Scale | 2,000 rendered nodes | Import to 50,000 rows |

## 13. Open questions (need your answers)

- **Q1: Contract toolchain.** Hardhat 3 with viem (all TypeScript, installs via npm) or Foundry (Solidity-native tests, Rust binary install)? My recommendation: Hardhat 3 with the viem toolbox for one toolchain. Hardhat 3 is current (3.23 on npm), but I have not verified its Solidity-test and Base Sepolia deployment workflow in detail, and will do so in task P9.1 before committing.
- **Q2: Deployment control.** I cannot hold keys or fund wallets. Who deploys? Option A: you run a deploy script I write with your funded Base Sepolia key in a local `.env`. Option B: you deploy from Remix with the reviewed source and give me the address and tx hash, which I record only after you provide them. Which, and can you obtain testnet ETH from a faucet?
- **Q3: Event types.** Are `scenario_report`, `entity_state_change`, `dataset_snapshot` the right three? "Supported supply-chain events" in the brief is not specific.
- **Q4: Per-submitter anchoring and hash-only on-chain data.** I recommend keying anchors by (submitter, hash) to prevent front-running of a pending hash, and storing no event type on-chain. Cost: verifiers must know the submitter's address (included in bundles). Do you accept this? The alternative is a global first-come registry, which is simpler to query but front-runnable.
- **Q5: Basescan verification.** Do you have, or will you create, a free Basescan/Etherscan API key for source verification? It is optional but makes the contract readable.
- **Q6: Salt.** I recommend salted payloads (R-8.4). Tradeoff: verification needs the stored record or a bundle. Accept?
- **Q7: Scale.** Is 500 nodes (smooth) and 2,000 (usable) enough?
- **Q8: Multiple worlds.** Keep a list of stored worlds with a switcher (recommended, small cost) or only one active world at a time?
- **Q9: Import modes.** Confirm Mode A and Mode B in R-2.1, or tell me which one you want.
- **Q10: Vercel.** Do you have a Vercel account and want a git-connected deploy, and what repo/branch should it follow?
- **Q11: TypeScript version.** npm shows TypeScript 7.0.2 as the latest. I have not checked whether the Vite 8, Vitest 5, and Tailwind 4 toolchain fully supports it. I propose to test it in task P1.1 and fall back to the newest 5.x or 6.x if anything breaks. Acceptable?
