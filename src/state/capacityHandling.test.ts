import { describe, expect, it } from 'vitest';
import { canonicalize } from '../core/events';
import type { NewProvenanceEvent } from '../core/model/types';
import { capacityMessage } from '../services/capacity/capacityMessage';
import { deleteWorldWithFiles } from '../services/storage/worldDeletion';
import { describeRetainResult } from '../services/storage/messages';
import { PER_USER_WORDING } from '../testing/capacityWording';
import { W1, bigWorld, error, expectSameWorld, value } from '../testing/cloudWorldFixtures';
import { TEST_USER, createFakeCloudBackend } from '../testing/fakeCloud';
import { eventHashOf, makeEvent } from '../testing/repository-contract';
import { capacityActions } from './capacity';
import { createCloudStores } from './protectedStores';

// Capacity rejection on world upload, event insert and file upload (R-14.7, design 5.10),
// through the same wiring the app uses, against the in-repo fakes. The error shapes are the
// documented ones (docs/capacity-signals.md); none was recorded from a live project.
const T0 = Date.UTC(2026, 0, 1);

/** PostgREST answer for a read-only database: SQLSTATE 25006 with HTTP 405 (documented). */
const READ_ONLY = {
  status: 405,
  error: {
    code: '25006',
    message: 'cannot execute INSERT in a read-only transaction',
    details: '',
    hint: '',
  },
} as const;

const STORAGE_402_EGRESS = {
  name: 'StorageApiError',
  message:
    'Service for this project is restricted due to the following violations: exceed_egress_quota.',
  status: 402,
  statusCode: '402',
} as const;

const STORAGE_402 = {
  name: 'StorageApiError',
  message:
    'Service for this project is restricted due to the following violations: exceed_storage_size_quota.',
  status: 402,
  statusCode: '402',
} as const;

function setup() {
  const fake = createFakeCloudBackend({ now: () => T0 });
  const stores = createCloudStores(TEST_USER, fake.cloud);
  const cloud = stores.cloud;
  if (!cloud) throw new Error('no cloud services');
  return { ...fake, stores, cloud };
}

const blockedMessage = (s: ReturnType<typeof setup>) => {
  const blocked = s.stores.capacity.getState().blocked;
  return blocked ? capacityMessage(blocked) : null;
};

function event(n: number): NewProvenanceEvent {
  const canonicalJson = canonicalize({ n });
  return {
    ...makeEvent('1'),
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    worldId: null,
    canonicalJson,
    eventHash: eventHashOf(canonicalJson),
  };
}

describe('a world upload refused for capacity', () => {
  it('loses nothing: the stored part waits, the message is right, and a retry completes it without duplicates', async () => {
    const s = setup();
    const input = bigWorld(1200, 200, W1);
    s.backend.failNext({ table: 'entities', operation: 'insert', after: 1, ...READ_ONLY });

    const failed = await s.stores.repositories.worlds.createWorld(input);
    expect(error(failed).kind).toBe('unavailable');
    // 500 entities went in before the refusal; the world is hidden, not removed
    expect(s.backend.rows('entities')).toHaveLength(500);
    expect(s.backend.rows('worlds').map((w) => w.import_status)).toEqual(['uploading']);
    expect(value(await s.cloud.worlds.listWorlds())).toEqual([]);

    // the user is told, in the right words, with the right actions
    expect(s.stores.capacity.getState().blocked).toEqual({ kind: 'space', deletionRefused: false });
    const message = blockedMessage(s);
    expect(message?.text).toContain('The cloud storage for this app is full.');
    expect(message?.text).toContain('was not saved to the cloud');
    expect(message?.text).not.toMatch(PER_USER_WORDING);
    expect(message?.actions).toEqual(['export_backup', 'delete_data', 'retry']);

    // space returns: the same call resumes, sends only what is missing, and ends with the world intact
    capacityActions.clear(s.stores.capacity);
    s.backend.clearCalls();
    const done = value(await s.stores.repositories.worlds.createWorld(input));
    expectSameWorld(done, input);
    expect(s.backend.rows('entities')).toHaveLength(1200);
    expect(s.backend.rows('relationships')).toHaveLength(1399);
    expect(
      s.backend.calls
        .filter((c) => c.operation === 'insert' && c.table === 'entities')
        .map((c) => c.rows),
    ).toEqual([500, 200]);
    expect(s.stores.capacity.getState().blocked).toBeNull();
  });

  it('is not retried in a tight loop and is never discarded', async () => {
    const s = setup();
    s.backend.failNext({ table: 'worlds', operation: 'insert', times: 50, ...READ_ONLY });
    const input = bigWorld(5, 0, W1);
    expect((await s.stores.repositories.worlds.createWorld(input)).ok).toBe(false);
    // one request, then back to the caller
    expect(
      s.backend.calls.filter((c) => c.table === 'worlds' && c.operation === 'insert'),
    ).toHaveLength(1);
  });

  it('treats an answer of 402 with a quota name the same way', async () => {
    const s = setup();
    s.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 402,
      error: { code: '', message: 'restricted: exceed_db_size_quota', details: '', hint: '' },
    });
    expect((await s.stores.repositories.worlds.createWorld(bigWorld(3, 0, W1))).ok).toBe(false);
    expect(s.stores.capacity.getState().blocked?.kind).toBe('space');
  });
});

describe('an event insert refused for capacity', () => {
  it('stores nothing, keeps the event with the caller, and the same event saves after a retry', async () => {
    const s = setup();
    const sealed = event(1);
    s.backend.failNext({ table: 'provenance_events', operation: 'insert', ...READ_ONLY });
    const failed = await s.stores.repositories.provenance.appendEvent(sealed);
    expect(error(failed).kind).toBe('unavailable');
    expect(s.backend.rows('provenance_events')).toHaveLength(0);
    expect(s.stores.capacity.getState().blocked?.kind).toBe('space');
    expect(blockedMessage(s)?.text).not.toMatch(PER_USER_WORDING);

    capacityActions.clear(s.stores.capacity);
    const saved = value(await s.stores.repositories.provenance.appendEvent(sealed));
    expect(saved.canonicalJson).toBe(sealed.canonicalJson);
    expect(saved.eventHash).toBe(sealed.eventHash);
    expect(value(await s.stores.repositories.provenance.listEvents()).events).toHaveLength(1);
    expect(s.stores.capacity.getState().blocked).toBeNull();
  });

  it('does not block anything when the event was refused for another reason', async () => {
    const s = setup();
    s.backend.failNext({
      table: 'provenance_events',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    expect((await s.stores.repositories.provenance.appendEvent(event(1))).ok).toBe(false);
    expect(s.stores.capacity.getState().blocked).toBeNull();
  });
});

describe('a file upload refused for capacity', () => {
  const csv = new Blob(['id,name\na,Alpha\n'], { type: 'text/csv' });

  it('keeps no partial file, says so, and a retry stores the file once', async () => {
    const s = setup();
    value(await s.stores.repositories.worlds.createWorld(bigWorld(3, 0, W1)));
    s.storage.failNext({ operation: 'upload', error: STORAGE_402 });
    const [first] = await s.cloud.sourceFiles.retain(W1, [
      { role: 'entities', name: 'entities.csv', file: csv },
    ]);
    expect(first).toMatchObject({ status: 'failed', cleaned: true, failure: { capacity: true } });
    expect(s.backend.rows('source_files')).toHaveLength(0);
    expect(s.storage.objects()).toHaveLength(0);
    expect(s.stores.capacity.getState().blocked?.kind).toBe('space');
    // the per-file line and the banner use the same words, and neither blames anyone
    const line = describeRetainResult(first ?? { status: 'duplicate', name: '' });
    expect(line).toContain('The cloud storage for this app is full.');
    expect(line).not.toMatch(PER_USER_WORDING);
    expect(blockedMessage(s)?.text).not.toMatch(PER_USER_WORDING);

    capacityActions.clear(s.stores.capacity);
    const [second] = await s.cloud.sourceFiles.retain(W1, [
      { role: 'entities', name: 'entities.csv', file: csv },
    ]);
    expect(second?.status).toBe('stored');
    expect(s.backend.rows('source_files')).toHaveLength(1);
    expect(s.storage.objects()).toHaveLength(1);
  });

  it('keeps the world when only the file is refused', async () => {
    const s = setup();
    value(await s.stores.repositories.worlds.createWorld(bigWorld(3, 0, W1)));
    s.storage.failNext({ operation: 'upload', error: STORAGE_402 });
    await s.cloud.sourceFiles.retain(W1, [{ role: 'entities', name: 'e.csv', file: csv }]);
    expect(value(await s.cloud.worlds.listWorlds()).map((w) => w.id)).toEqual([W1]);
  });
});

describe('restrictions that are not about space', () => {
  it('names the hosting plan, offers no "delete data" action, and never calls it the user’s fault', async () => {
    const s = setup();
    s.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 402,
      error: { code: '', message: 'restricted: exceed_egress_quota', details: '', hint: '' },
    });
    expect((await s.stores.repositories.worlds.createWorld(bigWorld(3, 0, W1))).ok).toBe(false);
    expect(s.stores.capacity.getState().blocked).toEqual({
      kind: 'service',
      deletionRefused: false,
    });
    const message = blockedMessage(s);
    expect(message?.text).toContain('hosting plan');
    expect(message?.text).not.toContain('storage for this app is full');
    expect(message?.text).not.toMatch(PER_USER_WORDING);
    expect(message?.actions).toEqual(['export_backup', 'retry']);
  });

  it('keeps the space kind when both are reported', () => {
    const s = setup();
    capacityActions.report(s.stores.capacity, 'service');
    capacityActions.report(s.stores.capacity, 'space');
    capacityActions.report(s.stores.capacity, 'service');
    expect(s.stores.capacity.getState().blocked?.kind).toBe('space');
  });
});

describe('a deletion refused for capacity', () => {
  it('leaves the orphan reported, the world deleted, and says the administrator has to free space', async () => {
    const s = setup();
    value(await s.stores.repositories.worlds.createWorld(bigWorld(3, 0, W1)));
    await s.cloud.sourceFiles.retain(W1, [
      { role: 'entities', name: 'e.csv', file: new Blob(['a,b\n1,2\n'], { type: 'text/csv' }) },
    ]);
    s.storage.failNext({ operation: 'remove', times: 3, error: STORAGE_402 });
    const report = value(
      await deleteWorldWithFiles(
        { worlds: s.stores.repositories.worlds, files: s.cloud.sourceFiles },
        W1,
      ),
    );
    expect(report.capacity).toBe(true);
    expect(report.capacityKind).toBe('space');
    expect(report.orphans).toHaveLength(1);
    capacityActions.report(s.stores.capacity, report.capacityKind ?? 'service', { deletion: true });
    expect(blockedMessage(s)?.text).toMatch(/project administrator/);
    expect(blockedMessage(s)?.text).not.toMatch(PER_USER_WORDING);
    expect(s.storage.objects()).toHaveLength(1);
    expect(s.backend.rows('worlds')).toHaveLength(0);
  });

  it('reports a service restriction during deletion as service, not as full storage', async () => {
    const s = setup();
    value(await s.stores.repositories.worlds.createWorld(bigWorld(3, 0, W1)));
    await s.cloud.sourceFiles.retain(W1, [
      { role: 'entities', name: 'e.csv', file: new Blob(['a,b\n1,2\n'], { type: 'text/csv' }) },
    ]);
    s.storage.failNext({ operation: 'remove', times: 3, error: STORAGE_402_EGRESS });
    const report = value(
      await deleteWorldWithFiles(
        { worlds: s.stores.repositories.worlds, files: s.cloud.sourceFiles },
        W1,
      ),
    );
    expect(report.capacity).toBe(true);
    expect(report.capacityKind).toBe('service');
    capacityActions.report(s.stores.capacity, report.capacityKind ?? 'service', { deletion: true });
    expect(s.stores.capacity.getState().blocked).toEqual({
      kind: 'service',
      deletionRefused: true,
    });
    expect(blockedMessage(s)?.text).not.toContain('storage for this app is full');
    expect(blockedMessage(s)?.text).not.toMatch(PER_USER_WORDING);
  });
});
