import { describe, expect, it } from 'vitest';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import type { Result } from '../../core/result';
import { makeWorld } from '../../testing/repository-contract';
import { resetLayout, restorePrevious, saveMoves } from './saveLayout';

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(r.error.kind);
  return r.value;
}

async function setup() {
  const repos = createInMemoryRepositories();
  value(await repos.worlds.createWorld(makeWorld()));
  return repos.layouts;
}

describe('layout saves', () => {
  it('rebases a stale client onto the cloud layout', async () => {
    const layouts = await setup();
    value(await layouts.applyLayout('world-1', { a: [1, 1] }, 0));
    value(await layouts.applyLayout('world-1', { b: [2, 2] }, 1)); // another device
    const out = await saveMoves(layouts, 'world-1', { c: [3, 3] }, 1);
    expect(out).toMatchObject({ kind: 'saved', attempts: 2 });
    expect(value(await layouts.getLayout('world-1')).positions).toEqual({
      a: [1, 1],
      b: [2, 2],
      c: [3, 3],
    });
  });

  it('stops on a validation error without retrying', async () => {
    const layouts = await setup();
    const out = await saveMoves(layouts, 'world-1', { nope: [1, 1] }, 0);
    expect(out).toMatchObject({ kind: 'failed', attempts: 1, error: { kind: 'validation' } });
  });

  it('resets with a rebase', async () => {
    const layouts = await setup();
    value(await layouts.applyLayout('world-1', { a: [1, 1] }, 0));
    value(await layouts.applyLayout('world-1', { b: [2, 2] }, 1));
    const out = await resetLayout(layouts, 'world-1', 1);
    expect(out).toMatchObject({ kind: 'saved', attempts: 2 });
    expect(value(await layouts.getLayout('world-1')).positions).toEqual({});
  });

  it('restores once and does not rebase when the layout moved', async () => {
    const layouts = await setup();
    value(await layouts.applyLayout('world-1', { a: [1, 1] }, 0));
    value(await layouts.applyLayout('world-1', { a: [2, 2] }, 1));
    expect(await restorePrevious(layouts, 'world-1', 1)).toEqual({
      kind: 'changed_elsewhere',
      attempts: 1,
    });
    const ok = await restorePrevious(layouts, 'world-1', 2);
    expect(ok).toMatchObject({ kind: 'saved' });
    expect(value(await layouts.getLayout('world-1')).positions).toEqual({ a: [1, 1] });
  });
});
