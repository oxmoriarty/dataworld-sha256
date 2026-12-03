/**
 * Runs the boundary rules against this repository (`npm run check:boundaries`).
 * Rule behaviour is proven against deliberate violations in `lib/boundaries.test.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, checkBoundaries, findEntries, formatViolation } from './lib/boundaries.ts';
import { ModuleGraph } from './lib/depgraph.ts';

const root = path.resolve(import.meta.dirname, '..');

// Each test builds a TypeScript program of the whole repository, which is slow under a loaded full run.
vi.setConfig({ testTimeout: 60_000 });

describe('repository architecture boundaries', () => {
  it('has no violations', () => {
    const violations = checkBoundaries(root);
    expect(violations.map(formatViolation)).toEqual([]);
  });

  it('actually inspects the production entry (guards against a vacuous pass)', () => {
    const { entries, problems } = findEntries(root, DEFAULT_CONFIG);
    expect(problems).toEqual([]);
    expect(entries.map((e) => path.relative(root, e))).toContain(path.join('src', 'main.tsx'));
  });

  it('knows where the verifier will live', () => {
    // Verify.tsx is the verifier route view today. If it is renamed, update DEFAULT_CONFIG.
    expect(fs.existsSync(path.join(root, 'src/app/protected/Verify.tsx'))).toBe(true);
  });

  it('the standalone verifier reaches chain code and nothing from the cloud adapter', () => {
    const graph = new ModuleGraph(root);
    const reach = graph.reachable([path.join(root, 'src/app/protected/Verify.tsx')], () => true);
    const files = [...reach.keys()].map((f) => graph.rel(f));
    // Not vacuous: the verifier really uses the public client, verifyEvent and the bundle parser.
    expect(files).toEqual(
      expect.arrayContaining([
        'src/adapters/chain/publicClient.ts',
        'src/adapters/chain/verifyEvent.ts',
        'src/app/protected/verify/VerifierPanel.tsx',
        'src/core/verifier/bundle.ts',
      ]),
    );
    expect(files.filter((f) => f.startsWith('src/adapters/cloud/'))).toEqual([]);
    expect(files.filter((f) => f.startsWith('src/adapters/local/'))).toEqual([]);
    expect(files.filter((f) => f.startsWith('src/services/auth/'))).toEqual([]);
    const packages = new Set<string>();
    for (const f of reach.keys()) {
      for (const ref of graph.info(f).refs) if (ref.external) packages.add(ref.external);
    }
    expect([...packages].filter((p) => p.startsWith('@supabase/'))).toEqual([]);
    // A viem WebSocket transport must never be imported by app code.
    expect(files.some((f) => /webSocket/i.test(f))).toBe(false);
  });

  it('viem stays out of the entry bundle: only lazy routes may import chain code', () => {
    const graph = new ModuleGraph(root);
    const { entries } = findEntries(root, DEFAULT_CONFIG);
    const reach = graph.reachable(entries, (ref) => ref.kind === 'static');
    const offenders: string[] = [];
    for (const f of reach.keys()) {
      for (const ref of graph.info(f).refs) {
        if (ref.external === 'viem') offenders.push(`${graph.rel(f)} imports ${ref.specifier}`);
      }
    }
    expect(offenders).toEqual([]);
    // Not vacuous: the wallet store is in the entry closure.
    expect([...reach.keys()].map((f) => graph.rel(f))).toContain('src/state/wallet.ts');
  });
});
