import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANUAL_EVIDENCE } from './traceability-manual.ts';
import { DECISION_NOTES, renderDocument } from './traceability-render.ts';
import {
  buildRows,
  manualKind,
  parseReferences,
  parseRequirements,
  parseTasks,
  referencesInTable,
  referencesInTestFile,
  type Evidence,
  type Reference,
} from './traceability.ts';

const root = path.resolve(import.meta.dirname, '../..');

describe('parseReferences', () => {
  it('reads a requirement with and without criteria', () => {
    const refs = parseReferences('See R-13.2 AC4 and R-9.5.');
    expect(refs.map((r) => [r.req, r.acs])).toEqual([
      ['R-13.2', ['AC4']],
      ['R-9.5', []],
    ]);
  });

  it('expands lists, "and" and ranges', () => {
    const [ref] = parseReferences('R-9.5 AC1 to AC3 and AC6 and AC7');
    expect(ref?.acs).toEqual(['AC1', 'AC2', 'AC3', 'AC6', 'AC7']);
    const [list] = parseReferences('R-14.4 AC1, AC4; R-17.1 AC3');
    expect(list?.acs).toEqual(['AC1', 'AC4']);
  });

  it('reads several requirements in one line', () => {
    const refs = parseReferences('Req: R-19.2 AC3, R-13.5 AC1 and AC2, R-1.1');
    expect(refs.map((r) => [r.req, r.acs])).toEqual([
      ['R-19.2', ['AC3']],
      ['R-13.5', ['AC1', 'AC2']],
      ['R-1.1', []],
    ]);
  });
});

describe('parseRequirements', () => {
  it('reads headings and criteria, and keeps a requirement with no criteria', () => {
    const rows = parseRequirements(
      [
        '**R-1.1 Offline core.** SHALL run.',
        '- AC1: First.',
        '  - AC2: Nested second.',
        '**R-1.6 Browser support.** Latest two.',
        '**R-2.1 Modes.** Two modes.',
        '- AC1: Both.',
      ].join('\n'),
    );
    expect(rows.map((r) => `${r.req} ${r.ac}`)).toEqual([
      'R-1.1 AC1',
      'R-1.1 AC2',
      'R-1.6 AC0',
      'R-2.1 AC1',
    ]);
  });

  it('finds every requirement of the real document, each with at least one row', () => {
    const text = fs.readFileSync(path.join(root, '.kiro/specs/data-world/requirements.md'), 'utf8');
    const rows = parseRequirements(text);
    const ids = new Set(rows.map((r) => r.req));
    expect(ids.size).toBeGreaterThan(100);
    for (const id of ['R-1.1', 'R-13.2', 'R-19.8']) expect(ids.has(id)).toBe(true);
    expect(rows.filter((r) => r.ac !== 'AC0').length).toBeGreaterThan(450);
  });
});

describe('referencesInTestFile', () => {
  const source = [
    "describe('suite (R-1.1)', () => {",
    '  // R-2.2 AC1 covers quoting',
    "  it('parses quotes', () => {",
    '    expect(1).toBe(1);',
    '  });',
    "  it('handles R-2.2 AC3 in its title', () => {",
    '    // body mentions R-2.5 AC2',
    '  });',
    '});',
  ].join('\n');

  it('attaches a comment above a test to that test, and a body reference to its test', () => {
    const found = referencesInTestFile(source, 'a.test.ts', 'unit').map((c) => [
      c.ref.req,
      c.ref.acs.join(','),
      c.evidence.name,
    ]);
    expect(found).toEqual([
      ['R-1.1', '', 'suite (R-1.1)'],
      ['R-2.2', 'AC1', 'suite (R-1.1) > parses quotes'],
      ['R-2.2', 'AC3', 'suite (R-1.1) > handles R-2.2 AC3 in its title'],
      ['R-2.5', 'AC2', 'suite (R-1.1) > handles R-2.2 AC3 in its title'],
    ]);
  });

  it('marks a header reference as file level', () => {
    const found = referencesInTestFile(
      '/** R-3.1 AC1 */\nimport x from "y";\n',
      'b.test.ts',
      'unit',
    );
    expect(found[0]?.evidence.name).toBe('(file header)');
  });
});

describe('referencesInTable', () => {
  it('reads the Covers column of a pending-live-checks table', () => {
    const table = [
      '## P16.7 Cloud world upload',
      '',
      '| #   | What | Passes when | Covers |',
      '| --- | ---- | ----------- | ------ |',
      '| 7.1 | run  | passes      | R-14.4 AC1, AC4; R-17.1 AC3 |',
    ].join('\n');
    const found = referencesInTable(table, 'docs/x.md', 'live-check', () => null);
    expect(found.map((c) => [c.ref.req, c.ref.acs, c.evidence.name])).toEqual([
      ['R-14.4', ['AC1', 'AC4'], 'P16.7 item 7.1'],
      ['R-17.1', ['AC3'], 'P16.7 item 7.1'],
    ]);
  });
});

describe('parseTasks', () => {
  it('reads owner tasks, done state and Req lines', () => {
    const tasks = parseTasks(
      [
        '- [x] P1.1 Done thing.',
        '  - Deps: none. Req: R-1.1.',
        '- [ ] P15.8 **[USER] [AUTH]** Create the project.',
        '  - Deps: P15.1. Req: R-13.9 AC1, R-14.8 AC7. Done when: yes.',
        '- [ ] P13.7 Private data check.',
        '  - Req: R-19.1 AC7.',
      ].join('\n'),
    );
    expect(tasks.map((t) => [t.id, t.done, t.owner])).toEqual([
      ['P1.1', true, false],
      ['P15.8', false, true],
      ['P13.7', false, true],
    ]);
    expect(tasks[1]?.refs.map((r) => [r.req, r.acs])).toEqual([
      ['R-13.9', ['AC1']],
      ['R-14.8', ['AC7']],
    ]);
  });
});

describe('buildRows', () => {
  const ev = (kind: Evidence['kind'], name: string, acLevel = true): Evidence => ({
    kind,
    file: `${name}.ts`,
    name,
    acLevel,
  });
  const ref = (req: string, ...acs: string[]): Reference => ({ req, acs, index: 0 });
  const criteria = [
    { req: 'R-1.1', ac: 'AC1', text: 'a' },
    { req: 'R-1.1', ac: 'AC2', text: 'b' },
    { req: 'R-1.1', ac: 'AC3', text: 'c' },
    { req: 'R-1.1', ac: 'AC4', text: 'd' },
    { req: 'R-1.1', ac: 'AC5', text: 'e' },
    { req: 'R-2.1', ac: 'AC0', text: 'no criteria' },
  ];
  const citations = [
    { ref: ref('R-1.1', 'AC1'), evidence: ev('unit', 'unit-test') },
    { ref: ref('R-1.1', 'AC2'), evidence: ev('e2e', 'e2e-test') },
    { ref: ref('R-1.1', 'AC3'), evidence: ev('live-check', 'item 1.1') },
    { ref: ref('R-1.1'), evidence: ev('unit', 'req-level', false) },
    { ref: ref('R-2.1'), evidence: ev('contract', 'whole-requirement', false) },
  ];
  const tasks = [
    { id: 'P9.9', title: '', owner: false, done: false, refs: [ref('R-1.1', 'AC5')] },
    { id: 'P1.1', title: '', owner: false, done: true, refs: [ref('R-1.1', 'AC4')] },
  ];

  it('grades each criterion by its strongest evidence', () => {
    const rows = buildRows(criteria, citations, tasks);
    expect(rows.map((r) => r.status)).toEqual([
      'tested',
      'e2e-only',
      'recorded-check',
      'requirement-level',
      'requirement-level',
      'tested',
    ]);
  });

  it('lists only open tasks that name the criterion', () => {
    const rows = buildRows(criteria, citations, tasks);
    expect(rows[4]?.openTasks).toEqual(['P9.9']);
    expect(rows[3]?.openTasks).toEqual([]);
  });

  it('calls a criterion with nothing a gap', () => {
    const rows = buildRows([{ req: 'R-9.9', ac: 'AC1', text: 'x' }], [], []);
    expect(rows[0]?.status).toBe('gap');
  });
});

describe('manual evidence list', () => {
  // End to end specs and the README are edited by other work, so only their existence is checked.
  const LOOSE = ['e2e/', 'README.md'];

  it('is not empty and every entry names a reference', () => {
    expect(MANUAL_EVIDENCE.length).toBeGreaterThan(300);
    for (const entry of MANUAL_EVIDENCE) {
      expect(parseReferences(entry.covers).length, entry.covers).toBeGreaterThan(0);
      expect(entry.name.length, `${entry.file}: ${entry.covers}`).toBeGreaterThan(0);
    }
  });

  it('points at files that exist and, outside the loose list, at test titles that still exist', () => {
    const problems: string[] = [];
    for (const entry of MANUAL_EVIDENCE) {
      const full = path.join(root, entry.file);
      if (!fs.existsSync(full)) {
        problems.push(`${entry.file}: missing (${entry.covers})`);
        continue;
      }
      if (LOOSE.some((p) => entry.file.startsWith(p))) continue;
      const text = fs.readFileSync(full, 'utf8').replace(/\s+/g, ' ');
      const needle = entry.name.replace(/\s+/g, ' ');
      if (!text.includes(needle))
        problems.push(`${entry.file}: no "${entry.name}" (${entry.covers})`);
    }
    expect(problems).toEqual([]);
  });

  it('classifies a path as unit, e2e, contract or doc', () => {
    expect(manualKind('src/a.test.ts')).toBe('unit');
    expect(manualKind('scripts/a.test.ts')).toBe('unit');
    expect(manualKind('e2e/a.spec.ts')).toBe('e2e');
    expect(manualKind('contracts/test/a.test.ts')).toBe('contract');
    expect(manualKind('docs/a.md')).toBe('manual');
  });
});

describe('decision notes and rendering', () => {
  it('names real criteria only', () => {
    const text = fs.readFileSync(path.join(root, '.kiro/specs/data-world/requirements.md'), 'utf8');
    const known = new Set(parseRequirements(text).map((r) => `${r.req} ${r.ac}`));
    for (const note of DECISION_NOTES) {
      for (const id of note.covers) expect(known.has(id), id).toBe(true);
    }
  });

  it('renders a gap list and a table row for each criterion', () => {
    const rows = buildRows(
      [
        { req: 'R-1.1', ac: 'AC1', text: 'covered | pipe' },
        { req: 'R-1.1', ac: 'AC2', text: 'nothing' },
      ],
      [
        {
          ref: { req: 'R-1.1', acs: ['AC1'], index: 0 },
          evidence: { kind: 'unit', file: 'src/a.test.ts', name: 'does it', acLevel: true },
        },
      ],
      [],
    );
    const doc = renderDocument(rows);
    expect(doc).toContain('## Gaps');
    expect(doc).toContain('- **R-1.1 AC2**');
    expect(doc).toContain('covered \\| pipe');
    expect(doc).toContain('`src/a.test.ts` › does it');
  });
});
