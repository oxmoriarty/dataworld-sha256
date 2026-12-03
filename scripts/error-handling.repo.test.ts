/**
 * Repository rules for error handling and logging (R-19.2 AC3, R-9.3 AC5, R-2.4 AC2).
 * Documented in `docs/error-handling.md`.
 *
 * 1. `console` (also `window.console` and `globalThis.console`) is used only by the redacting
 *    logger.
 * 2. No source file reads `.stack` or `componentStack`, so a stack cannot be rendered or logged.
 * 3. No JSX expression renders a caught value directly, or its `.message`/`.cause`, or
 *    `String(error)`. User-facing text comes from fixed messages on typed errors.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');

/** The only files that may call `console`. Add to this list only with a line in the docs. */
const CONSOLE_ALLOW_LIST = new Set(['src/adapters/log/logger.ts']);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'testing') continue; // test support, never in the app bundle
      sourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|bench)\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = sourceFiles(path.join(root, 'src'));
const rel = (f: string) => path.relative(root, f).split(path.sep).join('/');

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

function where(sf: ts.SourceFile, node: ts.Node): string {
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return `${rel(sf.fileName)}:${String(line + 1)}`;
}

const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self']);

const isGlobalObject = (e: ts.Expression): boolean =>
  ts.isIdentifier(e) && GLOBAL_OBJECTS.has(e.text);

const isConsoleRef = (n: ts.Node): boolean => {
  // `window.console`, `globalThis.console` and `globalThis['console']` are the global too.
  if (
    ts.isPropertyAccessExpression(n) &&
    n.name.text === 'console' &&
    isGlobalObject(n.expression)
  ) {
    return true;
  }
  if (
    ts.isElementAccessExpression(n) &&
    ts.isStringLiteralLike(n.argumentExpression) &&
    n.argumentExpression.text === 'console' &&
    isGlobalObject(n.expression)
  ) {
    return true;
  }
  return (
    ts.isIdentifier(n) &&
    n.text === 'console' &&
    // `foo.console` or `{ console: x }` are not the global.
    !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) &&
    !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)
  );
};

function jsxCaughtViolations(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  // Names bound by `catch (x)` or by `.catch((x) => ...)` in the file. Props and state called
  // `error` hold fixed, mapped text (see the docs) and are not in this set.
  const caught = new Set<string>();
  walk(sf, (n) => {
    if (
      ts.isCatchClause(n) &&
      n.variableDeclaration &&
      ts.isIdentifier(n.variableDeclaration.name)
    ) {
      caught.add(n.variableDeclaration.name.text);
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      /^(catch|then)$/.test(n.expression.name.text)
    ) {
      for (const arg of n.arguments) {
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) {
          const p = arg.parameters[0];
          if (p && ts.isIdentifier(p.name)) caught.add(p.name.text);
        }
      }
    }
  });
  const rootName = (e: ts.Expression): string | undefined => {
    let cur = e;
    while (ts.isPropertyAccessExpression(cur)) cur = cur.expression;
    return ts.isIdentifier(cur) ? cur.text : undefined;
  };
  const isCaught = (e: ts.Expression): boolean => {
    const name = rootName(e);
    return name !== undefined && caught.has(name);
  };
  walk(sf, (n) => {
    if (!ts.isJsxExpression(n) || !n.expression) return;
    const inner = n.expression;
    if (isCaught(inner)) found.push(where(sf, n)); // {e}, {e.message}, {e.cause}
    if (
      ts.isCallExpression(inner) &&
      ts.isIdentifier(inner.expression) &&
      inner.expression.text === 'String' &&
      inner.arguments.some(isCaught)
    ) {
      found.push(where(sf, n));
    }
    if (ts.isTemplateExpression(inner) && inner.templateSpans.some((t) => isCaught(t.expression))) {
      found.push(where(sf, n));
    }
  });
  return found;
}

describe('error handling rules', () => {
  it('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map(rel)).toContain('src/adapters/log/logger.ts');
    expect(files.map(rel)).not.toContain('src/App.test.tsx');
  });

  it('uses console only in the allow-listed logger', () => {
    const found: string[] = [];
    for (const file of files) {
      if (CONSOLE_ALLOW_LIST.has(rel(file))) continue;
      const sf = parse(file);
      walk(sf, (n) => {
        if (isConsoleRef(n)) found.push(where(sf, n));
      });
    }
    expect(found).toEqual([]);
  });

  it('the console rule flags window.console, globalThis.console and bare console (rule self-check)', () => {
    const refs = (code: string): number => {
      const sf = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true);
      let count = 0;
      walk(sf, (n) => {
        if (isConsoleRef(n)) count += 1;
      });
      return count;
    };
    expect(refs('window.console.log(1)')).toBe(1);
    expect(refs('globalThis.console.warn(1)')).toBe(1);
    expect(refs("globalThis['console'].error(1)")).toBe(1);
    expect(refs('console.log(1)')).toBe(1);
    expect(refs('const c = window.console')).toBe(1);
    expect(refs('foo.console.log(1)')).toBe(0);
    expect(refs('const o = { console: 1 }')).toBe(0);
  });

  it('the allow-listed logger really calls console (guards against a stale list)', () => {
    for (const allowed of CONSOLE_ALLOW_LIST) {
      const sf = parse(path.join(root, allowed));
      let used = false;
      walk(sf, (n) => {
        if (isConsoleRef(n)) used = true;
      });
      expect(used, allowed).toBe(true);
    }
  });

  it('never reads .stack or componentStack', () => {
    const found: string[] = [];
    for (const file of files) {
      const sf = parse(file);
      walk(sf, (n) => {
        if (ts.isPropertyAccessExpression(n) && /^(stack|componentStack)$/.test(n.name.text)) {
          found.push(where(sf, n));
        }
        if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression)) {
          if (/^(stack|componentStack)$/.test(n.argumentExpression.text)) found.push(where(sf, n));
        }
      });
    }
    expect(found).toEqual([]);
  });

  it('never renders a caught value, its message or its cause in JSX', () => {
    const found = files
      .filter((f) => f.endsWith('.tsx'))
      .flatMap((f) => jsxCaughtViolations(parse(f)));
    expect(found).toEqual([]);
  });

  it('the JSX rule flags rendered caught values (rule self-check)', () => {
    const snippet = (jsx: string) =>
      ts.createSourceFile(
        'x.tsx',
        `function C(){ try { f(); } catch (e) { return ${jsx}; } }`,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
    expect(jsxCaughtViolations(snippet('<p>{e.message}</p>'))).toHaveLength(1);
    expect(jsxCaughtViolations(snippet('<p>{String(e)}</p>'))).toHaveLength(1);
    expect(jsxCaughtViolations(snippet('<p>{`x ${e}`}</p>'))).toHaveLength(1);
    expect(jsxCaughtViolations(snippet('<p>{error}</p>'))).toHaveLength(0);
  });

  it('keeps catch variables out of state setters and result messages', () => {
    // A `catch (e)` block may log or classify `e`. It must not copy `e.message` anywhere.
    const found: string[] = [];
    for (const file of files) {
      const sf = parse(file);
      walk(sf, (n) => {
        if (!ts.isCatchClause(n) || !n.variableDeclaration) return;
        const name = n.variableDeclaration.name;
        if (!ts.isIdentifier(name)) return;
        walk(n.block, (m) => {
          if (
            ts.isPropertyAccessExpression(m) &&
            ts.isIdentifier(m.expression) &&
            m.expression.text === name.text &&
            /^(message|stack|cause)$/.test(m.name.text)
          ) {
            found.push(where(sf, m));
          }
        });
      });
    }
    expect(found).toEqual([]);
  });
});
