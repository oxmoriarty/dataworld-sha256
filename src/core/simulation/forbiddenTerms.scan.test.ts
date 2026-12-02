import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { findForbiddenTerms, R14_FORBIDDEN_TERMS } from './forbiddenTerms';

/** A user-visible text fragment found in a source file. */
interface Fragment {
  readonly text: string;
  readonly line: number;
}

/**
 * Extracts string literals, template literal text and JSX text from a TypeScript source.
 * Skips text that is never shown: import/export specifiers, property keys, literal types,
 * and JSX attribute names (attribute string values are kept).
 */
export function extractFragments(fileName: string, source: string): Fragment[] {
  const kind = fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const out: Fragment[] = [];
  const add = (node: ts.Node, text: string): void => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    out.push({ text, line });
  };
  const visit = (node: ts.Node): void => {
    const parent = node.parent as ts.Node | undefined;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const skip =
        !!parent &&
        (ts.isImportDeclaration(parent) ||
          ts.isExportDeclaration(parent) ||
          ts.isExternalModuleReference(parent) ||
          ts.isLiteralTypeNode(parent) ||
          ts.isImportTypeNode(parent) ||
          (ts.isPropertyAssignment(parent) && parent.name === node) ||
          (ts.isPropertySignature(parent) && parent.name === node) ||
          (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) ||
          (ts.isCaseClause(parent) && parent.expression === node) ||
          (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword));
      if (!skip) add(node, node.text);
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      add(node, node.text);
    } else if (ts.isJsxText(node)) {
      if (node.text.trim() !== '') add(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

export interface Hit {
  readonly file: string;
  readonly line: number;
  readonly terms: readonly string[];
  readonly text: string;
}

/**
 * Narrow allowlist of individual fragments. Each entry names a file and a phrase that must appear
 * in the fragment. These are warnings about the user's own session data, not computed results.
 */
const FRAGMENT_ALLOWLIST: readonly { readonly file: string; readonly phrase: string }[] = [
  // Hit: "lost" in the import draft notice ("it is lost when you reload the page"). It warns
  // that unsaved draft data disappears. It is not a computed scenario result.
  { file: 'src/app/protected/import/ImportFlow.tsx', phrase: 'it is lost when you reload' },
];

export function scanSource(file: string, source: string): Hit[] {
  return extractFragments(file, source).flatMap((f) => {
    const normalized = f.text.replace(/\s+/g, ' ');
    if (FRAGMENT_ALLOWLIST.some((a) => a.file === file && normalized.includes(a.phrase))) return [];
    const terms = findForbiddenTerms(f.text, R14_FORBIDDEN_TERMS);
    return terms.length > 0 ? [{ file, line: f.line, terms, text: f.text }] : [];
  });
}

/** Files that may contain forbidden words as limitations text or as the word list itself. */
const ALLOWLIST: readonly string[] = [
  // The limitations constants module (R-6.7). Its text is also checked in limitations.test.ts.
  'src/core/simulation/limitations.ts',
];

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return listSources(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const srcRoot = join(process.cwd(), 'src');

function isShipped(rel: string): boolean {
  return (
    !/\.test\.tsx?$/.test(rel) &&
    !rel.endsWith('.d.ts') &&
    !rel.startsWith('src/testing/') &&
    rel !== 'src/core/simulation/forbiddenTerms.ts' &&
    !ALLOWLIST.includes(rel)
  );
}

describe('R-1.4 forbidden-term source scan', () => {
  it('finds no forbidden terms in UI strings or report templates outside the limitations module', () => {
    const hits: Hit[] = [];
    for (const abs of listSources(srcRoot)) {
      const rel = relative(process.cwd(), abs).split(sep).join('/');
      if (!isShipped(rel)) continue;
      hits.push(...scanSource(rel, readFileSync(abs, 'utf8')));
    }
    expect(hits).toEqual([]);
  });

  it('scans a non-trivial number of files', () => {
    const n = listSources(srcRoot).filter((a) =>
      isShipped(relative(process.cwd(), a).split(sep).join('/')),
    ).length;
    expect(n).toBeGreaterThan(20);
  });
});

describe('scanner effectiveness', () => {
  it('flags a forbidden term in JSX text', () => {
    const hits = scanSource('x.tsx', 'export const A = () => <p>Expected shortage soon</p>;');
    expect(hits.map((h) => h.terms)).toEqual([['shortage']]);
  });

  it('flags a forbidden term in string, template and attribute literals', () => {
    expect(scanSource('x.ts', "const a = 'Total cost';")).toHaveLength(1);
    expect(scanSource('x.ts', 'const a = `Revenue ${1} here`;')).toHaveLength(1);
    expect(scanSource('x.ts', 'const a = `Delays`;')).toHaveLength(1);
    expect(scanSource('x.tsx', 'const a = <i title="loss" />;')).toHaveLength(1);
  });

  it('ignores identifiers, comments, import paths, keys and literal types', () => {
    const src = [
      "import { x } from './cost';",
      '// shortage in a comment',
      'const delay = 1;',
      "const o = { loss: 1, 'revenue': 2 };",
      "type T = 'cost';",
    ].join('\n');
    expect(scanSource('x.ts', src)).toEqual([]);
  });

  it('allows the limitations module only through the allowlist', () => {
    const src = "export const L = 'No financial cost or delay is modelled.';";
    expect(scanSource('src/core/simulation/limitations.ts', src)).toHaveLength(1);
    expect(isShipped('src/core/simulation/limitations.ts')).toBe(false);
    expect(isShipped('src/core/simulation/other.ts')).toBe(true);
  });
});
