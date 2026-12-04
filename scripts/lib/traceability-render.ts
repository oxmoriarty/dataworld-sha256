/**
 * Renders `docs/traceability.md` from the rows built in `traceability.ts` (P13.5). Pure: it takes
 * rows and returns text, so the output is the same on every run for the same repository.
 */
import type { Evidence, EvidenceKind, Row, Status } from './traceability.ts';

/** The commit the map describes. Change it when the map is regenerated for a newer main. */
export const SNAPSHOT = 'f36ba08';

interface DecisionNote {
  /** `R-2.6 AC4` style, one or more criteria. */
  readonly covers: readonly string[];
  readonly decision: string;
  readonly effect: string;
}

/** Where decision log 16 (design.md section 16) changed the reading of a criterion. */
export const DECISION_NOTES: readonly DecisionNote[] = [
  {
    covers: ['R-1.2 AC2', 'R-2.6 AC4', 'R-6.9 AC2', 'R-17.8 AC1'],
    decision: '16.1',
    effect:
      'Cloud mode is always on and stage 3 is active: writes go to the device and queue, an offline save is accepted and shown as "Saved on this device, will sync". The stage 1 and 2 wording of R-17.8 AC1 (cloud saves disabled offline) no longer applies; the write-through survives only as the test fallback.',
  },
  {
    covers: ['R-2.7 AC8', 'R-1.2 AC1'],
    decision: '16.2',
    effect:
      'The sample world stays session-only and takes no provenance records. "Save a copy to my account" creates a cloud world that does.',
  },
  {
    covers: ['R-5.3 AC2'],
    decision: '16.3',
    effect:
      'Creating a record from the inspector opens the provenance form prefilled with the entity. The user picks the states and presses "Create record". There is no one-click creation.',
  },
  {
    covers: ['R-10.1 AC1'],
    decision: '16.4',
    effect:
      'No contract override in the verifier. A bundle that names another contract is rejected with a reason, so the "user-chosen override" clause is not offered.',
  },
  {
    covers: ['R-15.5 AC3'],
    decision: '16.5',
    effect: 'The stored-file check marks "reserved with object" as uploaded after confirmation.',
  },
  {
    covers: ['R-19.3 AC3', 'R-8.9 AC3'],
    decision: '16.6 and 16.11',
    effect:
      'Every list load skips and flags rows that fail validation, hash or decoding, and reports their id and reason. A rejected record is never shown as valid.',
  },
  {
    covers: ['R-6.9 AC1', 'R-14.1 AC5'],
    decision: '16.7',
    effect:
      'Persisted scenario results and reports are JSON objects of at most 1 MiB with `format: 1`; `Map` and `Set` values are stored as sorted arrays.',
  },
  {
    covers: ['R-18.1 AC1', 'R-18.2 AC1', 'R-18.3 AC5'],
    decision: '16.8, 16.9 and 16.10',
    effect:
      'Backup format v1: no `worldId` or `sourceFiles`, layout positions rounded to integers, `exportedAt` in epoch milliseconds, every transaction and check carries the validator fields, restore assigns new ids.',
  },
  {
    covers: ['R-16.4 AC2', 'R-17.3 AC3'],
    decision: '16.12 and 16.13',
    effect:
      'With stage 3 the offline banner says changes are saved on this device and will sync, and shows the last synced time. Selecting a world again after a failed load retries the load.',
  },
  {
    covers: ['R-13.2 AC6', 'R-16.1 AC1'],
    decision: '16.14',
    effect:
      'The startup precache holds the public shell plus the cloud builder and the chain library (about 340 kB more). Still code only, no protected view and no sample file.',
  },
];

const KIND_LABEL: Record<EvidenceKind, string> = {
  unit: 'unit',
  e2e: 'e2e',
  contract: 'contract',
  'live-suite': 'live suite (not run)',
  'live-check': 'live check (not run)',
  'owner-task': 'owner task',
  manual: 'doc',
};

const STATUS_LABEL: Record<Status, string> = {
  tested: 'Tested',
  'e2e-only': 'E2E only',
  'recorded-check': 'Recorded check',
  'requirement-level': 'Requirement level only',
  gap: 'Gap',
};

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

/** Strips the markdown the requirements use (bold, backticks) so cells stay readable. */
const plain = (text: string): string => text.replace(/\*\*(.+?)\*\*/g, '$1');

function evidenceLabel(e: Evidence): string {
  const where = e.file.replace(/^\.kiro\/specs\/data-world\//, '');
  const what = shorten(e.name, 80);
  switch (e.kind) {
    case 'live-check':
      return `${KIND_LABEL[e.kind]}: ${what}`;
    case 'owner-task':
      return `${KIND_LABEL[e.kind]}: ${what}`;
    case 'live-suite':
      return `${KIND_LABEL[e.kind]}: \`${where}\``;
    default:
      return `${KIND_LABEL[e.kind]}: \`${where}\` › ${what}`;
  }
}

/** Automated evidence first, then recorded checks, so the cell shows the strongest items. */
const ORDER: readonly EvidenceKind[] = [
  'unit',
  'contract',
  'e2e',
  'manual',
  'owner-task',
  'live-check',
  'live-suite',
];

function rankedEvidence(list: readonly Evidence[]): Evidence[] {
  return [...list].sort(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      a.file.localeCompare(b.file) ||
      a.name.localeCompare(b.name),
  );
}

function evidenceCell(row: Row): string {
  const ranked = rankedEvidence(row.evidence);
  if (ranked.length === 0) return '';
  const shown = ranked.slice(0, 3).map((e) => cell(evidenceLabel(e)));
  const rest = ranked.length - shown.length;
  return `${shown.join('<br>')}${rest > 0 ? `<br>and ${String(rest)} more` : ''}`;
}

function notesCell(row: Row): string {
  const notes: string[] = [];
  const key = `${row.criterion.req} ${row.criterion.ac}`;
  for (const d of DECISION_NOTES) {
    if (d.covers.includes(key)) notes.push(`decision ${d.decision}`);
  }
  if (row.openTasks.length > 0) notes.push(`open task ${row.openTasks.join(', ')}`);
  return notes.join('; ');
}

function countBy(rows: readonly Row[]): Record<Status, number> {
  const out: Record<Status, number> = {
    tested: 0,
    'e2e-only': 0,
    'recorded-check': 0,
    'requirement-level': 0,
    gap: 0,
  };
  for (const r of rows) out[r.status] += 1;
  return out;
}

const idOf = (r: Row): string =>
  r.criterion.ac === 'AC0' ? r.criterion.req : `${r.criterion.req} ${r.criterion.ac}`;

/** Context for gaps that the criterion text alone does not explain. */
const GAP_NOTES: Readonly<Record<string, string>> = {
  'R-1.6':
    ' Playwright runs one Chromium project (`playwright.config.ts`), so Firefox, Safari and Edge are not exercised, and the Explorer spec renders three viewports (1440, 1024 and 390 px wide), none at the 768 px of the requirement. A manual browser pass is not recorded.',
  'R-17.7': ' Multi-tab coordination is not in the snapshot; it is being built in parallel work.',
};

function gapLine(r: Row): string {
  const key = `${r.criterion.req} ${r.criterion.ac}`;
  const decision = DECISION_NOTES.find((d) => d.covers.includes(key));
  const changed = decision ? ` Changed by decision ${decision.decision}.` : '';
  const note = GAP_NOTES[r.criterion.req] ?? '';
  const tasks = r.openTasks.length > 0 ? ` Open task: ${r.openTasks.join(', ')}.` : '';
  const related =
    r.related.length > 0
      ? ` The requirement is cited by ${String(r.related.length)} test or check entries, none of which names this criterion.`
      : '';
  return `- **${idOf(r)}**: ${shorten(plain(r.criterion.text), 150)}${related}${changed}${note}${tasks}`;
}

export function renderDocument(rows: readonly Row[]): string {
  const counts = countBy(rows);
  const reqs = [...new Set(rows.map((r) => r.criterion.req))];
  const out: string[] = [];
  const push = (...lines: string[]): void => {
    out.push(...lines);
  };

  push(
    '# Requirement traceability (P13.5)',
    '',
    `Snapshot: \`main\` at \`${SNAPSHOT}\`. This is a map of that commit, generated by`,
    '`scripts/traceability.ts` (read-only analysis, not part of the app bundle). Work that other',
    'agents merge after the snapshot (multi-tab sync, the e2e suite, wallet-independence tests,',
    'README and support documents) is not in it. Regenerate with',
    '`node --experimental-strip-types scripts/traceability.ts --write` after those land.',
    '',
    'Each row maps one acceptance criterion (AC) in `requirements.md` to the tests and recorded',
    'checks that name it. Decision log 16 in `design.md` takes precedence over the requirement',
    'text, and the notes column says where it changed a criterion.',
    '',
    '## How to read this map',
    '',
    '- **Evidence by citation.** A test counts for a criterion when its title, its body or the',
    '  comment right above it names the criterion (`R-13.2 AC4`), or when a reviewer listed the test',
    '  by hand in `scripts/lib/traceability-manual.ts`. A script test checks that every hand-listed',
    '  file exists and still contains the named test title, so a rename shows up. This shows which',
    '  test the author meant to cover the criterion. It does not show that the assertions are enough.',
    '  A criterion marked "Tested" can still be thinly tested.',
    '- **Tested**: at least one unit or contract test. **E2E only**: only a Playwright spec.',
    '  **Recorded check**: no automated test, but a recorded check exists: an item in',
    '  `docs/pending-live-checks.md`, an owner task in `tasks.md`, or a document section. The live',
    '  checks and the access-control suite have **not been run**, so they promise a check, not a result.',
    '- **Requirement level only**: tests cite the requirement but none names this criterion.',
    '- **Gap**: no test and no recorded check at all.',
    '- Criteria that need a real Supabase project, a deployed site or a wallet show their live check',
    '  as evidence and are still unverified until the owner runs them.',
    '',
    '## Summary',
    '',
    '| Status                 | Criteria |',
    '| ---------------------- | -------: |',
    ...(['tested', 'e2e-only', 'recorded-check', 'requirement-level', 'gap'] as const).map(
      (s) => `| ${STATUS_LABEL[s]} | ${String(counts[s])} |`,
    ),
    `| **Total**              | ${String(rows.length)} |`,
    '',
    `The ${String(rows.length)} rows are ${String(reqs.length)} requirements. A requirement with no listed criteria`,
    'is one row marked `AC0` in the source and shown by its id alone.',
    '',
  );

  // Decision log.
  push(
    '## Where decision log 16 changed a criterion',
    '',
    '| Decision | Criteria | Effect |',
    '| -------- | -------- | ------ |',
    ...DECISION_NOTES.map((d) => `| ${d.decision} | ${d.covers.join(', ')} | ${cell(d.effect)} |`),
    '',
  );

  // Gaps.
  const gaps = rows.filter((r) => r.status === 'gap');
  const levelOnly = rows.filter((r) => r.status === 'requirement-level');
  const planned = gaps.filter((r) => r.openTasks.length > 0);
  const unplanned = gaps.filter((r) => r.openTasks.length === 0);
  push(
    '## Gaps',
    '',
    `Criteria with no test and no recorded check: ${String(gaps.length)}. This task writes no tests, so`,
    'the list is the result.',
    '',
    `### Covered by an open task (${String(planned.length)})`,
    '',
    ...(planned.length > 0 ? planned.map(gapLine) : ['None.']),
    '',
    `### No test, no check and no open task (${String(unplanned.length)})`,
    '',
    ...(unplanned.length > 0 ? unplanned.map(gapLine) : ['None.']),
    '',
    `### Requirement level only (${String(levelOnly.length)})`,
    '',
    'The requirement is cited by tests or checks, but none of them names the criterion, and no',
    'reviewer could match one by title. Some may be covered in substance. They need a look before',
    'release.',
    '',
    ...(levelOnly.length > 0 ? levelOnly.map(gapLine) : ['None.']),
    '',
  );

  // Table per requirement.
  push('## Map', '');
  for (const req of reqs) {
    const list = rows.filter((r) => r.criterion.req === req);
    const first = list[0];
    if (!first) continue;
    push(
      `### ${req}`,
      '',
      '| AC | Criterion | Status | Evidence | Notes |',
      '| -- | --------- | ------ | -------- | ----- |',
    );
    for (const r of list) {
      const ac = r.criterion.ac === 'AC0' ? 'all' : r.criterion.ac;
      const text =
        r.criterion.ac === 'AC0'
          ? shorten(plain(r.criterion.text), 110)
          : shorten(plain(r.criterion.text), 110);
      push(
        `| ${ac} | ${cell(text)} | ${STATUS_LABEL[r.status]} | ${evidenceCell(r)} | ${cell(notesCell(r))} |`,
      );
    }
    push('');
  }
  return `${out.join('\n')}\n`;
}
