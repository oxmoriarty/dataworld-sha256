/**
 * Static module-dependency graph for the boundary checks (P1.3).
 *
 * Parses every source file with the TypeScript compiler API (no regex over source text) and
 * records every module reference: `import`, `import type`, `export ... from`, `export * from`,
 * `import()` and `require()` calls, `import x = require()`, and `import.meta.glob()` is not used
 * in this project. Specifiers are resolved with the project's own tsconfig (`paths`, `baseUrl`,
 * `moduleResolution: bundler`), so path aliases behave exactly as they do in the build.
 *
 * Known limits (documented in docs/security-checks.md): computed specifiers such as
 * `import(name)` cannot be resolved and are reported as unresolvable instead of being skipped.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export type EdgeKind = 'static' | 'dynamic';

export interface ModuleRef {
  /** Specifier as written in the source. */
  specifier: string;
  kind: EdgeKind;
  /** 1-based line of the reference. */
  line: number;
  /** Absolute path of the resolved local file, or null for packages, assets and failures. */
  resolved: string | null;
  /** Package name when the specifier is an external package or Node built-in. */
  external: string | null;
  /** True when a local-looking specifier could not be resolved (the check must fail loudly). */
  unresolved: boolean;
  /**
   * Names imported as values (type-only imports and `type` specifiers are left out). `'*'` stands
   * for every form that cannot be named: namespace, default, side-effect, re-export, dynamic.
   */
  valueNames: string[];
}

export interface GlobalUse {
  name: string;
  line: number;
}

export interface ModuleInfo {
  file: string;
  refs: ModuleRef[];
  globals: GlobalUse[];
}

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?)$/;

export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

/** Package name of a bare specifier: `@scope/pkg/sub` -> `@scope/pkg`, `node:fs` -> `node:fs`. */
export function packageName(specifier: string): string {
  if (specifier.startsWith('node:')) return specifier;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier);
}

export function loadCompilerOptions(root: string): ts.CompilerOptions {
  const configPath = path.join(root, 'tsconfig.json');
  if (!fs.existsSync(configPath)) {
    return { moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext };
  }
  const read = ts.readConfigFile(configPath, (f) => ts.sys.readFile(f));
  if (read.error) throw new Error(`Cannot read ${configPath}: ${flatten(read.error)}`);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root);
  return parsed.options;
}

function flatten(d: ts.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(d.messageText, '\n');
}

/** Lists source files below `dir` (absolute), skipping dependency and output directories. */
export function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (SOURCE_EXT.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out.sort();
}

/** Names that count as DOM or network globals. Used for `src/core/**` only. */
export const DOM_GLOBALS = new Set([
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'screen',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'IDBFactory',
  'IDBDatabase',
  'caches',
  'CacheStorage',
  'alert',
  'confirm',
  'prompt',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'matchMedia',
  'MutationObserver',
  'ResizeObserver',
  'IntersectionObserver',
  'customElements',
  'DOMParser',
  'XMLSerializer',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLAnchorElement',
  'HTMLCanvasElement',
  'SVGElement',
  'Document',
  'Window',
  'Event',
  'EventTarget',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'FileReader',
  'File',
  'Blob',
  'BroadcastChannel',
  'Worker',
  'SharedWorker',
  'ServiceWorker',
  'ServiceWorkerRegistration',
]);

export const NETWORK_GLOBALS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Request',
  'Response',
  'Headers',
  'WebTransport',
  'RTCPeerConnection',
]);

/** Node built-ins that perform network I/O. A core module must not import them. */
export const NETWORK_BUILTINS = new Set([
  'http',
  'https',
  'http2',
  'net',
  'tls',
  'dgram',
  'dns',
  'node:http',
  'node:https',
  'node:http2',
  'node:net',
  'node:tls',
  'node:dgram',
  'node:dns',
]);

const GLOBAL_OBJECTS = new Set(['globalThis', 'self', 'window', 'global']);

/** True when the identifier is the name being declared or a property name, not a value reference. */
function isNameOnly(node: ts.Identifier): boolean {
  const p = node.parent;
  return (
    (ts.isPropertyAccessExpression(p) && p.name === node) ||
    (ts.isQualifiedName(p) && p.right === node) ||
    (ts.isPropertyAssignment(p) && p.name === node) ||
    (ts.isPropertySignature(p) && p.name === node) ||
    (ts.isPropertyDeclaration(p) && p.name === node) ||
    (ts.isMethodDeclaration(p) && p.name === node) ||
    (ts.isMethodSignature(p) && p.name === node) ||
    (ts.isGetAccessor(p) && p.name === node) ||
    (ts.isSetAccessor(p) && p.name === node) ||
    (ts.isEnumMember(p) && p.name === node) ||
    (ts.isJsxAttribute(p) && p.name === node) ||
    (ts.isImportSpecifier(p) && p.propertyName === node) ||
    (ts.isExportSpecifier(p) && p.propertyName === node) ||
    (ts.isBindingElement(p) && p.propertyName === node) ||
    (ts.isLabeledStatement(p) && p.label === node)
  );
}

/**
 * True when the symbol behind an identifier is an ambient global: not declared in the project
 * and not imported from a package. Such a symbol comes from the TypeScript default libraries
 * (`lib.dom.d.ts`), from `@types/node`, or is unresolved altogether.
 */
function isAmbientGlobal(checker: ts.TypeChecker, program: ts.Program, id: ts.Identifier): boolean {
  const symbol = checker.getSymbolAtLocation(id);
  const decls = symbol?.declarations;
  if (!decls || decls.length === 0) return true;
  return decls.every((d) => {
    const f = d.getSourceFile();
    return (
      program.isSourceFileDefaultLibrary(f) ||
      /[\\/]node_modules[\\/](?:@types[\\/]node|typescript[\\/]lib|undici-types)[\\/]/.test(
        f.fileName,
      )
    );
  });
}

export function analyzeFile(
  sf: ts.SourceFile,
  options: ts.CompilerOptions,
  program: ts.Program,
): ModuleInfo {
  const file = path.normalize(sf.fileName);
  const checker = program.getTypeChecker();
  const refs: ModuleRef[] = [];
  const globals: GlobalUse[] = [];
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

  const addRef = (
    specifier: string,
    kind: EdgeKind,
    node: ts.Node,
    valueNames: string[] = ['*'],
  ): void => {
    refs.push({
      specifier,
      kind,
      line: lineOf(node),
      ...resolveSpecifier(specifier, file, options),
      valueNames,
    });
  };

  const importedValueNames = (node: ts.ImportDeclaration): string[] => {
    const clause = node.importClause;
    if (!clause) return ['*'];
    if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
    const names: string[] = [];
    if (clause.name) names.push('*');
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.push('*');
    else if (bindings) {
      for (const element of bindings.elements) {
        if (!element.isTypeOnly) names.push((element.propertyName ?? element.name).text);
      }
    }
    return names;
  };

  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      addRef(
        node.moduleSpecifier.text,
        'static',
        node,
        ts.isImportDeclaration(node) ? importedValueNames(node) : ['*'],
      );
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      addRef(node.moduleReference.expression.text, 'static', node);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      if (ts.isStringLiteral(node.argument.literal)) {
        addRef(node.argument.literal.text, 'static', node);
      }
    } else if (ts.isCallExpression(node)) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isImport || isRequire) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteralLike(arg)) {
          addRef(arg.text, isImport ? 'dynamic' : 'static', node);
        } else {
          refs.push({
            specifier: '<computed>',
            kind: isImport ? 'dynamic' : 'static',
            line: lineOf(node),
            resolved: null,
            external: null,
            unresolved: true,
            valueNames: ['*'],
          });
        }
      }
    }

    if (
      ts.isIdentifier(node) &&
      (DOM_GLOBALS.has(node.text) || NETWORK_GLOBALS.has(node.text)) &&
      !isNameOnly(node) &&
      isAmbientGlobal(checker, program, node)
    ) {
      globals.push({ name: node.text, line: lineOf(node) });
    }
    // globalThis.fetch, self.document, window['fetch'] and similar.
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const target = node.expression;
      if (
        ts.isIdentifier(target) &&
        GLOBAL_OBJECTS.has(target.text) &&
        isAmbientGlobal(checker, program, target)
      ) {
        const name = ts.isPropertyAccessExpression(node)
          ? node.name.text
          : ts.isStringLiteralLike(node.argumentExpression)
            ? node.argumentExpression.text
            : null;
        if (name && (DOM_GLOBALS.has(name) || NETWORK_GLOBALS.has(name))) {
          globals.push({ name: `${target.text}.${name}`, line: lineOf(node) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { file, refs, globals };
}

function resolveSpecifier(
  specifier: string,
  from: string,
  options: ts.CompilerOptions,
): Pick<ModuleRef, 'resolved' | 'external' | 'unresolved'> {
  const clean = specifier.replace(/[?#].*$/, '');
  const result = ts.resolveModuleName(clean, from, options, ts.sys).resolvedModule;
  if (result) {
    if (result.isExternalLibraryImport || result.resolvedFileName.includes('/node_modules/')) {
      return { resolved: null, external: packageName(clean), unresolved: false };
    }
    return { resolved: path.normalize(result.resolvedFileName), external: null, unresolved: false };
  }
  const isRelative = clean.startsWith('.') || clean.startsWith('/');
  if (isRelative) {
    // Non-TS assets (css, svg, csv ...) are leaves that exist on disk.
    const target = path.resolve(path.dirname(from), clean);
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      return { resolved: null, external: null, unresolved: false };
    }
    return { resolved: null, external: null, unresolved: true };
  }
  // A bare specifier ts cannot resolve: a package that is not installed, a Node built-in, or an
  // alias that does not exist. Aliases from tsconfig `paths` that fail to resolve are errors.
  if (matchesPathAlias(clean, options)) {
    return { resolved: null, external: null, unresolved: true };
  }
  return { resolved: null, external: packageName(clean), unresolved: false };
}

function matchesPathAlias(specifier: string, options: ts.CompilerOptions): boolean {
  const paths = options.paths;
  if (!paths) return false;
  return Object.keys(paths).some((pattern) => {
    const star = pattern.indexOf('*');
    if (star < 0) return pattern === specifier;
    return (
      specifier.startsWith(pattern.slice(0, star)) && specifier.endsWith(pattern.slice(star + 1))
    );
  });
}

export class ModuleGraph {
  readonly root: string;
  readonly options: ts.CompilerOptions;
  private readonly cache = new Map<string, ModuleInfo>();
  private readonly roots = new Set<string>();
  private program: ts.Program | null = null;

  constructor(root: string) {
    this.root = path.resolve(root);
    this.options = loadCompilerOptions(this.root);
    for (const f of listSourceFiles(path.join(this.root, 'src'))) this.roots.add(path.normalize(f));
  }

  private getProgram(file: string): ts.Program {
    if (!this.program?.getSourceFile(file)) {
      this.roots.add(file);
      this.program = ts.createProgram({
        rootNames: [...this.roots],
        options: { ...this.options, noEmit: true, types: this.options.types ?? [] },
      });
    }
    return this.program;
  }

  info(file: string): ModuleInfo {
    const key = path.normalize(file);
    let info = this.cache.get(key);
    if (!info) {
      const program = this.getProgram(key);
      const sf = program.getSourceFile(key);
      if (!sf) throw new Error(`Cannot read source file ${key}`);
      info = analyzeFile(sf, this.options, program);
      this.cache.set(key, info);
    }
    return info;
  }

  rel(file: string): string {
    return toPosix(path.relative(this.root, file));
  }

  /** Source files under a repo-relative directory. */
  filesUnder(relDir: string): string[] {
    return listSourceFiles(path.join(this.root, relDir));
  }

  /**
   * Breadth-first walk of everything reachable from `starts`. Returns, for every reachable file,
   * the shortest chain of files leading to it (the start file first). `follow` decides, per
   * reference, whether the edge is traversed.
   */
  reachable(
    starts: string[],
    follow: (ref: ModuleRef, from: string) => boolean,
  ): Map<string, string[]> {
    const chains = new Map<string, string[]>();
    const queue: string[] = [];
    for (const s of starts) {
      const f = path.normalize(s);
      if (!chains.has(f)) {
        chains.set(f, [f]);
        queue.push(f);
      }
    }
    for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
      const chain = chains.get(current) ?? [current];
      for (const ref of this.info(current).refs) {
        if (!ref.resolved || !follow(ref, current)) continue;
        if (!chains.has(ref.resolved)) {
          chains.set(ref.resolved, [...chain, ref.resolved]);
          queue.push(ref.resolved);
        }
      }
    }
    return chains;
  }
}
