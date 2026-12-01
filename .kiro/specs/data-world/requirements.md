# Data World: Requirements (Revision 2)

Status: DRAFT for review. No application code, Supabase project, database table, contract, or deployment exists yet.

Revision 2 replaces the IndexedDB-only, no-backend architecture with Supabase as primary cloud persistence and IndexedDB as a secondary cache. Section 21 lists what changed.

## 0. How to read this document

- Requirement IDs (R-x.y) are referenced by `design.md` and `tasks.md`. IDs from Revision 1 are preserved. New IDs are R-13 to R-19.
- "SHALL" marks a testable requirement. Each has numbered acceptance criteria (AC).
- **[DECISION]** marks a choice I made within the authorized scope. **[PENDING Qn]** marks something that depends on an open question in section 20.
- Facts about Supabase, Hardhat and package versions were read from official documentation or the npm registry on 2026-12-01 and are cited in `design.md` section 1. They must be re-checked when the work starts.

## 1. Glossary

| Term | Meaning |
|---|---|
| World | One dataset converted to the internal graph model. Exists as a cloud world (owned by a signed-in user, stored in Supabase), a cached copy (IndexedDB), a local draft (not saved to cloud), or the bundled sample. |
| Entity | A node. Has a key (the value from the data's id column, called "id" in CSV mapping and "key" in the model and database), type, name, attributes. |
| Relationship | A directed edge from a source entity to a destination entity, with a type and attributes. |
| Flow direction | Edge direction. "Downstream" follows edges forward. "Upstream" follows them backward. |
| Scenario | A set of disruptions applied to a World plus options. The stored baseline World is never mutated by a scenario. |
| Scenario result | The computed output of running a scenario on a World. |
| Affected entity | An entity reachable downstream from a disrupted entity through traversable relationships. This is exposure by graph connectivity, not a claim of shortage or delay. |
| Provenance event | A record of one of the three supported types (R-8.1) that can be hashed and anchored. |
| Anchor | A hash stored in the provenance contract on Base Sepolia, keyed by submitter address and hash. |
| Salt | Random 32-byte value included in the hashed payload so that low-entropy events cannot be guessed from the public hash. Stored privately in Supabase. |
| Outbox | A durable queue in IndexedDB of changes made on this device that are not yet written to Supabase. |
| Publishable key | The Supabase browser-safe API key (`sb_publishable_...`). Safe in frontend code only because Row Level Security restricts what it can reach. |
| Secret key / service role | Supabase privileged keys that bypass Row Level Security. Never in frontend code. |
| RLS | PostgreSQL Row Level Security. |
| Verification bundle | A JSON export of one provenance event sufficient to verify it on-chain without any Supabase access. |
| Backup | A JSON export of a whole world with scenarios, results, reports and provenance records. |

## 2. Scope statement

In scope: everything in the product brief, including real Base Sepolia anchoring, Supabase Auth, PostgreSQL and Storage, local caching with synchronization, and backup and restore. Nothing has been removed from the product vision.

Out of scope: tokens, NFTs, payments, multi-chain, 3D, collaboration or sharing between users, paid services, paid AI APIs, Supabase Edge Functions or other cloud functions, claims of inventory, production, delay or financial impact.

Services used: Supabase free plan, Vercel, a Base Sepolia RPC endpoint, and an email delivery service for authentication only if open question Q1 requires it.

## 3. Cross-cutting requirements

**R-1.1 Offline-capable core.** The app SHALL run import preview, graph, simulation, reporting and event hashing as client-side computation that does not require connectivity. Operations that need connectivity are listed in R-16.4.
- AC1: With the network disabled after the app has loaded once, a user can open the bundled sample, explore it, run a scenario, and view the report.
- AC2: The same holds for a previously cached cloud world (R-16.3).
- AC3: A signed-out session with the sample world makes no network requests other than static asset loads. Verified by an automated browser test that records requests.
- AC4: Core computation modules (`core/**`) have no network, storage or UI dependencies (R-3.1).

**R-1.2 Storage architecture.** The app SHALL use Supabase as primary persistence for signed-in users and IndexedDB as a secondary local layer, as specified in R-13 to R-17.
- AC1: Every persisted record type is assigned in `design.md` to a primary store (Supabase) and a local role (cache, draft, or outbox). No record type is cloud-only or local-only without a stated reason.
- AC2: A signed-in user's saved worlds appear on a second browser or device after sign-in (manual check plus an integration test with two simulated clients).
- AC3: If IndexedDB is unavailable (private mode, blocked, quota), the app shows a clear message and continues in memory-only mode. Cloud persistence still works when signed in and online.
- AC4: Each IndexedDB database stores a schema version; a database with a newer unknown version is not modified and the user sees a message.
- AC5: The UI always indicates where a world lives (cloud synced, cloud with pending changes, local draft, bundled sample).

**R-1.3 Synthetic data labelling.** The bundled dataset SHALL be labelled as synthetic demonstration data everywhere its name is shown.
- AC1: The dataset name, dashboard header, and sample CSV metadata contain "Synthetic demo data".
- AC2: No real company, brand, or product name appears in the dataset (test against a denylist of well-known brand names).
- AC3: A copy of the sample saved to a user's account keeps `is_synthetic = true` and the label.

**R-1.4 Honest simulation language.** The UI and reports SHALL NOT present "shortage", "loss", "delay", "revenue", or "cost" as computed results.
- AC1: A test scans report templates and UI strings for those words. They appear only inside limitations text.
- AC2: Every scenario result view and report shows the assumptions-and-limitations block (R-6.7).

**R-1.5 Accessibility.** Interactive controls SHALL be keyboard operable with visible focus and accessible names.
- AC1: All nodes can be reached and selected by keyboard (R-4.9).
- AC2: Automated axe checks report no serious or critical violations on each main view, including sign-in and sync status.
- AC3: Status (state of entity, sync state, event status) is never conveyed by colour alone.

**R-1.6 Browser support.** Latest two versions of Chrome, Edge, Firefox, Safari on desktop. Layout works down to 768 px width. Wallet features require a browser with an injected EIP-1193 wallet. Offline features require Service Worker and IndexedDB support.

## 4. Data import (module 4.2)

**R-2.1 Input modes.** The importer SHALL support two modes:
- Mode A: an entities CSV plus a relationships CSV.
- Mode B: a single edge-list CSV where each row is a relationship and entities are derived from source and destination columns, with optional type/name columns for each side.

- AC1: Both modes produce the same internal World for equivalent data (tested with the sample dataset expressed both ways).
- AC2: The user chooses the mode explicitly. No auto-detection of mode.

**R-2.2 Parsing.** The importer SHALL parse CSV with Papa Parse in a worker.
- AC1: Handles quoted fields, embedded commas and newlines, CRLF/LF, UTF-8 with or without BOM.
- AC2: Delimiter is comma by default; the user may pick semicolon, tab, or pipe.
- AC3: Files over 10 MB or over 50,000 rows are rejected before processing, with the limits stated. Limits are configurable constants. These are local import limits. Cloud save has stricter limits (R-14.5).
- AC4: Parsing a 50,000-row file does not freeze the UI (long-task measurement test).
- AC5: Non-text or binary files are rejected with a clear message.

**R-2.3 Column mapping.** The importer SHALL present a mapping step.
- Mode A entities: required `id`, `type`; `name` optional (falls back to id); optional `description`; remaining columns selectable as attributes.
- Mode A relationships: required `source id`, `destination id`; optional `relationship type`, `relationship id`; remaining columns as attributes.
- Mode B: required `source id`, `destination id`; optional `source type`, `destination type`, `source name`, `destination name`, `relationship type`, `relationship id`; remaining columns as attributes.

- AC1: A header-name suggestion is shown per field using case-insensitive exact or simple synonym matches. Suggestions are visible and editable, never silently applied.
- AC2: Import is blocked until all required fields are mapped; the unmapped fields are listed.
- AC3: One column cannot be mapped to two different required fields.
- AC4: A "first row is header" toggle handles files with no header row by generating `column_1...`.

**R-2.4 Validation.** The importer SHALL validate before import and report problems with row numbers.
- Errors (block import unless "skip invalid rows" is chosen): empty id, duplicate entity id with conflicting content, relationship referencing an unknown entity (Mode A), empty source or destination, column-count mismatch.
- Warnings (do not block): self-loop, duplicate relationship (same source, destination, type), unused entity, blank type defaulted to `unknown`, over-length values truncated, ids differing only by case or whitespace.
- AC1: Each issue lists severity, 1-based CSV row number, column name, and message. Issues can be exported as text.
- AC2: A malformed file never throws an unhandled exception; the user sees an error panel.
- AC3: With "skip invalid rows" the summary states exactly how many rows were skipped.
- AC4: Identical duplicate rows are merged with a warning; conflicting duplicates are errors.

**R-2.5 Normalization.** Values SHALL be normalized deterministically.
- Trim whitespace, Unicode NFC, collapse internal whitespace in ids and types, strip control and bidirectional-override characters.
- Ids are case-sensitive and kept as given. Types are matched case-insensitively and stored as a lower-case slug with the original label retained.
- Relationship ids are generated deterministically (`rel:<source>|<type>|<destination>|<n>`) when not supplied.
- AC1: Importing the same file twice yields an identical serialized World (excluding world id and timestamps).
- AC2: Headers or ids named `__proto__`, `constructor`, or `prototype` cannot alter object prototypes (test).
- AC3: Entity and relationship keys are limited to 200 characters, and attribute maps to 8 KB serialized, so every accepted row can be stored in the cloud schema (R-14.1).

**R-2.6 Preview and commit.** The importer SHALL show a preview before commit.
- AC1: Shows first 20 parsed rows, counts of entities, relationships, types, and issues by severity.
- AC2: Nothing is persisted (IndexedDB or Supabase) until the user confirms.
- AC3: Cancel discards the in-progress import.
- AC4: On confirm while signed in, the world is saved to the local cache and queued for cloud upload (R-17.1), with "Save to my account" on by default. On confirm while signed out, the world becomes a local draft **[PENDING Q3]** labelled "Not saved to cloud".
- AC5: A checkbox "Keep a copy of the original CSV file(s) in my account" is off by default and only available when signed in (R-15.3).
- AC6: The importer runs in "temporary import and editing" state in IndexedDB so a page reload during mapping does not lose the parsed file (parsed rows may be discarded after 24 hours).

**R-2.7 Sample dataset.** A bundled synthetic dataset SHALL load with one action, without signing in.
- AC1: Contains at least these entity types: raw material supplier, component manufacturer, display supplier, battery supplier, processor supplier, camera module supplier, assembly facility, warehouse, distribution centre, retail destination, product.
- AC2: Contains at least these relationship types: supplies, manufactures, assembles, stores, distributes, delivers.
- AC3: About 40 to 60 entities; at least 60 relationships; no orphan entities; unique ids.
- AC4: Includes designed test conditions: a component with two alternative suppliers, a single-source component supplier, an assembly facility fed by multiple suppliers of the same type, and a multi-hop path of 5 or more edges.
- AC5: Internally consistent: every relationship type connects entity types that make sense (an allowed type-pair table is asserted in tests).
- AC6: Shipped as CSV files in the repo and imported through the normal importer path. It is not special-cased.
- AC7: Bundled into the app's offline cache so it loads offline (R-16.1).
- AC8: A signed-in user can save a copy of the sample into their account ("Save a copy to my account"), subject to quotas.

**R-2.8 Export.** Users SHALL be able to export the current World as the same CSV pair, and a report as JSON and Markdown.
- AC1: Exported cells beginning with `=`, `+`, `-`, `@`, tab or CR are prefixed with a single quote to prevent spreadsheet formula injection.
- AC2: Re-importing exported CSVs reproduces the same World.

## 5. Graph model and processing (module 6)

**R-3.1 Graph model.** The core model SHALL be independent of React, React Flow, viem, Supabase and IndexedDB and SHALL contain: Entity, Relationship, World, Scenario, ScenarioResult, ProvenanceEvent, ProvenanceRef.
- AC1: A dependency test fails if `src/core/**` imports `react`, `@xyflow/react`, `viem`, `@supabase/*`, `idb`, `papaparse`, or any DOM or network global.
- AC2: All model types are JSON serializable with no functions or class instances.

**R-3.2 Graph integrity.** The graph builder SHALL guarantee referential integrity.
- AC1: Every relationship's source and destination exist in the entity set.
- AC2: Entity keys unique; relationship keys unique.
- AC3: Property-based test: for random valid inputs, `build(parse(serialize(world)))` equals the world.
- AC4: The mapping between core types and database rows (`adapters/cloud`) round-trips: `fromRows(toRows(world))` equals the world, including attributes with special characters and Unicode.

**R-3.3 Graph operations.** The graph module SHALL provide: adjacency lookup (in/out), neighbours, subgraph by type filters, shortest path (unweighted BFS), weak connected components, cycle detection, topological layering where acyclic, degree statistics.
- AC1: Each operation has unit tests with hand-computed expected values.
- AC2: Cycles do not cause infinite loops in any traversal.
- AC3: Operations run in O(V+E); a 5,000-node, 15,000-edge fixture completes traversal in under 200 ms in Node.

**R-3.4 Traversable relationship types.** Traversal for simulation SHALL consider only relationship types marked as "flow" types. Default: all types are flow. The user can toggle types in Scenario Lab.
- AC1: Un-marking a type removes it from propagation and the result updates.

## 6. World Explorer (module 4.3)

**R-4.1 Rendering.** The Explorer SHALL render entities as nodes and relationships as directed edges with arrowheads using React Flow (`@xyflow/react`), through a view-model derived from the core graph.
- AC1: Node and edge counts shown equal the filtered core graph counts.
- AC2: Changing view state never modifies core graph data.

**R-4.2 Layout.** Nodes SHALL be positioned automatically using a deterministic layered left-to-right layout.
- AC1: Same input yields identical positions on repeated runs.
- AC2: For a DAG, every edge points left to right.
- AC3: Cyclic input still renders.
- AC4: The user may drag nodes. Positions persist per world: for cloud worlds in the `world_layouts` table with cache and sync (R-17), for drafts in IndexedDB. "Reset layout" restores the computed layout.

**R-4.3 Navigation.** Zoom, pan, fit-to-view, minimap and zoom controls SHALL be available.
- AC1: Fit-to-view includes all visible nodes.
- AC2: Wheel/pinch zoom and drag pan work; keyboard shortcuts are documented in a help popover.

**R-4.4 Selection and highlighting.** Selecting a node SHALL highlight its incoming and outgoing edges and neighbours and dim everything else.
- AC1: Selecting a node with k neighbours highlights exactly k neighbour nodes and their connecting edges.
- AC2: Clicking empty canvas or pressing Escape clears the selection.

**R-4.5 Search.** Search SHALL match entity name, id, and type, case-insensitive, with a results list.
- AC1: Choosing a result selects the node, centres the viewport on it, and opens the inspector.
- AC2: No-result state is shown. Search over 5,000 entities responds within 100 ms after debounce.

**R-4.6 Filtering.** Users SHALL filter by entity type and relationship type.
- AC1: Hiding an entity type hides its nodes and all edges touching them.
- AC2: Hiding a relationship type hides those edges only.
- AC3: Filters show per-type counts. "Show all" resets.
- AC4: Filters are view-only and do not change simulation results.

**R-4.7 Categories.** Each entity type SHALL have a distinct colour and icon from a fixed accessible palette; types beyond the palette cycle with distinct icon shapes. A legend is shown.
- AC1: Palette meets WCAG AA contrast for node labels.

**R-4.8 State visualisation.** Disrupted and affected entities SHALL be distinct from normal ones, in addition to colour (icon and label).
- AC1: Baseline, disrupted, affected, and "retains alternative path" are four visibly distinct states.
- AC2: Affected edges are drawn distinctly (style plus colour).

**R-4.9 Keyboard and connected navigation.**
- AC1: Tab moves focus among nodes; Enter selects.
- AC2: From a selected node, the inspector's "Connected entities" list lets the user jump to any neighbour. Arrow-key canvas shortcuts are limited to what React Flow supports without custom focus management.

**R-4.10 Scale.** Target: smooth interaction at 500 nodes and 1,500 edges. Benchmark: 2,000 nodes and 6,000 edges, with measured frame rate and interaction latency recorded and published in the repo. Above 2,000 rendered nodes the Explorer asks the user to filter before drawing.
- AC1: Benchmark fixtures at 500 and 2,000 nodes exist, and a Playwright performance check records pan, zoom and selection timings at both sizes in the PR.
- AC2: At 500 nodes, pan and zoom hold at least 30 fps on a mid-range laptop (recorded method and hardware).
- AC3: Above the render threshold, the Explorer shows a "too large to draw, apply a filter" panel. Dashboard and inspector lists still work.
- AC4: Cloud save is capped far below the local import cap (R-14.5), so cloud worlds never exceed the benchmarked size by more than the quota allows.

**R-4.11 Compare view.** See R-6.5.

## 7. Entity Inspector (module 4.4)

**R-5.1 Content.** On selection, the inspector SHALL show: name, id, type, description, attributes, operational state, incoming relationships, outgoing relationships, connected entities, scenario changes affecting this entity, and provenance records for this entity.
- AC1: Counts equal the core graph's in/out degree for that entity.
- AC2: Each relationship row shows the other entity and type, and is clickable.
- AC3: Sections with no data show an explicit empty state.
- AC4: All imported strings are rendered as text, never as HTML (test with an `<img onerror>` payload).
- AC5: Lists over 25 rows are collapsed with "show all".
- AC6: The provenance section lists the signed-in user's events whose `entity_key` matches, with derived status. When signed out it shows "Sign in to see or create provenance records."

**R-5.2 Scenario context.** If a scenario is active, the inspector SHALL show the entity's role (disrupted / affected / unaffected), the disrupting entity or entities, and one shortest dependency path.
- AC1: The path shown is valid and no longer than any other path from the same disruption.

**R-5.3 Actions.** The inspector SHALL offer "Disrupt this entity" and "Anchor an event for this entity".
- AC1: "Disrupt" opens Scenario Lab with the entity preselected, signed in or not.
- AC2: "Anchor an event" is enabled only for a signed-in user whose active world is a cloud world. Otherwise it explains what is required.

## 8. Scenario Lab and simulation (module 4.5)

**R-6.1 Disruption model.** Version 1 supports one disruption type: **Entity offline**. Multiple entities may be disrupted in one scenario.
- AC1: The user can select one or more entities and apply. The baseline world is not modified.
- AC2: Disrupting an already-disrupted entity has no effect and is not duplicated.
- AC3: Scenarios work on any world the user can open, including the bundled sample and cached worlds, offline.

**R-6.2 Propagation.** The simulation SHALL compute, with breadth-first search over flow relationships from all disrupted entities, the downstream affected entities and affected relationships.
- Affected entity: reachable from at least one disrupted entity and not itself disrupted.
- Affected relationship: any flow relationship whose source is disrupted or affected.
- AC1: On hand-built fixtures (chain, diamond, fan-out, cycle, disconnected), computed sets equal the expected sets.
- AC2: Disrupted entities are listed separately from affected.
- AC3: Result is deterministic.
- AC4: Disrupting a sink entity yields an empty affected set and says so.
- AC5: The baseline World object is deeply equal before and after running and resetting a scenario.

**R-6.3 Dependency paths.** For every affected entity, one shortest path from the nearest disrupted entity.
- AC1: Paths are valid, start at a disrupted entity, end at the affected entity, and use only flow relationships.
- AC2: Ties are broken deterministically (lexicographic by entity id).

**R-6.4 Alternative detection.** The simulation SHALL report, based on graph structure only:
1. **Retained upstream path:** for each affected entity, whether it can still be reached from at least one *source entity* (no incoming flow relationships) without passing through any disrupted entity.
2. **Substitute candidates:** for each disrupted entity D and each direct downstream entity X, the other non-disrupted entities of the same type as D that also have a flow relationship into X.

- AC1: In a diamond fixture where X has two suppliers, disrupting one yields "has remaining upstream path" and lists the other as a substitute candidate.
- AC2: In a chain fixture, disrupting the middle yields "no remaining upstream path" for all downstream entities.
- AC3: The report states these are structural findings: the graph does not encode capacity, lead time, qualification, or interchangeability.
- AC4: Results never use the terms "backup" or "guaranteed redundancy".

**R-6.5 Compare original vs simulated.**
- AC1: A toggle switches the Explorer between "Original" and "Simulated". A side-by-side view with synchronized viewport is provided if it meets the performance target in R-4.10; otherwise a diff table ships and the change is recorded.
- AC2: A diff table lists entities changed state, relationships affected, counts before/after of entities with a path from a source, and weak component count before/after removal of disrupted entities.
- AC3: Switching to Original shows no disruption styling.

**R-6.6 Reset.**
- AC1: Reset clears disruptions, affected sets, and result view; the Explorer returns to baseline styling.
- AC2: Reset is available whenever a scenario exists, and by keyboard shortcut.
- AC3: Changing the traversable-types setting recomputes the result.
- AC4: Reset clears the active view only. Saved scenarios, results and reports are not deleted by Reset.

**R-6.7 Assumptions and limitations block.** Every result SHALL display: (a) "Results reflect network connectivity only." (b) "No inventory, capacity, lead time, demand, or financial data is modelled." (c) "All outgoing relationships of an offline entity are treated as unavailable." (d) "Affected means reachable downstream; it does not mean production or deliveries will stop." (e) Any entity or relationship types excluded from propagation. (f) That the dataset is synthetic, if applicable.
- AC1: A component test asserts each statement is present in Scenario Lab and in the report.

**R-6.8 Performance.** Propagation on 5,000 nodes and 15,000 edges SHALL complete in under 200 ms in Node and 500 ms in the browser. Start on the main thread. Move to a worker only if measurement demands it.

**R-6.9 Scenario persistence.** A signed-in user SHALL be able to save a scenario and its result to their cloud world.
- AC1: Saved scenarios list under the world, restore the exact disrupted set and options, and recompute to a result equal to the stored result (equality test; a mismatch is reported as a data problem).
- AC2: Saving offline queues the change (R-17.1). The scenario shows "pending sync".
- AC3: Signed-out users can run scenarios but cannot save them. The UI says why.

## 9. Impact Report (module 4.6)

**R-7.1 Content.** The report SHALL contain: scenario id and timestamp, dataset name and datasetHash, disrupted entities with type, disruption type, assumptions block, affected entities grouped by type with hop distance, affected relationships, dependency paths, alternative findings (R-6.4), summary of network changes, and limitations.
- AC1: Every count in the summary equals the length of the corresponding list (test).
- AC2: A plain-language summary opens the report. No graph jargon without a one-line explanation (glossary tooltips).
- AC3: A scenario with zero affected entities produces a valid report saying so.

**R-7.2 Navigation.** Each entity in the report SHALL link back to the Explorer and select that node.
- AC1: Clicking an affected entity docks or closes the report, centres the node, and opens the inspector.

**R-7.3 Output.** Viewable in the app, exportable as JSON and Markdown, printable.
- AC1: Exports are deterministic (byte-identical for the same scenario, excluding a generation timestamp that is excluded from any hashed payload).

**R-7.4 Anchorable.** A report SHALL be anchorable as a `scenario_report` event (R-8).

**R-7.5 Report persistence.** A signed-in user SHALL be able to save a report to the cloud (`impact_reports`).
- AC1: A saved report reopens identically offline from the cache.
- AC2: Reports are tied to a stored scenario result.

## 10. Blockchain provenance (module 4.7)

### 10.1 Events and hashing

**R-8.1 Supported event types.** Approved types:
1. `scenario_report`: a scenario's inputs and computed results.
2. `entity_state_change`: a user-declared state change on one entity, with an optional short note.
3. `dataset_snapshot`: fingerprint of the full canonical World.

- AC1: A signed-in user can create each type from the UI. Creation computes hash and salt locally, then saves the record (R-8.9).
- AC2: Each event has: id (UUID), type, worldId (nullable), entityKey (if applicable), createdAt, canonical JSON string, salt, eventHash, and optionally anchor transactions and verification checks.

**R-8.2 Canonical serialization.** The event payload SHALL be serialized deterministically.
- RFC 8785 (JCS) restricted to strings, integers, booleans, null, arrays, objects. Floats and `undefined` rejected.
- Strings NFC-normalized. Keys sorted per JCS.
- Envelope: `{ "domain": "dataworld.event", "schemaVersion": 1, "type": ..., "worldDatasetHash": ..., "createdAt": <integer unix seconds>, "salt": "0x..", "data": {...} }`.
- The envelope SHALL NOT contain the Supabase world id, user id, or email, so a bundle reveals no account information.
- AC1: Key insertion order never changes output (property test).
- AC2: Known-answer tests: fixed payload gives fixed bytes and hash.
- AC3: `NaN`, `Infinity`, `undefined`, or a float throws a typed error.
- AC4: NFC and NFD input produce the same hash.
- AC5: Changing any field changes the hash.
- AC6: The exact canonical JSON string is stored as text. It is not stored only as parsed JSONB, because JSONB does not preserve key order or whitespace (R-14.1 AC6).

**R-8.3 Hashing.** `eventHash = keccak256(utf8(canonicalJson))` using viem.
- AC1: Hash matches an independent Keccak-256 implementation for fixtures (second library as a dev dependency only).
- AC2: Displayed as 0x-prefixed 66-character hex.

**R-8.4 Salt.** Each event SHALL include a random 32-byte salt from `crypto.getRandomValues`.
- AC1: Two events with identical data have different hashes.
- AC2: The salt is persisted privately in Supabase (R-8.9) with a cache copy in IndexedDB for the owner, and is included in verification bundles and backups.
- AC3: The UI explains that deleting an event record, deleting the account, or losing both the cloud record and every export makes the anchor unverifiable.
- AC4: Anchoring is blocked until the event, including its salt, is saved to Supabase (R-8.9 AC2).

**R-8.5 Dataset hash.** `datasetHash` SHALL be keccak256 of the canonical World (entities and relationships sorted by key; attributes as strings).
- AC1: Same data from either import mode gives the same datasetHash.
- AC2: The hash is computed client-side. When a cloud world is loaded, the client recomputes it and compares with `worlds.dataset_hash`. A mismatch shows a data-integrity warning and blocks creating new events for that world until resolved.

**R-8.6 Privacy rules.** Only the 32-byte event hash (plus the transaction's submitter address and block time that chains record inherently) SHALL be public on-chain.
- AC1: A test inspects `anchor` calldata and asserts it is the 4-byte selector plus exactly one 32-byte argument.
- AC2: Before signing, the UI shows contract address, chain, hash, and the statement "Only this hash and your wallet address become public."
- AC3: No dataset names, entity names, notes, salts, or Supabase identifiers appear in any transaction field.
- AC4: The complete event record and salt are never sent to the chain, to the RPC provider, or to any third party. They go only to the signed-in user's own Supabase records (R-8.9) and to user-initiated exports.

### 10.2 Lifecycle and status

**R-8.7 Status model.** Each event SHALL have a status derived from persisted facts:

| Status | Meaning | Derived when |
|---|---|---|
| `local` | Record exists. No transaction for it has been sent from this account. | No anchor transaction facts exist |
| `submitted` | A transaction was broadcast and has no successful receipt recorded | A transaction fact has receipt status pending |
| `confirmed` | The app's own RPC read found a successful receipt | A transaction fact has receipt status success |
| `verified` | An on-chain read of the contract matched the recomputed local hash | The latest verification check has result `match` |

Separate failure outcomes that are never styled as success: `failed` (transaction reverted or dropped), `mismatch`, `not_found`. `rejected` (user declined in the wallet) is a transient outcome of a submission attempt. It is not persisted and the event stays `local`.

- AC1: Status is computed by a pure function from the event's transaction facts and latest verification check. A test table covers every combination.
- AC2: `verified` is reachable only from a verification check recorded from an actual contract read that returned a match.
- AC3: `verified` is shown as "Verified at <time> against block <n>". It is a point-in-time result and can be re-run.
- AC4: A static-analysis test asserts the text "Verified" cannot be rendered from any path other than a `match` verification result.
- AC5: Events with `submitted` transactions have their receipts re-checked after reload and after sync.
- AC6: Statuses are shown with text and icon, not colour alone.

**R-8.8 Transparency.** For every on-chain action the UI SHALL show: network name and chain id, contract address, tx hash, current status, block number once confirmed, and a Basescan link (`https://sepolia.basescan.org/tx/<hash>`).
- AC1: Links open in a new tab with `rel="noopener noreferrer"`.
- AC2: The contract address links to its address page.
- AC3: Links use values read back from the receipt, not only user-entered values.

**R-8.9 Provenance persistence and privacy.** Event records SHALL be stored privately in Supabase.
- AC1: Tables `provenance_events`, `anchor_transactions`, `verification_checks` hold the records (R-14.1). Each row has an owner and RLS (R-14.2).
- AC2: **Persist before sign.** The "Submit to Base Sepolia" action is disabled until the event row, including canonical JSON, salt and hash, is confirmed written to Supabase. A test asserts the wallet is never asked to sign before that.
- AC3: Event payload fields (`canonical_json`, `salt`, `event_hash`, `event_type`, `schema_version`, `created_at`) cannot be updated by any client role (no UPDATE grant), so an anchored record cannot be altered afterwards.
- AC4: Anonymous requests and other users' requests return no event rows (RLS test, R-19.1).
- AC5: Salts and payloads are never present in URLs, logs, error reports, analytics, or public Storage objects.
- AC6: Events survive deletion of their world. `world_id` becomes null and the event stays listed until the user deletes it. Deleting an event shows a warning that any on-chain anchor becomes unverifiable by this account unless a bundle exists.
- AC7: If the transaction hash is returned by the wallet but saving it to Supabase fails, the hash is written to the IndexedDB outbox at once, shown to the user with a copy button, and retried (R-17.5). The event is never left looking `local` while a transaction exists.
- AC8: A recovery action scans `EventAnchored` logs for the connected address and an event hash to rediscover a missing transaction record.

### 10.3 Wallet

**R-9.1 Connection.** Wallet connection SHALL be optional and user-initiated, using EIP-6963 discovery with `window.ethereum` fallback, with MetaMask as the documented wallet.
- AC1: The app never requests accounts on load.
- AC2: If no wallet is found, a message explains. All non-wallet features still work.
- AC3: The connected address (shortened with copy) and chain are visible in the header.
- AC4: The wallet is not used for sign-in. Connecting a wallet does not create or alter a Supabase session.

**R-9.2 Network handling.**
- AC1: If the wallet is on another chain, the UI offers to switch to Base Sepolia (chain id 84532) with `wallet_switchEthereumChain`, falling back to `wallet_addEthereumChain` on error 4902.
- AC2: Submission is disabled until the wallet chain is 84532, and re-checked immediately before sending.
- AC3: Chain or account change events update the UI. A pending submission whose account changed is flagged.

**R-9.3 Rejection and errors.**
- AC1: User rejection (code 4001) is a transient `rejected` outcome with a neutral message and a retry button.
- AC2: Insufficient funds shows a message with a pointer to faucet guidance.
- AC3: RPC outage, timeout, nonce errors, and reverts each map to a distinct, readable message.
- AC4: Disconnecting the wallet mid-flow aborts cleanly. Existing events retain their derived status.
- AC5: No raw stack traces or provider objects are shown.

**R-9.4 Transactions.**
- AC1: The app simulates the call (`simulateContract`) before asking for a signature and surfaces the revert reason (for example "already anchored by this address") without sending.
- AC2: Confirmation is determined by reading the receipt via the app's own public RPC client, not by trusting wallet-reported state.
- AC3: A pending transaction hash is persisted (R-8.9) so it can be watched across reload and on other devices.
- AC4: The confirmation threshold is 1 block by default and a named constant.
- AC5: Dropped or replaced transactions are detected after a timeout and recorded as `failed` with an explanation.
- AC6: Anchoring requires connectivity to the RPC and to Supabase. Offline, the Submit button is disabled with a reason.

### 10.4 Verification

**R-10.1 On-chain verification.** The user SHALL be able to verify an event.
Steps: load the stored canonical JSON and salt, re-canonicalize, recompute keccak256, read `getAnchor(submitter, hash)` from the contract, compare.
- AC1: Success requires: recomputed hash equals stored hash; the contract returns `exists = true` for (submitter, hash); the contract address and chain id match the event's recorded anchor and the app's configured contract (or a user-chosen override that is displayed).
- AC2: A recomputed hash that differs from the stored hash gives `mismatch` with the explanation "the record has changed since it was hashed".
- AC3: Hash absent on-chain gives `not_found`.
- AC4: Verification works without a wallet using a read-only public client.
- AC5: The result shows on-chain submitter and block timestamp, and what verification does and does not prove (R-10.2).
- AC6: Verification of an *imported* verification bundle works without any Supabase account and without any Supabase request.
- AC7: Verification of a signed-in user's own event records a `verification_checks` row (when online), and works offline for the hash recomputation part only. The on-chain read requires connectivity, so offline verification is not offered and the UI says why.

**R-10.2 Meaning of verification.** The UI SHALL state that verification proves the exact record existed, was unchanged, and was anchored by this address no later than this block time. It does not prove the record's content is true.
- AC1: The text is present in the verification result view.

**R-10.3 Verification bundles.** Users SHALL be able to export an event as a JSON verification bundle and import one for verification.
- Contents: bundle format version, canonical JSON, salt, event hash, event type, chain id, contract address, submitter address, transaction hash(es), block number if known, instructions text.
- AC1: Importing a bundle with a modified payload or salt gives `mismatch`.
- AC2: Importing a bundle with the wrong chain id or an unknown contract address is rejected or flagged with a warning.
- AC3: Bundles contain no Supabase ids, user ids, email addresses, or world ids (test).
- AC4: The bundle export includes a warning that it contains the private salt and payload and should be shared deliberately.
- AC5: The standalone verification page is reachable and functional when signed out, with Supabase unreachable.

### 10.5 Smart contract

**R-11.1 Contract interface.** A single immutable Solidity contract `ProvenanceRegistry` SHALL:
- `anchor(bytes32 eventHash)`: records `anchors[msg.sender][eventHash] = block.timestamp`; reverts on zero hash or if already anchored by the same sender; emits `EventAnchored(address indexed submitter, bytes32 indexed eventHash, uint64 timestamp)`.
- `getAnchor(address submitter, bytes32 eventHash) view returns (bool exists, uint64 timestamp)`.
- No owner, no admin, no upgrade path, no payable functions, no receive/fallback, no external calls, no token logic.

- AC1: Hardhat 3 tests cover: first anchor succeeds and emits the event with correct args; duplicate by same sender reverts with a custom error; same hash by a different sender succeeds independently; zero hash reverts; `getAnchor` returns false for unknown; timestamp equals block timestamp; sending ETH to the contract reverts.
- AC2: A front-running test shows another account anchoring the same hash first does not block the honest submitter.
- AC3: Compiled with a pinned Solidity version and recorded optimizer settings.
- AC4: Static analysis (Slither or equivalent) is run and recorded; no high or medium findings unresolved.
- AC5: Gas used for `anchor` is recorded in test output.
- AC6: Tests run on a Hardhat simulated network configured for the OP Stack chain type so execution rules resemble Base.

**R-11.2 Deployment.** Deployment SHALL be user-controlled with user-managed secrets.
- AC1: The agent never receives, stores, logs or commits a private key, mnemonic, keystore password or other deployment secret. Deployment is run by the user, using Hardhat Ignition with an encrypted Hardhat keystore or a hardware wallet, or another wallet-based method the user chooses.
- AC2: Deployment configuration reads the RPC URL and any key through Hardhat configuration variables, never from committed files.
- AC3: After deployment, the user supplies the contract address and deployment transaction hash. Before anything is recorded, the agent independently verifies them with read-only RPC calls: the transaction exists on chain id 84532, succeeded, created the contract at that address, and the deployed bytecode is non-empty and matches the compiled artifact's runtime bytecode (allowing for metadata hash differences).
- AC4: `deployments/base-sepolia.json` is written only from verified values (address, tx hash, block, deployer address, compiler version and settings, date). No value is hand-typed or invented.
- AC5: A smoke test anchors a test hash on the deployed contract and reads it back. It is performed by the user through the app's wallet flow or a user-run script. Its real transaction hash is recorded.
- AC6: Until AC3 to AC5 are complete, the UI and README MUST NOT describe anchoring as live. The app shows "Provenance contract not configured" when the address is unset or no bytecode exists at it.
- AC7: Source-code verification on a block explorer is a separate optional task (R-11.3). A Basescan or other explorer API key is NOT a prerequisite for deployment, transaction submission, or on-chain verification.

**R-11.3 Optional explorer source verification.** After deployment, the contract source MAY be verified on the Base Sepolia explorer.
- AC1: This task does not block R-9, R-10, or R-11.2.
- AC2: Whether an API key is required is checked against current Hardhat verify plugin and explorer documentation at the time.

## 11. Dashboard (module 4.1)

**R-12.1 Content.** The Dashboard SHALL show: dataset name with synthetic badge when applicable, where the world lives (cloud, draft, sample), sync status (R-17.3), entity and relationship counts, counts per entity type and relationship type, scenario status (none, or active with disrupted and affected counts), provenance summary (counts by derived status, most recent 5 events with links), wallet and network status, import date, shortened datasetHash.
- AC1: All counts equal graph counts (test).
- AC2: Provenance counts equal stored event counts by derived status.
- AC3: With no world loaded, the Dashboard offers "Load sample", "Import CSV", and (if signed out) "Sign in".
- AC4: Empty provenance shows an explanatory empty state and does not imply anything has been anchored. When signed out, provenance reads "Sign in to create provenance records. You can still verify a bundle."
- AC5: When cloud access is unavailable (offline, signed out, project unreachable), the Dashboard states which, using cached data when present.

## 12. Authentication and access (new)

**R-13.1 Sign-in method.** The app SHALL authenticate with Supabase Auth using passwordless email.
- Recommended default: a 6-digit one-time code entered in the app. Magic link is supported as an alternative if the email template carries it.
- AC1: The user enters an email, receives a code, enters it, and is signed in. The flow works when the email is opened on another device.
- AC2: Expired, incorrect and reused codes show specific, non-technical messages. Re-sending is rate-limited in the UI (60 seconds) and server-side rate-limit errors map to a readable message.
- AC3: No passwords are collected or stored.
- AC4: The app does not reveal whether an email already has an account.
- AC5: The Supabase Auth email provider is configured so real users can receive messages **[PENDING Q1]**. Documentation states that the default Supabase sender is limited and only delivers to team members.

**R-13.2 Anonymous access.** Anonymous visitors SHALL be able to use the bundled sample world and all computation features on it.
- AC1: Without signing in, a user can load the sample, explore, search, filter, inspect, run scenarios, view and export impact reports, and verify an imported verification bundle.
- AC2: Anonymous visitors cannot save worlds, scenarios, reports, or provenance records to Supabase, and the UI explains this where relevant.
- AC3: The app makes no Supabase data request for an anonymous visitor beyond reading the session state.
- AC4: Anonymous local drafts of imported CSVs are available **[PENDING Q3]**, labelled "Not saved to cloud".

**R-13.3 Session handling.**
- AC1: Session refresh is automatic. If a refresh fails because the user is offline, the user keeps access to cached data. If it fails for an authentication reason, the user sees "Sign in again" and no data is lost from the outbox.
- AC2: Sign out ends the session, clears in-memory state, and applies the cache policy in R-16.5.
- AC3: A different user signing in on the same browser never sees the previous user's cached data (cache namespaced by user id, R-16.2).
- AC4: Expired sessions never result in writes under another user's identity.
- AC5: Auth redirect URLs are restricted to the app's configured origins.

**R-13.4 Authorization rules.** Authenticated users SHALL access only their own records.
- AC1: A user can create, read, update (where the table allows), and delete only their own worlds, entities, relationships, scenarios, results, reports, layouts, provenance records, source-file records and backups.
- AC2: Direct requests to the Supabase REST API with a valid session for user A for any record owned by user B return no rows or are rejected (RLS tests, R-19.1).
- AC3: An authenticated request cannot insert a row with another user's `user_id`, or into another user's world.
- AC4: There are no admin features, sharing features, public worlds, or public links.

**R-13.5 Keys and secrets.**
- AC1: Frontend code and the production build contain only the Supabase project URL and the publishable key.
- AC2: No Supabase secret key, `service_role` key, database password, JWT secret, wallet private key, mnemonic or keystore password appears in the repository, the build output, or `VITE_`-prefixed variables. A secret-scan check runs in CI and as a build step, matching `sb_secret_` and service-role JWT patterns.
- AC3: Test tooling that needs a privileged key (for example to create test users) runs only outside the web build, reads the key from non-committed environment, and targets a non-production project.

## 13. Cloud persistence: Supabase PostgreSQL (new)

**R-14.1 Relational schema.** Data SHALL be stored in relational tables in the `public` schema: `worlds`, `entities`, `relationships`, `world_layouts`, `scenarios`, `scenario_results`, `impact_reports`, `provenance_events`, `anchor_transactions`, `verification_checks`, `source_files`, `world_backups`.
- AC1: Entities and relationships are rows in their own tables. A world is never stored as one large JSON document.
- AC2: Every table has a `user_id` column referencing `auth.users` with cascade delete, defaulting to the caller.
- AC3: Child tables reference their parent using composite keys that include the owner (`(world_id, user_id)` referencing `worlds(id, user_id)`) so a child row cannot belong to a different owner than its parent.
- AC4: Relationships reference entities by `(world_id, key)` so referential integrity within a world is enforced by the database. A relationship cannot point to an entity of another world.
- AC5: JSONB is used only for flexible attribute maps (`attributes`), scenario `changes`, scenario `result`, and `report`. Size is bounded by CHECK constraints.
- AC6: `provenance_events.canonical_json` is `text`. A test confirms that a canonical string with specific key order and whitespace round-trips byte-for-byte.
- AC7: CHECK constraints enforce enumerations (event types, import status, receipt status, verification result, file role) and formats (0x-prefixed 32-byte hex for hashes and salt; chain id 84532).
- AC8: Deleting a world cascades to its entities, relationships, layout, scenarios, results, reports and source-file records. Provenance events keep existing with `world_id` set to null (R-8.9 AC6).

**R-14.2 Row Level Security.** RLS SHALL enforce ownership at the database level.
- AC1: RLS is enabled on every table in the `public` schema. An automated catalog check fails the build if any `public` table lacks it.
- AC2: Policies apply to the `authenticated` role with `user_id` equal to the caller. Policies use the `(select auth.uid())` form for performance.
- AC3: The `anon` role has no privileges on any application table. Grants to `anon` are revoked explicitly, because adding policies does not remove existing grants.
- AC4: Each table grants only the operations the app needs (per-table matrix in `design.md`). Immutable tables have no UPDATE grant and no UPDATE policy.
- AC5: INSERT and UPDATE policies include `WITH CHECK` so `user_id` cannot be set to or changed to another user.
- AC6: Any SQL function with elevated privileges (`SECURITY DEFINER`) sets an empty `search_path`, has execute revoked from `anon` and `public`, and is listed in the design with its purpose. The app uses at most one such function **[PENDING Q4]**.
- AC7: No database view exposes private tables without `security_invoker`.

**R-14.3 Immutability.** Data that other records depend on SHALL be immutable after creation.
- AC1: Entities and relationships cannot be updated or inserted into a world after its import completes (`import_status = 'complete'`).
- AC2: Scenario results and impact reports are insert-only.
- AC3: Provenance event rows are insert-only. Transaction rows can change only from `pending` to a terminal receipt status. Verification rows are insert-only.
- AC4: Tests attempt each forbidden mutation as the owner and expect failure.

**R-14.4 Atomic world import.** Writing a world SHALL not leave a half-imported world visible.
- AC1: A world is created with `import_status = 'uploading'`, its entities then relationships are inserted in chunks, and then the status changes to `complete` in a final update.
- AC2: The transition to `complete` is rejected by the database unless the actual entity and relationship counts equal `entity_count` and `relationship_count`.
- AC3: The app lists only `complete` worlds. Incomplete worlds are resumed or removed by the sync engine (R-17.5).
- AC4: The client sets `dataset_hash` at completion and recomputes it on load (R-8.5 AC2).

**R-14.5 Quotas for the free plan.** The app SHALL limit per-user usage so one account cannot exhaust the project's shared free-plan limits (500 MB database, 1 GB file storage).
- Defaults **[PENDING Q2]**: at most 5 cloud worlds per user; at most 10,000 rows (entities plus relationships) per cloud world; at most 100 saved scenarios per world; at most 1,000 provenance events per user.
- AC1: Quotas are enforced by database triggers, with clear client messages. Client-side checks alone are insufficient.
- AC2: A user who hits a quota can still use the world locally and export a backup.
- AC3: Quota constants are in one configuration file and one migration, and a test checks they agree.
- AC4: The app does not claim unlimited storage. A "Storage usage" view shows counts against limits.

**R-14.6 Migrations.** Schema changes SHALL be SQL migration files in the repository.
- AC1: The full schema, RLS, grants, triggers and storage policies can be recreated on an empty Supabase project by applying migrations in order.
- AC2: No table or policy is created by hand in a dashboard without a corresponding migration.
- AC3: Applying migrations to a project requires explicit user authorization.

## 14. Cloud file storage: Supabase Storage (new)

**R-15.1 Private buckets.** Storage SHALL use private buckets only: `source-csv` for original imported CSV files and `backups` for optional exported world backups.
- AC1: Both buckets have `public = false`. A test asserts an unauthenticated request for a known object path fails.
- AC2: Bucket-level file size and MIME-type restrictions are set (CSV: at most 10 MB; backups: at most 40 MB, below the free plan's 50 MB limit).

**R-15.2 Ownership policies.** Storage access policies SHALL enforce ownership.
- AC1: Object paths start with the owner's user id: `<user_id>/<world_id>/<file_id>.<ext>`. Policies on `storage.objects` allow `authenticated` users to read, insert and delete only objects in their own folder, and only in these buckets.
- AC2: Uploads are allowed only when a matching metadata row exists for the path, owned by the caller (reserve then upload), so database quotas also bound storage.
- AC3: The `anon` role has no storage access.
- AC4: Tests: user B cannot list, download, overwrite or delete user A's objects. Upserts are not used.

**R-15.3 Retention is opt-in.**
- AC1: Original CSVs are uploaded only when the user selects the option at import (default off).
- AC2: A file is stored once per import. Re-saving the same world does not duplicate files (matched by SHA-256 recorded in `source_files`).
- AC3: The user can delete retained files individually.

**R-15.4 Downloads.** Retained files are read through authenticated requests or short-lived signed URLs. No permanent public URL exists.

**R-15.5 Consistency.**
- AC1: Deleting a world deletes its retained files (objects removed through the Storage API, then metadata rows by cascade).
- AC2: A reconciliation routine removes metadata rows without objects after a failed upload, and reports objects without metadata rows for deletion.
- AC3: Cloud backups (R-18.5) are limited to 3 per user, and the oldest are deleted on user confirmation.

## 15. Local cache and offline behaviour (new)

**R-16.1 App shell offline.** The app SHALL load offline after one successful online visit.
- AC1: A service worker caches the built static assets and the bundled sample CSVs.
- AC2: The service worker never caches Supabase API responses, Storage downloads, RPC responses, or authentication traffic. Private data is stored only in IndexedDB.
- AC3: When a new app version is available the user sees a prompt to reload. The app never forces reload while the outbox has an operation in progress.
- AC4: Offline, the first-ever visit cannot work. The documentation says so.

**R-16.2 Cache contents and scope.** IndexedDB SHALL hold: cached cloud worlds (entities, relationships, layouts, scenarios, results, reports, provenance records), local drafts, import-in-progress state, the outbox, and sync metadata.
- AC1: Each signed-in user has a separate IndexedDB database named by user id. That database also holds that user's import-in-progress state, so sign-out cleanup (R-16.5) removes it. Signed-out import-in-progress state and anonymous drafts **[PENDING Q3]** live in a separate anonymous database. A user who signs in keeps the anonymous database untouched until they save its contents to their account or clear it.
- AC2: Cached rows record the server `revision` and `updated_at` they came from.
- AC3: Cached provenance records include salts, as the owner's data. The privacy notice says this (R-16.5).

**R-16.3 Offline operation.** Offline, the app SHALL support:
- Opening the sample world.
- Exploring previously cached worlds.
- Running scenarios on available local data, viewing results and reports.
- Creating and editing scenarios, reports, layouts, and creating (hashing) provenance events. These are queued for sync.
- AC1: A Playwright test goes offline after sync, and verifies each of these.
- AC2: Offline-created records show "pending sync" until written to Supabase.
- AC3: A world not in the cache cannot be opened offline. The UI says so.

**R-16.4 Operations that require connectivity.** The following require connectivity and SHALL be disabled with a reason when offline: sign-in, sign-out from the server, sync, cloud save, Storage uploads and downloads, wallet transactions, on-chain verification, receipt checks, and fetching worlds not in the cache.
- AC1: Each has a disabled state with explanatory text. A test lists them and asserts each message.
- AC2: No copy anywhere claims cloud or blockchain operations work offline.

**R-16.5 Sign-out and shared devices.**
- AC1: By default, signing out removes that user's cached private data from IndexedDB after confirmation. A "keep cached data on this device" option exists and is off by default.
- AC2: If the outbox contains unsynced operations, sign-out warns, and offers "Export backup" first. It never silently discards them.
- AC3: The privacy notice states that cached data is unencrypted browser storage readable by anyone with access to the browser profile.
- AC4: A "Clear local data" action is available at any time.

**R-16.6 Storage limits.**
- AC1: The app requests persistent storage (`navigator.storage.persist`) after the first cloud sync and shows usage.
- AC2: Quota errors in IndexedDB leave the outbox intact if possible, and show a clear message. They never corrupt existing data.
- AC3: Evicted or missing caches are rebuilt from Supabase when online. The app never treats a missing cache as proof the cloud data is gone.

## 16. Synchronization (new)

**R-17.1 Model.** Synchronization SHALL be a simple outbox-based design, not a general-purpose replication engine.
- Writes go to IndexedDB first (UI is never blocked by network), and each write that must reach the cloud adds an operation to the outbox.
- A sync service pushes outbox operations to Supabase in order, then pulls changes.
- No Supabase Realtime subscriptions are used in version 1.
- AC1: The outbox operations set is closed and listed in `design.md`. Each operation is idempotent: running it twice has the same effect as running it once.
- AC2: Entities and relationships are created only by a world upload and never edited afterwards (R-14.3), so they cannot conflict.
- AC3: Large uploads are chunked (at most 500 rows per request) and resumable. An interrupted upload resumes without re-inserting existing rows.

**R-17.2 Triggers.** Sync SHALL run: at sign-in, when the browser comes back online, when the tab becomes visible after at least 60 seconds, after a local change (debounced), and on "Sync now".
- AC1: Sync does not run when signed out or offline.
- AC2: Only one sync run is active per user at a time, including across tabs (Web Locks API or an equivalent mechanism).
- AC3: A tab never runs a sync with a stale user identity after account change.

**R-17.3 Sync status.** The UI SHALL always show sync status, globally and per world.
- States: `synced`, `syncing`, `pending` (with count), `offline`, `needs attention` (with reason), `local only` (signed out or draft).
- AC1: Each state has an icon, text, and accessible label.
- AC2: `synced` is displayed only after a pull completed with an empty outbox for that world.
- AC3: Clicking the indicator shows pending operations, last successful sync time, and errors.

**R-17.4 Conflict handling.** Conflicts SHALL be handled by data class:
- *Immutable* (entities, relationships, scenario results, reports, event fields): same id means same content. Duplicate inserts are ignored. Different content under the same id is treated as a data error and reported, never overwritten.
- *Append-only facts* (anchor transactions, verification checks): merged by union. A transaction's receipt status moves only from `pending` to terminal.
- *Mutable with revisions* (world name, description, flow types; scenario name, changes and options; layout): optimistic concurrency using a server `revision`. An update applies only if the revision matches what the device last saw.
- AC1: If the revision check fails for world metadata or a scenario, the user is shown both versions and chooses "Keep mine" or "Use cloud version". Scenario conflicts offer "Keep both" (saves mine as a copy).
- AC2: Layout conflicts resolve to the most recently saved layout without a prompt, and the older one is discarded. This is acceptable because layouts are cosmetic.
- AC3: Server timestamps are not compared against client clocks to decide conflicts.
- AC4: Provenance status is never merged. It is derived from merged facts (R-8.7 AC1).
- AC5: Tests cover each class with two simulated devices.

**R-17.5 Failure recovery.**
- AC1: Failures are classified: *transient* (network, 5xx, 429) retried with exponential backoff and jitter up to 5 minutes; *authentication* (401, expired session) pause the outbox and ask for sign-in without discarding operations; *permanent* (RLS denial, constraint violation, quota exceeded, payload too large) mark the operation `failed` with a readable reason.
- AC2: A failed operation blocks only operations that depend on it. The user can retry, edit (where applicable), discard after confirmation, or export a backup.
- AC3: Operations are never dropped silently. Discarding requires confirmation and states what will be lost.
- AC4: A world upload interrupted by closing the tab resumes on the next sync from the last confirmed chunk. Abandoned `uploading` worlds older than 24 hours are deleted by the owning client.
- AC5: If Supabase is unreachable but the browser is online (outage, or free project paused), the status shows "Cloud unavailable" distinct from "Offline", cached data stays usable, and the outbox waits.
- AC6: A corrupt outbox record is quarantined and listed. It does not block other operations.
- AC7: Fault-injection tests cover: network drop mid-chunk, session expiry mid-sync, permission denial, quota error, duplicate delivery, and tab close mid-upload.

**R-17.6 Pull and staleness.**
- AC1: A pull compares cloud `revision` and `updated_at` with the cache for each world, scenario and layout, and fetches only what changed. Immutable content is fetched once per world.
- AC2: Worlds, scenarios, or events deleted in the cloud and absent locally from the outbox are removed from the cache.
- AC3: If a world is deleted in the cloud while this device has pending operations for it, the user is told, pending operations are held, and "Export backup" or "Discard" is offered.
- AC4: Cached data is shown with "Last synced <time>" when offline.

## 17. Backup and restore (new)

**R-18.1 Export.** A signed-in user (and anonymous users for local drafts **[PENDING Q3]**) SHALL be able to export a world as a backup file.
- Contents: backup format version, app version, export time, world metadata, entities, relationships, layout, scenarios, scenario results, impact reports, provenance events with their transactions and verification history, and optionally retained source CSVs.
- AC1: The file is JSON (optionally gzip-compressed by the browser) with a content checksum (SHA-256) to detect corruption.
- AC2: Export works offline from the cache. It works for drafts.
- AC3: A cloud world's export includes records pending sync, marked as pending.
- AC4: Export size is shown, and exports over 40 MB cannot be saved to cloud storage (R-18.5) but can be downloaded.

**R-18.2 Provenance completeness.** For every provenance event of the world, the backup SHALL preserve the information needed for independent verification.
- AC1: Each event includes canonical JSON, salt, event hash, event type, schema version, submitter address, chain id, contract address, transaction hash(es), block number(s), and verification check history.
- AC2: A test extracts any event from a backup, creates a verification bundle, and verifies it against a mocked chain with no other state.
- AC3: A warning on export states that the file contains private salts and payloads.
- AC4: Events whose world was deleted are not part of a world backup. They are exportable individually as verification bundles and through "Export all my provenance records".

**R-18.3 Restore.**
- AC1: A user can import a backup on a fresh browser profile and obtain the world, and, if signed in, save it to their account (subject to quotas).
- AC2: Restore always creates a new world with new ids. It never overwrites or merges into an existing world.
- AC3: The backup is validated before anything is written: format version, schema, checksum, referential integrity, size and quota limits, with a preview of contents and issues, as in R-2.6.
- AC4: The dataset hash is recomputed from the restored entities and relationships and compared with the recorded hash. A mismatch is a visible warning, and provenance records for that dataset are marked as not matching.
- AC5: Restored events keep their payload, salt and hash unchanged, so verification results remain valid.
- AC6: A restored backup is subject to the same security limits as CSV import (R-19.3).

**R-18.4 No automatic on-chain claims.**
- AC1: Restoring never restores, creates or implies an on-chain anchor.
- AC2: Restored transaction facts are marked "restored, not yet checked". The derived status of an event never exceeds `submitted` until the app's own RPC read finds the receipt. Earlier `verified` results appear only as "Previously verified on <date> (from backup)", never as the current status.
- AC3: Verification after restore queries the actual blockchain (a test asserts a contract read occurs).
- AC4: UI text after restore says: "Restoring a backup does not restore anything on-chain. Verify each record against Base Sepolia."

**R-18.5 Optional cloud backup.** A signed-in user MAY save a backup file to the private `backups` bucket.
- AC1: Allowed only when below the quota (3 files) and size limit. A `world_backups` row reserves the path first (R-15.2).
- AC2: Listing, downloading and deleting work, and only for the owner.
- AC3: The feature is optional. Core backup is local file download.

## 18. Security verification and cost constraints (new)

**R-19.1 Access-control test suite.** An automated suite SHALL verify RLS, grants and storage policies against a real Supabase project or local stack.
- AC1: Uses at least two authenticated test users and the anonymous role.
- AC2: For every application table and both buckets, tests assert: anonymous read, write, delete denied; user A cannot read, insert into, update or delete user B's rows or objects; insert with another `user_id` fails; each immutability rule (R-14.3) holds; cascade and set-null behaviours (R-14.1 AC8) hold.
- AC3: A catalog check asserts RLS is enabled on every public table and `anon` holds no table privileges.
- AC4: The suite runs against a non-production project, never against production data.
- AC5: Passing results are recorded in the PR for every migration that changes access rules.

**R-19.2 Frontend hardening.**
- AC1: A Content Security Policy restricts script sources to the app's origin and allows connections only to the app origin, the Supabase project host, and the configured RPC host.
- AC2: Supabase session tokens live where supabase-js stores them, and the CSP and the absence of `dangerouslySetInnerHTML` are the mitigation against XSS token theft. The security notes record this trade-off.
- AC3: Error reports and console logs never contain tokens, salts, canonical payloads or full emails.

**R-19.3 Untrusted input.** CSV files, backup files, verification bundles and API responses are untrusted.
- AC1: Backup files and bundles are size-limited (backup 50 MB; bundle 1 MB) and schema-validated before use, with prototype-safe parsing.
- AC2: All imported strings are rendered as text only (R-5.1 AC4).
- AC3: Data read from Supabase is validated against the expected shape at the adapter boundary. A malformed row produces an error state and does not crash the app.

**R-19.4 Cost and infrastructure limits.**
- AC1: The project runs on the Supabase free plan and Vercel's free tier with no paid add-ons.
- AC2: No Supabase Edge Functions or other cloud functions, and no scheduled jobs, are used without explicit written approval.
- AC3: The only third-party services are Supabase, Vercel, a Base Sepolia RPC endpoint, an optional email delivery service for sign-in (Q1), and the user's wallet.
- AC4: The README documents free-plan limits: 500 MB database, 1 GB file storage shared across all users, 50 MB per file, and that free projects pause after a week of inactivity.

**R-19.5 Privacy notice.** The app SHALL contain a plain-language data notice.
- AC1: States what is stored where (Supabase, device cache, chain), what is public (hash, submitter, transaction information), what is private (everything else), who can read the stored data (the user, and administrators of the Supabase project), and that data is not end-to-end encrypted **[PENDING Q6]**.
- AC2: Describes sign-out cache behaviour and how to delete data (R-19.6).

**R-19.6 Data deletion.**
- AC1: A signed-in user can delete a world, a scenario, a report, a provenance event, a retained file, or all of their data (all worlds, events, files, backups).
- AC2: "Delete all my data" removes Storage objects first, then database rows, and reports any failure.
- AC3: Deleting the Supabase Auth account itself is available only if approved **[PENDING Q4]**. Otherwise the UI states that account removal is by request to the project administrator.
- AC4: On-chain anchors cannot be deleted, and the UI says so where deletion is offered.

## 19. Simplifications within scope

| Area | Simplification | What is NOT simplified |
|---|---|---|
| Import | Two explicit modes, manual mapping with simple suggestions, no fuzzy schema inference | Mapping, validation, normalization, preview |
| Scenario | One disruption type (entity offline), connectivity only | Multi-entity disruption, BFS, alternatives, compare, reset, saved scenarios |
| Alternatives | Structural definitions (R-6.4) | Reporting of alternative paths |
| Compare | Toggle plus diff first; side-by-side if it meets the performance target | Ability to compare original and simulated |
| Layout | One deterministic layered layout | Interactive positioning, saved layouts |
| Events | Three approved event types | Hashing, anchoring, verification |
| Contract | Hash-only anchoring | On-chain event emission, duplicate handling, submitter identification, verification |
| Chain | Base Sepolia only, one default public RPC with user-configurable URL | Real transactions |
| Cloud persistence | Entities and relationships are write-once per world (no row-level editing after import). To change data, import again | Cloud worlds, multiple worlds, scenarios, reports, provenance records |
| Sync | Outbox plus pull on triggers, no Realtime, no multi-user collaboration, per-class conflict rules | Offline use, resumable uploads, conflict handling, failure recovery |
| Cloud size | Cloud save capped by quotas (default 10,000 rows per world) well below the 50,000-row local import limit | Local import and exploration of larger files; backup export of any world |
| Auth | Passwordless email only, no social login, no wallet login | Private accounts |
| Encryption | No end-to-end encryption of cloud data in version 1 | RLS ownership, private buckets |
| Backup | JSON file, no incremental backups, restore always makes a new world | Completeness of provenance data, independent verification |

## 20. Open questions

Questions answered by the authorization of Revision 2 have been removed. Those remaining are unresolved for the reasons given.

- **Q1: Email delivery for sign-in.** Supabase's built-in email sender allows 2 messages per hour and delivers only to project team members, so it cannot serve public users. Real users need a custom SMTP provider connected to Supabase Auth, which is a third-party service (many have free tiers, but terms change and each needs its own account and a verified sending domain or address). Alternatives (social login) would change the approved auth approach. *Why unresolved:* it touches the "no unnecessary third-party services" and "email OTP recommended" decisions simultaneously, and costs and accounts are yours to decide. *Recommendation:* use a free-tier transactional email provider via custom SMTP, and develop with team-member addresses until then.
- **Q2: Cloud quotas.** Free plan capacity is shared by all users (500 MB database, 1 GB storage). I proposed 5 worlds per user, 10,000 rows per cloud world, 100 scenarios per world, 1,000 events per user (R-14.5). *Why unresolved:* the right numbers depend on how many users you expect. These defaults support only a small number of users in total.
- **Q3: Anonymous local drafts.** Your authorization says the sample is accessible without signing in and saving requires signing in. It does not say whether an anonymous visitor may import their own CSV into a temporary local draft that is never uploaded. *Recommendation:* allow it, labelled "Not saved to cloud", with a prompt to sign in to save. *Why unresolved:* it extends anonymous access beyond the sample.
- **Q4: Deleting the Auth account.** Removing a user from Supabase Auth normally needs a privileged key, which must not be in the frontend, and you have not approved cloud functions. A single narrowly scoped `SECURITY DEFINER` Postgres function that deletes the caller's own auth row is possible without Edge Functions. *Recommendation:* approve that one function, or defer account deletion to a manual administrator process. *Why unresolved:* it needs explicit approval because it is an elevated-privilege function.
- **Q5: Supabase environments and project pausing.** The free plan allows two active projects. Do you want one for development and testing (including the RLS test suite) and one for production? Who applies migrations (you through the dashboard SQL editor or the Supabase CLI, or me with credentials you provide)? Free projects pause after a week of inactivity; accept that, or add a keep-alive (a scheduled ping would be a scheduled job, which needs your approval)? *Why unresolved:* it depends on your accounts, credentials and operating preferences.
- **Q6: Plaintext at rest.** Provenance payloads and salts will be readable by anyone with administrator access to your Supabase project, and by the account owner. They are protected from other users by RLS only. Client-side encryption is not planned in version 1. *Recommendation:* accept this and state it in the privacy notice (R-19.5). *Why unresolved:* it is a trust decision about who may read private data.

Not questions, but actions that depend on you later: creating the Supabase project(s), choosing a deployment wallet method (R-11.2), and connecting Vercel.

## 21. Approved decisions and change log

Approved by you in Revision 2:
- Hardhat 3 with viem; official documentation and compatibility to be verified (task P9.1).
- User-controlled contract deployment with user-managed secrets; no Basescan API key prerequisite.
- Three event types approved.
- Anchors keyed per submitter and per hash.
- Salt: random 32 bytes, persisted in Supabase, included in verification exports.
- Graph scale: 500 nodes smooth target, 2,000 benchmark.
- Multiple worlds with a world switcher.
- Both CSV import modes retained.
- Vercel for the frontend.
- TypeScript: stable version verified against the full stack. Selected: **6.0.3** (see `design.md` section 1.1). TypeScript 7.0.2 is not adopted because `typescript-eslint` declares support only below 6.1.0.

Main changes from Revision 1: replaced R-1.1 and R-1.2; changed R-2.6, R-2.7, R-4.10, R-5.1, R-5.3, R-6.9 (new), R-7.5 (new), R-8.1 to R-8.9, R-9.4, R-10.1, R-10.3, R-11.2 (rewritten), R-11.3 (new), R-12.1; added R-13 to R-19. IDs R-1.x to R-12.x are unchanged in numbering; R-6.9, R-7.5, R-8.9 and R-11.3 are new IDs. Revision 1 questions Q1 to Q11 are closed, and the Q-numbers in this document are new.
