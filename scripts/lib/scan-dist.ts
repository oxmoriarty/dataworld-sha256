/**
 * Production output scanner (P1.7, R-19.7 AC2 to AC4, R-13.5 AC2).
 *
 * Scans a built `dist/` directory for anything that must never be public: secrets (the P1.3
 * rules, reused from `secrets.ts`), private-key blocks, SMTP credentials, `VITE_` names outside
 * the allow-list, test-only code, Supabase or docs files, env files and source maps.
 * Findings never include matched text, only the file, rule id and a fixed description.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  envFileFinding,
  formatFinding,
  scanText,
  VITE_ALLOWED_NAMES,
  type Finding,
} from './secrets.ts';

export { formatFinding };
export type { Finding };

/** Lines longer than this are split into windows so minified bundles are still scanned. */
const WINDOW = 10_000;
const OVERLAP = 300;

const PROHIBITED_DIRS = new Map([
  ['supabase', 'Supabase project file (supabase/) in the public output'],
  ['docs', 'Documentation file (docs/) in the public output'],
  ['migrations', 'Database migration file in the public output'],
]);

function finding(file: string, rule: string, description: string, line = 0): Finding {
  return { file, line, rule, description };
}

/** Rules that depend only on the relative path. */
export function pathFindings(rel: string): Finding[] {
  const out: Finding[] = [];
  const segments = rel.split('/');
  const base = segments[segments.length - 1] ?? '';
  const env = envFileFinding(rel);
  if (env) out.push(env);
  else if (base.startsWith('.env')) {
    out.push(finding(rel, 'env-file', 'Environment file in the public output'));
  }
  if (/\.map$/i.test(base)) out.push(finding(rel, 'source-map', 'Source map in the public output'));
  for (const seg of segments.slice(0, -1)) {
    const d = PROHIBITED_DIRS.get(seg.toLowerCase());
    if (d) out.push(finding(rel, 'prohibited-path', d));
  }
  segments.forEach((seg, i) => {
    if (seg === 'src' && segments[i + 1] === 'testing') {
      out.push(finding(rel, 'testing-path', 'Test-only file (src/testing) in the public output'));
    }
  });
  if (/^supabase[-_.]/i.test(base) || /\.sql$/i.test(base)) {
    out.push(finding(rel, 'prohibited-path', 'Supabase or SQL file in the public output'));
  }
  return out;
}

/** Splits a long line at `;` or `,` where possible, into windows of at most WINDOW chars. */
function windows(line: string): string[] {
  const out: string[] = [];
  let buf = '';
  const flush = (): void => {
    if (buf) out.push(buf);
    buf = '';
  };
  for (const piece of line.split(/(?<=[;,])/)) {
    if (buf.length + piece.length > WINDOW) flush();
    if (piece.length > WINDOW) {
      for (let i = 0; i < piece.length; i += WINDOW - OVERLAP) {
        out.push(piece.slice(i, i + WINDOW));
      }
    } else buf += piece;
  }
  flush();
  return out;
}

/** Content rules, including the secret rules applied to minified single-line text. */
export function contentFindings(text: string, rel: string): Finding[] {
  const found = new Map<string, Finding>();
  const add = (f: Finding): void => {
    found.set(`${f.rule}:${String(f.line)}`, f);
  };
  text.split(/\r?\n/).forEach((line, i) => {
    const chunks = line.length > 20_000 ? windows(line) : [line];
    for (const chunk of chunks) {
      for (const f of scanText(chunk, rel)) add({ ...f, line: i + 1 });
    }
    if (/[#@]\s*sourceMappingURL\s*=/.test(line)) {
      add(finding(rel, 'source-map-comment', 'sourceMappingURL reference in the output', i + 1));
    }
    if (line.includes('src/testing/')) {
      add(finding(rel, 'testing-code', 'Reference to src/testing in the output', i + 1));
    }
    if (/__DW_E2E_|FakeAuthService|dataworld-graph-fixture/.test(line)) {
      add(
        finding(
          rel,
          'e2e-hook',
          'e2e session hook, auth test double or graph benchmark fixture in the output',
          i + 1,
        ),
      );
    }
    for (const m of line.matchAll(/VITE_[A-Z0-9_]+/g)) {
      if (!VITE_ALLOWED_NAMES.has(m[0])) {
        add(finding(rel, 'vite-name', 'VITE_ name that is not on the public allow-list', i + 1));
      }
    }
  });
  return [...found.values()];
}

function walk(root: string, dir: string, out: Finding[], files: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (e.isSymbolicLink()) {
      out.push(finding(rel, 'symlink', 'Symbolic link in the public output (not followed)'));
    } else if (e.isDirectory()) {
      walk(root, full, out, files);
    } else if (e.isFile()) files.push(rel);
  }
}

/**
 * Scans a dist directory. A missing, non-directory or empty directory is a finding, so a failed
 * build cannot pass. Every file is read as latin1 text, whatever its type, with no size cap.
 */
export function scanDist(dir: string): { findings: Finding[]; filesScanned: number } {
  const name = path.basename(path.resolve(dir));
  let stat: fs.Stats | null;
  try {
    stat = fs.lstatSync(dir);
  } catch {
    stat = null;
  }
  if (!stat?.isDirectory()) {
    return {
      findings: [finding(name, 'dist-missing', 'Output directory is missing or not a directory')],
      filesScanned: 0,
    };
  }
  const findings: Finding[] = [];
  const files: string[] = [];
  walk(dir, dir, findings, files);
  if (files.length === 0) {
    findings.push(finding(name, 'dist-empty', 'Output directory contains no files'));
  }
  for (const rel of files.sort()) {
    findings.push(...pathFindings(rel));
    findings.push(...contentFindings(fs.readFileSync(path.join(dir, rel), 'latin1'), rel));
  }
  return { findings, filesScanned: files.length };
}
