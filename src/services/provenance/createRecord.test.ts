import { describe, expect, it } from 'vitest';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { computeDatasetHash, deriveStatus, parseJsonSafely } from '../../core/events';
import type { World } from '../../core/model/types';
import { referenceKeccak256, referenceKeccak256OfText } from '../../testing/referenceKeccak';
import { makeWorld } from '../../testing/repository-contract';
import { createProvenanceRecord, type CreateRecordDeps } from './createRecord';

const deps = (overrides: Partial<CreateRecordDeps> = {}): CreateRecordDeps => {
  let n = 0;
  return {
    keccak256: referenceKeccak256,
    randomBytes: (len) => new Uint8Array(len).fill(7),
    now: () => 1_700_000_000,
    newId: () => `event-${String((n += 1))}`,
    ...overrides,
  };
};

async function setup() {
  const repos = createInMemoryRepositories();
  const created = await repos.worlds.createWorld(makeWorld());
  if (!created.ok) throw new Error('world');
  const world: World = created.value;
  return { repos, world };
}

describe('createProvenanceRecord', () => {
  it('saves a dataset snapshot that is local, hashes to its canonical JSON and has no wallet input', async () => {
    const { repos, world } = await setup();
    const r = await createProvenanceRecord(
      repos.provenance,
      world,
      { type: 'dataset_snapshot' },
      deps(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({
      type: 'dataset_snapshot',
      worldId: world.id,
      schemaVersion: 1,
    });
    expect(r.value.transactions).toEqual([]);
    expect(deriveStatus(r.value).status).toBe('local');
    const stored = await repos.provenance.getEvent(r.value.id);
    expect(stored.ok && stored.value.eventHash).toBe(r.value.eventHash);
    const envelope = parseJsonSafely(r.value.canonicalJson);
    expect(envelope.ok && (envelope.value as { worldDatasetHash: string }).worldDatasetHash).toBe(
      (() => {
        const h = computeDatasetHash(world, referenceKeccak256);
        return h.ok ? h.value : null;
      })(),
    );
    expect(r.value.eventHash).toBe(referenceKeccak256OfText(r.value.canonicalJson));
  });

  it('keeps world ids, names and the user out of the stored canonical JSON', async () => {
    const { repos, world } = await setup();
    const r = await createProvenanceRecord(
      repos.provenance,
      world,
      {
        type: 'entity_state_change',
        entityKey: 'a',
        previousState: 'operational',
        newState: 'offline',
        note: 'planned',
      },
      deps(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.entityKey).toBe('a');
    for (const forbidden of [world.id, world.name, 'Alpha', 'Test world']) {
      expect(r.value.canonicalJson).not.toContain(forbidden);
    }
  });

  it('saves a scenario report from the shown run', async () => {
    const { repos, world } = await setup();
    const r = await createProvenanceRecord(
      repos.provenance,
      world,
      {
        type: 'scenario_report',
        disrupted: ['a'],
        affected: ['b'],
        affectedRelationships: ['r1'],
        flowTypes: ['goods'],
      },
      deps(),
    );
    expect(r.ok && r.value.type).toBe('scenario_report');
  });

  it('gives two identical records different hashes (fresh salt)', async () => {
    const { repos, world } = await setup();
    let call = 0;
    const d = deps({ randomBytes: (n) => new Uint8Array(n).fill((call += 1)) });
    const a = await createProvenanceRecord(
      repos.provenance,
      world,
      { type: 'dataset_snapshot' },
      d,
    );
    const b = await createProvenanceRecord(
      repos.provenance,
      world,
      { type: 'dataset_snapshot' },
      d,
    );
    expect(a.ok && b.ok && a.value.eventHash !== b.value.eventHash).toBe(true);
  });

  it('refuses a world whose data does not match its stored fingerprint', async () => {
    const { repos, world } = await setup();
    const tampered = { ...world, datasetHash: `0x${'1'.repeat(64)}` } as World;
    const r = await createProvenanceRecord(
      repos.provenance,
      tampered,
      { type: 'dataset_snapshot' },
      deps(),
    );
    expect(!r.ok && r.error.kind).toBe('dataset_mismatch');
    const list = await repos.provenance.listEvents();
    expect(list.ok && list.value.events).toHaveLength(0);
  });

  it('reports validation problems without saving', async () => {
    const { repos, world } = await setup();
    const r = await createProvenanceRecord(
      repos.provenance,
      world,
      {
        type: 'entity_state_change',
        entityKey: 'a',
        previousState: 'offline',
        newState: 'offline',
      },
      deps(),
    );
    expect(!r.ok && r.error.kind).toBe('validation');
    const list = await repos.provenance.listEvents();
    expect(list.ok && list.value.events).toHaveLength(0);
  });

  it('returns the repository error when the world is unknown', async () => {
    const { repos, world } = await setup();
    const r = await createProvenanceRecord(
      repos.provenance,
      { ...world, id: 'other' },
      { type: 'dataset_snapshot' },
      deps(),
    );
    expect(!r.ok && r.error.kind).toBe('not_found');
  });
});
