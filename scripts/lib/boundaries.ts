/**
 * Architecture boundary rules (design.md section 2.2, R-3.1 AC1, R-13.5 AC4, R-10.1).
 *
 * Every rule works on the real module graph built by `depgraph.ts`, so relative imports, path
 * aliases, re-exports, dynamic imports and transitive dependencies are all followed. Each
 * violation names the rule, the offending file and line, the dependency, and the import chain.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DOM_GLOBALS,
  ModuleGraph,
  NETWORK_BUILTINS,
  NETWORK_GLOBALS,
  toPosix,
  type ModuleRef,
} from './depgraph.ts';

export type RuleId =
  | 'core-forbidden-import'
  | 'core-dom-global'
  | 'core-network-global'
  | 'public-imports-protected'
  | 'verifier-imports-cloud'
  | 'wallet-auth-independence'
  | 'testing-reachable-from-entry'
  | 'indexeddb-direct-use'
  | 'unresolved-import';

export interface BoundaryViolation {
  rule: RuleId;
  /** Repo-relative path of the file that contains the offending reference. */
  file: string;
  line: number;
  /** What was referenced (package, file or global name). */
  dependency: string;
  /** Repo-relative import chain from the rule's starting file to `file`. */
  chain: string[];
  message: string;
}

export interface BoundaryConfig {
  coreDir: string;
  forbiddenCorePackages: string[];
  forbiddenCorePackagePrefixes: string[];
  publicDir: string;
  protectedDir: string;
  /** Files or directories (repo-relative prefixes) that make up the standalone verifier. */
  verifierPaths: string[];
  cloudDir: string;
  /** Wallet modules (repo-relative file or directory prefixes). R-9.5 AC4, design 10.3. */
  walletPaths: string[];
  /** Authentication modules. Neither side may import the other directly. */
  authPaths: string[];
  forbiddenVerifierPackagePrefixes: string[];
  testingDir: string;
  /** The single module allowed to use IndexedDB or the `idb` package (P15.4). */
  indexedDbModule: string;
  /** The only directory allowed to import the `idb` package. It gets its handle from the guarded module. */
  idbDir: string;
  srcDir: string;
  /** HTML entry file; its module scripts are the production entry points. */
  htmlEntry: string;
  /** Extra entry files in addition to the HTML scripts. */
  extraEntries: string[];
}

export const DEFAULT_CONFIG: BoundaryConfig = {
  coreDir: 'src/core',
  forbiddenCorePackages: ['react', 'react-dom', '@xyflow/react', 'viem', 'idb', 'papaparse'],
  forbiddenCorePackagePrefixes: ['@supabase/'],
  publicDir: 'src/app/public',
  protectedDir: 'src/app/protected',
  verifierPaths: [
    'src/app/protected/Verify.tsx',
    'src/app/protected/verify/',
    'src/services/verifier/',
    'src/core/verifier/',
  ],
  cloudDir: 'src/adapters/cloud',
  walletPaths: [
    'src/adapters/chain/wallet',
    'src/adapters/chain/eip1193.ts',
    'src/state/wallet.ts',
    'src/testing/wallet/',
  ],
  authPaths: ['src/services/auth/', 'src/app/auth/', 'src/adapters/cloud/auth/'],
  forbiddenVerifierPackagePrefixes: ['@supabase/'],
  testingDir: 'src/testing',
  indexedDbModule: 'src/adapters/storage/guardedIndexedDb.ts',
  idbDir: 'src/adapters/local',
  srcDir: 'src',
  htmlEntry: 'index.html',
  extraEntries: [],
};

function isForbiddenCorePackage(pkg: string, cfg: BoundaryConfig): boolean {
  return (
    cfg.forbiddenCorePackages.includes(pkg) ||
    cfg.forbiddenCorePackagePrefixes.some((p) => pkg.startsWith(p)) ||
    NETWORK_BUILTINS.has(pkg)
  );
}

function under(rel: string, prefix: string): boolean {
  return prefix.endsWith('/')
    ? rel.startsWith(prefix)
    : rel === prefix || rel.startsWith(prefix + '/');
}

/** Production entry points: module scripts in the HTML entry plus configured extras. */
export function findEntries(
  root: string,
  cfg: BoundaryConfig,
): { entries: string[]; problems: string[] } {
  const problems: string[] = [];
  const entries: string[] = [];
  const htmlPath = path.join(root, cfg.htmlEntry);
  if (fs.existsSync(htmlPath)) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const src = (m[1] ?? '').replace(/[?#].*$/, '');
      if (/^(?:[a-z]+:)?\/\//i.test(src)) continue;
      const file = path.join(
        root,
        src.startsWith('/') ? src.slice(1) : path.join(path.dirname(cfg.htmlEntry), src),
      );
      if (fs.existsSync(file)) entries.push(path.normalize(file));
      else problems.push(`${cfg.htmlEntry} references missing script ${src}`);
    }
  } else {
    problems.push(`Entry file ${cfg.htmlEntry} not found`);
  }
  for (const extra of cfg.extraEntries) entries.push(path.join(root, extra));
  if (entries.length === 0) problems.push(`No production entry point found in ${cfg.htmlEntry}`);
  return { entries, problems };
}

export function checkBoundaries(
  root: string,
  config: Partial<BoundaryConfig> = {},
): BoundaryViolation[] {
  const cfg: BoundaryConfig = { ...DEFAULT_CONFIG, ...config };
  const graph = new ModuleGraph(root);
  const out: BoundaryViolation[] = [];
  const seen = new Set<string>();
  const rel = (f: string): string => graph.rel(f);

  const add = (v: BoundaryViolation): void => {
    const key = `${v.rule}|${v.file}|${String(v.line)}|${v.dependency}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(v);
  };
  const chainText = (chain: string[]): string => chain.map(rel).join(' -> ');

  const reportUnresolved = (file: string, chain: string[], ref: ModuleRef): void => {
    add({
      rule: 'unresolved-import',
      file: rel(file),
      line: ref.line,
      dependency: ref.specifier,
      chain: chain.map(rel),
      message:
        `Cannot resolve "${ref.specifier}" in ${rel(file)}:${String(ref.line)}. ` +
        `The dependency cannot be checked, so the boundary check fails instead of passing silently.`,
    });
  };

  const allFollow = (): boolean => true;

  // 1 + 2. Core purity: packages and globals, directly and through anything core reaches.
  const coreFiles = graph.filesUnder(cfg.coreDir);
  const coreReach = graph.reachable(coreFiles, allFollow);
  for (const [file, chain] of coreReach) {
    const info = graph.info(file);
    const inCore = under(rel(file), cfg.coreDir + '/');
    const via = inCore && chain.length === 1 ? '' : ` (reached from core via ${chainText(chain)})`;
    if (inCore && /\.[jt]sx$/.test(file)) {
      add({
        rule: 'core-forbidden-import',
        file: rel(file),
        line: 1,
        dependency: 'react (JSX)',
        chain: chain.map(rel),
        message: `${rel(file)} is a JSX file inside ${cfg.coreDir}. JSX requires react, which core must not depend on.`,
      });
    }
    for (const ref of info.refs) {
      if (ref.unresolved) reportUnresolved(file, chain, ref);
      if (ref.external && isForbiddenCorePackage(ref.external, cfg)) {
        const network = NETWORK_BUILTINS.has(ref.external);
        add({
          rule: network ? 'core-network-global' : 'core-forbidden-import',
          file: rel(file),
          line: ref.line,
          dependency: ref.external,
          chain: chain.map(rel),
          message:
            `${rel(file)}:${String(ref.line)} imports "${ref.specifier}"${via}. ` +
            `Boundary violated: ${cfg.coreDir} must not depend on ${ref.external}.`,
        });
      }
    }
    for (const g of info.globals) {
      const network = NETWORK_GLOBALS.has(g.name.split('.').pop() ?? g.name);
      const known = DOM_GLOBALS.has(g.name) || network;
      add({
        rule: network ? 'core-network-global' : 'core-dom-global',
        file: rel(file),
        line: g.line,
        dependency: g.name,
        chain: chain.map(rel),
        message:
          `${rel(file)}:${String(g.line)} uses ${known ? 'global' : 'global object member'} "${g.name}"${via}. ` +
          `Boundary violated: ${cfg.coreDir} must not use ${network ? 'network' : 'DOM'} globals.`,
      });
    }
  }

  // 3. app/public must not reach app/protected. Dynamic imports are forbidden outright inside
  // public files. Beyond public, only static edges count, because shared modules (such as the
  // route table) legitimately lazy-load protected views.
  const publicFiles = graph.filesUnder(cfg.publicDir);
  const inPublic = (f: string): boolean => under(rel(f), cfg.publicDir + '/');
  const publicReach = graph.reachable(
    publicFiles,
    (ref, from) => inPublic(from) || ref.kind === 'static',
  );
  for (const [file, chain] of publicReach) {
    for (const ref of graph.info(file).refs) {
      if (ref.unresolved) reportUnresolved(file, chain, ref);
      if (!ref.resolved || !under(rel(ref.resolved), cfg.protectedDir + '/')) continue;
      if (!inPublic(file) && ref.kind !== 'static') continue;
      const target = rel(ref.resolved);
      add({
        rule: 'public-imports-protected',
        file: rel(file),
        line: ref.line,
        dependency: target,
        chain: [...chain.map(rel), target],
        message:
          `${rel(file)}:${String(ref.line)} imports ${target}. ` +
          `Boundary violated: ${cfg.publicDir} must not import ${cfg.protectedDir}. ` +
          `Import chain: ${chainText([...chain, ref.resolved])}.`,
      });
    }
  }

  // 4. The standalone verifier must not reach cloud repositories.
  const verifierFiles = [
    ...new Set(
      cfg.verifierPaths.flatMap((p) => {
        const abs = path.join(root, p);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return [abs];
        return graph.filesUnder(p.replace(/\/$/, ''));
      }),
    ),
  ];
  const verifierReach = graph.reachable(verifierFiles, allFollow);
  for (const [file, chain] of verifierReach) {
    const r = rel(file);
    const first = chain[0] ?? file;
    if (under(r, cfg.cloudDir + '/')) {
      const prev = chain[chain.length - 2] ?? first;
      const ref = graph.info(prev).refs.find((x) => x.resolved === file);
      add({
        rule: 'verifier-imports-cloud',
        file: rel(prev),
        line: ref?.line ?? 1,
        dependency: r,
        chain: chain.map(rel),
        message:
          `${rel(prev)}:${String(ref?.line ?? 1)} imports ${r}. ` +
          `Boundary violated: the standalone verifier must not import cloud repositories. ` +
          `Import chain: ${chainText(chain)}.`,
      });
    }
    for (const ref of graph.info(file).refs) {
      if (ref.unresolved) reportUnresolved(file, chain, ref);
      if (
        ref.external &&
        cfg.forbiddenVerifierPackagePrefixes.some((p) => ref.external?.startsWith(p))
      ) {
        add({
          rule: 'verifier-imports-cloud',
          file: rel(file),
          line: ref.line,
          dependency: ref.external,
          chain: chain.map(rel),
          message:
            `${rel(file)}:${String(ref.line)} imports "${ref.specifier}". ` +
            `Boundary violated: the standalone verifier must not use the Supabase client. ` +
            `Import chain: ${chainText(chain)}.`,
        });
      }
    }
  }

  // 5. Test doubles must not be reachable from the production entry point.
  const { entries, problems } = findEntries(root, cfg);
  for (const problem of problems) {
    add({
      rule: 'testing-reachable-from-entry',
      file: cfg.htmlEntry,
      line: 1,
      dependency: 'entry',
      chain: [],
      message: `${problem}. The production entry cannot be determined, so the reachability check fails.`,
    });
  }
  const entryReach = graph.reachable(entries, allFollow);
  for (const [file, chain] of entryReach) {
    const r = rel(file);
    const isTesting = under(r, cfg.testingDir + '/') || /\.(?:test|spec)\.[jt]sx?$/.test(r);
    if (isTesting && chain.length > 1) {
      const prev = chain[chain.length - 2] ?? file;
      const ref = graph.info(prev).refs.find((x) => x.resolved === file);
      add({
        rule: 'testing-reachable-from-entry',
        file: rel(prev),
        line: ref?.line ?? 1,
        dependency: r,
        chain: chain.map(rel),
        message:
          `${r} is reachable from the production entry point. ` +
          `Boundary violated: ${cfg.testingDir} and test files must never ship. ` +
          `Import chain: ${chainText(chain)}.`,
      });
    }
    for (const ref of graph.info(file).refs) if (ref.unresolved) reportUnresolved(file, chain, ref);
  }

  // 6. Raw IndexedDB is reachable only through the guarded opener, which refuses without a session.
  //    The idb package is also allowed under cfg.idbDir, which receives its handle from that opener.
  for (const file of graph.filesUnder(cfg.srcDir)) {
    // Files that core reaches are already covered by the purity rules above.
    if (rel(file) === cfg.indexedDbModule || coreReach.has(file)) continue;
    const info = graph.info(file);
    for (const g of info.globals) {
      if (g.name !== 'indexedDB' && !g.name.endsWith('.indexedDB')) continue;
      add({
        rule: 'indexeddb-direct-use',
        file: rel(file),
        line: g.line,
        dependency: g.name,
        chain: [rel(file)],
        message:
          `${rel(file)}:${String(g.line)} uses "${g.name}". ` +
          `Boundary violated: IndexedDB is only available through ${cfg.indexedDbModule}.`,
      });
    }
    for (const ref of info.refs) {
      if (ref.external !== 'idb') continue;
      // Under idbDir only `wrap` (and type-only imports) is allowed: `openDB`, `deleteDB` and
      // `unwrap` would open or delete databases without the session gate of the guarded module.
      const inIdbDir = under(rel(file), cfg.idbDir + '/');
      const forbidden = inIdbDir ? ref.valueNames.filter((n) => n !== 'wrap') : ['*'];
      if (forbidden.length === 0) continue;
      add({
        rule: 'indexeddb-direct-use',
        file: rel(file),
        line: ref.line,
        dependency: 'idb',
        chain: [rel(file)],
        message:
          `${rel(file)}:${String(ref.line)} imports "${ref.specifier}"` +
          (inIdbDir ? ` (${forbidden.join(', ')}). ` : '. ') +
          `Boundary violated: the idb package is only available under ${cfg.idbDir}/ ` +
          `and there only as \`wrap\` or type imports. Raw IndexedDB is only available through ${cfg.indexedDbModule}.`,
      });
    }
  }

  // 7. The wallet and authentication modules are independent: no direct import in either
  //    direction. The wallet holds no account identity and auth holds no wallet state. (Barrel
  //    files such as src/state/index.ts are not wallet files, so the lifecycle may still reach
  //    the wallet store through them.)
  const isWallet = (f: string): boolean => cfg.walletPaths.some((p) => rel(f).startsWith(p));
  const isAuth = (f: string): boolean => cfg.authPaths.some((p) => under(rel(f), p));
  for (const file of graph.filesUnder(cfg.srcDir)) {
    const fromWallet = isWallet(file);
    const fromAuth = isAuth(file);
    if (!fromWallet && !fromAuth) continue;
    for (const ref of graph.info(file).refs) {
      if (!ref.resolved) continue;
      const bad = (fromWallet && isAuth(ref.resolved)) || (fromAuth && isWallet(ref.resolved));
      if (!bad) continue;
      add({
        rule: 'wallet-auth-independence',
        file: rel(file),
        line: ref.line,
        dependency: rel(ref.resolved),
        chain: [rel(file), rel(ref.resolved)],
        message:
          `${rel(file)}:${String(ref.line)} imports ${rel(ref.resolved)}. ` +
          `Boundary violated: wallet modules and authentication modules must not import each other (R-9.5).`,
      });
    }
  }

  return out.sort(
    (a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || a.line - b.line,
  );
}

export function formatViolation(v: BoundaryViolation): string {
  return `${toPosix(v.file)}:${String(v.line)}  [${v.rule}]  ${v.message}`;
}
