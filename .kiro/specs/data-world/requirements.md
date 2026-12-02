# Data World: Requirements (Revision 4)

Status: DRAFT for review. No application code, Supabase project, database table, Gmail account, SMTP configuration, contract, or deployment exists yet. Nothing described here has been configured or executed.

Revision 4 records five approved decisions (section 21, D1 to D5): Gmail SMTP for authentication emails, administrator-handled Auth account removal, a single Supabase project with owner-controlled migrations and tolerance of project pausing, the existing version-one security and privacy model with accurate disclosure, and publicly delivered frontend assets. It adds requirements R-13.10, R-14.8, R-19.7 and R-19.8 and replaces the five open questions with open technical issues (section 20).

Revision 3 made authentication mandatory for all application functionality, replaces passwordless sign-in with email and password registration, separates wallet connection from accounts, removes per-user quotas, and resolves four open design issues (layout conflicts, shared Supabase capacity, storage reconciliation, incremental synchronization). Section 21 lists what changed.

## 0. How to read this document

- Requirement IDs (R-x.y) are referenced by `design.md` and `tasks.md`. IDs from Revisions 1 and 2 are preserved. IDs new in Revision 3: R-9.5, R-13.6 to R-13.9, R-14.7, R-16.7, R-17.7, R-17.8. IDs new in Revision 4: R-13.10, R-14.8, R-19.7, R-19.8.
- "SHALL" marks a testable requirement. Each has numbered acceptance criteria (AC).
- **[DECISION]** marks a choice I made within the authorized scope. **[Dn]** points to an approved decision in section 21. **[OT-n]** marks something that depends on an open technical issue in section 20.
- **[VERIFY]** marks a platform behaviour taken from documentation or secondary sources that must be confirmed when the work starts (the list is in `design.md` section 1.3).

## 1. Glossary

| Term | Meaning |
|---|---|
| Account (authentication account) | A Supabase Auth user, created by email and password registration and verified by email. It holds the email address, a password hash, and the full name in user metadata. Only the administrator can remove it (R-19.8). |
| Application data | Everything the user creates in the app: worlds, scenarios, reports, provenance records, retained files, backups, and the local cache. The user can delete it (R-19.6). Deleting it does not delete the account. |
| Administrator / project owner | The person who owns the single Supabase project, the Vercel project, and the dedicated Gmail account. Performs dashboard configuration, applies migrations, restores a paused project, and handles account removal. |
| Auth email sender | The dedicated Gmail account configured as Supabase Auth's custom SMTP server (R-13.10). |
| Authenticated session | A Supabase Auth session for a verified account, held by the browser. |
| Public pages | The landing page, registration, email verification, login, and password recovery screens. These are the only pages reachable without a session. |
| Protected application | Everything else: import, worlds, graph, inspector, scenarios, reports, persistence, drafts, offline workspaces, provenance, backup and restore, anchoring, and standalone verification. |
| World | One dataset converted to the internal graph model. Exists as a cloud world (stored in Supabase), a cached copy (IndexedDB), a local draft (an unsynced world that exists only in the authenticated user's IndexedDB), or the bundled sample opened in the user's session. |
| Local draft | A world created or restored by an authenticated user that has not (yet) been written to Supabase. It always belongs to that user's local database. There is no anonymous draft. |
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
| Sealed cache | A user's IndexedDB database that the app will not open because there is no valid session for that user on this device. |
| Publishable key | The Supabase browser-safe API key (`sb_publishable_...`). Safe in frontend code only because Row Level Security restricts what it can reach. |
| Secret key / service role | Supabase privileged keys that bypass Row Level Security. Never in frontend code. |
| RLS | PostgreSQL Row Level Security. |
| Technical safeguard | A limit that protects the browser, network, or database from malformed or oversized input, applies identically to every user, and has a stated technical reason. |
| Platform limit | A limit imposed by Supabase, Vercel, or the browser, that the application cannot change. |
| Product quota | A limit imposed per user or per world by the application as an allowance. This product has none. |
| Verification bundle | A JSON export of one provenance event sufficient to verify it on-chain without any Supabase data access. |
| Backup | A JSON export of a whole world with scenarios, results, reports and provenance records. |

## 2. Scope statement

In scope: everything in the product brief, including real Base Sepolia anchoring, Supabase Auth with email and password, PostgreSQL and Storage, local caching with synchronization, and backup and restore. Nothing has been removed from the product vision.

Out of scope: tokens, NFTs, payments, multi-chain, 3D, collaboration or sharing between users, anonymous use, third-party authentication providers, paid services, paid AI APIs, Supabase Edge Functions, other cloud functions, Supabase Realtime, scheduled jobs, self-service deletion of the authentication account, end-to-end encryption, separate development and production Supabase projects, a purchased or custom domain, claims of inventory, production, delay or financial impact.

Services used: one Supabase free-plan project (Auth, PostgreSQL, Storage), Vercel on its default domain, a Base Sepolia RPC endpoint, the user's own wallet, and a dedicated Gmail account as the SMTP sender for Supabase Auth emails (D1). No service is paid and none is mandatory if it is paid.

## 3. Cross-cutting requirements

**R-1.1 Offline-capable core.** For an authenticated user, the app SHALL run graph, simulation, reporting, import preview and event hashing as client-side computation that does not require connectivity. Operations that need connectivity are listed in R-16.4.
- AC1: With a stored session for the user and the network disabled, the user can open a previously cached world, explore it, run a scenario, and view the report.
- AC2: With no session, the app shows only public pages, online or offline (R-13.2).
- AC3: Exploring and simulating a cached world causes no network requests. Session refresh and synchronization traffic are excluded from the assertion because they are not caused by the interaction (verified by an automated browser test that records requests).
- AC4: Core computation modules (`core/**`) have no network, storage or UI dependencies (R-3.1).

**R-1.2 Storage architecture.** The app SHALL use Supabase as primary persistence and IndexedDB as a secondary local layer for the authenticated user, as specified in R-13 to R-17.
- AC1: Every persisted record type is assigned in `design.md` to a primary store (Supabase) and a local role (cache, local draft, or outbox). No record type is cloud-only or local-only without a stated reason.
- AC2: A user's saved worlds appear on a second browser or device after login (manual check plus an integration test with two simulated clients).
- AC3: If IndexedDB is unavailable (private mode, blocked, quota), the app shows a clear message and continues in memory-only mode for the current session. Cloud persistence still works when online.
- AC4: Each IndexedDB database stores a schema version; a database with a newer unknown version is not modified and the user sees a message.
- AC5: The UI always indicates where a world lives (cloud synced, cloud with pending changes, local draft not yet synced, bundled sample).

**R-1.3 Synthetic data labelling.** The bundled dataset SHALL be labelled as synthetic demonstration data everywhere its name is shown.
- AC1: The dataset name, dashboard header, and sample CSV metadata contain "Synthetic demo data".
- AC2: No real company, brand, or product name appears in the dataset (test against a denylist of well-known brand names).
- AC3: A copy of the sample saved to a user's account keeps `is_synthetic = true` and the label.

**R-1.4 Honest simulation language.** The UI and reports SHALL NOT present "shortage", "loss", "delay", "revenue", or "cost" as computed results.
- AC1: A test scans report templates and UI strings for those words. They appear only inside limitations text.
- AC2: Every scenario result view and report shows the assumptions-and-limitations block (R-6.7).

**R-1.5 Accessibility.** Interactive controls SHALL be keyboard operable with visible focus and accessible names.
- AC1: All nodes can be reached and selected by keyboard (R-4.9).
- AC2: Automated axe checks report no serious or critical violations on each public page and each main protected view, including sync status.
- AC3: Status (state of entity, sync state, event status, wallet state) is never conveyed by colour alone.
- AC4: Registration, verification, login and recovery forms associate labels and errors with fields and are usable with a keyboard and screen reader.

**R-1.6 Browser support.** Latest two versions of Chrome, Edge, Firefox, Safari on desktop. Layout works down to 768 px width. Offline features require Service Worker, IndexedDB, and Web Locks API support. Wallet features require a browser with an injected EIP-1193 wallet.

## 4. Data import (module 4.2)

All of module 4.2 is part of the protected application (R-13.2).

**R-2.1 Input modes.** The importer SHALL support two modes:
- Mode A: an entities CSV plus a relationships CSV.
- Mode B: a single edge-list CSV where each row is a relationship and entities are derived from source and destination columns, with optional type/name columns for each side.

- AC1: Both modes produce the same internal World for equivalent data (tested with the sample dataset expressed both ways).
- AC2: The user chooses the mode explicitly. No auto-detection of mode.

**R-2.2 Parsing.** The importer SHALL parse CSV with Papa Parse in a worker.
- AC1: Handles quoted fields, embedded commas and newlines, CRLF/LF, UTF-8 with or without BOM.
- AC2: Delimiter is comma by default; the user may pick semicolon, tab, or pipe.
- AC3: Files over 10 MB or over 50,000 rows are rejected before processing, with the limits and the reason stated. These are technical safeguards that protect browser memory and responsiveness. They are not account quotas, they are identical for every user, and they are configurable constants.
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
  - Relationship identity for merging is the normalized source, destination, type (slug and label) and attributes. The supplied relationship id is not part of identity.
  - An id-less row and a row with a supplied id and identical content merge into one relationship keyed by the supplied id, in either row order, with a warning on the later row.
  - Two different supplied ids are kept as distinct relationships, even with identical content.
  - A supplied id equal to a generated key is a conflict error. Rows that differ only by type label are not identical.

**R-2.5 Normalization.** Values SHALL be normalized deterministically.
- Trim whitespace, Unicode NFC, collapse internal whitespace in ids and types, strip control and bidirectional-override characters.
- Ids are case-sensitive and kept as given. Types are matched case-insensitively and stored as a lower-case slug with the original label retained.
- Relationship ids are generated deterministically (`rel:<source>|<type>|<destination>|<n>`) when not supplied.
- AC1: Importing the same file twice yields an identical serialized World (excluding world id and timestamps).
- AC2: Headers or ids named `__proto__`, `constructor`, or `prototype` cannot alter object prototypes (test).
- AC3: Entity and relationship keys are limited to 200 characters, and attribute maps to 8 KB serialized. These are technical safeguards (index size and row size), applied to every user, so that every accepted row can be stored in the cloud schema (R-14.1, R-14.5).

**R-2.6 Preview and commit.** The importer SHALL show a preview before commit.
- AC1: Shows first 20 parsed rows, counts of entities, relationships, types, and issues by severity.
- AC2: Nothing is persisted (IndexedDB or Supabase) until the user confirms.
- AC3: Cancel discards the in-progress import.
- AC4: On confirm, the world is saved to the user's local database as a local draft and written to Supabase when online (directly, then through the outbox once R-17 is in place). It becomes a cloud world when the write completes (R-14.4).
- AC5: A checkbox "Keep a copy of the original CSV file(s) in my account" is off by default (R-15.3).
- AC6: Import-in-progress state (parsed rows, mapping) is kept in the authenticated user's IndexedDB so a page reload during mapping does not lose the parsed file. It is discarded after 24 hours or on cancel, and it is removed with the user's cache at logout (R-16.5).

**R-2.7 Sample dataset.** A bundled synthetic dataset SHALL load with one action for an authenticated user.
- AC1: Contains at least these entity types: raw material supplier, component manufacturer, display supplier, battery supplier, processor supplier, camera module supplier, assembly facility, warehouse, distribution centre, retail destination, product.
- AC2: Contains at least these relationship types: supplies, manufactures, assembles, stores, distributes, delivers.
- AC3: About 40 to 60 entities; at least 60 relationships; no orphan entities; unique ids.
- AC4: Includes designed test conditions: a component with two alternative suppliers, a single-source component supplier, an assembly facility fed by multiple suppliers of the same type, and a multi-hop path of 5 or more edges.
- AC5: Internally consistent: every relationship type connects entity types that make sense (an allowed type-pair table is asserted in tests).
- AC6: Shipped as CSV files in the repo and imported through the normal importer path. It is not special-cased.
- AC7: The sample files are static assets that are loaded only after authentication and are cached for offline use after that first authenticated load (R-16.1). They contain no user data. They are synthetic and intended for distribution, so they are public: anyone who knows their URLs can download them (D5, R-19.7). The application loads them into a world only for an authenticated user.
- AC8: The user can save a copy of the sample into their account ("Save a copy to my account"), subject only to platform limits (R-14.7).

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

**R-4.2 Layout.** Nodes SHALL be positioned automatically using a deterministic layered left-to-right layout, with optional manual adjustments.
- AC1: Same input yields identical positions on repeated runs.
- AC2: For a DAG, every edge points left to right.
- AC3: Cyclic input still renders.
- AC4: The user may drag nodes. Only manually moved nodes are stored as overrides. Overrides persist per world: for cloud worlds in `world_layouts` through the cache and sync (R-17), for local drafts in IndexedDB. "Reset layout" removes all overrides and restores the computed layout.
- AC5: Layout overrides use revision-based conflict resolution as specified in R-17.4 (no client clocks).
- AC6: The user can restore the immediately previous saved layout (R-17.4 AC5).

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
- AC4: The render threshold is a technical safeguard for browser rendering. It is the same for every user, it never blocks saving or exporting a world, and it is not a world-size quota.

**R-4.11 Compare view.** See R-6.5.

## 7. Entity Inspector (module 4.4)

**R-5.1 Content.** On selection, the inspector SHALL show: name, id, type, description, attributes, operational state, incoming relationships, outgoing relationships, connected entities, scenario changes affecting this entity, and provenance records for this entity.
- AC1: Counts equal the core graph's in/out degree for that entity.
- AC2: Each relationship row shows the other entity and type, and is clickable.
- AC3: Sections with no data show an explicit empty state.
- AC4: All imported strings are rendered as text, never as HTML (test with an `<img onerror>` payload).
- AC5: Lists over 25 rows are collapsed with "show all".
- AC6: The provenance section lists the user's events whose `entity_key` matches, with derived status, from the cache when offline.

**R-5.2 Scenario context.** If a scenario is active, the inspector SHALL show the entity's role (disrupted / affected / unaffected), the disrupting entity or entities, and one shortest dependency path.
- AC1: The path shown is valid and no longer than any other path from the same disruption.

**R-5.3 Actions.** The inspector SHALL offer "Disrupt this entity" and "Create provenance record for this entity".
- AC1: "Disrupt" opens Scenario Lab with the entity preselected.
- AC2: "Create provenance record" creates and saves an `entity_state_change` event record. It requires no wallet. Submitting that record to Base Sepolia is a separate action that requires a connected wallet (R-9.5).

## 8. Scenario Lab and simulation (module 4.5)

**R-6.1 Disruption model.** Version 1 supports one disruption type: **Entity offline**. Multiple entities may be disrupted in one scenario.
- AC1: The user can select one or more entities and apply. The baseline world is not modified.
- AC2: Disrupting an already-disrupted entity has no effect and is not duplicated.
- AC3: Scenarios work on any world the authenticated user can open, including the sample and cached worlds, offline.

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

**R-6.9 Scenario persistence.** An authenticated user SHALL be able to save a scenario and its result to their world.
- AC1: Saved scenarios list under the world, restore the exact disrupted set and options, and recompute to a result equal to the stored result (equality test; a mismatch is reported as a data problem).
- AC2: Saving while offline stores the scenario locally and queues it (R-17.1). The scenario shows "pending sync".
- AC3: There is no limit on the number of saved scenarios other than platform limits and the technical size safeguards in R-14.5.

## 9. Impact Report (module 4.6)

**R-7.1 Content.** The report SHALL contain: scenario id and timestamp, dataset name and datasetHash, disrupted entities with type, disruption type, assumptions block, affected entities grouped by type with hop distance, affected relationships, dependency paths, alternative findings (R-6.4), summary of network changes, and limitations.
- AC1: Every count in the summary equals the length of the corresponding list (test).
- AC2: A plain-language summary opens the report. No graph jargon without a one-line explanation (glossary tooltips).
- AC3: A scenario with zero affected entities produces a valid report saying so.

**R-7.2 Navigation.** Each entity in the report SHALL link back to the Explorer and select that node.
- AC1: Clicking an affected entity docks or closes the report, centres the node, and opens the inspector.

**R-7.3 Output.** Viewable in the app, exportable as JSON and Markdown, printable.
- AC1: Exports are deterministic (byte-identical for the same scenario, excluding a generation timestamp that is excluded from any hashed payload).

**R-7.4 Anchorable.** A report SHALL be usable as the basis of a `scenario_report` event (R-8).

**R-7.5 Report persistence.** An authenticated user SHALL be able to save a report to their world (`impact_reports`).
- AC1: A saved report reopens identically offline from the cache.
- AC2: Reports are tied to a stored scenario result.

## 10. Blockchain provenance (module 4.7)

### 10.1 Events and hashing

**R-8.1 Supported event types.** Approved types:
1. `scenario_report`: a scenario's inputs and computed results.
2. `entity_state_change`: a user-declared state change on one entity, with an optional short note.
3. `dataset_snapshot`: fingerprint of the full canonical World.

- AC1: An authenticated user can create each type from the UI without a wallet. Creation computes the canonical payload, salt and hash locally, then saves the record (R-8.9).
- AC2: Each event has: id (UUID), type, worldId (nullable), entityKey (if applicable), createdAt, canonical JSON string, salt, eventHash, and optionally anchor transactions and verification checks.

**R-8.2 Canonical serialization.** The event payload SHALL be serialized deterministically.
- RFC 8785 (JCS) restricted to strings, integers, booleans, null, arrays, objects. Floats and `undefined` rejected.
- Strings NFC-normalized. Keys sorted per JCS.
- Envelope: `{ "domain": "dataworld.event", "schemaVersion": 1, "type": ..., "worldDatasetHash": ..., "createdAt": <integer unix seconds>, "salt": "0x..", "data": {...} }`.
- The envelope SHALL NOT contain the Supabase world id, user id, name, or email, so a bundle reveals no account information.
- AC1: Key insertion order never changes output (property test).
- AC2: Known-answer tests: fixed payload gives fixed bytes and hash.
- AC3: `NaN`, `Infinity`, `undefined`, or a float throws a typed error.
- AC4: NFC and NFD input produce the same hash.
- AC5: Changing any field changes the hash.
- AC6: The exact canonical JSON string is stored as text. It is not stored only as parsed JSONB, because JSONB does not preserve key order or whitespace (R-14.1 AC6).

**R-8.3 Hashing.** `eventHash = keccak256(utf8(canonicalJson))` using viem.
- AC1: Hash matches an independent Keccak-256 implementation for fixtures (second library as a dev dependency only).
- AC2: Displayed as 0x-prefixed 66-character hex.
- AC3: Hash generation requires no wallet and no connectivity.

**R-8.4 Salt.** Each event SHALL include a random 32-byte salt from `crypto.getRandomValues`.
- AC1: Two events with identical data have different hashes.
- AC2: The salt is persisted privately in Supabase (R-8.9) with a cache copy in the owner's IndexedDB, and is included in verification bundles and backups.
- AC3: The UI explains that deleting an event record, deleting the account, or losing both the cloud record and every export makes the anchor unverifiable.
- AC4: Submission to the chain is blocked until the event, including its salt, is saved to Supabase (R-8.9 AC2).

**R-8.5 Dataset hash.** `datasetHash` SHALL be keccak256 of the canonical World (entities and relationships sorted by key; attributes as strings).
- AC1: Same data from either import mode gives the same datasetHash.
- AC2: The hash is computed client-side. When a cloud world is loaded, the client recomputes it and compares with `worlds.dataset_hash`. A mismatch shows a data-integrity warning and blocks creating new events for that world until resolved.

**R-8.6 Privacy rules.** Only the 32-byte event hash (plus the transaction's submitter address and block time that chains record inherently) SHALL be public on-chain.
- AC1: A test inspects `anchor` calldata and asserts it is the 4-byte selector plus exactly one 32-byte argument.
- AC2: Before signing, the UI shows contract address, chain, hash, and the statement "Only this hash and your wallet address become public."
- AC3: No dataset names, entity names, notes, salts, account names, emails, or Supabase identifiers appear in any transaction field.
- AC4: The complete event record and salt are never sent to the chain, to the RPC provider, or to any third party. They go only to the user's own Supabase records (R-8.9) and to user-initiated exports.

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
- AC7: The UI never states or implies that a verified hash proves the recorded real-world event actually happened (R-10.2).
- AC8: No code path creates or displays a transaction hash, confirmation or verification result that was not read from the wallet's return value, the app's RPC receipt, or an on-chain contract read.

**R-8.8 Transparency.** For every on-chain action the UI SHALL show: network name and chain id, contract address, tx hash, current status, block number once confirmed, and a Basescan link (`https://sepolia.basescan.org/tx/<hash>`).
- AC1: Links open in a new tab with `rel="noopener noreferrer"`.
- AC2: The contract address links to its address page.
- AC3: Links use values read back from the receipt, not only user-entered values.

**R-8.9 Provenance persistence and privacy.** Event records SHALL be stored privately in Supabase.
- AC1: Tables `provenance_events`, `anchor_transactions`, `verification_checks` hold the records (R-14.1). Each row has an owner and RLS (R-14.2).
- AC2: **Persist before sign.** The "Submit to Base Sepolia" action is disabled until the event row, including canonical JSON, salt and hash, is confirmed written to Supabase. A test asserts the wallet is never asked to sign before that.
- AC3: Event payload fields (`canonical_json`, `salt`, `event_hash`, `event_type`, `schema_version`, `created_at`) cannot be updated by any client role (no UPDATE grant), so an anchored record cannot be altered afterwards.
- AC4: Requests without a session and requests from other users return no event rows (RLS test, R-19.1).
- AC5: Salts and payloads are never present in URLs, logs, error reports, analytics, or public Storage objects.
- AC6: Events survive deletion of their world. `world_id` becomes null and the event stays listed until the user deletes it. Deleting an event shows a warning that any on-chain anchor becomes unverifiable by this account unless a bundle exists.
- AC7: If the transaction hash is returned by the wallet but saving it to Supabase fails, the hash is written to the IndexedDB outbox at once, shown to the user with a copy button, and retried (R-17.5). The event is never left looking `local` while a transaction exists.
- AC8: A recovery action scans `EventAnchored` logs for the connected address and an event hash to rediscover a missing transaction record.

### 10.3 Wallet

**R-9.1 Wallet connection.** Wallet connection SHALL be initiated only by an explicit user action and SHALL use documented browser wallet-provider standards.
- AC1: The app never requests accounts, and never opens a wallet prompt, on load, on login, or on registration. A connection requires the user to press a "Connect wallet" control.
- AC2: Compatible providers are detected with EIP-6963 (provider announcement) with `window.ethereum` (EIP-1193) as fallback. When more than one provider is found, the user chooses by name and icon. When none is found, a message explains and all non-wallet features keep working.
- AC3: Connecting requests account access from the chosen provider (`eth_requestAccounts`), reads the connected public address, and reads the chain id. Nothing else is requested.
- AC4: The connected address (shortened, with copy), provider name, chain, and state (`disconnected`, `connecting`, `connected`, `wrong network`) are shown in the header and in Account settings.
- AC5: Disconnect clears the app's wallet state and stops listening to the provider. Where the provider supports revoking site permission (for example MetaMask `wallet_revokePermissions`) the app offers it as an additional step **[VERIFY]**, and otherwise explains that the site may stay authorized until revoked in the wallet. "Switch wallet" is disconnect followed by choosing another provider.
- AC6: Wallet state is held in memory for the tab. Reloading the page returns to `disconnected` until the user presses Connect again.
- AC7: The app never asks for, receives, transmits or stores a seed phrase, recovery phrase, or private key. No form field anywhere accepts one. The secret scan and CSP tests cover this (R-13.5, R-19.2).

**R-9.2 Network handling.**
- AC1: If the wallet is on another chain, the UI states that Base Sepolia (chain id 84532) is required, says why, and offers to switch with `wallet_switchEthereumChain`, falling back to `wallet_addEthereumChain` on error 4902.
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
- AC7: Connecting a wallet never submits a transaction. Each submission requires the user to press Submit for that specific event, review the pre-sign dialog (R-8.6 AC2), and approve the transaction in the wallet. There is no batch, automatic, or background submission.

**R-9.5 Wallet independence from the account.** The wallet connection SHALL be independent of Data World registration, login, and account identity.
- AC1: A user can register, verify email, log in, and use every feature except submitting new anchor transactions without ever connecting a wallet. A test completes the full ordinary workflow with no wallet provider present.
- AC2: A wallet is not required for: registration, login, CSV import, world creation, graph exploration, inspection, scenarios, reports, Supabase persistence, backup and restore, event record and hash generation, or verifying an existing anchor through public blockchain reads (R-10.1).
- AC3: A connected wallet is required only for submitting a new anchor transaction. The UI states this at the Submit control when no wallet is connected.
- AC4: The wallet address is never stored as an account attribute, never used for authentication or authorization, and never linked to the user in any table other than as the `submitter_address` fact in that user's own transaction and verification records. The same address can appear in more than one account's records.
- AC5: Wallet connection is managed from Account settings (connect, disconnect, switch wallet, network status) independently of profile and password settings, and also from the header.
- AC6: Logging out or switching accounts resets the app's wallet state to `disconnected`.
- AC7: Removal of an account by the administrator (R-19.8) or a password change does not touch the wallet, and wallet disconnection does not affect the session.

### 10.4 Verification

**R-10.1 On-chain verification.** The user SHALL be able to verify an event.
Steps: load the stored canonical JSON and salt, re-canonicalize, recompute keccak256, read `getAnchor(submitter, hash)` from the contract, compare.
- AC1: Success requires: recomputed hash equals stored hash; the contract returns `exists = true` for (submitter, hash); the contract address and chain id match the event's recorded anchor and the app's configured contract (or a user-chosen override that is displayed).
- AC2: A recomputed hash that differs from the stored hash gives `mismatch` with the explanation "the record has changed since it was hashed".
- AC3: Hash absent on-chain gives `not_found`.
- AC4: Verification works without a wallet using a read-only public client.
- AC5: The result shows on-chain submitter and block timestamp, and what verification does and does not prove (R-10.2).
- AC6: Verification of an *imported* verification bundle needs no access to the original owner's records, and makes no Supabase data request. It is available to any logged-in Data World user, because the standalone verifier is part of the protected application (R-13.2).
- AC7: Verification of the user's own event records a `verification_checks` row (when online). The hash recomputation part works offline. The on-chain read requires connectivity, so on-chain verification is not offered offline and the UI says why.

**R-10.2 Meaning of verification.** The UI SHALL state that verification proves the exact record existed, was unchanged, and was anchored by this address no later than this block time. It does not prove the record's content is true or that the physical event occurred.
- AC1: The text is present in the verification result view.

**R-10.3 Verification bundles.** Users SHALL be able to export an event as a JSON verification bundle and import one for verification.
- Contents: bundle format version, canonical JSON, salt, event hash, event type, chain id, contract address, submitter address, transaction hash(es), block number if known, instructions text.
- AC1: Importing a bundle with a modified payload or salt gives `mismatch`.
- AC2: Importing a bundle with the wrong chain id or an unknown contract address is rejected or flagged with a warning.
- AC3: Bundles contain no Supabase ids, user ids, names, email addresses, or world ids (test).
- AC4: The bundle export includes a warning that it contains the private salt and payload and should be shared deliberately.
- AC5: The standalone verification page requires a session like every protected page. Once there, it works with the Supabase data endpoints unreachable, because it makes no data request. A test blocks those endpoints while a session is present and verifies a bundle.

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
- AC7: Source-code verification on a block explorer is a separate optional task (R-11.3). An explorer API key is NOT a prerequisite for deployment, transaction submission, or on-chain verification.

**R-11.3 Optional explorer source verification.** After deployment, the contract source MAY be verified on the Base Sepolia explorer.
- AC1: This task does not block R-9, R-10, or R-11.2.
- AC2: Whether an API key is required is checked against current Hardhat verify plugin and explorer documentation at the time.

## 11. Dashboard (module 4.1)

**R-12.1 Content.** The Dashboard SHALL show: dataset name with synthetic badge when applicable, where the world lives (cloud, local draft, sample), sync status (R-17.3), entity and relationship counts, counts per entity type and relationship type, scenario status (none, or active with disrupted and affected counts), provenance summary (counts by derived status, most recent 5 events with links), wallet and network status, import date, shortened datasetHash.
- AC1: All counts equal graph counts (test).
- AC2: Provenance counts equal stored event counts by derived status.
- AC3: With no world loaded, the Dashboard offers "Load sample" and "Import CSV".
- AC4: Empty provenance shows an explanatory empty state and does not imply anything has been anchored. When no wallet is connected, the provenance panel says that records can be created now and that submitting to Base Sepolia needs a connected wallet.
- AC5: When cloud access is unavailable (offline, project unreachable, capacity reached), the Dashboard states which, using cached data when present.

## 12. Authentication and access

**R-13.1 Registration and email verification.** The app SHALL create accounts with Supabase Auth using email and password and SHALL require email verification before the account can log in.
- The registration form collects: full name, email address, password, password confirmation.
- AC1: Client-side validation: full name is required, trimmed, 1 to 100 characters; email has a valid format; password meets the minimum length the project enforces (at least 8 characters) and the maximum Supabase Auth accepts **[VERIFY]**; confirmation equals the password. Errors are shown per field. Passwords are never logged, stored by the app, or sent anywhere except the Supabase Auth endpoint.
- AC2: Registration calls Supabase Auth `signUp` with the email, password, and the full name in the user's metadata (`full_name`). The app uses `user_metadata` only for display and never for authorization. No `profiles` table is created.
- AC3: The project has email confirmation enabled (hosted projects default to on). A test with a fresh account confirms that login is refused until the email is verified. **[VERIFY]**
- AC4: The verification email contains a 6-digit one-time code (`{{ .Token }}` in the Supabase email template) and a link to the app's verification screen. The user enters the email and code in that screen, and the app verifies it with Supabase Auth. The confirmation link is not the only path, because mail scanners can consume one-time links (Supabase documents this).
- AC5: The verification screen offers "Resend code" with a 60-second client cooldown and maps server rate-limit errors to a readable message.
- AC6: Wrong, expired and reused codes show specific, non-technical messages.
- AC7: The screens do not reveal whether an email address already has an account. Registering an existing address shows the same "check your email" outcome (Supabase obfuscates this by design **[VERIFY]**).
- AC8: After successful verification the user is either signed in (if the verification response carries a session) or sent to the login screen with a confirmation message. The app handles both.
- AC9: Registration never asks for or connects a wallet (R-9.5).

**R-13.2 Authentication required for all application functionality (no anonymous mode).**
- AC1: Only these routes are reachable without a session: landing page, registration, email verification, login, password recovery request, and password reset. Everything else is protected application (see Glossary).
- AC2: Requesting any protected route without a session redirects to login, preserving a sanitized same-origin return path. No protected component renders, no application data request is made, and no IndexedDB database is opened.
- AC3: There is no anonymous application mode: no anonymous CSV import, local draft, world creation, simulation, graph exploration, provenance, backup, restore, verification, or access to the sample world.
- AC4: Enforcement does not rely on hiding UI. The route guard is the client-side layer. Data access is enforced by the database: tables and buckets grant nothing to the role used by requests without a session, and RLS restricts the logged-in role to the owner's rows (R-14.2, R-15.2, R-19.1).
- AC5: Protected application code is split into separately loaded bundles that the app requests only after a session exists, so public pages do not load it **[DECISION]**. This reduces casual exposure and is not a security control. Because the site is static, the compiled code and the synthetic sample files remain downloadable by anyone who knows their URLs (accepted, D5). They contain no secrets and no user data (R-19.7). The landing page and the authentication pages stay public, and all application functionality stays behind authentication.
- AC6: The service worker precaches only the public pages' shell (R-16.1).
- AC7: Tests visit every protected route without a session and assert redirect and absence of application UI. Tests also send requests with only the publishable key to every table and bucket and assert they are denied (R-19.1).

**R-13.3 Session handling, logout, expiry and account switching.**
- AC1: Sessions are persisted by the Supabase client in browser storage and refreshed automatically. Access tokens are short lived (Supabase default is one hour) and refresh tokens are single use **[VERIFY]**.
- AC2: **Logout** ends the session on this device (`signOut` with local scope) and then applies the cache policy in R-16.5. A separate "Sign out of all devices" control uses global scope. The default global scope of `signOut` is not used implicitly **[VERIFY]**.
- AC3: **Session expiry or revocation** (refresh fails for an authentication reason): the workspace locks behind "Sign in again", nothing from the user's IndexedDB is displayed, outbox operations are retained and paused, and signing in as the same user resumes them (R-16.7).
- AC4: **Offline with a stored session:** if the stored session cannot be refreshed only because the network is unavailable, the app continues in an `authenticated-offline` state for that same user with a visible notice, and re-validates when online. If there is no stored session, offline access is refused, because login needs connectivity **[VERIFY supabase-js behaviour]**.
- AC5: **Account switching:** a different user logging in on the same browser never sees the previous user's worlds, outbox, cache, wallet state, or in-progress import. Each user has a separate database named by user id (R-16.2), and the other user's database is never opened (R-16.7).
- AC6: Expired or foreign sessions never result in writes under another user's identity. Outbox operations carry the owner's user id and are refused when it differs from the current session user (R-17.1 AC4).
- AC7: Multi-tab: a login, logout, expiry or switch in one tab is reflected in the other tabs of the same browser within a few seconds, and they re-run the route guard.
- AC8: Auth redirect URLs are restricted to the app's configured origins.
- AC9: A cloud outage or a paused project (the Auth endpoint is unreachable or answers with server errors) is not a session expiry. The session and the user's cache stay in place in the `authenticated-offline` state, the UI says "Cloud unavailable", and only a definitive authentication rejection (for example an invalid or revoked refresh token) moves the session to `expired` (R-14.8 AC4).

**R-13.4 Authorization rules.** Authenticated users SHALL access only their own records.
- AC1: A user can create, read, update (where the table allows), and delete only their own worlds, entities, relationships, scenarios, results, reports, layouts, provenance records, source-file records and backups.
- AC2: Direct requests to the Supabase REST API with a valid session for user A for any record owned by user B return no rows or are rejected (RLS tests, R-19.1).
- AC3: An authenticated request cannot insert a row with another user's `user_id`, or into another user's world.
- AC4: There are no admin features, sharing features, public worlds, or public links.

**R-13.5 Keys and secrets.**
- AC1: Frontend code and the production build contain only the Supabase project URL and the publishable key.
- AC2: No Supabase secret key, `service_role` key, database password, JWT secret, wallet private key, mnemonic or keystore password appears in the repository, the build output, or `VITE_`-prefixed variables. A secret-scan check runs in CI and as a build step, matching `sb_secret_` and service-role JWT patterns.
- AC3: Test tooling that needs a privileged key (for example to create test users) runs only on the project owner's own machine outside the web build, reads the key from non-committed environment, requires an explicit confirmation flag because there is a single Supabase project (R-14.8), and only creates, uses and removes clearly namespaced test accounts.
- AC4: Test doubles for authentication exist only in test code. A build check fails if any test double is reachable from the production entry point.
- AC5: SMTP credentials (the dedicated Gmail address password and its Google App Password) exist only in Supabase's protected Auth SMTP configuration and the owner's own password manager. They never appear in frontend code, `VITE_` variables, source control, build output, CI or deployment settings, logs, documentation examples, screenshots, issue text, or messages to the agent. Documents use placeholders only. The secret scan includes SMTP credential patterns (R-19.7 AC3).

**R-13.6 Login with email and password.**
- AC1: The login form collects email and password and calls Supabase Auth password sign-in. No one-time code is required at login. One-time codes are used only for registration verification (R-13.1) and, if supported, recovery (R-13.7).
- AC2: Wrong email or password shows one generic message that does not say which was wrong.
- AC3: An unverified account shows "Verify your email" with a "Resend code" path that leads to the verification screen.
- AC4: Repeated failures and server rate limits map to a readable message. The form disables submission while a request is in flight.
- AC5: After login, the app opens the authenticated user's local database (R-16.2) and starts synchronization (R-17.2).
- AC6: Login does not require, request or connect a wallet.

**R-13.7 Password recovery.**
- AC1: A "Forgot password" screen takes an email and calls Supabase Auth's password-reset email request. The screen always shows the same message ("If an account exists, you will receive an email"), because Supabase does not reveal whether the account exists.
- AC2: The recovery email leads to the app's reset screen. The app detects the recovery state from the Auth state change event for password recovery and shows a "Choose a new password" form (password and confirmation, same validation as registration) **[VERIFY event name and flow]**. The reset screen is public but acts only when a recovery session is present.
- AC3: Submitting updates the password through Supabase Auth's user update. On success, the app signs out all other sessions (`others` scope) and sends the user to the app signed in or to login with a success message.
- AC4: If the recovery link is expired, invalid or already used (including by an email scanner), the screen says so and offers to request a new email.
- AC5: If one-time-code recovery is supported by the project's email template and verification API, the recovery email also carries a code and the reset screen accepts it **[VERIFY]**. Otherwise recovery is link-only and the limitation is documented.
- AC6: Password recovery never reveals or alters cached data. A reset does not purge or unseal any cache by itself.
- AC7: There is no recovery path for a lost email address. The documentation states this. Changing the account email is out of scope.

**R-13.8 Account settings.** The protected application SHALL include an Account page.
- AC1: Shows full name and email. The user can edit the full name (stored as `full_name` in user metadata, same validation as registration).
- AC2: The user can change their password while logged in (new password and confirmation).
- AC3: Contains "Sign out" and "Sign out of all devices".
- AC4: Contains the Wallet panel (R-9.5 AC5), the Data and Storage panel (R-15.5, R-19.6), and an "Account removal" notice that explains the administrator-handled process (R-19.8). It has no "Delete account" control.
- AC5: Does not show or store the password, tokens, or any key.

**R-13.9 Auth service configuration.** The Supabase project SHALL be configured to match the application.
- AC1: Email provider enabled, email confirmation on, email OTP/confirmation template containing `{{ .Token }}`, recovery template configured, minimum password length set (at least 8), and the Site URL and redirect allow-list limited to the app's origins.
- AC2: The configuration is recorded in `docs/auth-configuration.md` as a checklist, without any credential, and re-verified by a live test (P15.9), because dashboard settings are not covered by SQL migrations.
- AC3: Supabase's built-in email sender sends only a few messages per hour and only to members of the project's team **[VERIFY at setup]**. Public registration therefore requires the custom SMTP configuration in R-13.10 (D1). Until it is configured and tested, only team-member addresses can register, and the documentation says so.
- AC4: Leaked-password protection is available only on paid plans **[VERIFY]**. It is not used, and no third-party breach-check service is added.

**R-13.10 Authentication email delivery through Gmail SMTP (D1).** Supabase Auth SHALL send registration verification emails and password recovery emails through a dedicated Gmail account configured as the project's custom SMTP server.

| Setting | Approved value |
|---|---|
| SMTP host | `smtp.gmail.com` |
| Port | `587` |
| Security | STARTTLS |
| Username | The dedicated Gmail account address (`<dedicated-gmail-address>`) |
| Password | A Google App Password for that account |
| Sender address | The same dedicated Gmail address |

- AC1: The Gmail account is dedicated to Data World's automated authentication emails and is used for nothing else. It has 2-Step Verification enabled, and the App Password was created for this purpose. The address is chosen by the project owner. No specification or repository file contains a real address, and documents use the placeholder `<dedicated-gmail-address>`.
- AC2: No paid email delivery service is used. No purchased or custom domain is required: the app runs on the host's default domain and the sender address is on Google's domain.
- AC3: The settings are entered by the project owner (a human action) only in Supabase's protected Auth SMTP configuration. Credentials are never exposed anywhere listed in R-13.5 AC5.
- AC4: Only two kinds of email are sent: registration verification and password recovery. Normal login is email and password and sends nothing. No one-time-code login is introduced.
- AC5: Templates are short, neutral and transactional: the code (or the recovery link), one line of purpose, and expiry information. They contain no marketing, no taglines, no user-provided data such as the full name, and no wording about blockchain or the application's features, because Supabase advises that such content raises spam classification risk. Subjects are short.
- AC6: The documentation states the limits accurately and promises nothing beyond them: a personal Gmail account can send about 500 messages per day over SMTP in a rolling 24 hours; that limit is shared by every client using the account; Google may apply temporary sending restrictions; sending can resume within about 1 to 24 hours after a limit; Supabase applies its own Auth email rate limit (a default of 30 messages per hour once custom SMTP is enabled, adjustable) **[VERIFY]**. There is no promise of unrestricted delivery or production-scale throughput. These are platform limits and not product quotas.
- AC7: If an official documented constraint conflicts with this configuration, it is recorded as an open technical issue (OT-1 to OT-3) and no workaround is invented.
- AC8: **Delivery failure handling.** The app maps Supabase Auth email errors to specific messages. A rate-limit error says that too many emails have been sent right now and to wait a few minutes. An "address not authorized" error (possible only before custom SMTP is configured) says registration is not open for that address yet. A network failure says the service could not be reached. A server-side or SMTP failure shows one neutral message: "We could not confirm that the email was sent. If it does not arrive within a few minutes, use Resend or try again later. If it keeps failing, contact the administrator." That neutral message is identical for existing and new accounts, so it never reveals whether an account exists (R-13.1 AC7, R-13.7 AC1). Technical details and raw errors are never shown.
- AC9: The verification and recovery screens offer "Resend" (60-second cooldown), say that the email can take a few minutes and may be in a spam folder, and never claim success until the user enters a valid code or follows a valid link.
- AC10: Live tests confirm delivery of a verification email and a recovery email to at least one address outside the project team and one address at a different mail provider, and record arrival time and spam placement as observations, not guarantees (P15.13, P15.14).
- AC11: An administrator runbook (`docs/smtp-operations.md`, P15.15) covers: where delivery failures show (Supabase Auth logs, notices in the Gmail account), what to do after Google reports a limit or restriction (wait, lower the Supabase rate limit, do not bypass), that changing the Google account password revokes the App Password so a new one must be created and entered in Supabase, and that moving to a different SMTP sender is a new decision.

## 13. Cloud persistence: Supabase PostgreSQL

**R-14.1 Relational schema.** Data SHALL be stored in relational tables in the `public` schema: `worlds`, `entities`, `relationships`, `world_layouts`, `scenarios`, `scenario_results`, `impact_reports`, `provenance_events`, `anchor_transactions`, `verification_checks`, `source_files`, `world_backups`, and the single administrator-managed table `app_notices` (R-14.7 AC8).
- AC1: Entities and relationships are rows in their own tables. A world is never stored as one large JSON document.
- AC2: Every table except `app_notices` has a `user_id` column referencing `auth.users` with cascade delete, defaulting to the caller. `app_notices` holds no user data, is readable by logged-in users, and cannot be written through the API by any role the app uses.
- AC3: Child tables reference their parent using composite keys that include the owner (`(world_id, user_id)` referencing `worlds(id, user_id)`) so a child row cannot belong to a different owner than its parent.
- AC4: Relationships reference entities by `(world_id, key)` so referential integrity within a world is enforced by the database. A relationship cannot point to an entity of another world.
- AC5: JSONB is used only for flexible attribute maps (`attributes`), scenario `changes`, layout `positions`, scenario `result`, and `report`. Size is bounded by CHECK constraints that serve as technical safeguards (R-14.5).
- AC6: `provenance_events.canonical_json` is `text`. A test confirms that a canonical string with specific key order and whitespace round-trips byte-for-byte.
- AC7: CHECK constraints enforce enumerations (event types, import status, receipt status, verification result, file role, upload state) and formats (0x-prefixed 32-byte hex for hashes and salt; chain id 84532).
- AC8: Deleting a world cascades to its entities, relationships, layout, scenarios, results, reports and source-file records. Provenance events keep existing with `world_id` set to null (R-8.9 AC6).
- AC9: There is no `profiles` table. The user's full name lives in Supabase Auth user metadata.

**R-14.2 Row Level Security.** RLS SHALL enforce ownership at the database level.
- AC1: RLS is enabled on every table in the `public` schema. An automated catalog check fails the build if any `public` table lacks it.
- AC2: Policies apply to the `authenticated` role with `user_id` equal to the caller. Policies use the `(select auth.uid())` form for performance.
- AC3: The `anon` role (requests carrying only the publishable key, with no user session) has no privileges on any application table. Grants to `anon` are revoked explicitly, because adding policies does not remove existing grants.
- AC4: Each table grants only the operations the app needs (per-table matrix in `design.md`). Immutable tables have no UPDATE grant and no UPDATE policy.
- AC5: INSERT and UPDATE policies include `WITH CHECK` so `user_id` cannot be set to or changed to another user.
- AC6: Version one uses no `SECURITY DEFINER` function, because account removal is administrator-handled (D2, R-19.8). Any later function with elevated privileges needs a design change, a listing in the design with its purpose, an empty `search_path`, execute revoked from `anon` and `public`, and review.
- AC7: No database view exposes private tables without `security_invoker`.

**R-14.3 Immutability.** Data that other records depend on SHALL be immutable after creation.
- AC1: Entities and relationships cannot be updated or inserted into a world after its import completes (`import_status = 'complete'`).
- AC2: Scenario results and impact reports are insert-only.
- AC3: Provenance event rows are insert-only. Transaction rows can change only from `pending` to a terminal receipt status. Verification rows are insert-only. File and backup metadata rows can change only their `upload_state` from `reserved` to `uploaded`.
- AC4: Tests attempt each forbidden mutation as the owner and expect failure.

**R-14.4 Atomic world import.** Writing a world SHALL not leave a half-imported world visible.
- AC1: A world is created with `import_status = 'uploading'`, its entities then relationships are inserted in chunks, and then the status changes to `complete` in a final update.
- AC2: The transition to `complete` is rejected by the database unless the actual entity and relationship counts equal `entity_count` and `relationship_count`.
- AC3: The app lists only `complete` worlds as cloud worlds. Incomplete uploads are resumed or removed according to R-17.5 AC4.
- AC4: The client sets `dataset_hash` at completion and recomputes it on load (R-8.5 AC2).

**R-14.5 Technical safeguards (not quotas).** The app SHALL protect itself and the database from malformed or oversized input with limits that apply identically to every user.
- AC1: There is no product quota. The app imposes no maximum number of worlds, scenarios, reports, events, or backups per user, no maximum rows per user or per world as an allowance, and no per-user storage allowance. A test scans the migrations and the configuration for per-user counting triggers or constants and fails if one exists.
- AC2: These technical safeguards remain, each with a stated reason in `design.md` section 5.10: CSV file size and row limits (R-2.2) protecting browser memory; key length and attribute size limits (R-2.5) protecting indexes and rows; JSONB size CHECKs (R-14.1 AC5) protecting rows and request sizes; upload chunk size and adaptive reduction (R-17.1 AC3); bucket file-size and MIME-type restrictions (R-15.1); file-type validation by content as well as extension (R-2.2 AC5, R-19.3).
- AC3: Every message that mentions a limit says whether it is a technical safeguard or a platform limit, and never calls either a "quota" or "allowance".
- AC4: Saving a scenario result or report whose JSON exceeds the technical size bound stores the scenario only (results are recomputable) or tells the user to export the report, and never silently truncates.
- AC5: Database operations use parameterized API calls through the Supabase client. No SQL is built from user text in the client.

**R-14.6 Migrations.** Schema changes SHALL be SQL migration files in the repository.
- AC1: The full schema, RLS, grants, triggers and storage policies can be recreated on an empty Supabase project by applying migrations in order.
- AC2: No table or policy is created by hand in a dashboard without a corresponding migration. Auth settings that SQL cannot express are recorded in `docs/auth-configuration.md` (R-13.9).
- AC3: Every migration is reviewed by the project owner before it is applied, using the checklist in `docs/migrations.md`: RLS enabled on every new table, minimal grants, no `anon` grants, no per-user counting trigger, no `SECURITY DEFINER` function, no destructive statement without a recorded export, an explicit order number, and idempotent statements where practical.
- AC4: The project owner applies migrations (with the Supabase CLI or the dashboard SQL editor), in order, one reviewed migration at a time, and records each application (migration id, reviewer, date, result) in `docs/migrations.md`. Migrations are never applied automatically by CI, a hook, a deployment, or the agent without the owner's explicit authorization for that migration (D3).
- AC5: No credential that can change the database (database password, access token, secret key) is stored in CI, the repository, or the deployment environment.
- AC6: Migrations are forward-only. A mistake is fixed by a new reviewed migration. Down scripts, if any, are for rehearsal only.
- AC7: Before a migration that drops or rewrites data, the owner exports the affected data (the app's backups or a database dump) and records that the export exists. Whether the free plan offers automatic backups is an open technical issue (OT-4), and the process never assumes it does.
- AC8: After each migration the owner runs the access-control suite (R-19.1) and records the result before the migration is marked applied.

**R-14.7 Shared platform capacity.** The app SHALL acknowledge that Supabase limits apply to the whole project, not per user, and SHALL handle reaching them without data loss.
- AC1: The README and the in-app data notice state the free-plan platform limits (500 MB database, 1 GB file storage, 50 MB maximum file, project pause after a week of inactivity) and that they are shared by every account.
- AC2: A write rejected because the database or storage has reached its platform limit is classified as `capacity` (distinct from `permanent` and `transient`). It is never retried in a tight loop and never discarded.
- AC3: The user sees: "The cloud storage for this app is full. Your work is saved on this device and will sync when space is available." Offered actions: "Export backup", "Delete data I no longer need", and "Retry". The message does not blame the user and mentions no per-user allowance.
- AC4: Operations blocked by capacity stay in the outbox (R-17.5), local data stays readable and editable, and status shows `needs attention: cloud storage full`.
- AC5: Deleting the user's own data frees space only when the platform processes it. Deleting Storage objects might itself be rejected while a project is over its storage limit **[VERIFY]**. In that case the message says that the project administrator must free space, and nothing the user created is lost.
- AC6: Retrying after capacity is restored resumes interrupted uploads without duplicating data (R-17.1 AC3).
- AC7: Uploads rejected for platform reasons other than capacity (file larger than the platform maximum, request too large, MIME type rejected) show their own specific messages. Request-size rejections trigger an adaptive reduction of the chunk size before being reported as permanent.
- AC8: An optional read-only `app_notices` table, written only by the project administrator through the dashboard, lets the administrator show a banner such as "storage is nearly full; please remove unneeded data". The app shows it when present. The app does not measure aggregate usage because it has no privileged access **[DECISION]**.
- AC9: The administrator runbook in the README lists where to check usage, and what to do when 80 percent of a limit is reached (clean up, or upgrade the plan outside this project's scope).

**R-14.8 Single Supabase project and project pausing (D3).** Version one SHALL use one Supabase project for Auth, PostgreSQL, Storage and the SMTP setting, and SHALL tolerate that a free project may pause after inactivity.
- AC1: No requirement, task or script depends on separate development and production projects. A second project is permitted but optional and is not part of the documented process.
- AC2: Because there is one project, test activity on it uses clearly namespaced test accounts that the owner controls. Tests create and remove only their own data, never touch other accounts, and require the explicit confirmation flag in R-13.5 AC3.
- AC3: The README and the in-app message describe what a paused project means: no registration, email verification, login, password recovery or email sending; existing sessions cannot be refreshed; no cloud reads or writes; Storage unavailable; synchronization cannot run. Local computation on cached data, bundle verification against the chain, and exporting backups from the cache keep working. Submitting a new anchor is blocked, because persist-before-sign needs the cloud (R-8.9 AC2).
- AC4: The app distinguishes an unreachable or paused project from an expired session (R-13.3 AC9) and from being offline. It shows "Cloud unavailable. The project may be paused or down." and keeps cached data usable.
- AC5: Cached data is preserved where safely possible. Logout does not purge by default while the cloud is unreachable (R-16.5 AC5), pending operations stay in the outbox, and "Export backup" is offered. The UI states that the local cache is not a replacement for the cloud backend and is not itself backed up, and that the browser may evict it.
- AC6: When the project is available again, sessions refresh and synchronization resumes without user data loss (R-17.5).
- AC7: Restoring a paused project is an owner action in the Supabase dashboard. The README explains how to detect a pause and how to restore, and does not promise a restore window (OT-4).
- AC8: No keep-alive, scheduled ping or other scheduled job is added to prevent pausing.

## 14. Cloud file storage: Supabase Storage

**R-15.1 Private buckets.** Storage SHALL use private buckets only: `source-csv` for original imported CSV files and `backups` for optional exported world backups.
- AC1: Both buckets have `public = false`. A test asserts a request without a user session for a known object path fails.
- AC2: Bucket-level file size and MIME-type restrictions are set as technical safeguards: CSV files at most 10 MB (the same as the import safeguard) and backups at most the platform maximum for the plan (50 MB on the free plan **[VERIFY]**). A backup larger than that cannot be saved to cloud storage but can always be downloaded.

**R-15.2 Ownership policies.** Storage access policies SHALL enforce ownership.
- AC1: Object paths start with the owner's user id: `<user_id>/<world_id>/<file_id>.<ext>`. Policies on `storage.objects` allow `authenticated` users to read, insert and delete only objects in their own folder, and only in these buckets.
- AC2: Uploads are allowed only when a matching metadata row exists for the path, owned by the caller (reserve then upload). This keeps files and metadata consistent for reconciliation (R-15.5). It is not a quota.
- AC3: Requests without a user session have no storage access.
- AC4: Tests: user B cannot list, download, overwrite or delete user A's objects. Upserts are not used.

**R-15.3 Retention is opt-in.**
- AC1: Original CSVs are uploaded only when the user selects the option at import (default off).
- AC2: A file is stored once per world. Re-saving the same world does not duplicate files (matched by SHA-256 recorded in `source_files`).
- AC3: The user can delete retained files individually.

**R-15.4 Downloads.** Retained files are read through authenticated requests or short-lived signed URLs. No permanent public URL exists.

**R-15.5 Consistency and client-side reconciliation.** The app SHALL keep files and metadata consistent without scheduled jobs, cloud functions, or privileged credentials.
- AC1: **Compensating action.** If an upload fails after its metadata row was reserved, the same client attempts to delete the reserved row immediately. If that cannot be done (offline, crash), the row remains in `reserved` state and is found by reconciliation.
- AC2: **World deletion** removes the world's objects through the Storage API first, then the world (cascade removes metadata). If an object removal fails, the world deletion still proceeds and the message tells the user to run "Check stored files" later. Objects are never removed by SQL, because that orphans them **[VERIFY]**.
- AC3: **Explicit reconciliation.** Account > Data and Storage has a "Check stored files" operation. The user starts it. It operates only on objects under the signed-in user's own folder in the two buckets, and on that user's metadata rows. It lists findings and changes nothing until the user confirms: (a) metadata rows in `reserved` state older than a grace period of one hour with no object, (b) objects with no metadata row, (c) metadata rows marked `uploaded` whose object is missing. Confirmed deletions use the Storage API and the user's own session.
- AC4: The operation never deletes a row or object younger than the grace period, never touches an upload that has an operation in this device's outbox, and never constructs a path outside `<own user id>/`. A client-side guard refuses any other path, and the Storage policies enforce the same rule on the server.
- AC5: Reconciliation is idempotent and safe to interrupt. It pages through listings and reports progress.
- AC6: The app does not claim that cleanup is automatic or scheduled. It is run on demand, and an optional gentle prompt may appear after a failed upload.
- AC7: The documentation notes that a project over its storage limit might refuse deletions until the administrator acts (R-14.7 AC5).
- AC8: Tests with two users confirm that reconciliation for user A never lists, changes or deletes user B's objects or rows.

## 15. Local cache and offline behaviour

**R-16.1 App shell offline.** The app SHALL load offline after one successful authenticated online visit.
- AC1: A service worker precaches only the public shell (landing and authentication pages). Protected application bundles and the bundled sample files are cached after the first authenticated load, as static assets. This avoids pre-downloading protected code for visitors with no session.
- AC2: The service worker never caches Supabase API responses, Storage downloads, RPC responses, or authentication traffic. Private data is stored only in IndexedDB.
- AC3: When a new app version is available the user sees a prompt to reload. The app never forces reload while the outbox has an operation in progress.
- AC4: Offline, the first-ever authenticated visit cannot work. The documentation says so.
- AC5: Offline with no stored session shows only the public pages and a message that login needs connectivity.

**R-16.2 Cache contents and scope.** IndexedDB SHALL hold, per authenticated user: cached cloud worlds (entities, relationships, layouts, scenarios, results, reports, provenance records), local drafts, import-in-progress state, the outbox, and sync metadata.
- AC1: Each user has a separate IndexedDB database named by user id (`dataworld:<userId>`). There is no database for unauthenticated use and no shared database. A test asserts that no IndexedDB database is opened or created before a session exists.
- AC2: Cached rows record the server `revision` they came from.
- AC3: Cached provenance records include salts, as the owner's data. The privacy notice says so (R-19.5).
- AC4: The app opens a user's database only while a session for that same user exists on this device (R-16.7).

**R-16.3 Offline operation.** Offline, an authenticated user SHALL be able to:
- Open the sample world (after it has been loaded once online in this account) and any cached world.
- Explore cached worlds.
- Run scenarios on available local data, and view results and reports.
- Create and edit scenarios, reports, layouts, and create provenance event records (hash and salt). These are queued for sync.
- Export backups and verification bundles from the cache.

- AC1: A Playwright test goes offline after sync and verifies each of these.
- AC2: Offline-created records show "pending sync" until written to Supabase.
- AC3: A world not in the cache cannot be opened offline. The UI says so.
- AC4: Offline access requires an existing session for that user on that device. Offline use never bypasses login (R-13.2, R-13.3 AC4).

**R-16.4 Operations that require connectivity.** The following require connectivity and SHALL be disabled with a reason when offline: registration, email verification, login, password recovery, server-side logout and "sign out of all devices", cloud synchronization, cloud persistence, Storage uploads and downloads, backups saved to cloud, wallet transactions, on-chain verification, receipt checks, and fetching worlds not in the cache.
- AC1: Each has a disabled state with explanatory text. A test lists them and asserts each message.
- AC2: No copy anywhere claims cloud or blockchain operations work offline.

**R-16.5 Logout and shared devices.**
- AC1: By default, logging out removes that user's database from IndexedDB after confirmation. A "keep cached data on this device" option exists and is off by default. If kept, the database is sealed (R-16.7).
- AC2: If the outbox contains unsynced operations, logout warns, and offers "Export backup" first. It never silently discards them.
- AC3: The privacy notice states that cached data is unencrypted browser storage readable by anyone with access to the browser profile or device. Sealing prevents other app users from seeing it through the app, not a person with browser developer tools. The cache is not end-to-end encrypted, and the notice says so (D4, R-19.5).
- AC4: A "Clear local data" action is available in Account settings at any time.
- AC5: When the cloud is unreachable (offline, outage, or a paused project), the logout dialog does not default to purging. It states that cached worlds cannot be downloaded again until the cloud returns, makes "Keep data on this device (sealed)" the default, offers "Export backup", and purges only after the user explicitly confirms that consequence (R-14.8 AC5).

**R-16.6 Storage limits.**
- AC1: The app requests persistent storage (`navigator.storage.persist`) after the first cloud sync and shows usage.
- AC2: Quota errors in IndexedDB leave the outbox intact if possible, and show a clear message. They never corrupt existing data.
- AC3: Evicted or missing caches are rebuilt from Supabase when online. The app never treats a missing cache as proof the cloud data is gone.

**R-16.7 Cache access control.** The cache SHALL NOT become a way around authentication or around other users.
- AC1: The data layer opens `dataworld:<userId>` only after the session store reports an authenticated or authenticated-offline state for exactly that user id.
- AC2: When the session ends, expires, or is revoked, the open database is closed, the in-memory state is cleared, and the UI shows only the sign-in screen. The database is sealed, not read.
- AC3: When a different user logs in, the previous user's database is neither opened nor read. The app may state that "data from another account is stored on this device" with no names or counts, and offers deletion (a deletion can be done without reading it).
- AC4: Sealed databases keep their outbox. Operations resume only for the same user id after login.
- AC5: Tests: user A syncs; A logs out with "keep data"; B logs in; B sees none of A's worlds, outbox entries or wallet state; A logs in again and gets them back; B's own operations never run under A's identity.

## 16. Synchronization

**R-17.1 Model.** Synchronization SHALL be a simple outbox-based design, not a general-purpose replication engine, and SHALL be delivered in stages that each work and are tested before the next (R-17.8 and `tasks.md`).
- Writes go to IndexedDB first (UI is never blocked by network), and each write that must reach the cloud adds an operation to the outbox.
- A sync service pushes outbox operations to Supabase in order, then pulls changes.
- No Supabase Realtime subscriptions are used.
- AC1: The outbox operations set is closed and listed in `design.md`. Each operation is idempotent: running it twice has the same effect as running it once.
- AC2: Entities and relationships are created only by a world upload and never edited afterwards (R-14.3), so they cannot conflict.
- AC3: Large uploads are chunked (at most 500 rows per request, reduced adaptively when the platform rejects a request as too large) and resumable. An interrupted upload resumes without re-inserting existing rows.
- AC4: The outbox lives in the owner's database. Every operation carries the owner's user id, and the runner refuses to run an operation whose user id differs from the current session user.

**R-17.2 Triggers.** Sync SHALL run: at login, when the browser comes back online, when the tab becomes visible after at least 60 seconds, after a local change (debounced), and on "Sync now".
- AC1: Sync does not run without an authenticated session or when offline.
- AC2: Only one sync run is active per user at a time, including across tabs (R-17.7).
- AC3: A tab never runs a sync with a stale user identity after an account change.

**R-17.3 Sync status.** The UI SHALL always show sync status, globally and per world.
- States: `synced`, `syncing`, `pending` (with count), `offline`, `needs attention` (with reason, including `cloud storage full`), `local draft` (not yet synced).
- AC1: Each state has an icon, text, and accessible label.
- AC2: `synced` is displayed only after a pull completed with an empty outbox for that world.
- AC3: Clicking the indicator shows pending operations, last successful sync time, and errors.

**R-17.4 Conflict handling.** Conflicts SHALL be handled by data class and SHALL NOT depend on client clocks.
- *Immutable* (entities, relationships, scenario results, reports, event fields): same id means same content. Duplicate inserts are ignored. Different content under the same id is treated as a data error and reported, never overwritten.
- *Append-only facts* (anchor transactions, verification checks): merged by union. A transaction's receipt status moves only from `pending` to terminal.
- *Mutable with revisions* (world name, description, flow types; scenario name, changes and options; layout overrides): optimistic concurrency using a server-generated `revision` integer. An update applies only if the revision matches the revision the device last saw.
- AC1: **Metadata and scenarios.** If the revision check fails for world metadata or a scenario, the user is shown both versions and chooses "Keep mine" or "Use cloud version". Scenario conflicts also offer "Keep both" (saves mine as a copy).
- AC2: **Layout, authority.** The authoritative layout is the `world_layouts` row at its highest server `revision`. The server increments `revision` on every accepted write. Revisions are the only ordering used.
- AC3: **Layout, detecting concurrency.** A layout write is a compare-and-set against the revision the client last saw. A write that matches no row means another device saved first.
- AC4: **Layout, stale clients.** A stale client does not overwrite blindly and does not discard its work. It fetches the current layout, reapplies only the node positions this device moved since its last sync, and retries the compare-and-set (up to 3 times, after which it reports "layout changed elsewhere; reload"). Nodes this device did not move take the cloud values. If both devices moved the same node, the write accepted later by the server wins for that node, and the earlier value is recoverable (AC5).
- AC5: **Layout, recovery.** Each accepted layout write keeps the immediately previous positions on the same row. Layout settings offer "Restore previous layout", which saves the previous positions as a new revision. Older history is not kept **[DECISION]**.
- AC6: Server timestamps are never compared with client clocks to decide any conflict.
- AC7: Provenance status is never merged. It is derived from merged facts (R-8.7 AC1).
- AC8: Tests cover each class with two simulated devices, including simultaneous layout edits on different nodes and on the same node.

**R-17.5 Failure recovery.**
- AC1: Failures are classified: *transient* (network, 5xx, 429) retried with exponential backoff and jitter up to 5 minutes; *authentication* (401, expired session) pause the outbox and ask for login without discarding operations; *capacity* (platform limit reached, R-14.7) hold the operation, show the capacity message, and retry only on user request or at a low frequency; *permanent* (RLS denial, constraint violation, payload invalid) mark the operation `failed` with a readable reason.
- AC2: A failed operation blocks only operations that depend on it. The user can retry, discard after confirmation, or export a backup.
- AC3: Operations are never dropped silently. Discarding requires confirmation and states what will be lost.
- AC4: A world upload interrupted by closing the tab resumes on the next sync from the last confirmed chunk. A cloud world still in `uploading` state is deleted only when this account has no local copy of it and no outbox operations for it, and it is older than 24 hours. A world that is only blocked (for example by capacity) is never deleted for staleness.
- AC5: If Supabase is unreachable but the browser is online (outage, or a paused free project), the status shows "Cloud unavailable" distinct from "Offline", cached data stays usable, the outbox waits, and the session is not treated as expired (R-13.3 AC9, R-14.8). Operations that need the cloud are disabled with a reason, and cached data is never presented as a replacement for the unavailable backend.
- AC6: A corrupt outbox record is quarantined and listed. It does not block other operations.
- AC7: Fault-injection tests cover: network drop mid-chunk, session expiry mid-sync, permission denial, capacity rejection, duplicate delivery, tab close mid-upload, and a request-too-large rejection.

**R-17.6 Pull and staleness.**
- AC1: A pull compares cloud `revision` with the cache for each world, scenario and layout, and fetches only what changed. Immutable content is fetched once per world.
- AC2: Worlds, scenarios, or events deleted in the cloud and absent locally from the outbox are removed from the cache.
- AC3: If a world is deleted in the cloud while this device has pending operations for it, the user is told, pending operations are held, and "Export backup" or "Discard" is offered.
- AC4: Cached data is shown with "Last synced <time>" when offline.

**R-17.7 Multi-tab coordination and recovery.**
- AC1: One sync leader per user is elected with the Web Locks API (an exclusive lock named for the user id). Other tabs of the same browser do not run sync but can enqueue operations into the shared outbox.
- AC2: A BroadcastChannel notifies the other tabs of local writes, sync completion, and session changes, so each tab refreshes its view.
- AC3: When a tab becomes the leader, any operation left `in_progress` by a previous leader is returned to `queued`. This uses lock ownership, not timestamps, to decide that the previous leader is gone. Idempotency (AC1 of R-17.1) makes the retry safe.
- AC4: Closing the leader tab mid-operation loses no data, and another open tab or the next opened tab continues.
- AC5: Logout in one tab closes the databases and stops sync in all tabs (R-13.3 AC7).
- AC6: Tests run two tabs against the same fake database: only one runs sync; killing the leader hands over without duplicates.

**R-17.8 Incremental delivery.** Synchronization capability SHALL be built and accepted in seven stages, each with its own tests, in this order, and no stage may begin until the previous one's acceptance tests pass:
1. Authenticated local persistence and cache ownership (R-16.2, R-16.5, R-16.7).
2. Basic cloud persistence and retrieval, online only (R-14, R-15).
3. Outbox and idempotent synchronization (R-17.1, R-17.2, R-17.3, R-17.6).
4. Retry and failure handling (R-17.5, R-14.7).
5. Conflict detection and resolution (R-17.4).
6. Multi-tab coordination and recovery (R-17.7).
7. Comprehensive integration testing (fault injection, two devices, account switching with queued operations, offline end-to-end).
- AC1: Before stage 3 the app works online with direct writes. When offline, cloud saves are disabled with a reason (R-16.4), and the user can still compute on cached data.
- AC2: Each stage has a task group with "done when" tests in `tasks.md`.

## 17. Backup and restore

**R-18.1 Export.** An authenticated user SHALL be able to export a world as a backup file.
- Contents: backup format version, app version, export time, world metadata, entities, relationships, layout, scenarios, scenario results, impact reports, provenance events with their transactions and verification history, and optionally retained source CSVs.
- AC1: The file is JSON (optionally gzip-compressed by the browser) with a content checksum (SHA-256) to detect corruption.
- AC2: Export works offline from the cache. It works for local drafts.
- AC3: A cloud world's export includes records pending sync, marked as pending.
- AC4: Export size is shown. A backup larger than the platform maximum file size cannot be saved to cloud storage (R-18.5) but can always be downloaded.

**R-18.2 Provenance completeness.** For every provenance event of the world, the backup SHALL preserve the information needed for independent verification.
- AC1: Each event includes canonical JSON, salt, event hash, event type, schema version, submitter address, chain id, contract address, transaction hash(es), block number(s), and verification check history.
- AC2: A test extracts any event from a backup, creates a verification bundle, and verifies it against a mocked chain with no other state.
- AC3: A warning on export states that the file contains private salts and payloads.
- AC4: Events whose world was deleted are not part of a world backup. They are exportable individually as verification bundles and through "Export all my provenance records".

**R-18.3 Restore.** Restore SHALL work without depending on the original browser.
- AC1: A logged-in user can import a backup on a fresh browser profile and obtain the world. It is saved as a local draft and synchronized to their account like an import.
- AC2: Restore always creates a new world with new ids. It never overwrites or merges into an existing world.
- AC3: The backup is validated before anything is written: format version, schema, checksum, referential integrity, size, with a preview of contents and issues, as in R-2.6.
- AC4: The dataset hash is recomputed from the restored entities and relationships and compared with the recorded hash. A mismatch is a visible warning, and provenance records for that dataset are marked as not matching.
- AC5: Restored events keep their payload, salt and hash unchanged, so verification results remain valid.
- AC6: A restored backup is subject to the same security limits as CSV import (R-19.3).
- AC7: Restore requires a session (R-13.2). A backup file is not a way to read data without logging in.

**R-18.4 No automatic on-chain claims.**
- AC1: Restoring never restores, creates or implies an on-chain anchor.
- AC2: Restored transaction facts are marked "restored, not yet checked". The derived status of an event never exceeds `submitted` until the app's own RPC read finds the receipt. Earlier `verified` results appear only as "Previously verified on <date> (from backup)", never as the current status.
- AC3: Verification after restore queries the actual blockchain (a test asserts a contract read occurs).
- AC4: UI text after restore says: "Restoring a backup does not restore anything on-chain. Verify each record against Base Sepolia."

**R-18.5 Optional cloud backup.** An authenticated user MAY save a backup file to the private `backups` bucket.
- AC1: A `world_backups` row reserves the path first (R-15.2). Allowed up to the platform maximum file size.
- AC2: Listing, downloading and deleting work, and only for the owner.
- AC3: The feature is optional. Core backup is local file download.
- AC4: There is no application limit on the number of cloud backups. The user can delete them. Capacity limits are handled by R-14.7.

## 18. Security verification and cost constraints

**R-19.1 Access-control test suite.** An automated suite SHALL verify RLS, grants, storage policies and the authentication boundary against a real Supabase project or local stack.
- AC1: Uses at least two authenticated test users and requests carrying only the publishable key.
- AC2: For every application table and both buckets, tests assert: requests with no session cannot read, write or delete; user A cannot read, insert into, update or delete user B's rows or objects; insert with another `user_id` fails; each immutability rule (R-14.3) holds; cascade and set-null behaviours (R-14.1 AC8) hold.
- AC3: A catalog check asserts RLS is enabled on every public table and `anon` holds no table privileges.
- AC4: With a single Supabase project (R-14.8), the project owner runs the suite on that project. It uses only namespaced test accounts that it creates and removes itself, sits behind the explicit confirmation flag in R-13.5 AC3, and never reads, changes or deletes another account's data. It runs before real users are onboarded and afterwards on demand around migrations (R-14.6 AC8). CI does not run it. A local Supabase stack is an optional extra place to rehearse migrations and is not required.
- AC5: Passing results are recorded in the PR for every migration that changes access rules.
- AC6: Browser tests assert the route guard behaviour in R-13.2 AC7.
- AC7: Before release, the key-only denial and cross-user checks are repeated against the deployed configuration (the URL and publishable key the deployed app uses) to confirm that private data stays protected by authentication, RLS and private Storage policies.

**R-19.2 Frontend hardening.**
- AC1: A Content Security Policy restricts script sources to the app's origin and allows connections only to the app origin, the Supabase project host, and the configured RPC host.
- AC2: Supabase session tokens live where supabase-js stores them, and the CSP and the absence of `dangerouslySetInnerHTML` are the mitigation against XSS token theft. The security notes record this trade-off.
- AC3: Error reports and console logs never contain tokens, passwords, SMTP credentials, salts, canonical payloads, or full emails.
- AC4: No UI field accepts a private key or seed phrase (R-9.1 AC7).

**R-19.3 Untrusted input.** CSV files, backup files, verification bundles and API responses are untrusted.
- AC1: Backup files and bundles are size-limited (backup 50 MB; bundle 1 MB) and schema-validated before use, with prototype-safe parsing. These are technical safeguards.
- AC2: All imported strings are rendered as text only (R-5.1 AC4).
- AC3: Data read from Supabase is validated against the expected shape at the adapter boundary. A malformed row produces an error state and does not crash the app.
- AC4: Uploaded and imported files are checked by content (text decoding, structure) and not only by file name or declared type.

**R-19.4 Cost and infrastructure limits.**
- AC1: The project runs on the Supabase free plan and Vercel's free tier with no paid add-ons.
- AC2: No Supabase Edge Functions or other cloud functions, no Supabase Realtime, and no scheduled jobs are used.
- AC3: The only third-party services are Supabase, Vercel, a Base Sepolia RPC endpoint, Google (the dedicated Gmail account used as the Supabase Auth SMTP sender, D1), and the user's wallet. No paid service and no third-party authentication provider is used, and no custom domain is purchased.
- AC4: The README documents the platform limits (R-14.7 AC1) and that they are not application quotas.

**R-19.5 Privacy notice.** The app SHALL contain a plain-language data notice, reachable from registration and from Account settings.
- AC1: **What is stored in Supabase.** The email address and a password hash (held by Supabase Auth), the full name (Auth user metadata), worlds with their entities and relationships, layouts, scenarios, results and reports, provenance event records including the canonical payload and the salt, anchor transaction and verification records, retained original CSV files and cloud backups if the user chose to keep them.
- AC2: **What is stored locally.** The session in browser storage; the per-user IndexedDB cache, which holds everything the user has opened including salts, plus the outbox and import-in-progress data; static application files cached by the service worker. The cache is not end-to-end encrypted. Sealing and logout purge keep it from other app users, not from a person with access to the browser profile or developer tools (R-16.5 AC3).
- AC3: **What is written to Base Sepolia.** Only the 32-byte event hash, plus what any transaction inherently records: the submitting wallet address, the contract address, the transaction hash and the block time. Nothing else from the record, the dataset or the account is written.
- AC4: **Implications of public blockchain data.** Chain data is public, permanent, and cannot be deleted or changed by Data World or anyone else. Anyone can see the wallet address and the time of each anchor, and can link anchors made from the same address. A hash reveals nothing about the record by itself, but anyone given the payload and the salt can check it, so a verification bundle should be shared deliberately. Users who care about linkage should use a dedicated wallet address. Block explorers and RPC providers can see the requests made to them.
- AC5: **Security model, stated without overclaiming.** Data is protected in transit by HTTPS and from other users by authentication, Row Level Security and private Storage policies. The app does not provide end-to-end encryption and does not claim that data is encrypted in a way that stops Supabase, the hosting services, or authorized project administrators from accessing it. Administrators with access to the Supabase project can read stored data, including provenance payloads and salts (D4).
- AC6: **Email and providers.** Verification and recovery emails are sent through a Gmail account operated by the administrator, so Google processes the recipient address and the message content (codes and links). The hosting provider, Supabase and RPC providers may record IP addresses in their logs.
- AC7: **Deleting data and accounts.** Describes logout cache behaviour and how to delete data (R-19.6), states that deleting application data does not delete the account, and describes the administrator-handled account removal and what remains afterwards (R-19.8).
- AC8: The notice is static information, reachable from registration and Account settings, and contains no application data.
- AC9: Every statement in the notice is checked against the design before release (P14.2). A statement that the implementation does not support is removed.

**R-19.6 Data deletion.**
- AC1: A logged-in user can delete a world, a scenario, a report, a provenance event, a retained file, or all of their data (all worlds, events, files, backups).
- AC2: "Delete all my data" removes Storage objects first, then database rows, and reports any failure.
- AC3: This requirement covers application data only. Deleting a world, a record, or "all my data" never deletes the Supabase Auth account, and the UI says so wherever deletion is offered (R-19.8 AC3).
- AC4: On-chain anchors cannot be deleted, and the UI says so where deletion is offered.

**R-19.7 Public assets contain no secrets or private data (D5).**
- AC1: All frontend build output (JavaScript, CSS, HTML, fonts, images, the service worker, and the synthetic sample files) is public and downloadable without authentication. Security never depends on the secrecy of this code or these files, and no document describes them as private.
- AC2: The public assets contain no secrets and no private data: no Supabase secret or service-role key, database password, SMTP credentials, wallet or deployment secrets, private user data, private provenance payloads or salts, test fixtures built from real data, and no `.env`-style file.
- AC3: A scan of the production build output runs in CI after every build and again against the deployed site. It matches the secret patterns in R-13.5 AC2 plus SMTP credential keys and private-key blocks, checks that the only `VITE_` values present are the allowed public ones (Supabase project URL, publishable key, registry address, RPC URL), and fails if it finds any file from `src/testing`, `supabase/`, `docs/`, or an `.env`-style file.
- AC4: Source maps are not published in production **[DECISION]**. This is hygiene and not a security control, because the code is public regardless.
- AC5: Synthetic sample datasets intended for distribution may be publicly accessible. They contain only synthetic data (R-1.3).
- AC6: Private application data is protected by the authenticated route guard (client layer), Row Level Security and private Storage policies (data layer) (R-13.2 AC4, R-14.2, R-15.2). Public delivery of the code does not weaken any of them, and nothing in the client is trusted for access control.
- AC7: The landing page and the authentication pages stay public. Application functionality stays behind authentication, with no anonymous mode (R-13.2).

**R-19.8 Account removal is administrator-handled (D2).**
- AC1: Version one has no self-service deletion of the Supabase Auth account: no "Delete account" control, no client call, no Postgres function, and no Edge Function or Cloud Function.
- AC2: The app and the documentation distinguish *application data* (R-19.6, deletable by the user) from the *authentication account* (email, password hash, full name in Auth metadata, removable only by the administrator). Deleting a world or all application data does not delete the account. Removing the account does not by itself remove Storage objects, exported backups or bundles, browser caches, or on-chain data.
- AC3: Every place the UI offers deletion states which of the two it affects. A wording test asserts that no deletion control or message implies that application data deletion removes the account (and the reverse).
- AC4: The privacy notice and `docs/support-and-account-removal.md` explain how to ask for account removal through the administrator contact (OT-5), what the administrator does, and what remains afterwards: on-chain anchors (public and permanent), backups and bundles the user holds, and copies in browsers, which the user can remove with "Clear local data".
- AC5: The documented administrator procedure is: (1) the user runs "Delete all my data", which removes Storage objects through the Storage API; (2) the administrator removes the user in the Supabase dashboard (Authentication, Users), or with the Auth admin API from the administrator's own protected environment, and the cascade removes the user's database rows; (3) the administrator checks Storage for leftover objects under the user's folder and removes them through the Storage API or dashboard, never by SQL; (4) the administrator confirms to the user. The procedure is exercised once on a throwaway account (P14.7) **[VERIFY]**.
- AC6: Any privileged operation uses the secret key only in the administrator's own protected environment. The secret or service-role key never appears in the frontend, the repository, CI, or the deployment environment (R-13.5).
- AC7: No Edge Function or Cloud Function is introduced for account deletion. Automating it later would be a new decision.

## 19. Simplifications within scope

| Area | Simplification | What is NOT simplified |
|---|---|---|
| Import | Two explicit modes, manual mapping with simple suggestions, no fuzzy schema inference | Mapping, validation, normalization, preview |
| Scenario | One disruption type (entity offline), connectivity only | Multi-entity disruption, BFS, alternatives, compare, reset, saved scenarios |
| Alternatives | Structural definitions (R-6.4) | Reporting of alternative paths |
| Compare | Toggle plus diff first; side-by-side if it meets the performance target | Ability to compare original and simulated |
| Layout | One deterministic layered layout; manual overrides with revision-based merge and one previous version | Interactive positioning, saved layouts, conflict resolution |
| Events | Three approved event types | Hashing, anchoring, verification |
| Contract | Hash-only anchoring | On-chain event emission, duplicate handling, submitter identification, verification |
| Chain | Base Sepolia only, one default public RPC with user-configurable URL | Real transactions |
| Cloud persistence | Entities and relationships are write-once per world (no row-level editing after import). To change data, import again | Cloud worlds, multiple worlds, scenarios, reports, provenance records |
| Sync | Outbox plus pull on triggers, no Realtime, no multi-user collaboration, per-class conflict rules, delivered in 7 stages | Offline use, resumable uploads, conflict handling, failure recovery, multi-tab safety |
| Capacity | No aggregate usage measurement in the client; administrator banner table and runbook | Handling of rejected writes without data loss |
| Storage cleanup | On-demand reconciliation by the user, no background cleanup | Consistency of files and metadata |
| Auth | Email and password with email verification; no social login, no MFA, no email change, no lost-email recovery | Private accounts, verified registration, recovery by email |
| Auth email | One dedicated Gmail account as SMTP sender with modest platform limits; no custom domain, no delivery guarantee, no CAPTCHA | Verification and recovery emails, specific failure messages, runbook |
| Account removal | Administrator-handled; no self-service Auth account deletion | User-controlled deletion of all application data, accurate documentation of both |
| Offline sign-in | Login needs connectivity; offline use requires an existing stored session | Offline work for logged-in users |
| Environments | One Supabase project; owner-applied, reviewed migrations; project may pause | Reviewed migrations, namespaced test accounts, data preserved in the local cache and exports during a pause |
| Encryption | No end-to-end encryption of cloud data or device cache in version 1; the privacy notice says so | RLS ownership, private buckets, per-user cache isolation, HTTPS |
| Public assets | Frontend code and synthetic sample files are public; no source maps | No secrets or private data in public assets, authenticated routes, RLS and private Storage |
| Backup | JSON file, no incremental backups, restore always makes a new world | Completeness of provenance data, independent verification |

## 20. Open technical issues

The five decisions that were open in Revision 3 are approved and recorded in section 21 (D1 to D5). Nothing below is a product decision waiting for an answer. These are technical facts that reading documentation cannot settle, and each is tracked to the task that settles it. None is solved here with an invented workaround.

- **OT-1: Google App Password availability (D1).** Google's help page for app passwords says they are not recommended and unnecessary in most cases, and recommends "Sign in with Google" instead. Supabase Auth's SMTP settings accept a host, port, username and password only, with no OAuth 2.0 option, so an App Password is the only approved credential type. The same page lists accounts that cannot create app passwords: accounts whose 2-Step Verification is set up only for security keys, work or school accounts, and accounts with Advanced Protection. Google also revokes app passwords whenever the Google account password changes. *Consequence:* the dedicated account must be an ordinary personal Gmail account with 2-Step Verification by phone or authenticator. If Google withdraws app passwords or the account is ineligible, the approved configuration cannot work and a new decision (a different SMTP sender) is needed. *Settled by:* P15.11 (check the current Google page and the account's eligibility) and P15.12.
- **OT-2: Gmail sending limits, restrictions and deliverability (D1).** Official Google pages say a personal Gmail account can send up to 500 messages per day over a rolling 24 hours, that the limit is shared by every client using the account, and that sending can resume within about 1 to 24 hours after a limit. Google may also restrict sending for other reasons. Supabase documents a default project rate limit of 30 messages per hour once custom SMTP is on. Whether authentication mail from a free Gmail address reaches the inbox is not documented. *Consequence:* verification and recovery emails can be delayed or refused, and no throughput or delivery guarantee is made. *Settled by:* the live tests P15.13 and P15.14 (recorded as observations) and the runbook P15.15.
- **OT-3: SMTP negotiation and Supabase error shapes (D1).** Supabase's SMTP example uses port 587. That the Supabase Auth SMTP client completes STARTTLS with `smtp.gmail.com:587` and accepts a Google App Password, and the exact error codes and messages returned to the browser for a rate limit, an unauthorized address and an SMTP failure, are not documented in the pages I read. *Settled by:* P15.12 and P15.10 (the error mapping is written against a provisional table that the live tests confirm or correct).
- **OT-4: Free-plan pause, restore and backup facts (D3).** Supabase documents that free projects pause after a week of inactivity. How long a paused project can be restored, how restoring behaves, whether any automatic backup or export exists on the free plan, and whether use of the app counts as activity were not confirmed from official pages. *Consequence:* the runbook cannot promise a restore window or backups. The app's own "Export backup" is the only data protection this specification relies on. *Settled by:* P16.16 and P14.5 (check current Supabase documentation and record what it says).
- **OT-5: Administrator support contact (D2).** The privacy notice and the account-removal guidance must tell users how to reach the administrator. No contact channel is specified here, and none is invented. This is an input from the project owner and not a decision. *Settled by:* P14.7.

Other platform behaviours still to confirm at implementation are marked **[VERIFY]** in this document and listed in `design.md` section 1.3.

Actions that depend on the project owner later (not open questions): creating the Supabase project, preparing the Gmail account and App Password, entering the SMTP settings in the Supabase dashboard, applying reviewed migrations, choosing a deployment wallet method (R-11.2), and connecting Vercel.

## 21. Approved decisions and change log

### 21.1 Decisions recorded in Revision 4

- **D1: Email delivery through Gmail SMTP.** Gmail SMTP is the approved custom SMTP provider for Supabase Auth: host `smtp.gmail.com`, port 587, STARTTLS, username and sender address both the dedicated Gmail account, password a Google App Password with 2-Step Verification enabled. It sends registration verification and password recovery emails only. Normal login stays email and password. No paid email service, no custom domain, no credentials in code or documents. Gmail limits and possible restrictions are documented without promising throughput. Configuration and testing are later human-action tasks. Requirements: R-13.9, R-13.10, R-13.5 AC5. Open technical issues: OT-1 to OT-3.
- **D2: Account deletion deferred to the administrator.** No self-service Auth account deletion in this version. User-controlled deletion of application data stays. The documents distinguish application data from the authentication account, and describe the administrator procedure and what remains afterwards. Privileged work happens only in the administrator's protected environment. No Edge or Cloud Function. Requirements: R-19.6, R-19.8, R-13.8 AC4, R-14.2 AC6. Open: OT-5.
- **D3: One Supabase project, owner-controlled migrations.** One project initially, no mandatory second project. Migrations are version controlled, reviewed and applied by the project owner and never automatically. A free project may pause, and the consequences for Auth, persistence, Storage and sync are specified. The local cache is preserved where safe and is not presented as a replacement for the cloud. Requirements: R-14.6, R-14.8, R-13.3 AC9, R-16.5 AC5, R-17.5 AC5, R-19.1 AC4. Open: OT-4.
- **D4: Version-one security model accepted.** Existing authentication, RLS, private Storage, HTTPS and session handling stay. No end-to-end encryption and no claim that administrators or hosts cannot read data. The IndexedDB cache is not end-to-end encrypted. The privacy notice explains what is in Supabase, what is local, what goes on Base Sepolia, and the implications of public chain data. Requirements: R-19.5, R-16.5 AC3.
- **D5: Public static assets accepted.** Frontend assets and synthetic sample files are public. No secrets or private data in them. Private data stays behind authenticated routes, RLS and private Storage policies. Landing and authentication pages stay public, and application functionality stays protected. Requirements: R-13.2 AC5, R-19.7, R-2.7 AC7.

### 21.2 Approvals carried forward

- Hardhat 3 with viem; official documentation and compatibility to be verified (task P9.1).
- User-controlled contract deployment with user-managed secrets; no explorer API key prerequisite.
- Three event types approved.
- Anchors keyed per submitter and per hash.
- Salt: random 32 bytes, persisted in Supabase, included in verification exports.
- Graph scale: 500 nodes smooth target, 2,000 benchmark.
- Multiple worlds with a world switcher.
- Both CSV import modes retained.
- Vercel for the frontend, on its default domain.
- TypeScript 6.0.3 (see `design.md` section 1.1).
- Supabase Auth, PostgreSQL and private Storage as primary persistence; IndexedDB as secondary cache; controlled outbox.
- Mandatory authentication with email and password and email verification; no anonymous mode; wallet independent of the account; no per-user quotas; staged synchronization.

### 21.3 Revision 4 changes

- **Added requirements:** R-13.10 (Gmail SMTP and email failure handling), R-14.8 (single project and pausing), R-19.7 (public assets), R-19.8 (administrator-handled account removal).
- **Modified requirements:** R-2.7 AC7, R-9.5 AC7, R-13.2 AC5, R-13.3 (new AC9), R-13.5 AC3 and new AC5, R-13.8 AC4, R-13.9 AC2 and AC3, R-14.2 AC6, R-14.6 (AC3 replaced, AC4 to AC8 added), R-16.5 AC3 and new AC5, R-17.5 AC5, R-19.1 AC4 and new AC7, R-19.2 AC3, R-19.4 AC3, R-19.5 (rewritten), R-19.6 AC3, section 2 scope, glossary, section 19 simplifications.
- **Removed:** the five open questions (old Q1 to Q5), the `SECURITY DEFINER` account-deletion function, the second "non-production" project assumption, and every `[PENDING Qn]` marker. Section 20 now lists open technical issues OT-1 to OT-5.
- **Requirement IDs:** all earlier IDs are unchanged. Cross-references in `design.md` and `tasks.md` were updated.

### 21.4 Earlier revision history

- **Revision 3:** mandatory authentication, email and password registration with email verification, login, recovery, account settings, cache access control, wallet independence (R-9.5), removal of per-user quotas, technical safeguards (R-14.5), shared capacity (R-14.7), storage reconciliation (R-15.5), layout conflict resolution (R-17.4), multi-tab coordination (R-17.7), staged synchronization (R-17.8).
- **Revision 2:** Supabase as primary persistence with IndexedDB as secondary cache, backup and restore, access-control tests.
- **Revision 1:** initial specification.
