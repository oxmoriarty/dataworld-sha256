/**
 * Chunk separation check (P15.4, R-16.2 AC1). Works on the chunk graph recorded by the production
 * build (`vite.config.ts` writes it to `CHUNK_GRAPH_FILE`), so it sees real module membership
 * instead of guessing from file names.
 *
 * Rules:
 * 1. The static import closure of every entry chunk contains no module from `src/app/protected/`
 *    or `src/testing/`.
 * 2. Chunks that hold protected modules are reached only through `import()`: no chunk outside the
 *    protected set imports one statically.
 * 3. The AuthGate module lives in the entry closure, and every protected chunk is reachable by a
 *    dynamic import from it, so the gate is the only way in.
 */
import type { ChunkInfo } from './shell-manifest.ts';

export const CHUNK_GRAPH_FILE = 'node_modules/.cache/dataworld/chunk-graph.json';

export interface ChunkCheckConfig {
  protectedFragments: readonly string[];
  gateFragment: string;
}

export const DEFAULT_CHUNK_CONFIG: ChunkCheckConfig = {
  protectedFragments: ['/src/app/protected/'],
  gateFragment: '/src/app/AuthGate.tsx',
};

const FORBIDDEN_IN_PUBLIC = ['/src/testing/'];

const toPosix = (p: string): string => p.replaceAll('\\', '/');

function holds(chunk: ChunkInfo, fragments: readonly string[]): string | null {
  for (const id of chunk.moduleIds) {
    const posix = toPosix(id);
    if (fragments.some((f) => posix.includes(f))) return posix;
  }
  return null;
}

export interface ChunkCheckResult {
  problems: string[];
  entryClosure: string[];
  protectedChunks: string[];
}

export function checkChunks(
  chunks: readonly ChunkInfo[],
  config: ChunkCheckConfig = DEFAULT_CHUNK_CONFIG,
): ChunkCheckResult {
  const problems: string[] = [];
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const entries = chunks.filter((c) => c.isEntry);
  if (entries.length === 0)
    problems.push('No entry chunk found. The chunk graph is empty or stale.');

  const closure = new Map<string, string[]>();
  const visit = (chunk: ChunkInfo, chain: string[]): void => {
    if (closure.has(chunk.fileName)) return;
    closure.set(chunk.fileName, chain);
    for (const dep of chunk.imports) {
      const next = byName.get(dep);
      if (next) visit(next, [...chain, next.fileName]);
    }
  };
  for (const entry of entries) visit(entry, [entry.fileName]);

  const protectedChunks = chunks
    .filter((c) => holds(c, config.protectedFragments) !== null)
    .map((c) => c.fileName)
    .sort();
  if (protectedChunks.length === 0) {
    problems.push('No chunk holds a protected module. The check would pass vacuously.');
  }
  const protectedSet = new Set(protectedChunks);

  // 1. Nothing protected or test-only inside the entry closure.
  for (const [name, chain] of closure) {
    const chunk = byName.get(name);
    if (!chunk) continue;
    const hit = holds(chunk, [...config.protectedFragments, ...FORBIDDEN_IN_PUBLIC]);
    if (hit) {
      problems.push(
        `Entry closure chunk ${name} contains ${hit} (import chain: ${chain.join(' -> ')}).`,
      );
    }
  }

  // 2. Protected chunks are only imported statically by other protected chunks.
  for (const chunk of chunks) {
    if (protectedSet.has(chunk.fileName)) continue;
    for (const dep of chunk.imports) {
      if (protectedSet.has(dep)) {
        problems.push(`Chunk ${chunk.fileName} imports protected chunk ${dep} statically.`);
      }
    }
  }

  // 3. The gate is in the entry closure and is the way to every protected chunk.
  const gateChunk = [...closure.keys()].find((name) => {
    const chunk = byName.get(name);
    return chunk ? holds(chunk, [config.gateFragment]) !== null : false;
  });
  if (!gateChunk) {
    problems.push(`${config.gateFragment} is not in the entry closure.`);
  }
  const dynamicTargets = new Set<string>();
  for (const name of closure.keys()) {
    for (const dep of byName.get(name)?.dynamicImports ?? []) dynamicTargets.add(dep);
  }
  for (const name of protectedChunks) {
    if (closure.has(name)) continue; // already reported by rule 1
    if (!dynamicTargets.has(name)) {
      problems.push(`Protected chunk ${name} is not loaded by a dynamic import from the entry.`);
    }
  }

  return { problems, entryClosure: [...closure.keys()].sort(), protectedChunks };
}
