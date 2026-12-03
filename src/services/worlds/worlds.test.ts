import { describe, expect, it } from 'vitest';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { computeDatasetHash } from '../../core/events';
import { viemKeccak256 } from '../../adapters/chain/keccak';
import type { NewWorld } from '../../core/model/types';
import { bigWorld, W1, W2, error, value } from '../../testing/cloudWorldFixtures';
import { createFakeCloud } from '../../testing/fakeCloud';
import { SAMPLE_SOURCE_LABEL } from '../importer/loadSample';
import { SAMPLE_COPY_SOURCE_LABEL, saveSampleCopy } from './saveSampleCopy';
import { createSessionOverlayRepositories, isSessionOnlyWorld } from './sessionOverlay';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const sample = (id = S1): NewWorld => ({
  ...bigWorld(4, 1, id),
  name: 'Synthetic demo data: smartphone supply chain',
  description: 'Synthetic demo data.',
  sourceLabel: SAMPLE_SOURCE_LABEL,
  isSynthetic: true,
});

function setup() {
  const session = createInMemoryRepositories();
  const { repos: cloud, backend } = createFakeCloud();
  const overlay = createSessionOverlayRepositories(session, cloud);
  return { session, cloud, backend, overlay };
}

describe('session overlay', () => {
  it('keeps only the sample in the session set and writes everything else to the cloud', async () => {
    const { overlay, session, cloud, backend } = setup();
    value(await overlay.worlds.createWorld(sample()));
    value(await overlay.worlds.createWorld(bigWorld(3, 0, W1)));
    expect(value(await session.worlds.listWorlds()).map((w) => w.id)).toEqual([S1]);
    expect(value(await cloud.worlds.listWorlds()).map((w) => w.id)).toEqual([W1]);
    expect(backend.rows('worlds').map((r) => r.id)).toEqual([W1]);
    // reads and the union list go to the right place
    expect(value(await overlay.worlds.getWorld(S1)).id).toBe(S1);
    expect(value(await overlay.worlds.getWorld(W1)).id).toBe(W1);
    expect(value(await overlay.worlds.listWorlds()).map((w) => w.id)).toEqual([S1, W1]);
  });

  it('does not treat a synthetic world with another label, or the sample label on real data, as the sample', () => {
    expect(isSessionOnlyWorld({ isSynthetic: true, sourceLabel: SAMPLE_SOURCE_LABEL })).toBe(true);
    expect(isSessionOnlyWorld({ isSynthetic: true, sourceLabel: SAMPLE_COPY_SOURCE_LABEL })).toBe(
      false,
    );
    expect(isSessionOnlyWorld({ isSynthetic: false, sourceLabel: SAMPLE_SOURCE_LABEL })).toBe(
      false,
    );
  });

  it('renames and deletes where the world lives, and makes no cloud call for the sample', async () => {
    const { overlay, backend } = setup();
    const s = value(await overlay.worlds.createWorld(sample()));
    backend.clearCalls();
    const renamed = value(
      await overlay.worlds.updateWorldMetadata(S1, { name: 'Renamed' }, s.revision),
    );
    expect(renamed.name).toBe('Renamed');
    value(await overlay.worlds.deleteWorld(S1));
    expect(backend.calls).toEqual([]);
    expect(error(await overlay.worlds.getWorld(S1)).kind).toBe('not_found');

    const c = value(await overlay.worlds.createWorld(bigWorld(3, 0, W1)));
    const r = value(
      await overlay.worlds.updateWorldMetadata(W1, { name: 'Cloud name' }, c.revision),
    );
    expect(r.revision).toBe(2);
    expect(backend.rows('worlds')[0]?.name).toBe('Cloud name');
    value(await overlay.worlds.deleteWorld(W1));
    expect(backend.rows('worlds')).toHaveLength(0);
  });

  it('routes a layout by where its world lives', async () => {
    const { overlay, session, backend } = setup();
    value(await overlay.worlds.createWorld(sample()));
    value(await overlay.worlds.createWorld(bigWorld(3, 0, W1)));
    backend.clearCalls();
    const moves = { e000000: [1, 2] as const };
    value(await overlay.layouts.applyLayout(S1, moves, 0));
    expect(backend.calls).toEqual([]);
    expect(value(await session.layouts.getLayout(S1)).positions).toEqual(moves);
    value(await overlay.layouts.applyLayout(W1, moves, 0));
    expect(backend.rows('world_layouts')).toHaveLength(1);
  });

  it('returns the cloud error from the union list and leaves nothing half done', async () => {
    const { overlay, backend } = setup();
    value(await overlay.worlds.createWorld(sample()));
    backend.failNext({
      table: 'worlds',
      operation: 'select',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    expect((await overlay.worlds.listWorlds()).ok).toBe(false);
    expect(value(await overlay.worlds.getWorld(S1)).id).toBe(S1);
  });
});

describe('save a copy of the sample to my account', () => {
  it('writes a new synthetic world with the same data and hash, and leaves the sample alone', async () => {
    const { overlay, cloud, backend } = setup();
    const original = value(await overlay.worlds.createWorld(sample()));
    const copy = value(await saveSampleCopy({ source: overlay.worlds, cloud: cloud.worlds }, S1));
    expect(copy.id).not.toBe(S1);
    expect(copy).toMatchObject({
      name: original.name,
      description: original.description,
      isSynthetic: true,
      sourceLabel: SAMPLE_COPY_SOURCE_LABEL,
      revision: 1,
    });
    expect(copy.entities).toEqual(original.entities);
    expect(copy.relationships).toEqual(original.relationships);
    expect(copy.datasetHash).toBe(value(computeDatasetHash(original, viemKeccak256)));
    expect(backend.rows('worlds')).toHaveLength(1);
    expect(backend.rows('worlds')[0]).toMatchObject({
      is_synthetic: true,
      import_status: 'complete',
    });
    expect(value(await overlay.worlds.getWorld(S1)).id).toBe(S1);
  });

  it('refuses a world that is not the sample, and writes nothing', async () => {
    const { overlay, cloud, backend } = setup();
    value(await overlay.worlds.createWorld(bigWorld(3, 0, W1)));
    const r = await saveSampleCopy({ source: overlay.worlds, cloud: cloud.worlds }, W1);
    expect(error(r).kind).toBe('validation');
    expect(backend.rows('worlds')).toHaveLength(1);
    expect(
      error(await saveSampleCopy({ source: overlay.worlds, cloud: cloud.worlds }, W2)).kind,
    ).toBe('not_found');
  });

  it('reports a cloud failure and keeps the sample', async () => {
    const { overlay, cloud, backend } = setup();
    value(await overlay.worlds.createWorld(sample()));
    backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    expect((await saveSampleCopy({ source: overlay.worlds, cloud: cloud.worlds }, S1)).ok).toBe(
      false,
    );
    expect(value(await overlay.worlds.getWorld(S1)).id).toBe(S1);
    expect(backend.rows('worlds')).toHaveLength(0);
  });

  it('can be repeated: each call makes a new world', async () => {
    const { overlay, cloud, backend } = setup();
    value(await overlay.worlds.createWorld(sample()));
    value(await saveSampleCopy({ source: overlay.worlds, cloud: cloud.worlds }, S1));
    value(await saveSampleCopy({ source: overlay.worlds, cloud: cloud.worlds }, S1));
    expect(backend.rows('worlds')).toHaveLength(2);
  });
});
