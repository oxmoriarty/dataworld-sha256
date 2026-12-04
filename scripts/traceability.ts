/**
 * Requirement traceability CLI (P13.5). Read-only analysis of the repository.
 *
 *   node --experimental-strip-types scripts/traceability.ts            prints the summary and gaps
 *   node --experimental-strip-types scripts/traceability.ts --write    writes docs/traceability.md
 *
 * It reads the requirements, the test files, the pending live checks and the task list. It never
 * runs a test, never touches the network, and is not imported by the app (the boundary check
 * rejects any path from `index.html` to `scripts/`).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  buildRows,
  manualKind,
  parseReferences,
  parseRequirements,
  parseTasks,
  referencesInTable,
  referencesInTestFile,
  type Evidence,
  type EvidenceKind,
  type Reference,
} from './lib/traceability.ts';
import { MANUAL_EVIDENCE } from './lib/traceability-manual.ts';
import { renderDocument } from './lib/traceability-render.ts';

const root = path.resolve(import.meta.dirname, '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-e2e', '.git', 'test-results']);

function walk(dir: string, accept: (file: string) => boolean, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out;
}

const rel = (file: string): string => path.relative(root, file).split(path.sep).join('/');

interface Citation {
  ref: Reference;
  evidence: Evidence;
}

const tasks = parseTasks(
  fs.readFileSync(path.join(root, '.kiro/specs/data-world/tasks.md'), 'utf8'),
);

function collect(): Citation[] {
  const citations: Citation[] = [];
  const addTestFiles = (dir: string, accept: (f: string) => boolean, kind: EvidenceKind): void => {
    const base = path.join(root, dir);
    if (!fs.existsSync(base)) return;
    for (const file of walk(base, accept)) {
      // The tool's own tests quote example references. They are not evidence.
      if (/scripts\/(lib\/)?traceability/.test(rel(file))) continue;
      citations.push(...referencesInTestFile(fs.readFileSync(file, 'utf8'), rel(file), kind));
    }
  };
  addTestFiles('src', (f) => /\.test\.tsx?$/.test(f), 'unit');
  addTestFiles('scripts', (f) => f.endsWith('.test.ts'), 'unit');
  addTestFiles('e2e', (f) => f.endsWith('.spec.ts'), 'e2e');
  addTestFiles('contracts/test', (f) => f.endsWith('.test.ts'), 'contract');
  // The access-control suite is written but has never run against a project.
  addTestFiles(
    'scripts/access-control',
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
    'live-suite',
  );

  const live = path.join(root, 'docs/pending-live-checks.md');
  citations.push(
    ...referencesInTable(
      fs.readFileSync(live, 'utf8'),
      'docs/pending-live-checks.md',
      'live-check',
      () => null,
    ),
  );

  for (const task of tasks) {
    if (!task.owner) continue;
    for (const ref of task.refs) {
      citations.push({
        ref,
        evidence: {
          kind: 'owner-task',
          file: '.kiro/specs/data-world/tasks.md',
          name: `${task.id}${task.done ? ' (done)' : ' (open)'}`,
          acLevel: ref.acs.length > 0,
        },
      });
    }
  }

  for (const entry of MANUAL_EVIDENCE) {
    const refs = parseReferences(entry.covers);
    if (refs.length === 0) throw new Error(`manual entry without a reference: ${entry.covers}`);
    for (const ref of refs) {
      citations.push({
        ref,
        evidence: {
          kind: manualKind(entry.file),
          file: entry.file,
          name: entry.name,
          acLevel: ref.acs.length > 0,
        },
      });
    }
  }
  return citations;
}

const requirements = parseRequirements(
  fs.readFileSync(path.join(root, '.kiro/specs/data-world/requirements.md'), 'utf8'),
);
const rows = buildRows(requirements, collect(), tasks);

if (process.argv.includes('--write')) {
  const target = path.join(root, 'docs/traceability.md');
  fs.writeFileSync(target, renderDocument(rows));
  console.log(`Wrote ${rel(target)} (${String(rows.length)} criteria).`);
} else {
  const count = (s: string): number => rows.filter((r) => r.status === s).length;
  console.log(`criteria: ${String(rows.length)}`);
  for (const s of ['tested', 'e2e-only', 'recorded-check', 'requirement-level', 'gap']) {
    console.log(`  ${s}: ${String(count(s))}`);
  }
  for (const r of rows) {
    if (r.status === 'requirement-level' || r.status === 'gap') {
      console.log(
        `${r.status}\t${r.criterion.req} ${r.criterion.ac}\t${r.criterion.text.slice(0, 90)}`,
      );
    }
  }
}

if (process.argv.includes('--review')) {
  const byReq = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.status !== 'requirement-level' && r.status !== 'gap') continue;
    byReq.set(r.criterion.req, [...(byReq.get(r.criterion.req) ?? []), r]);
  }
  for (const [req, list] of byReq) {
    console.log(`\n## ${req}`);
    for (const r of list)
      console.log(`  ${r.criterion.ac} [${r.status}] ${r.criterion.text.slice(0, 140)}`);
    const rel0 = list[0]?.related ?? [];
    for (const e of rel0.slice(0, 30))
      console.log(`    - (${e.kind}) ${e.file.replace(/^src\//, '')} :: ${e.name.slice(0, 90)}`);
    if (rel0.length > 30) console.log(`    ... +${String(rel0.length - 30)}`);
  }
}
