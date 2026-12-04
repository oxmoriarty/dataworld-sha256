/**
 * Hand-curated evidence for acceptance criteria whose tests do not name the AC (P13.5).
 *
 * Each entry says: this test file contains a test whose title contains `name`, and it checks the
 * criteria in `covers`. `scripts/lib/traceability.test.ts` fails when `file` does not exist or
 * does not contain `name`, so an entry cannot outlive a rename silently. The entries are a
 * reviewer's reading of the test titles. They show where to look, not that the assertions are
 * complete.
 *
 * Snapshot: main at f36ba08. Add or change entries when tests move.
 */
export interface ManualEvidence {
  /** `R-2.2 AC1, AC2` form, one or more references. */
  readonly covers: string;
  readonly file: string;
  /** A substring of the test (or describe) title. */
  readonly name: string;
  /** Overrides the evidence kind. Defaults to the kind implied by the path. */
  readonly kind?: 'manual';
}

type Row = readonly [covers: string, file: string, name: string];

const rows = (list: readonly Row[]): ManualEvidence[] =>
  list.map(([covers, file, name]) => ({ covers, file, name }));

// R-1 to R-4: cross-cutting, import, graph, explorer.
const BATCH_A = rows([
  [
    'R-1.1 AC1, AC3',
    'e2e/local-drafts.spec.ts',
    'a saved world is kept on the device: Explorer, Scenario Lab and Reports work offline with no request',
  ],
  ['R-1.1 AC2', 'e2e/route-guard.spec.ts', 'public pages stay public'],
  [
    'R-1.1 AC2',
    'e2e/offline-shell.spec.ts',
    'Test 4: cached assets do not bypass the authentication guard',
  ],
  ['R-1.1 AC4, R-3.1 AC1', 'scripts/boundaries.repo.test.ts', 'has no violations'],
  [
    'R-1.2 AC3',
    'src/adapters/local/openUserDatabase.test.ts',
    'falls back to memory only when IndexedDB is unavailable',
  ],
  [
    'R-1.2 AC4',
    'src/adapters/local/openUserDatabase.test.ts',
    'refuses a database written by a newer app and leaves it untouched',
  ],
  [
    'R-1.2 AC5',
    'src/app/worlds/worlds.test.tsx',
    'lists the sample and an imported world with accurate, non-persisted badges',
  ],
  [
    'R-1.2 AC5',
    'e2e/world-switcher.spec.ts',
    'switching worlds updates Explorer and Dashboard, with accurate badges',
  ],
  [
    'R-1.3 AC1',
    'src/app/worlds/worlds.test.tsx',
    'Dashboard reflects the selected world and its synthetic label',
  ],
  [
    'R-1.3 AC1',
    'src/app/protected/import/SampleLoader.test.tsx',
    'labels the button as synthetic data and fetches nothing before a click',
  ],
  ['R-1.3 AC2', 'src/data/sample/sample.test.ts', 'is labelled synthetic and avoids brand names'],
  [
    'R-1.4 AC1',
    'src/core/simulation/forbiddenTerms.scan.test.ts',
    'finds no forbidden terms in UI strings or report templates outside the limitations module',
  ],
  [
    'R-1.4 AC1',
    'src/core/report/buildReport.test.ts',
    'contains no forbidden terms in any template variant or the glossary',
  ],
  [
    'R-1.4 AC2',
    'src/app/protected/ScenarioLab.test.tsx',
    'runs a scenario, shows the summary and limitations, and resets without touching the world',
  ],
  [
    'R-1.4 AC2',
    'src/core/report/exportReport.test.ts',
    'Markdown has the limitations block, the structural statement and complete lists',
  ],
  [
    'R-1.5 AC1',
    'e2e/explorer-keyboard.spec.ts',
    'Tab reaches a node, Enter selects it and Escape clears',
  ],
  ['R-1.5 AC2', 'e2e/explorer-keyboard.spec.ts', 'has no serious or critical axe violations'],
  ['R-1.5 AC2', 'src/app/public/Login.test.tsx', 'has no axe violations'],
  [
    'R-1.5 AC2, AC4',
    'src/app/public/Register.test.tsx',
    'has no axe violations in the form, with errors, and in the outcome',
  ],
  [
    'R-1.5 AC2, AC4',
    'src/app/public/VerifyEmail.test.tsx',
    'has no axe violations idle, with an error and with a notice',
  ],
  [
    'R-1.5 AC2, AC4',
    'src/app/public/ResetPassword.test.tsx',
    'has no axe violations with the form',
  ],
  ['R-1.5 AC2', 'src/app/public/ForgotPassword.test.tsx', 'has no axe violations'],
  ['R-1.5 AC2', 'src/app/public/Privacy.test.tsx', 'has no axe violations'],
  [
    'R-1.5 AC2',
    'src/app/protected/import/ImportFlow.test.tsx',
    'has no axe violations with a preview and issues showing',
  ],
  ['R-1.5 AC2', 'src/app/protected/Account.test.tsx', 'has no axe violations'],
  ['R-1.5 AC2', 'src/app/protected/explorer/ExplorerCanvas.test.tsx', 'has no axe violations'],
  [
    'R-1.5 AC3',
    'src/app/protected/explorer/palette.test.ts',
    'gives distinct colour and icon pairs for every type up to the palette product',
  ],
  [
    'R-2.1 AC1',
    'src/core/events/datasetHash.test.ts',
    'dataset hash across import modes on the sample dataset',
  ],
  [
    'R-2.1 AC2',
    'src/app/protected/import/ImportFlow.test.tsx',
    'shows the two file pickers for Mode A and one for Mode B',
  ],
  [
    'R-2.2 AC1',
    'src/adapters/csv/parseCsv.test.ts',
    'parses quoted fields, embedded commas and escaped quotes',
  ],
  ['R-2.2 AC1', 'src/adapters/csv/parseCsv.test.ts', 'strips a BOM and accepts files without one'],
  ['R-2.2 AC2', 'src/adapters/csv/parseCsv.test.ts', 'uses the explicit delimiter'],
  [
    'R-2.2 AC3',
    'src/adapters/csv/guards.test.ts',
    'accepts exactly 10 MB and rejects 10 MB + 1 byte',
  ],
  [
    'R-2.2 AC3',
    'src/adapters/csv/parseCsv.test.ts',
    'accepts 50,000 data rows (header not counted) and rejects 50,001',
  ],
  ['R-2.2 AC5', 'src/adapters/csv/guards.test.ts', 'rejects binary content whatever the file name'],
  [
    'R-2.2 AC5',
    'e2e/import-ui.spec.ts',
    'a binary file named .csv shows the error panel and a valid file recovers',
  ],
  ['R-2.3 AC1', 'src/core/ingest/suggest.test.ts', 'matches simple synonyms'],
  [
    'R-2.3 AC2',
    'src/app/protected/import/ImportFlow.test.tsx',
    'blocks confirmation while required fields are unmapped and lists them',
  ],
  [
    'R-2.3 AC3',
    'src/app/protected/import/ImportFlow.test.tsx',
    'blocks one column mapped to two required fields',
  ],
  [
    'R-2.3 AC3',
    'src/core/ingest/mapping.test.ts',
    'rejects one column mapped to two required fields',
  ],
  [
    'R-2.3 AC4',
    'src/app/protected/import/ImportFlow.test.tsx',
    're-reads the file without a header row and offers generated column names',
  ],
  [
    'R-2.4 AC1',
    'src/app/protected/import/ImportFlow.test.tsx',
    'shows errors and warnings with severity, CSV row, column and fixed messages',
  ],
  [
    'R-2.4 AC3',
    'src/app/protected/import/ImportFlow.test.tsx',
    'skip invalid rows unblocks the import and reports the skipped count',
  ],
  ['R-2.5 AC2', 'src/adapters/csv/parseCsv.test.ts', 'keeps prototype-like headers as plain data'],
  [
    'R-2.5 AC2',
    'src/core/model/serialize.test.ts',
    'keeps hostile attribute keys as own data and leaves Object.prototype unchanged',
  ],
  [
    'R-2.6 AC1',
    'src/app/protected/import/ImportFlow.test.tsx',
    'previews at most 20 rows and says how many there are',
  ],
  [
    'R-2.6 AC2, AC3',
    'src/app/protected/import/ImportFlow.test.tsx',
    'cancel discards the import and never touches the repository',
  ],
  [
    'R-2.6 AC4',
    'src/app/protected/import/ImportFlow.test.tsx',
    'confirm builds the world and stores it through the repository',
  ],
  [
    'R-2.6 AC4',
    'e2e/local-drafts.spec.ts',
    'a created world is saved on the device first, reaches the cloud, and is listed again after a reload',
  ],
  [
    'R-2.6 AC5',
    'src/app/protected/import/ImportFlow.test.tsx',
    'is shown, off by default, cannot be turned on, and does not claim storage',
  ],
  [
    'R-2.6 AC5',
    'src/app/protected/import/ImportFlow.test.tsx',
    'is enabled and still off by default, and keeps nothing unless ticked',
  ],
  [
    'R-2.6 AC6',
    'e2e/local-drafts.spec.ts',
    'reload during mapping restores the parsed file, the mapping and the name',
  ],
  ['R-2.7 AC1, AC3', 'src/data/sample/sample.test.ts', 'has the expected counts'],
  ['R-2.7 AC2, AC5', 'src/data/sample/sample.test.ts', 'uses only allowed type pairs'],
  [
    'R-2.7 AC3',
    'src/data/sample/sample.test.ts',
    'has unique keys, no dangling references and no orphans',
  ],
  [
    'R-2.7 AC4',
    'src/data/sample/sample.test.ts',
    'contains the designed conditions with hand-computed paths',
  ],
  [
    'R-2.7 AC6',
    'src/services/importer/loadSample.test.ts',
    'uses the injected parser for both files (the importer parse path)',
  ],
  [
    'R-2.7 AC7',
    'e2e/offline-shell.spec.ts',
    'Test 2: the precache list holds only the public shell',
  ],
  ['R-2.8 AC1', 'src/core/export/exportCsv.test.ts', 'formula guard'],
  [
    'R-2.8 AC1',
    'src/testing/hostileInput.test.ts',
    'no exported cell starts with a formula trigger, in any column or in the header',
  ],
  [
    'R-3.1 AC2',
    'src/core/model/serialize.test.ts',
    'round trips: parse(serialize(w)) strictly equals canonicalize(w)',
  ],
  [
    'R-3.2 AC1',
    'src/core/graph/buildGraph.test.ts',
    'reports dangling source and destination, all of them',
  ],
  [
    'R-3.2 AC2',
    'src/core/graph/buildGraph.test.ts',
    'collects duplicate entity and relationship keys without echoing values',
  ],
  [
    'R-3.2 AC3',
    'src/core/model/serialize.test.ts',
    'round trips: parse(serialize(w)) strictly equals canonicalize(w)',
  ],
  [
    'R-3.3 AC2',
    'src/core/graph/structure.test.ts',
    'terminates on a large cycle and a large chain without recursion',
  ],
  ['R-3.3 AC1', 'src/core/graph/traversal.test.ts', 'is deterministic across runs'],
  ['R-3.3 AC1', 'src/core/graph/structure.test.ts', 'finds a cycle'],
  [
    'R-3.3 AC1',
    'src/core/graph/structure.test.ts',
    'ignores direction and orders components by smallest key',
  ],
  [
    'R-4.1 AC1',
    'src/adapters/flow/toFlow.test.ts',
    'reports node and edge counts across filter combinations',
  ],
  ['R-4.1 AC2', 'src/adapters/flow/toFlow.test.ts', 'does not mutate the input world'],
  [
    'R-4.2 AC1',
    'src/adapters/flow/toFlow.test.ts',
    'is deterministic and independent of input order',
  ],
  ['R-4.2 AC2', 'src/adapters/flow/toFlow.test.ts', 'lays a DAG out left to right'],
  [
    'R-4.2 AC3',
    'src/adapters/flow/toFlow.test.ts',
    'renders cycles, self-loops and parallel edges',
  ],
  [
    'R-4.3 AC1',
    'e2e/explorer-canvas.spec.ts',
    'renders the sample world with controls, minimap, legend and arrowheads',
  ],
  [
    'R-4.3 AC2',
    'src/app/protected/explorer/ExplorerCanvas.test.tsx',
    'help opens, closes with Escape, returns focus and keeps the selection',
  ],
  [
    'R-4.4 AC1',
    'src/adapters/flow/highlight.test.ts',
    'equals the neighbour set plus the selected key for random graphs',
  ],
  [
    'R-4.4 AC1, AC2',
    'e2e/explorer-selection.spec.ts',
    'selects, highlights neighbours and edges, and clears by pane click and Escape',
  ],
  [
    'R-4.5 AC1',
    'e2e/explorer-search.spec.ts',
    'searches, selects a result and centres the viewport on it',
  ],
  [
    'R-4.5 AC1',
    'src/app/protected/explorer/ExplorerSearch.test.tsx',
    'choosing a result selects the node and centres on it',
  ],
  ['R-4.5 AC2', 'src/app/protected/explorer/ExplorerSearch.test.tsx', 'shows a no-results message'],
  [
    'R-4.5 AC2',
    'src/app/protected/explorer/ExplorerSearch.test.tsx',
    'waits for the debounce, then lists matches',
  ],
  [
    'R-4.6 AC1',
    'src/app/protected/explorer/ExplorerFilters.test.tsx',
    'hiding an entity type removes its nodes and touching edges, and Show all restores',
  ],
  [
    'R-4.6 AC2',
    'src/app/protected/explorer/ExplorerFilters.test.tsx',
    'hiding a relationship type keeps every node',
  ],
  [
    'R-4.6 AC3',
    'e2e/explorer-filters.spec.ts',
    'hides types, updates counts and Show all restores 45 and 75',
  ],
  [
    'R-4.6 AC3',
    'src/app/protected/explorer/ExplorerFilters.test.tsx',
    'shows per-type totals in labelled groups',
  ],
  ['R-4.7 AC1', 'src/app/protected/explorer/palette.test.ts', 'reads the fg token for labels'],
  [
    'R-4.8 AC2',
    'src/app/protected/explorer/ExplorerCanvas.test.tsx',
    'sets the scenario data attributes from the result, and baseline has none',
  ],
  [
    'R-4.8 AC1',
    'src/app/protected/explorer/scenarioExplorer.test.ts',
    'styled node and edge sets equal the result sets',
  ],
  [
    'R-4.9 AC1',
    'e2e/explorer-keyboard.spec.ts',
    'Tab reaches a node, Enter selects it and Escape clears',
  ],
  [
    'R-4.9 AC2',
    'e2e/explorer-inspector.spec.ts',
    'node click opens the inspector and a relationship row selects the other entity',
  ],
  [
    'R-4.10 AC1',
    'e2e/explorer-scale.spec.ts',
    'nodes: draws, then pan, zoom, selection and drag timings',
  ],
  [
    'R-4.10 AC1',
    'e2e/graph-bench.spec.ts',
    'multi-source BFS on 5,000 nodes and 15,000 relationships stays under 500 ms in the browser',
  ],
]);

// R-5 to R-7: inspector, scenarios, report.
const BATCH_B = rows([
  ['R-4.11', 'src/app/protected/Explorer.test.tsx', 'Explorer compare view'],
  [
    'R-4.11',
    'e2e/explorer-compare.spec.ts',
    'Original shows no disruption styling, Simulated restores it',
  ],
  [
    'R-5.1 AC1',
    'e2e/explorer-inspector.spec.ts',
    'node click opens the inspector and a relationship row selects the other entity',
  ],
  [
    'R-5.1 AC2',
    'src/app/protected/inspector/EntityInspector.test.tsx',
    'shows empty states, and row click selects the other entity',
  ],
  [
    'R-5.1 AC3',
    'src/app/protected/inspector/EntityInspector.test.tsx',
    'shows empty states, and row click selects the other entity',
  ],
  [
    'R-5.1 AC4',
    'src/app/protected/inspector/EntityInspector.test.tsx',
    'renders hostile strings as text',
  ],
  [
    'R-5.1 AC5',
    'src/app/protected/inspector/EntityInspector.test.tsx',
    'collapses lists over 25 rows with show all',
  ],
  [
    'R-5.1 AC6',
    'src/app/protected/inspector/EntityInspector.test.tsx',
    "lists only this entity's records, newest first, with derived status and a link",
  ],
  [
    'R-5.2 AC1',
    'src/core/simulation/propagate.test.ts',
    'matches the oracle and returns valid, flow-only, shortest paths',
  ],
  [
    'R-5.2 AC1',
    'src/app/protected/explorer/scenarioExplorer.test.ts',
    'gives each affected entity a valid shortest path that starts at a disrupted entity',
  ],
  ['R-5.3 AC1', 'src/app/protected/inspector/EntityInspectorActions.test.tsx', 'links Disrupt for'],
  [
    'R-5.3 AC2',
    'src/app/protected/inspector/EntityInspectorActions.test.tsx',
    'calls the create handler with the entity key',
  ],
  [
    'R-6.1 AC1',
    'src/app/protected/ScenarioLab.test.tsx',
    'runs a scenario, shows the summary and limitations, and resets without touching the world',
  ],
  [
    'R-6.1 AC2',
    'src/app/protected/ScenarioLab.test.tsx',
    'ignores duplicate selections and duplicate or unknown entity parameters',
  ],
  [
    'R-6.1 AC3',
    'src/app/protected/ScenarioLab.test.tsx',
    'on the sample: marks the dataset synthetic and runs with its six declared flow types',
  ],
  ['R-6.2 AC1', 'src/core/simulation/propagate.test.ts', 'chain: hops, paths and relationships'],
  [
    'R-6.2 AC1',
    'src/core/simulation/propagate.test.ts',
    'diamond: one shortest path per entity, smallest chain on a tie',
  ],
  [
    'R-6.2 AC2',
    'src/app/protected/explorer/scenarioExplorer.test.ts',
    'reports disrupted and unaffected roles',
  ],
  [
    'R-6.2 AC3',
    'src/core/simulation/propagate.test.ts',
    'is deterministic under permutation of the disrupted keys and the edge order',
  ],
  [
    'R-6.2 AC4',
    'src/core/simulation/propagate.test.ts',
    'sink: empty affected set, flag set, no relationships',
  ],
  [
    'R-6.2 AC4',
    'src/app/protected/ScenarioLab.test.tsx',
    'states that a disrupted sink has no affected entities',
  ],
  [
    'R-6.2 AC5',
    'src/core/simulation/propagate.test.ts',
    'leaves the world deeply equal after a run and after reset (result discarded)',
  ],
  [
    'R-6.3 AC1',
    'src/core/simulation/propagate.test.ts',
    'matches the oracle and returns valid, flow-only, shortest paths',
  ],
  [
    'R-6.4 AC1',
    'src/core/simulation/alternatives.test.ts',
    'diamond: X with two suppliers keeps a path and lists the other supplier',
  ],
  [
    'R-6.4 AC2',
    'src/core/simulation/alternatives.test.ts',
    'chain with the middle disrupted: every downstream entity has no retained path',
  ],
  ['R-6.4 AC3', 'src/core/simulation/limitations.test.ts', '(a) to (d) are verbatim'],
  [
    'R-6.4 AC4',
    'src/core/simulation/limitations.test.ts',
    'contains no forbidden wording, including backup and guaranteed redundancy',
  ],
  [
    'R-6.5 AC1, AC3',
    'e2e/explorer-compare.spec.ts',
    'Original shows no disruption styling, Simulated restores it',
  ],
  [
    'R-6.5 AC1',
    'src/core/simulation/compare.test.ts',
    'chain a>b>c>d with b disrupted splits one component into two',
  ],
  [
    'R-6.6 AC1',
    'e2e/explorer-reset.spec.ts',
    'the Reset scenario button restores the baseline graph and keeps focus on the page',
  ],
  [
    'R-6.6 AC3',
    'src/app/protected/ScenarioLab.test.tsx',
    'recomputes when a flow type is toggled and lists the excluded types',
  ],
  [
    'R-6.6 AC4',
    'src/app/protected/ScenarioLab.test.tsx',
    'opens a saved scenario after a reset and recomputes it without a data problem',
  ],
  [
    'R-6.9 AC1',
    'src/services/scenarios/savedScenarios.test.ts',
    'saves a scenario with its result, and reopening recomputes to the stored result',
  ],
  [
    'R-7.1 AC1',
    'src/core/report/buildReport.test.ts',
    'keeps summary counts equal to list lengths over generated worlds',
  ],
  [
    'R-7.1 AC2',
    'src/core/report/buildReport.test.ts',
    'defines the glossary terms with one line each',
  ],
  [
    'R-7.1 AC3',
    'src/core/report/buildReport.test.ts',
    'produces a valid report that says so for zero affected entities',
  ],
  [
    'R-7.2 AC1',
    'e2e/report-view.spec.ts',
    'clicking an entity in the report selects it in the Explorer and opens the inspector',
  ],
  [
    'R-7.3 AC1',
    'src/core/report/exportReport.test.ts',
    'exports byte-identical text for repeat exports and separately built reports',
  ],
  [
    'R-7.4',
    'src/app/protected/Reports.test.tsx',
    'offers a provenance record for the shown report',
  ],
]);

// R-8 to R-12: provenance, wallet, verification, contract, dashboard.
const BATCH_C = rows([
  [
    'R-8.1 AC2',
    'src/core/events/createEvent.test.ts',
    'the result exposes only record fields; the salt appears only in its own field and the text',
  ],
  [
    'R-8.1 AC2',
    'src/core/events/createEvent.test.ts',
    'fixture envelopes (literal canonical strings, hashes from the second library)',
  ],
  [
    'R-8.2 AC1',
    'src/core/events/canonicalJson.test.ts',
    'insertion order never changes the output',
  ],
  ['R-8.2 AC2', 'src/core/events/canonicalJson.test.ts', 'fixed bytes for a small payload'],
  ['R-8.2 AC2', 'src/core/events/canonicalJson.test.ts', 'known-answer vectors'],
  ['R-8.2 AC3', 'src/core/events/canonicalJson.test.ts', 'rejected types'],
  [
    'R-8.2 AC6',
    'src/core/events/createEvent.test.ts',
    'the stored text hashes to eventHash with an independent encoder (R-8.3)',
  ],
  [
    'R-8.2 AC6',
    'src/adapters/cloud/cloudProvenance.test.ts',
    'insert-only provenance rows (R-14.3 AC3, R-8.9 AC3)',
  ],
  [
    'R-8.4 AC2',
    'src/adapters/cloud/mappers.test.ts',
    'event salt and hash are 32-byte lower-case hex (the SQL CHECK, not just "hex")',
  ],
  [
    'R-8.4 AC3',
    'src/app/protected/Provenance.test.tsx',
    'shows the payload, and the salt only with its warning',
  ],
  [
    'R-8.4 AC4',
    'src/services/provenance/anchorEvent.test.ts',
    'never reaches the wallet before the event is saved to the account',
  ],
  [
    'R-8.6 AC2',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'never asks the wallet before the user confirms the dialog, then sends exactly once',
  ],
  [
    'R-8.6 AC3, AC4',
    'e2e/anchor.spec.ts',
    'one Submit and one confirmation make exactly one transaction, and only the hash goes to the RPC',
  ],
  [
    'R-8.6 AC3, AC4',
    'src/core/events/createEvent.test.ts',
    'hostile extra input never reaches the canonical text',
  ],
  ['R-8.7 AC1', 'src/core/events/status.test.ts', 'deriveStatus table'],
  [
    'R-8.7 AC2',
    'src/core/events/status.test.ts',
    'verified only from a non-restored match; restored-only checks never verify',
  ],
  [
    'R-8.7 AC3',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'records a match from the contract read and then shows the verified status with its meaning',
  ],
  [
    'R-8.7 AC4',
    'src/core/events/status.test.ts',
    'no other non-test source file contains the literal word "Verified"',
  ],
  [
    'R-8.7 AC5',
    'src/services/provenance/anchorEvent.test.ts',
    'resumes after a reload: the stored pending fact is read and settled without a wallet',
  ],
  [
    'R-8.7 AC7',
    'src/core/events/verify.test.ts',
    'says what a match does not prove, and avoids the gated word',
  ],
  ['R-8.7 AC8', 'src/core/events/status.test.ts', 'only references values present in the input'],
  ['R-8.7 AC8', 'src/adapters/chain/anchorChain.test.ts', 'ignores a receipt for a different hash'],
  [
    'R-8.8 AC1, AC2, AC3',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'never asks the wallet before the user confirms the dialog, then sends exactly once',
  ],
  [
    'R-8.8 AC1',
    'src/app/protected/verify/VerifierPanel.test.tsx',
    'verifies a bundle: match, with submitter, block time, block and meaning text',
  ],
  [
    'R-8.9 AC2',
    'src/services/provenance/anchorEvent.test.ts',
    'never reaches the wallet before the event is saved to the account',
  ],
  [
    'R-8.9 AC2',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'is disabled with a reason when offline, and sends nothing',
  ],
  ['R-8.9 AC5', 'src/core/log/redact.test.ts', 'scrubString'],
  [
    'R-8.9 AC7',
    'src/services/provenance/anchorEvent.test.ts',
    'tries twice, then hands back the wallet hash and the fact to keep',
  ],
  [
    'R-8.9 AC7',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'shows the hash prominently, with copy, when saving it fails after the broadcast',
  ],
  [
    'R-9.1 AC1',
    'src/app/wallet/WalletPanel.test.tsx',
    'does nothing on load: no discovery, no provider read, no request',
  ],
  [
    'R-9.1 AC1',
    'src/state/wallet.test.tsx',
    'creating it touches no provider, window listener or event',
  ],
  [
    'R-9.1 AC2',
    'src/adapters/chain/walletDiscovery.test.ts',
    'collects several EIP-6963 wallets with name and icon',
  ],
  ['R-9.1 AC2', 'src/app/wallet/WalletPanel.test.tsx', 'falls back to window.ethereum'],
  [
    'R-9.1 AC3',
    'src/adapters/chain/walletSession.test.ts',
    'requests accounts and the chain id, and nothing else',
  ],
  ['R-9.1 AC4', 'src/app/wallet/WalletPanel.test.tsx', 'shows the state and opens the same panel'],
  [
    'R-9.1 AC5',
    'src/adapters/chain/walletSession.test.ts',
    'drops state, listeners and the provider reference',
  ],
  [
    'R-9.1 AC5',
    'src/app/wallet/WalletPanel.test.tsx',
    'disconnects, and says what revoking can and cannot do',
  ],
  [
    'R-9.1 AC6',
    'src/state/wallet.test.tsx',
    'a reload (a new store) starts disconnected, whatever the old one held',
  ],
  [
    'R-9.1 AC7',
    'src/adapters/chain/walletSession.test.ts',
    'never sends a transaction or a signing request',
  ],
  [
    'R-9.2 AC1',
    'src/app/wallet/WalletPanel.test.tsx',
    'explains the network requirement and switches only on request',
  ],
  [
    'R-9.2 AC2',
    'src/services/provenance/anchorEvent.test.ts',
    'refuses a wallet on the wrong network',
  ],
  [
    'R-9.2 AC3',
    'src/adapters/chain/walletSession.test.ts',
    'chainChanged moves between connected and wrong_network',
  ],
  [
    'R-9.2 AC3',
    'src/services/provenance/anchorEvent.test.ts',
    'while the wallet prompt is open: the saved fact is flagged',
  ],
  [
    'R-9.3 AC1',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'shows the rejection as neutral and offers to try again',
  ],
  [
    'R-9.3 AC2',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'points to faucet guidance on insufficient funds',
  ],
  [
    'R-9.3 AC3',
    'src/adapters/chain/anchorChain.test.ts',
    'maps another revert to simulation_reverted',
  ],
  [
    'R-9.3 AC4',
    'src/services/provenance/anchorEvent.test.ts',
    'after the hash came back: the fact is still saved and its receipt still read',
  ],
  [
    'R-9.4 AC1',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'shows a simulation revert before any dialog',
  ],
  [
    'R-9.4 AC2',
    'src/adapters/chain/anchorChain.test.ts',
    'reads the receipt of exactly the asked hash',
  ],
  [
    'R-9.4 AC3',
    'src/services/provenance/anchorEvent.test.ts',
    'writes the fact as pending before the receipt is read',
  ],
  [
    'R-9.4 AC4',
    'src/adapters/chain/anchorChain.test.ts',
    'reads the receipt of exactly the asked hash',
  ],
  [
    'R-9.4 AC5',
    'src/services/provenance/anchorEvent.test.ts',
    'records dropped only after the threshold and only when the node no longer knows the hash',
  ],
  [
    'R-9.4 AC6',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'is disabled with a reason when offline, and sends nothing',
  ],
  [
    'R-9.5 AC1',
    'e2e/provenance-create.spec.ts',
    'creates records with no wallet provider and keeps them after a reload',
  ],
  [
    'R-9.5 AC2',
    'e2e/provenance-create.spec.ts',
    'creates records with no wallet provider and keeps them after a reload',
  ],
  [
    'R-9.5 AC3',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'is disabled, says a wallet is needed, and everything else stays available',
  ],
  [
    'R-9.5 AC5',
    'src/app/wallet/WalletPanel.test.tsx',
    'lets the user choose between wallets by name, then asks only for accounts and the chain id',
  ],
  [
    'R-9.5 AC7',
    'scripts/lib/boundaries.test.ts',
    'wallet and authentication modules are independent (R-9.5)',
  ],
  [
    'R-10.1 AC1',
    'src/adapters/chain/verifyEvent.test.ts',
    'match: hash intact and anchored; reports submitter, block time and block',
  ],
  [
    'R-10.1 AC1',
    'src/app/protected/verify/VerifierPanel.test.tsx',
    'an unknown contract is rejected',
  ],
  [
    'R-10.1 AC2',
    'src/adapters/chain/verifyEvent.test.ts',
    'tampered payload gives mismatch and makes no RPC call',
  ],
  [
    'R-10.1 AC3',
    'src/adapters/chain/verifyEvent.test.ts',
    'not found: the contract has no anchor for this submitter and hash',
  ],
  [
    'R-10.1 AC4',
    'e2e/verify-bundle.spec.ts',
    'verifies a bundle while logged in, with every Supabase endpoint blocked',
  ],
  [
    'R-10.1 AC5',
    'src/app/protected/verify/VerifierPanel.test.tsx',
    'verifies a bundle: match, with submitter, block time, block and meaning text',
  ],
  [
    'R-10.1 AC7',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'records a match from the contract read and then shows the verified status with its meaning',
  ],
  [
    'R-10.2 AC1',
    'src/app/protected/verify/VerifierPanel.test.tsx',
    'verifies a bundle: match, with submitter, block time, block and meaning text',
  ],
  [
    'R-10.3 AC1',
    'e2e/verify-bundle.spec.ts',
    'a tampered payload gives a mismatch and never reaches the chain',
  ],
  [
    'R-10.3 AC1',
    'src/app/protected/verify/VerifierPanel.test.tsx',
    'a tampered payload gives a mismatch and no "Verified"',
  ],
  ['R-10.3 AC2', 'e2e/verify-bundle.spec.ts', 'a bundle for another network is rejected'],
  [
    'R-10.3 AC3',
    'src/core/verifier/bundle.test.ts',
    'rejects an extra top-level field %s (no Supabase ids, names or emails)',
  ],
  [
    'R-10.3 AC4',
    'src/app/protected/Backup.test.tsx',
    'shows counts, size and the salt warning, then downloads a valid backup of everything',
  ],
  [
    'R-11.1 AC1',
    'contracts/test/ProvenanceRegistry.test.ts',
    'anchors a hash and emits EventAnchored with the right arguments',
  ],
  [
    'R-11.1 AC1',
    'contracts/test/ProvenanceRegistry.test.ts',
    'reverts a duplicate by the same sender with AlreadyAnchored and keeps the first timestamp',
  ],
  [
    'R-11.1 AC2',
    'contracts/test/ProvenanceRegistry.test.ts',
    'is not front-runnable: another account anchoring the same hash first does not block the honest sende',
  ],
  ['R-11.1 AC3', 'docs/contract-static-analysis.md', 'solc 0.8.34'],
  ['R-11.1 AC4', 'docs/contract-static-analysis.md', 'Slither'],
  ['R-11.2 AC1, AC2', 'docs/contract-deployment.md', 'Provide the two configuration variables'],
  ['R-11.2 AC3', 'docs/contract-deployment.md', 'Read-only verification'],
  [
    'R-11.2 AC3',
    'contracts/test/verifyDeployment.test.ts',
    'passes every check for a genuine deployment and reports the verified values',
  ],
  [
    'R-12.1 AC1',
    'src/app/protected/Dashboard.test.tsx',
    'shows counts equal to the sample graph counts, per type, and placeholders',
  ],
  [
    'R-12.1 AC2',
    'src/app/protected/Dashboard.test.tsx',
    'counts the stored records by derived status and lists the five most recent with links',
  ],
  [
    'R-12.1 AC3',
    'src/app/protected/Dashboard.test.tsx',
    'offers Load sample and Import CSV when no world is loaded',
  ],
  [
    'R-12.1 AC4',
    'src/app/protected/Dashboard.test.tsx',
    'shows an empty provenance state that does not imply anchoring',
  ],
  [
    'R-12.1 AC4',
    'src/app/protected/Dashboard.test.tsx',
    'shows the wallet and network status from the wallet store',
  ],
]);

// R-13 to R-15: authentication, authorization, cloud schema, storage.
const BATCH_D = rows([
  [
    'R-13.1 AC1',
    'src/app/auth/validation.test.ts',
    'requires a trimmed name of 1 to 100 characters',
  ],
  [
    'R-13.1 AC1',
    'src/app/public/Register.test.tsx',
    'uses password inputs, never persists or exposes the password, and logs nothing',
  ],
  [
    'R-13.1 AC2',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'maps the full name to user metadata and sends the redirect',
  ],
  ['R-13.1 AC2', 'scripts/migrations.repo.test.ts', 'attributes size CHECK'],
  [
    'R-13.1 AC3',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'distinguishes an unconfirmed email',
  ],
  [
    'R-13.1 AC3',
    'src/app/public/Login.test.tsx',
    'sends an unverified account to the verification screen with the address handed over',
  ],
  [
    'R-13.1 AC4',
    'src/app/public/VerifyEmail.test.tsx',
    'renders the email context, a one-time-code input and the controls',
  ],
  [
    'R-13.1 AC4',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    "verifies with type 'email' and reports a signed-in session",
  ],
  [
    'R-13.1 AC5',
    'src/app/public/VerifyEmail.test.tsx',
    'counts down 60 seconds, then allows another resend',
  ],
  [
    'R-13.1 AC5',
    'src/app/public/VerifyEmail.test.tsx',
    'shows the rate limit on resend and starts the cooldown',
  ],
  [
    'R-13.1 AC6',
    'src/app/public/VerifyEmail.test.tsx',
    'shows the invalid-code message and keeps focus on the code',
  ],
  [
    'R-13.1 AC7',
    'src/app/public/Register.test.tsx',
    'shows the same outcome for an existing address (the service answers uniformly)',
  ],
  [
    'R-13.1 AC7',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'gives the same outcome for an existing address',
  ],
  [
    'R-13.1 AC8',
    'src/app/public/VerifyEmail.test.tsx',
    'routes to login with a confirmation when the code verifies without a session',
  ],
  [
    'R-13.1 AC8',
    'src/app/public/VerifyEmail.test.tsx',
    'follows the session store when the code signs the user in',
  ],
  ['R-13.1 AC9', 'src/app/public/Register.test.tsx', 'has no wallet text and makes no requests'],
  ['R-13.2 AC1', 'src/app/router/authGuard.test.ts', 'keeps / and /privacy public for every state'],
  ['R-13.2 AC1', 'e2e/route-guard.spec.ts', 'public pages stay public'],
  ['R-13.2 AC2', 'e2e/route-guard.spec.ts', 'redirects to login and shows no application UI'],
  [
    'R-13.2 AC2',
    'e2e/route-guard.spec.ts',
    'no database is opened, created or listed by any route without a session',
  ],
  [
    'R-13.2 AC2',
    'src/app/router/safeNext.test.ts',
    'rejects next=https://evil.example and next=//evil',
  ],
  ['R-13.2 AC3', 'e2e/route-guard.spec.ts', 'redirects to login and shows no application UI'],
  ['R-13.2 AC5', 'scripts/lib/chunk-check.test.ts', 'checkChunks'],
  ['R-13.2 AC5', 'scripts/boundaries.repo.test.ts', 'has no violations'],
  [
    'R-13.2 AC6',
    'scripts/lib/shell-manifest.test.ts',
    'excludes lazy protected chunks and chunks only they import',
  ],
  [
    'R-13.2 AC6',
    'e2e/offline-shell.spec.ts',
    'Test 2: the precache list holds only the public shell',
  ],
  [
    'R-13.3 AC1',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'refreshes and returns the session when the endpoint answers',
  ],
  [
    'R-13.3 AC2',
    'src/app/auth/LogoutControls.test.tsx',
    "'Sign out' logs out with the explicit local scope",
  ],
  [
    'R-13.3 AC2',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'sends scope %s explicitly',
  ],
  [
    'R-13.3 AC3',
    'src/state/sessionController.test.ts',
    'an unrequested signed_out while authenticated or offline gives expired',
  ],
  ['R-13.3 AC3', 'e2e/route-guard.spec.ts', 'an expired session on a protected page leaves it'],
  [
    'R-13.3 AC4',
    'src/state/sessionController.test.ts',
    'initializing -> authenticated-offline when the device is offline',
  ],
  [
    'R-13.3 AC4',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'is unreachable (network), not expired, when refresh cannot reach the endpoint',
  ],
  [
    'R-13.3 AC5',
    'src/adapters/local/localPersistence.test.ts',
    'never shows one user the drafts of another',
  ],
  [
    'R-13.3 AC5',
    'src/state/protectedStores.test.ts',
    'replaces the bundle on user switch and destroys the old one',
  ],
  [
    'R-13.3 AC5',
    'src/state/protectedStores.test.ts',
    'the new user starts with a disconnected wallet',
  ],
  [
    'R-13.3 AC5',
    'e2e/local-data.spec.ts',
    'another user on the same browser sees only a neutral notice and can delete it',
  ],
  [
    'R-13.3 AC7',
    'src/app/auth/sessionLifecycle.test.ts',
    'signs out locally, tells other tabs, and the receiver ends its session without calling auth',
  ],
  [
    'R-13.3 AC6',
    'src/services/sync/faultInjection.test.ts',
    "never sends another user's operation under the new session",
  ],
  ['R-13.3 AC7', 'e2e/cross-tab.spec.ts', 'signing out in one tab sends the other tab to login'],
  [
    'R-13.3 AC8',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'maps the full name to user metadata and sends the redirect',
  ],
  [
    'R-13.3 AC9',
    'src/app/auth/sessionLifecycle.test.ts',
    'a 5xx Auth endpoint keeps authenticated-offline and marks the cloud unavailable',
  ],
  [
    'R-13.3 AC9',
    'src/state/sessionController.test.ts',
    'initializing -> authenticated-offline with a cloud flag on a server error',
  ],
  [
    'R-13.4 AC1, AC2, AC3',
    'scripts/security-matrix.repo.test.ts',
    'has one authenticated policy per granted operation and none for other operations',
  ],
  [
    'R-13.4 AC4',
    'scripts/security-matrix.repo.test.ts',
    'covers every table created by the migrations',
  ],
  ['R-13.5 AC1', 'scripts/lib/scan-dist.test.ts', 'accepts all four approved VITE_ names'],
  ['R-13.5 AC2', 'scripts/lib/secrets.test.ts', 'passes on this repository'],
  [
    'R-13.5 AC2',
    'scripts/lib/supabase-env.test.ts',
    'fails on a planted secret key or service-role credential in the environment',
  ],
  [
    'R-13.5 AC3',
    'scripts/access-control/harness.test.ts',
    'refuses a live run without the confirmation flag and makes no client or admin call',
  ],
  ['R-13.5 AC4', 'scripts/lib/boundaries.test.ts', 'testing-reachable-from-entry'],
  [
    'R-13.5 AC5',
    'scripts/lib/secrets.test.ts',
    'flags a planted SMTP password-like value in a source file and an env file',
  ],
  [
    'R-13.6 AC1',
    'src/app/public/Login.test.tsx',
    'logs in through AuthService.login with the trimmed address and clears the password',
  ],
  [
    'R-13.6 AC2',
    'src/app/public/Login.test.tsx',
    'shows the same message whichever credential was wrong',
  ],
  [
    'R-13.6 AC3',
    'src/app/public/Login.test.tsx',
    'sends an unverified account to the verification screen with the address handed over',
  ],
  [
    'R-13.6 AC4',
    'src/app/public/Login.test.tsx',
    'ignores a second submit while the first is pending',
  ],
  [
    'R-13.6 AC5',
    'e2e/local-data.spec.ts',
    'no database exists before a session was used, and a sign-in alone creates none',
  ],
  [
    'R-13.6 AC5',
    'src/state/syncedStores.test.ts',
    'pushes a change shortly after it is made when online',
  ],
  [
    'R-13.6 AC6',
    'src/app/public/Login.test.tsx',
    'logs in through AuthService.login with the trimmed address and clears the password',
  ],
  [
    'R-13.7 AC1',
    'src/app/public/ForgotPassword.test.tsx',
    'shows the same message for a known and an unknown address',
  ],
  [
    'R-13.7 AC2',
    'src/app/public/ResetPassword.test.tsx',
    'shows the form after the recovery event and has no recovery code field',
  ],
  [
    'R-13.7 AC3',
    'src/adapters/cloud/auth/SupabaseAuthService.test.ts',
    'updates the password, then signs out the other sessions',
  ],
  [
    'R-13.7 AC3',
    'src/app/public/ResetPassword.test.tsx',
    'changes the password, moves the session state and shows success',
  ],
  [
    'R-13.7 AC4',
    'src/app/public/ResetPassword.test.tsx',
    'renders no form and offers a new email and login',
  ],
  [
    'R-13.7 AC5',
    'src/app/public/ResetPassword.test.tsx',
    'shows the form after the recovery event and has no recovery code field',
  ],
  [
    'R-13.7 AC6',
    'src/adapters/local/localDataOwner.test.ts',
    'recovery never purges or unseals: nothing opens during recovery, data is there after',
  ],
  ['R-13.8 AC1', 'src/app/protected/Account.test.tsx', 'saves a trimmed name and confirms'],
  [
    'R-13.8 AC2',
    'src/app/protected/Account.test.tsx',
    'changes the password, never prefilled, and clears the fields',
  ],
  [
    'R-13.8 AC3',
    'src/app/protected/Account.test.tsx',
    'signs out locally and, after confirmation, globally',
  ],
  [
    'R-13.8 AC4',
    'src/app/protected/Account.test.tsx',
    'has a wallet panel that is separate from the account, local-only storage actions, an account removal',
  ],
  ['R-13.8 AC5', 'src/app/protected/Account.test.tsx', 'never renders a password or token'],
  ['R-13.9 AC1, AC2', 'docs/auth-configuration.md', 'Settings checklist'],
  ['R-13.9 AC4', 'docs/auth-configuration.md', 'Leaked-password protection'],
  ['R-13.10 AC4', 'src/adapters/cloud/auth/SupabaseAuthService.test.ts', 'maps %s %s to %s'],
  ['R-13.10 AC6, AC11', 'docs/auth-configuration.md', 'Rate limits'],
  [
    'R-14.1 AC9',
    'scripts/security-matrix.repo.test.ts',
    'covers every table created by the migrations',
  ],
  [
    'R-14.2 AC1',
    'scripts/lib/migrations.test.ts',
    'rejects a new table without ENABLE ROW LEVEL SECURITY',
  ],
  [
    'R-14.2 AC2, AC3, AC4, AC5',
    'scripts/security-matrix.repo.test.ts',
    'grants authenticated exactly the matrix privileges',
  ],
  [
    'R-14.2 AC2, AC5',
    'scripts/security-matrix.repo.test.ts',
    'has one authenticated policy per granted operation and none for other operations',
  ],
  [
    'R-14.2 AC3',
    'scripts/security-matrix.repo.test.ts',
    'revokes everything from anon and authenticated, and grants nothing to anon',
  ],
  [
    'R-14.2 AC6',
    'scripts/security-matrix.repo.test.ts',
    'defines every trigger function as security invoker with an empty search_path',
  ],
  [
    'R-14.3 AC2',
    'scripts/security-matrix.repo.test.ts',
    'grants authenticated exactly the matrix privileges',
  ],
  ['R-14.5 AC2', 'src/adapters/csv/guards.test.ts', 'never mentions a quota'],
  ['R-14.5 AC3', 'src/adapters/csv/parseCsv.test.ts', 'never mentions a quota'],
  [
    'R-14.5 AC3',
    'src/app/protected/import/ImportFlow.test.tsx',
    'shows no per-user or quota wording',
  ],
  [
    'R-14.5 AC4',
    'src/services/scenarios/savedScenarios.test.ts',
    'stores only the scenario when the result is over the limit, and says why',
  ],
  ['R-14.6 AC2', 'docs/migrations.md', 'Review checklist'],
  ['R-14.6 AC6', 'scripts/lib/migrations.test.ts', 'file-order'],
  [
    'R-15.2 AC1',
    'scripts/storage-migration.repo.test.ts',
    'limits every policy to the two buckets and the caller folder',
  ],
  [
    'R-15.2 AC1',
    'scripts/storage-migration.repo.test.ts',
    'allows insert only for a reserved row of the caller in the matching table',
  ],
  [
    'R-15.3 AC1',
    'src/app/protected/import/ImportFlow.test.tsx',
    'is enabled and still off by default, and keeps nothing unless ticked',
  ],
  [
    'R-15.3 AC3',
    'src/app/protected/deletion.test.tsx',
    'deletes one kept file after a confirmation that says the account is unaffected',
  ],
]);

// R-14 to R-19: sync, offline, local cache, backup, hardening.
const BATCH_E = rows([
  ['R-14.6 AC5', 'scripts/lib/secrets.test.ts', 'passes on this repository'],
  ['R-1.2 AC1', '.kiro/specs/data-world/design.md', 'Where each record type lives'],
  [
    'R-14.1 AC1, AC2, AC3, AC4, AC5, AC7',
    'docs/security-review.md',
    'Row Level Security and grants matrix',
  ],
  ['R-14.2 AC7', 'docs/security-review.md', 'no views, no counting'],
  ['R-14.5 AC5', 'docs/security-review.md', 'parameterised calls'],
  ['R-14.8 AC8, R-19.4 AC2', 'docs/security-review.md', 'no `schedule` trigger'],
  ['R-19.2 AC2', 'docs/security-review.md', 'Session storage and XSS'],
  [
    'R-19.4 AC3',
    'src/app/public/Privacy.test.tsx',
    'renders every statement of every section, under its heading',
  ],
  ['R-19.4 AC1', 'README.md', 'Platform limits and safeguards'],
  [
    'R-3.4 AC1',
    'src/core/simulation/propagate.test.ts',
    'only follows the given flow types (toggle)',
  ],
  ['R-6.9 AC2', 'src/services/sync/recordSync.test.ts', 'queue in order and replay safely'],
  [
    'R-6.9 AC3',
    'scripts/lib/migrations.test.ts',
    'rejects a planted counting trigger and passes the same migration without it',
  ],
  [
    'R-11.2 AC6',
    'src/app/protected/provenance/AnchorControls.test.tsx',
    'is disabled with a reason when the contract is not configured',
  ],
  [
    'R-14.1 AC6',
    'src/adapters/cloud/cloudProvenance.test.ts',
    'canonical JSON is stored and returned byte for byte',
  ],
  ['R-14.7 AC1, R-19.4 AC4', 'README.md', 'Platform limits and safeguards'],
  ['R-15.5 AC7', 'README.md', 'Storage refuses deletions too'],
  [
    'R-16.2 AC2',
    'src/services/sync/pull.test.ts',
    'updates a world whose revision changed without downloading its content again',
  ],
  [
    'R-19.1 AC4',
    'scripts/access-control/harness.test.ts',
    'cleanAll removes only recorded objects and accounts',
  ],
  ['R-19.8 AC6', 'scripts/lib/secrets.test.ts', 'passes on this repository'],
  [
    'R-15.5 AC5',
    'src/services/storage/reconciliation.test.ts',
    'checks both buckets and pages through a long listing',
  ],
  [
    'R-15.5 AC6',
    'src/app/protected/StoredFilesCheck.test.tsx',
    'never claims cleanup is automatic, and uses no quota wording',
  ],
  [
    'R-16.1 AC1',
    'scripts/lib/shell-manifest.test.ts',
    'excludes lazy protected chunks and chunks only they import',
  ],
  [
    'R-16.1 AC1',
    'e2e/offline-shell.spec.ts',
    'Test 2: the precache list holds only the public shell',
  ],
  ['R-16.1 AC2', 'src/sw/policy.test.ts', 'flags other origins and API style paths'],
  ['R-16.1 AC2', 'e2e/runtime-cache.spec.ts', 'Test 3: runtime cache restrictions'],
  ['R-16.1 AC3', 'e2e/update-lifecycle.spec.ts', 'Test 5: an update is offered and never forced'],
  [
    'R-16.1 AC3',
    'src/app/pwa/ServiceWorkerUi.test.tsx',
    'informs the user and applies only on the Update now button',
  ],
  ['R-16.1 AC4', 'docs/offline-shell.md', 'first authenticated visit still cannot work'],
  ['R-16.1 AC5', 'e2e/offline-shell.spec.ts', 'Test 1: the public shell reloads offline'],
  [
    'R-16.1 AC5',
    'src/app/pwa/ServiceWorkerUi.test.tsx',
    'says only public pages are available while offline',
  ],
  [
    'R-16.2 AC1',
    'src/adapters/local/openUserDatabase.test.ts',
    'keeps two users in separate databases',
  ],
  [
    'R-16.2 AC1',
    'e2e/local-data.spec.ts',
    'no database exists before a session was used, and a sign-in alone creates none',
  ],
  ['R-16.2 AC3', 'src/app/public/Privacy.test.tsx', 'covers every topic of design 12.7 and R-19.5'],
  [
    'R-16.2 AC4',
    'src/adapters/local/openUserDatabase.test.ts',
    "refuses another user's id and creates no database for it",
  ],
  [
    'R-16.2 AC4',
    'src/adapters/storage/guardedIndexedDb.test.ts',
    'follows the session: allowed after login, refused again after logout',
  ],
  [
    'R-16.3 AC1',
    'e2e/local-drafts.spec.ts',
    'a saved world is kept on the device: Explorer, Scenario Lab and Reports work offline with no request',
  ],
  [
    'R-16.3 AC2',
    'src/app/PendingSyncLabel.test.tsx',
    'shows for an item with a queued operation and disappears once it is sent',
  ],
  [
    'R-16.3 AC4',
    'e2e/offline-shell.spec.ts',
    'Test 4: cached assets do not bypass the authentication guard',
  ],
  ['R-16.4 AC2', 'src/app/connectivityOnly.repo.test.tsx', 'R-16.4 coverage'],
  [
    'R-16.5 AC1',
    'src/app/auth/LogoutCache.test.tsx',
    'purges by default after confirmation, and before the session ends',
  ],
  [
    'R-16.5 AC1',
    'e2e/local-data.spec.ts',
    'logout purges the database by default after confirmation',
  ],
  [
    'R-16.5 AC2',
    'src/app/auth/LogoutCache.test.tsx',
    'warns, offers a labelled disabled Export backup, and never discards without Log out anyway',
  ],
  ['R-16.5 AC3', 'src/app/public/Privacy.test.tsx', 'covers every topic of design 12.7 and R-19.5'],
  [
    'R-16.5 AC4',
    'src/app/protected/DataAndStorage.test.tsx',
    'Clear local data asks first, deletes only this device data, and resets the in-memory stores',
  ],
  [
    'R-16.5 AC5',
    'src/app/auth/LogoutCache.test.tsx',
    'purges only after the separate explicit confirmation',
  ],
  [
    'R-16.5 AC5',
    'e2e/local-data.spec.ts',
    'with the cloud unreachable the default is keep, and purging needs a separate confirmation',
  ],
  ['R-16.6 AC1', 'src/adapters/local/localDataOwner.test.ts', 'reports usage and quota'],
  [
    'R-16.6 AC3',
    'src/services/sync/pull.test.ts',
    'downloads a known but uncached world when online, then reads it from the device',
  ],
  [
    'R-16.7 AC1',
    'src/adapters/local/openUserDatabase.test.ts',
    "refuses another user's id and creates no database for it",
  ],
  [
    'R-16.7 AC2',
    'src/adapters/local/localDataOwner.test.ts',
    'the same user resumes with data and outbox intact after expiry',
  ],
  [
    'R-16.7 AC3',
    'e2e/local-data.spec.ts',
    'another user on the same browser sees only a neutral notice and can delete it',
  ],
  [
    'R-16.7 AC4',
    'src/adapters/local/localDataOwner.test.ts',
    'the same user resumes with data and outbox intact after expiry',
  ],
  [
    'R-16.7 AC5',
    'src/adapters/local/localDataOwner.test.ts',
    "user B never reads user A's data or outbox, and A's database is never opened",
  ],
  [
    'R-17.1 AC2',
    'src/services/sync/stage5Acceptance.test.ts',
    'a duplicate with equal content is ignored, from either device',
  ],
  [
    'R-17.2 AC1',
    'src/services/sync/worldSync.test.ts',
    'sends nothing while offline and sends everything after reconnecting',
  ],
  ['R-17.2 AC2', 'src/services/sync/worldSync.test.ts', 'runs one run at a time'],
  [
    'R-17.2 AC3',
    'src/services/sync/worldSync.test.ts',
    'stops as soon as the session changes in the middle of a run',
  ],
  ['R-17.3 AC1', 'src/app/shell/SyncStatus.test.tsx', 'sync chip text'],
  [
    'R-17.3 AC2',
    'src/app/shell/SyncStatus.test.tsx',
    'says synced only when nothing waits, nothing needs attention and a sync completed',
  ],
  [
    'R-17.3 AC3',
    'src/app/shell/SyncDiagnostics.test.tsx',
    'opens from the indicator, lists the queue with fixed reasons only, and is axe clean',
  ],
  [
    'R-17.5 AC6',
    'src/services/sync/faultInjection.test.ts',
    'is quarantined and the rest of the queue goes on',
  ],
  [
    'R-17.5 AC6',
    'src/services/sync/failureHandling.test.ts',
    'is quarantined and does not hold back the rest',
  ],
  [
    'R-18.1 AC1',
    'src/core/backup/backup.test.ts',
    'detects a changed value, a changed checksum and a missing or malformed checksum',
  ],
  [
    'R-18.1 AC2',
    'src/app/protected/Backup.test.tsx',
    'still downloads after the connection is lost, from the data read in this session',
  ],
  [
    'R-18.1 AC4',
    'src/app/protected/Backup.test.tsx',
    'downloads a gzip file when asked, with the size of that file shown',
  ],
  [
    'R-18.2 AC1',
    'src/core/backup/backup.test.ts',
    'carries every field of each transaction and check',
  ],
  [
    'R-18.2 AC2',
    'src/services/backup/provenanceGuarantees.test.ts',
    'verifies against a mocked chain with no other state',
  ],
  [
    'R-18.2 AC3',
    'src/app/protected/Backup.test.tsx',
    'shows counts, size and the salt warning, then downloads a valid backup of everything',
  ],
  [
    'R-18.2 AC4',
    'src/app/protected/Backup.test.tsx',
    'downloads one verification bundle per record with a transaction, including orphans',
  ],
  [
    'R-18.3 AC1',
    'e2e/backup-restore.spec.ts',
    'exports a world with a provenance record and restores it in a fresh profile after login',
  ],
  [
    'R-18.3 AC2',
    'src/app/protected/BackupRestore.test.tsx',
    'never overwrites: restoring the same file twice makes two new worlds and leaves the first alone',
  ],
  [
    'R-18.3 AC3',
    'src/app/protected/BackupRestore.test.tsx',
    'refuses a damaged file, writes nothing and says why',
  ],
  [
    'R-18.3 AC4',
    'src/app/protected/BackupRestore.test.tsx',
    'warns when the recorded dataset hash does not match, and says the records describe the old data',
  ],
  [
    'R-18.3 AC5',
    'src/app/protected/BackupRestore.test.tsx',
    'copies provenance into a new account state: same hash and salt, restored transactions pending, check',
  ],
  [
    'R-18.3 AC6',
    'src/app/protected/BackupRestore.test.tsx',
    'refuses a file that is not a backup, and a hostile one',
  ],
  [
    'R-18.3 AC7',
    'src/app/protected/BackupRestore.test.tsx',
    'an unauthenticated visit goes to login and never loads the backup page or a file input',
  ],
  [
    'R-18.4 AC1',
    'src/services/backup/provenanceGuarantees.test.ts',
    'forces every transaction to pending and every check to restored, whatever the file says',
  ],
  [
    'R-18.4 AC2',
    'src/services/backup/provenanceGuarantees.test.ts',
    'caps the status at submitted, though the record was verified before the export',
  ],
  [
    'R-18.4 AC3',
    'src/services/backup/provenanceGuarantees.test.ts',
    'reads the contract, and only that read can make the record verified',
  ],
  [
    'R-18.4 AC4',
    'src/app/protected/BackupRestore.test.tsx',
    'shows the on-chain notice before anything is chosen',
  ],
  [
    'R-19.2 AC1',
    'scripts/vercel.repo.test.ts',
    'content security policy (R-19.2 AC1, design 12.5)',
  ],
  ['R-19.2 AC3', 'src/core/log/redact.test.ts', 'scrubString'],
  ['R-19.2 AC3', 'src/adapters/log/logger.test.ts', 'writes redacted output only'],
  [
    'R-19.2 AC4',
    'src/adapters/chain/walletSession.test.ts',
    'never sends a transaction or a signing request',
  ],
  [
    'R-19.3 AC1',
    'src/core/backup/backup.test.ts',
    'refuses text over the 50 MiB limit before parsing it',
  ],
  [
    'R-19.3 AC1',
    'src/core/verifier/bundle.test.ts',
    'rejects text over 1 MiB, by bytes not characters',
  ],
  [
    'R-19.3 AC2',
    'src/app/protected/inspector/EntityInspector.test.tsx',
    'renders hostile strings as text',
  ],
  [
    'R-19.3 AC4',
    'src/adapters/csv/guards.test.ts',
    'rejects binary content whatever the file name',
  ],
  [
    'R-19.4 AC2',
    'scripts/account-deletion.repo.test.ts',
    'has no Edge Function or Cloud Function directory',
  ],
  [
    'R-19.5 AC8',
    'src/app/public/Privacy.test.tsx',
    'offers no deletion control and no data of the user',
  ],
  [
    'R-19.5 AC9',
    'src/app/public/Privacy.test.tsx',
    'has a unique id and a design source for every statement',
  ],
  [
    'R-19.5 AC1, AC2, AC3, AC4, AC5, AC6',
    'src/app/public/Privacy.test.tsx',
    'renders every statement of every section, under its heading',
  ],
  ['R-19.5 AC5', 'src/app/public/Privacy.test.tsx', 'makes none of the claims the design forbids'],
  [
    'R-19.6 AC1',
    'src/app/protected/deletion.test.tsx',
    'deletes one kept file after a confirmation that says the account is unaffected',
  ],
  ['R-19.6 AC2', 'src/adapters/cloud/cloudDeleteAll.test.ts', 'Delete all my data'],
  [
    'R-19.6 AC3',
    'src/services/storage/deletionWording.test.ts',
    'says in every deletion confirmation and every result that the account is unaffected',
  ],
  [
    'R-19.6 AC4',
    'src/services/storage/deletionWording.test.ts',
    'states the on-chain notice wherever a provenance record can be deleted',
  ],
  [
    'R-19.7 AC1, AC2',
    'scripts/lib/scan-dist.test.ts',
    'each prohibited category is detected on its own',
  ],
  [
    'R-19.7 AC3',
    'scripts/lib/scan-dist.test.ts',
    'each prohibited category is detected on its own',
  ],
  [
    'R-19.7 AC4',
    'scripts/lib/scan-dist.test.ts',
    'each prohibited category is detected on its own',
  ],
  ['R-19.7 AC5', 'src/data/sample/sample.test.ts', 'is labelled synthetic and avoids brand names'],
  [
    'R-19.7 AC6',
    'scripts/security-matrix.repo.test.ts',
    'revokes everything from anon and authenticated, and grants nothing to anon',
  ],
  ['R-19.7 AC7', 'e2e/route-guard.spec.ts', 'public pages stay public'],
  [
    'R-19.8 AC1, AC7',
    'scripts/account-deletion.repo.test.ts',
    'finds no account-deletion call, function or text in src/',
  ],
  [
    'R-19.8 AC2, AC3',
    'src/services/storage/deletionWording.test.ts',
    'says in every deletion confirmation and every result that the account is unaffected',
  ],
  [
    'R-19.8 AC4',
    'src/app/public/Privacy.test.tsx',
    'says the account is unaffected by data deletion, in the same words as the deletion controls',
  ],
]);

const BATCHES: readonly (readonly ManualEvidence[])[] = [
  BATCH_A,
  BATCH_B,
  BATCH_C,
  BATCH_D,
  BATCH_E,
];

export const MANUAL_EVIDENCE: readonly ManualEvidence[] = BATCHES.flat();
