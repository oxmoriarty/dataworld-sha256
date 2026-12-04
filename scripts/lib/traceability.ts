/**
 * Requirement traceability (P13.5). Read-only analysis: it reads requirements.md, the test files
 * and a few documents, and builds a map from each acceptance criterion (AC) to the tests and
 * recorded checks that name it. Nothing here runs in the app bundle, and nothing writes outside
 * what `scripts/traceability.ts` is asked to write.
 *
 * The map is evidence by citation. A test counts for an AC when its title, its body, or the comment
 * directly above it names that AC (for example `R-13.2 AC4`). That shows what the author meant the
 * test to cover. It does not prove the assertions are sufficient, so the document says so.
 */

export interface Criterion {
  /** `R-13.2`. */
  readonly req: string;
  /** `AC4`, or `AC0` for a requirement that lists no criteria. */
  readonly ac: string;
  readonly text: string;
}

export interface Reference {
  readonly req: string;
  /** Empty when the reference names the requirement only. */
  readonly acs: readonly string[];
  /** Offset of the match in the source text. */
  readonly index: number;
}

/** Splits `R-14.4 AC1, AC4; R-17.1 AC3` style text into references. */
export function parseReferences(text: string): Reference[] {
  const out: Reference[] = [];
  const re = /R-(\d+\.\d+)((?:(?:\s*,\s*|\s+and\s+|\s+to\s+|\s*&\s*|\s+)AC\d+)*)/g;
  for (let match = re.exec(text); match !== null; match = re.exec(text)) {
    const req = `R-${match[1] ?? ''}`;
    const acs = expandAcs(match[2] ?? '');
    out.push({ req, acs, index: match.index });
  }
  return out;
}

/** `' AC1 to AC3 and AC6'` becomes AC1, AC2, AC3, AC6. A range joins the neighbouring numbers. */
function expandAcs(tail: string): string[] {
  const tokens = [...tail.matchAll(/(,|and|to|&)|AC(\d+)/g)];
  const result: number[] = [];
  let rangeFrom: number | null = null;
  let pendingRange = false;
  for (const token of tokens) {
    if (token[2] === undefined) {
      pendingRange = token[1] === 'to';
      continue;
    }
    const n = Number(token[2]);
    if (pendingRange && rangeFrom !== null) {
      for (let k = rangeFrom + 1; k <= n; k += 1) result.push(k);
    } else {
      result.push(n);
    }
    rangeFrom = n;
    pendingRange = false;
  }
  return [...new Set(result)].map((n) => `AC${String(n)}`);
}

/** Reads `**R-x.y Title.**` headings and `- ACn:` lines. */
export function parseRequirements(markdown: string): Criterion[] {
  const out: Criterion[] = [];
  let current: string | null = null;
  let titleOnly: Criterion | null = null;
  const flush = (): void => {
    if (titleOnly) out.push(titleOnly);
    titleOnly = null;
  };
  for (const line of markdown.split('\n')) {
    const head = /^\*\*(R-\d+\.\d+)\s+(.*?)\*\*/.exec(line);
    if (head?.[1] !== undefined) {
      flush();
      current = head[1];
      titleOnly = { req: current, ac: 'AC0', text: (head[2] ?? '').replace(/\.$/, '') };
      continue;
    }
    const ac = /^\s*-\s+(AC\d+):\s*(.*)$/.exec(line);
    if (ac?.[1] !== undefined && current !== null) {
      titleOnly = null;
      out.push({ req: current, ac: ac[1], text: (ac[2] ?? '').trim() });
    }
  }
  flush();
  return out;
}

export type EvidenceKind =
  | 'unit' // vitest in src/ or scripts/
  | 'e2e' // Playwright spec
  | 'contract' // Hardhat test
  | 'live-suite' // access-control suite: written, owner-run, not yet run
  | 'live-check' // docs/pending-live-checks.md item
  | 'owner-task' // a [USER] task in tasks.md
  | 'manual'; // a recorded manual check in the manual list

export interface Evidence {
  readonly kind: EvidenceKind;
  /** Repository-relative path. */
  readonly file: string;
  /** Test title with its describe path, a table row id, or a task id. */
  readonly name: string;
  /** True when the evidence names the AC. False when it names only the requirement. */
  readonly acLevel: boolean;
}

/** The kind of evidence a hand-listed file is, from its path. */
export function manualKind(file: string): EvidenceKind {
  if (file.startsWith('e2e/')) return 'e2e';
  if (file.startsWith('contracts/test/')) return 'contract';
  if (file.startsWith('src/') || file.startsWith('scripts/')) return 'unit';
  return 'manual';
}

interface TestStart {
  readonly index: number;
  readonly indent: number;
  readonly title: string;
  readonly isSuite: boolean;
}

const TEST_RE =
  /^([ \t]*)(describe|it|test)(?:\.(?:each|skip|only|concurrent|todo|fails|sequential)(?:\([^)]*\))?)*\(\s*(['"`])((?:\\.|(?!\3).)*)\3/gm;

function testStarts(source: string): TestStart[] {
  const starts: TestStart[] = [];
  for (const m of source.matchAll(TEST_RE)) {
    starts.push({
      index: m.index,
      indent: (m[1] ?? '').length,
      title: m[4] ?? '',
      isSuite: m[2] === 'describe',
    });
  }
  return starts;
}

function nameOf(starts: readonly TestStart[], at: number): string {
  const test = starts[at];
  if (!test) return '(file)';
  const path = [test.title];
  let indent = test.indent;
  for (let i = at - 1; i >= 0 && indent > 0; i -= 1) {
    const candidate = starts[i];
    if (candidate?.isSuite === true && candidate.indent < indent) {
      path.unshift(candidate.title);
      indent = candidate.indent;
    }
  }
  return path.join(' > ');
}

/**
 * For each reference in a test file, finds the test it belongs to. A reference inside a comment
 * that ends right above a test or suite belongs to that test. Any other reference belongs to the
 * last test or suite that starts before it. Text before the first test is file level.
 */
export function referencesInTestFile(
  source: string,
  file: string,
  kind: EvidenceKind,
): { ref: Reference; evidence: Evidence }[] {
  const starts = testStarts(source);
  const refs = parseReferences(source);
  const out: { ref: Reference; evidence: Evidence }[] = [];
  for (const ref of refs) {
    let at = -1;
    for (let i = 0; i < starts.length; i += 1) {
      const start = starts[i];
      if (start && start.index <= ref.index) at = i;
      else break;
    }
    const next = starts[at + 1];
    if (next && isCommentAbove(source, ref.index, next.index)) at += 1;
    // A suite title or comment only: report the suite. A reference inside a body: the test.
    out.push({
      ref,
      evidence: {
        kind,
        file,
        name: at < 0 ? '(file header)' : nameOf(starts, at),
        acLevel: ref.acs.length > 0,
      },
    });
  }
  return out;
}

/** True when the text between `from` and `to` is only comment lines and blank lines. */
function isCommentAbove(source: string, from: number, to: number): boolean {
  const between = source.slice(from, to);
  const lines = between.split('\n').slice(1);
  const first = source.slice(source.lastIndexOf('\n', from) + 1, from).trim();
  const inComment = /^(\/\/|\/\*|\*)/.test(first) || first === '';
  if (!inComment) return false;
  return lines.every((l) => l.trim() === '' || /^(\/\/|\/\*|\*|\*\/)/.test(l.trim()));
}

/** Rows of a Markdown table that name a requirement: `| 7.1 | ... | R-14.4 AC1, AC4 |`. */
export function referencesInTable(
  markdown: string,
  file: string,
  kind: EvidenceKind,
  section: (line: string) => string | null,
): { ref: Reference; evidence: Evidence }[] {
  const out: { ref: Reference; evidence: Evidence }[] = [];
  let heading = '';
  for (const line of markdown.split('\n')) {
    const h = /^##\s+(\S+)/.exec(line);
    if (h?.[1] !== undefined) heading = h[1];
    const row = /^\|\s*([\w.]+)\s*\|/.exec(line);
    if (!row?.[1] || /^-+$/.test(row[1]) || row[1] === '#') continue;
    const name = section(line) ?? `${heading} item ${row[1]}`;
    const cells = line.split('|');
    const covers = cells[cells.length - 2] ?? '';
    for (const ref of parseReferences(covers)) {
      out.push({ ref, evidence: { kind, file, name, acLevel: ref.acs.length > 0 } });
    }
  }
  return out;
}

export interface TaskReq {
  readonly id: string;
  readonly title: string;
  readonly owner: boolean;
  readonly done: boolean;
  readonly refs: readonly Reference[];
}

/** Reads each `- [ ] P13.7 ...` line with its `Req:` line. */
export function parseTasks(markdown: string): TaskReq[] {
  const out: TaskReq[] = [];
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const head = /^- \[( |x)\]\s+(P\d+\.\d+)\s+(.*)$/.exec(line);
    if (head?.[2] === undefined) continue;
    let reqLine = '';
    for (let j = i + 1; j < lines.length && !(lines[j] ?? '').startsWith('- ['); j += 1) {
      const m = /Req:\s*(.*?)(?:\s+Done when:|$)/.exec(lines[j] ?? '');
      if (m?.[1] !== undefined) reqLine += ` ${m[1]}`;
    }
    out.push({
      id: head[2],
      title: head[3] ?? '',
      owner: (head[3] ?? '').includes('[USER]') || head[2] === 'P13.7',
      done: head[1] === 'x',
      refs: parseReferences(reqLine),
    });
  }
  return out;
}

export type Status = 'tested' | 'e2e-only' | 'recorded-check' | 'requirement-level' | 'gap';

export interface Row {
  readonly criterion: Criterion;
  /** Open tasks (not ticked) whose `Req:` line names this criterion. */
  readonly openTasks: readonly string[];
  readonly evidence: readonly Evidence[];
  /** Evidence that names the requirement but not this AC. */
  readonly related: readonly Evidence[];
  readonly status: Status;
}

const AUTOMATED: readonly EvidenceKind[] = ['unit', 'e2e', 'contract'];

/** Builds one row per criterion from the citations. */
export function buildRows(
  criteria: readonly Criterion[],
  citations: readonly { ref: Reference; evidence: Evidence }[],
  tasks: readonly TaskReq[] = [],
): Row[] {
  const byAc = new Map<string, Evidence[]>();
  const byReq = new Map<string, Evidence[]>();
  const push = (map: Map<string, Evidence[]>, key: string, e: Evidence): void => {
    const list = map.get(key) ?? [];
    if (!list.some((x) => x.file === e.file && x.name === e.name)) list.push(e);
    map.set(key, list);
  };
  for (const { ref, evidence } of citations) {
    push(byReq, ref.req, evidence);
    for (const ac of ref.acs) push(byAc, `${ref.req} ${ac}`, evidence);
  }
  return criteria.map((criterion) => {
    const key = `${criterion.req} ${criterion.ac}`;
    // A requirement without listed criteria is covered by any citation of the requirement.
    const noCriteria = criterion.ac === 'AC0';
    const evidence = (noCriteria ? byReq.get(criterion.req) : byAc.get(key)) ?? [];
    const related = (noCriteria ? [] : (byReq.get(criterion.req) ?? [])).filter(
      (e) => !evidence.some((x) => x.file === e.file && x.name === e.name),
    );
    const hasAutomated = evidence.some((e) => AUTOMATED.includes(e.kind));
    const unitOrContract = evidence.some((e) => e.kind === 'unit' || e.kind === 'contract');
    const hasRecorded = evidence.length > 0;
    const status: Status = hasAutomated
      ? unitOrContract
        ? 'tested'
        : 'e2e-only'
      : hasRecorded
        ? 'recorded-check'
        : related.length > 0
          ? 'requirement-level'
          : 'gap';
    const openTasks = tasks
      .filter(
        (t) =>
          !t.done &&
          t.refs.some(
            (r) => r.req === criterion.req && (r.acs.length === 0 || r.acs.includes(criterion.ac)),
          ),
      )
      .map((t) => t.id);
    return { criterion, evidence, related, status, openTasks };
  });
}
