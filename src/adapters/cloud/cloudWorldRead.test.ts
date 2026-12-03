import { describe, expect, it } from 'vitest';
import { TEST_USER, createFakeCloud } from '../../testing/fakeCloud';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import { W1, W2, bigWorld, error, expectSameWorld, value } from '../../testing/cloudWorldFixtures';

// Reading cloud worlds against the in-repo fake (P16.8). The fake re-states the migrations; nothing
// here proves the live project behaves the same (docs/pending-live-checks.md).
const T0 = Date.UTC(2026, 0, 1);

function setup(options: Parameters<typeof createFakeSupabase>[0] = {}) {
  const backend = createFakeSupabase({ now: () => T0, ...options });
  const { repos } = createFakeCloud({ backend });
  return { backend, repos };
}

describe('reading a cloud world', () => {
  it('lists only complete worlds, in creation order', async () => {
    let clock = T0;
    const backend = createFakeSupabase({ now: () => clock });
    const { repos } = createFakeCloud({ backend });
    value(await repos.worlds.createWorld(bigWorld(3, 0, W2)));
    clock += 1000;
    await backend.client(TEST_USER).from('worlds').insert({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      name: 'half',
      source_label: 's',
      is_synthetic: false,
    });
    clock += 1000;
    value(await repos.worlds.createWorld(bigWorld(2, 0, W1)));
    expect(value(await repos.worlds.listWorlds()).map((w) => w.id)).toEqual([W2, W1]);
  });

  it('hides an uploading world from getWorld', async () => {
    const { backend, repos } = setup();
    await backend
      .client(TEST_USER)
      .from('worlds')
      .insert({ id: W1, name: 'half', source_label: 's', is_synthetic: false });
    expect(error(await repos.worlds.getWorld(W1)).kind).toBe('not_found');
  });

  it('loads a world equal to the uploaded one, paging 1,000 rows at a time in key order', async () => {
    for (const maxRows of [1000, 400]) {
      const { backend, repos } = setup({ maxRows, unorderedOrder: 'reverse' });
      const input = bigWorld(1500, 0);
      value(await repos.worlds.createWorld(input));
      backend.clearCalls();
      expectSameWorld(value(await repos.worlds.getWorld(W1)), input);
      const reads = backend.calls.filter((c) => c.table === 'entities' && c.operation === 'select');
      expect(reads.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('does not treat a renamed world as corrupt (metadata is not hashed)', async () => {
    const { repos } = setup();
    value(await repos.worlds.createWorld(bigWorld(4, 0)));
    value(await repos.worlds.updateWorldMetadata(W1, { name: 'Renamed' }, 1));
    expect(value(await repos.worlds.getWorld(W1)).name).toBe('Renamed');
  });
});

describe('dataset hash verification on load (R-14.4 AC4, R-8.5 AC2)', () => {
  it('returns an integrity error, never the world, when the stored hash is doctored', async () => {
    const { backend, repos } = setup();
    value(await repos.worlds.createWorld(bigWorld(10, 0)));
    backend.tamper(
      'worlds',
      () => true,
      () => ({ dataset_hash: `0x${'ab'.repeat(32)}` }),
    );
    const failed = await repos.worlds.getWorld(W1);
    expect(error(failed)).toMatchObject({ kind: 'integrity', resource: 'world', id: W1 });
    // The summary list loads no entities, so it cannot tell; opening the world is what fails.
    expect(value(await repos.worlds.listWorlds())).toHaveLength(1);
  });

  it('returns an integrity error when a stored entity or relationship was changed', async () => {
    const a = setup();
    value(await a.repos.worlds.createWorld(bigWorld(10, 0)));
    a.backend.tamper(
      'entities',
      (r) => r.key === 'e000004',
      () => ({ name: 'doctored' }),
    );
    expect(error(await a.repos.worlds.getWorld(W1)).kind).toBe('integrity');

    const b = setup();
    value(await b.repos.worlds.createWorld(bigWorld(10, 0)));
    b.backend.tamper(
      'relationships',
      (r) => r.key === 'r000002',
      () => ({ type_label: 'X' }),
    );
    expect(error(await b.repos.worlds.getWorld(W1)).kind).toBe('integrity');
  });

  it('returns an integrity error when a stored row is missing', async () => {
    const { backend, repos } = setup();
    value(await repos.worlds.createWorld(bigWorld(10, 0)));
    backend.remove('relationships', (r) => r.key === 'r000002');
    expect(error(await repos.worlds.getWorld(W1)).kind).toBe('integrity');
  });

  it('also guards the call that finishes an upload: a doctored world is not returned by createWorld', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(5, 0);
    value(await repos.worlds.createWorld(input));
    backend.tamper(
      'entities',
      (r) => r.key === 'e000001',
      () => ({ type: 'other' }),
    );
    expect(error(await repos.worlds.createWorld(input)).kind).toBe('integrity');
  });
});
