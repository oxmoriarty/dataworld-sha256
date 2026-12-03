import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_CREATED_AT,
  FIXTURE_DATASET_HASH,
  FIXTURE_DATASET_SNAPSHOT_HASH,
  FIXTURE_DATASET_SNAPSHOT_JSON,
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
  FIXTURE_SCENARIO_REPORT_HASH,
  FIXTURE_SCENARIO_REPORT_JSON,
} from '../../testing/eventFixtures';
import { referenceKeccak256, referenceKeccak256OfText } from '../../testing/referenceKeccak';
import {
  createDatasetSnapshotEvent,
  createEntityStateChangeEvent,
  createScenarioReportEvent,
  sealEvent,
  type EventDeps,
} from './createEvent';
import { canonicalizeEnvelope } from './envelope';
import { isHex32 } from './hash';

const FIXED_SALT_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i);
const deps = (
  random: (n: number) => Uint8Array = (n) => FIXED_SALT_BYTES.slice(0, n),
): EventDeps => ({
  keccak256: referenceKeccak256,
  randomBytes: random,
});

function ok<T>(r: { ok: boolean; value?: T }): T {
  if (!r.ok || r.value === undefined) throw new Error('expected success');
  return r.value;
}
function fail(r: { ok: boolean; error?: { issues: readonly { field: string; issue: string }[] } }) {
  if (r.ok || !r.error) throw new Error('expected failure');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

const SCENARIO = {
  datasetHash: FIXTURE_DATASET_HASH,
  createdAt: FIXTURE_CREATED_AT,
  disrupted: ['a'],
  affected: ['c', 'b'],
  affectedRelationships: ['r2', 'r1'],
  flowTypes: ['goods'],
};
const STATE = {
  worldDatasetHash: FIXTURE_DATASET_HASH,
  createdAt: FIXTURE_CREATED_AT,
  entityKey: 'a',
  previousState: 'operational',
  newState: 'offline',
  note: 'Valve closed – café',
};
const SNAPSHOT = {
  datasetHash: FIXTURE_DATASET_HASH,
  createdAt: FIXTURE_CREATED_AT,
  entityCount: 2,
  relationshipCount: 1,
};

describe('fixture envelopes (literal canonical strings, hashes from the second library)', () => {
  it('scenario_report', () => {
    const e = ok(createScenarioReportEvent(SCENARIO, deps()));
    expect(e.salt).toBe(FIXTURE_SALT);
    expect(e.canonicalJson).toBe(FIXTURE_SCENARIO_REPORT_JSON);
    expect(e.eventHash).toBe(FIXTURE_SCENARIO_REPORT_HASH);
    expect(e.type).toBe('scenario_report');
    expect('entityKey' in e).toBe(false);
  });
  it('entity_state_change (non-ASCII note, UTF-8 hashed)', () => {
    const e = ok(createEntityStateChangeEvent(STATE, deps()));
    expect(e.canonicalJson).toBe(FIXTURE_ENTITY_STATE_CHANGE_JSON);
    expect(e.eventHash).toBe(FIXTURE_ENTITY_STATE_CHANGE_HASH);
    expect(e.entityKey).toBe('a');
  });
  it('dataset_snapshot', () => {
    const e = ok(createDatasetSnapshotEvent(SNAPSHOT, deps()));
    expect(e.canonicalJson).toBe(FIXTURE_DATASET_SNAPSHOT_JSON);
    expect(e.eventHash).toBe(FIXTURE_DATASET_SNAPSHOT_HASH);
  });
  it('the stored text hashes to eventHash with an independent encoder (R-8.3)', () => {
    for (const e of [
      ok(createScenarioReportEvent(SCENARIO, deps())),
      ok(createEntityStateChangeEvent(STATE, deps())),
      ok(createDatasetSnapshotEvent(SNAPSHOT, deps())),
    ]) {
      expect(referenceKeccak256OfText(e.canonicalJson)).toBe(e.eventHash);
      expect(isHex32(e.eventHash)).toBe(true);
      expect(e.eventHash).toHaveLength(66);
    }
  });
});

describe('salt (R-8.4)', () => {
  const salts = [
    (n: number) => new Uint8Array(n).fill(1),
    (n: number) => new Uint8Array(n).fill(2),
  ];
  it('the same data with different salts gives different hashes and different text', () => {
    const [s1, s2] = salts as [(n: number) => Uint8Array, (n: number) => Uint8Array];
    for (const make of [
      (d: EventDeps) => createScenarioReportEvent(SCENARIO, d),
      (d: EventDeps) => createEntityStateChangeEvent(STATE, d),
      (d: EventDeps) => createDatasetSnapshotEvent(SNAPSHOT, d),
    ]) {
      const a = ok(make(deps(s1)));
      const b = ok(make(deps(s2)));
      const again = ok(make(deps(s1)));
      expect(a.eventHash).not.toBe(b.eventHash);
      expect(a.canonicalJson).not.toBe(b.canonicalJson);
      expect(a.eventHash).toBe(again.eventHash);
    }
  });
  it('property: any two distinct salts give distinct hashes for identical data', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        (x, y) => {
          fc.pre(x.some((v, i) => v !== y[i]));
          const a = ok(
            createDatasetSnapshotEvent(
              SNAPSHOT,
              deps(() => x),
            ),
          );
          const b = ok(
            createDatasetSnapshotEvent(
              SNAPSHOT,
              deps(() => y),
            ),
          );
          expect(a.eventHash).not.toBe(b.eventHash);
        },
      ),
    );
  });
  it('rejects a bad random source with a typed error and creates nothing', () => {
    const bad = (r: (n: number) => Uint8Array) => createDatasetSnapshotEvent(SNAPSHOT, deps(r));
    expect(fail(bad(() => new Uint8Array(16)))).toEqual(['salt:invalid_length']);
    expect(
      fail(
        bad(() => {
          throw new Error('no entropy');
        }),
      ),
    ).toEqual(['salt:source_failed']);
  });
});

describe('sealEvent', () => {
  const base = {
    type: 'dataset_snapshot' as const,
    worldDatasetHash: FIXTURE_DATASET_HASH,
    createdAt: FIXTURE_CREATED_AT,
    salt: FIXTURE_SALT,
    data: { counts: { entities: 2, relationships: 1 }, datasetHash: FIXTURE_DATASET_HASH },
  };
  it('integration with P11.1: canonicalize, then hash', () => {
    const s = ok(sealEvent(base, referenceKeccak256));
    expect(s.canonicalJson).toBe(ok(canonicalizeEnvelope(s.envelope)));
    expect(s.canonicalJson).toBe(FIXTURE_DATASET_SNAPSHOT_JSON);
    expect(s.eventHash).toBe(FIXTURE_DATASET_SNAPSHOT_HASH);
  });
  it('accepts an empty data object', () => {
    const s = ok(sealEvent({ ...base, data: {} }, referenceKeccak256));
    expect(s.canonicalJson).toContain('"data":{}');
    expect(isHex32(s.eventHash)).toBe(true);
  });
  it('identical inputs give identical hashes regardless of key insertion order', () => {
    const reordered = {
      data: { datasetHash: FIXTURE_DATASET_HASH, counts: { relationships: 1, entities: 2 } },
      salt: FIXTURE_SALT,
      createdAt: FIXTURE_CREATED_AT,
      worldDatasetHash: FIXTURE_DATASET_HASH,
      type: 'dataset_snapshot' as const,
    };
    expect(ok(sealEvent(reordered, referenceKeccak256)).eventHash).toBe(
      ok(sealEvent(base, referenceKeccak256)).eventHash,
    );
  });
  it('changing any field changes the hash (R-8.2 AC5)', () => {
    const h = (over: object) => ok(sealEvent({ ...base, ...over }, referenceKeccak256)).eventHash;
    const original = h({});
    const changed = [
      h({ type: 'scenario_report' }),
      h({ worldDatasetHash: `0x${'cd'.repeat(32)}` }),
      h({ createdAt: FIXTURE_CREATED_AT + 1 }),
      h({ salt: `0x${'ee'.repeat(32)}` }),
      h({ data: { ...base.data, extra: 1 } }),
      h({
        data: { counts: { entities: 3, relationships: 1 }, datasetHash: base.data.datasetHash },
      }),
    ];
    for (const c of changed) expect(c).not.toBe(original);
    expect(new Set([original, ...changed]).size).toBe(changed.length + 1);
  });
  it('property: equal envelopes hash equal, any differing data value hashes differently', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e9 }), fc.integer({ min: 0, max: 1e9 }), (a, b) => {
        const mk = (n: number) =>
          ok(sealEvent({ ...base, data: { n } }, referenceKeccak256)).eventHash;
        expect(mk(a)).toBe(mk(a));
        if (a !== b) expect(mk(a)).not.toBe(mk(b));
      }),
    );
  });
  it('NFC and NFD note text give the same canonical text and hash (R-8.2 AC4)', () => {
    const mk = (note: string) => ok(createEntityStateChangeEvent({ ...STATE, note }, deps()));
    const nfc = mk('caf\u00e9');
    const nfd = mk('cafe\u0301');
    expect(nfd.canonicalJson).toBe(nfc.canonicalJson);
    expect(nfd.eventHash).toBe(nfc.eventHash);
  });
  it('rejects bad salt format, wrong types and extra envelope fields', () => {
    const bad = (over: object) => fail(sealEvent({ ...base, ...over }, referenceKeccak256));
    expect(bad({ salt: `0x${'AB'.repeat(32)}` })).toEqual(['salt:invalid']);
    expect(bad({ salt: `0x${'ab'.repeat(31)}` })).toEqual(['salt:invalid']);
    expect(bad({ salt: 'ab'.repeat(32) })).toEqual(['salt:invalid']);
    expect(bad({ salt: `0x${'zz'.repeat(32)}` })).toEqual(['salt:invalid']);
    expect(bad({ type: 'nope' })).toEqual(['type:invalid']);
    expect(bad({ createdAt: 1.5 })).toEqual(['createdAt:invalid']);
    expect(bad({ data: { f: 1.5 } })).toEqual(['data:non_integer_number']);
    expect(bad({ worldId: 'x' })).toEqual(['envelope:unexpected_field']);
  });
  it('a malformed injected keccak never yields an event', () => {
    for (const out of ['0x', `0x${'AB'.repeat(32)}`, 'nope']) {
      expect(fail(sealEvent(base, () => out))).toEqual(['keccak256:invalid_output']);
      expect(
        fail(createDatasetSnapshotEvent(SNAPSHOT, { ...deps(), keccak256: () => out })),
      ).toEqual(['keccak256:invalid_output']);
    }
  });
});

describe('payload boundaries through the creators', () => {
  it('scenario_report with empty lists and zero counts', () => {
    const e = ok(
      createScenarioReportEvent(
        { ...SCENARIO, disrupted: [], affected: [], affectedRelationships: [], flowTypes: [] },
        deps(),
      ),
    );
    expect(e.canonicalJson).toContain(
      '"data":{"affected":[],"affectedRelationships":[],"counts":{"affected":0,"affectedRelationships":0,"disrupted":0},',
    );
  });
  it('dataset_snapshot with zero counts', () => {
    const e = ok(
      createDatasetSnapshotEvent({ ...SNAPSHOT, entityCount: 0, relationshipCount: 0 }, deps()),
    );
    expect(e.canonicalJson).toContain('"counts":{"entities":0,"relationships":0}');
  });
  it('a 280 character note is accepted and 281 is rejected before any hashing', () => {
    let calls = 0;
    const counting: EventDeps = {
      ...deps(),
      keccak256: (b) => {
        calls += 1;
        return referenceKeccak256(b);
      },
    };
    expect(
      ok(createEntityStateChangeEvent({ ...STATE, note: 'x'.repeat(280) }, counting)).eventHash,
    ).toMatch(/^0x[0-9a-f]{64}$/);
    expect(calls).toBe(1);
    expect(
      fail(createEntityStateChangeEvent({ ...STATE, note: 'x'.repeat(281) }, counting)),
    ).toEqual(['note:too_long']);
    expect(calls).toBe(1);
  });
  it('a note with a lone surrogate is a typed error', () => {
    expect(fail(createEntityStateChangeEvent({ ...STATE, note: 'a\ud800' }, deps()))).toEqual([
      'data:lone_surrogate',
    ]);
  });
  it('omits the note when absent (no null, no key)', () => {
    const rest = {
      worldDatasetHash: STATE.worldDatasetHash,
      createdAt: STATE.createdAt,
      entityKey: STATE.entityKey,
      previousState: STATE.previousState,
      newState: STATE.newState,
    };
    const e = ok(createEntityStateChangeEvent(rest, deps()));
    expect(e.canonicalJson).not.toContain('note');
    expect(e.canonicalJson).toContain(
      '"data":{"entityKey":"a","newState":"offline","previousState":"operational"}',
    );
  });
  it('rejects invalid states and a missing or malformed dataset hash', () => {
    expect(fail(createEntityStateChangeEvent({ ...STATE, newState: 'broken' }, deps()))).toEqual([
      'newState:invalid',
    ]);
    expect(fail(createEntityStateChangeEvent({ ...STATE, worldDatasetHash: 'x' }, deps()))).toEqual(
      ['worldDatasetHash:invalid'],
    );
    expect(fail(createScenarioReportEvent({ ...SCENARIO, datasetHash: '0x12' }, deps()))).toEqual([
      'datasetHash:invalid',
    ]);
    expect(fail(createEntityStateChangeEvent({ ...STATE, createdAt: -1 }, deps()))).toEqual([
      'createdAt:invalid',
    ]);
  });
});

describe('privacy (R-8.6, R-8.2)', () => {
  const SECRETS = ['Secret World Name', 'jane@example.com', '3f2b8c1e-aaaa-4bbb-8ccc-1234567890ab'];
  it('hostile extra input never reaches the canonical text', () => {
    const polluted = {
      ...SCENARIO,
      worldName: SECRETS[0],
      description: 'Secret description',
      sourceLabel: 'Secret source',
      email: SECRETS[1],
      worldId: SECRETS[2],
      userId: SECRETS[2],
    };
    const e = ok(createScenarioReportEvent(polluted, deps()));
    expect(e.canonicalJson).toBe(FIXTURE_SCENARIO_REPORT_JSON);
    for (const s of [...SECRETS, 'Secret description', 'Secret source']) {
      expect(e.canonicalJson).not.toContain(s);
    }
    const st = ok(
      createEntityStateChangeEvent(
        { ...STATE, worldName: SECRETS[0], email: SECRETS[1] } as never,
        deps(),
      ),
    );
    expect(st.canonicalJson).toBe(FIXTURE_ENTITY_STATE_CHANGE_JSON);
  });
  it('contains no UUID-shaped value and no @ sign in any fixture', () => {
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    for (const json of [
      FIXTURE_SCENARIO_REPORT_JSON,
      FIXTURE_ENTITY_STATE_CHANGE_JSON,
      FIXTURE_DATASET_SNAPSHOT_JSON,
    ]) {
      expect(json).not.toMatch(uuid);
      expect(json).not.toContain('@');
    }
  });
  it('the result exposes only record fields; the salt appears only in its own field and the text', () => {
    const e = ok(createDatasetSnapshotEvent(SNAPSHOT, deps()));
    expect(Object.keys(e).sort()).toEqual([
      'canonicalJson',
      'createdAt',
      'eventHash',
      'salt',
      'type',
    ]);
    expect(e.eventHash).not.toContain(e.salt.slice(2));
    expect(e.canonicalJson.split(e.salt).length).toBe(2);
  });
});
