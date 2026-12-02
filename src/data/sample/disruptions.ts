/**
 * Designed disruption scenarios for the sample dataset. Single source of truth: sample.test.ts
 * checks the graph against these rows and checks that the README table renders the same rows.
 * Test support only. Nothing in the application imports this file.
 */
export interface DisruptionScenario {
  /** Key of the disabled entity. */
  readonly disabled: string;
  /** Assembly facilities left with no supplier of the disabled entity's type. */
  readonly starved: readonly string[];
  /** Every entity reachable by following edges forward from the disabled entity. */
  readonly downstream: readonly string[];
}

const range = (prefix: string, from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}-${String(from + i).padStart(2, '0')}`);

const viaAf1AndAf2 = [
  'af-01',
  'af-02',
  'pr-01',
  'pr-02',
  'wh-01',
  'wh-02',
  ...range('dc', 1, 3),
  ...range('rd', 1, 6),
];

export const DISRUPTIONS: readonly DisruptionScenario[] = [
  { disabled: 'bs-02', starved: ['af-02'], downstream: viaAf1AndAf2 },
  {
    disabled: 'bs-01',
    starved: [],
    downstream: [
      'af-01',
      'pr-01',
      'pr-02',
      'wh-01',
      'wh-02',
      ...range('dc', 1, 3),
      ...range('rd', 1, 6),
    ],
  },
  {
    disabled: 'ps-03',
    starved: ['af-02'],
    downstream: ['af-02', 'pr-01', 'pr-02', 'wh-02', 'dc-02', 'dc-03', ...range('rd', 3, 6)],
  },
  { disabled: 'cs-01', starved: ['af-01', 'af-02'], downstream: viaAf1AndAf2 },
  {
    disabled: 'rm-06',
    starved: [],
    downstream: [
      'cm-06',
      ...range('cs', 1, 3),
      ...range('af', 1, 3),
      ...range('wh', 1, 3),
      ...range('dc', 1, 4),
      ...range('pr', 1, 3),
      ...range('rd', 1, 8),
    ],
  },
];

/** Collapses sorted keys into "a to b" for runs of three or more with the same prefix. */
function compress(keys: readonly string[]): string {
  const sorted = [...keys].sort();
  const parts: string[] = [];
  for (let i = 0; i < sorted.length;) {
    const start = sorted[i] ?? '';
    const prefix = start.slice(0, start.indexOf('-'));
    let j = i;
    while (
      j + 1 < sorted.length &&
      sorted[j + 1] ===
        `${prefix}-${String(Number(start.slice(prefix.length + 1)) + (j + 1 - i)).padStart(2, '0')}`
    ) {
      j++;
    }
    parts.push(j - i >= 2 ? `\`${start}\` to \`${sorted[j] ?? ''}\`` : `\`${start}\``);
    i = j - i >= 2 ? j + 1 : i + 1;
  }
  return parts.length === 0 ? 'none' : parts.join(', ');
}

/** Cells of the README disruption table, one array per row, without the header. */
export function renderDisruptionRows(
  scenarios: readonly DisruptionScenario[] = DISRUPTIONS,
): string[][] {
  return scenarios.map((s) => [`\`${s.disabled}\``, compress(s.starved), compress(s.downstream)]);
}
