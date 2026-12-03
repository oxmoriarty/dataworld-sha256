import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonicalJson';
import {
  buildDatasetSnapshotData,
  buildEntityStateChangeData,
  buildScenarioReportData,
  NOTE_MAX_LENGTH,
} from './payloads';

const H = `0x${'ab'.repeat(32)}`;

function issues(r: {
  ok: boolean;
  error?: { issues: readonly { field: string; issue: string }[] };
}) {
  if (r.ok || !r.error) throw new Error('expected failure');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}
function value<T>(r: { ok: boolean; value?: T }): T {
  if (!r.ok || r.value === undefined) throw new Error('expected success');
  return r.value;
}

const report = (over: Record<string, unknown> = {}) =>
  ({
    datasetHash: H,
    disrupted: ['b', 'a'],
    affected: ['z', 'c', 'd'],
    affectedRelationships: ['r2', 'r1'],
    flowTypes: ['supplies', 'goods'],
    ...over,
  }) as never;

describe('buildScenarioReportData', () => {
  it('sorts every list, derives counts and uses the documented field names', () => {
    const d = value(buildScenarioReportData(report()));
    expect(d).toEqual({
      counts: { affected: 3, affectedRelationships: 2, disrupted: 2 },
      datasetHash: H,
      disrupted: ['a', 'b'],
      affected: ['c', 'd', 'z'],
      affectedRelationships: ['r1', 'r2'],
      flowTypes: ['goods', 'supplies'],
    });
    expect(canonicalize(d)).toBe(
      `{"affected":["c","d","z"],"affectedRelationships":["r1","r2"],"counts":{"affected":3,"affectedRelationships":2,"disrupted":2},"datasetHash":"${H}","disrupted":["a","b"],"flowTypes":["goods","supplies"]}`,
    );
  });

  it('sorts by UTF-16 code units, not by locale', () => {
    const d = value(buildScenarioReportData(report({ disrupted: ['b', 'B', 'a', '_'] })));
    expect(d.disrupted).toEqual(['B', '_', 'a', 'b']);
  });

  it('normalizes keys to NFC so NFC and NFD input give one payload', () => {
    const a = value(buildScenarioReportData(report({ affected: ['caf\u00e9'] })));
    const b = value(buildScenarioReportData(report({ affected: ['cafe\u0301'] })));
    expect(a).toEqual(b);
  });

  it('accepts empty lists with zero counts', () => {
    const d = value(
      buildScenarioReportData(
        report({ disrupted: [], affected: [], affectedRelationships: [], flowTypes: [] }),
      ),
    );
    expect(d.counts).toEqual({ affected: 0, affectedRelationships: 0, disrupted: 0 });
  });

  it('property: input order never changes the payload', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.string({ minLength: 1 }), { maxLength: 8 }), (keys) => {
        const a = buildScenarioReportData(report({ affected: keys }));
        const b = buildScenarioReportData(report({ affected: [...keys].reverse() }));
        expect(a).toEqual(b);
      }),
    );
  });

  it('rejects NFC-equivalent duplicates in each list', () => {
    for (const f of ['disrupted', 'affected', 'affectedRelationships', 'flowTypes']) {
      expect(issues(buildScenarioReportData(report({ [f]: ['\u00e9', 'e\u0301'] })))).toEqual([
        `${f}:duplicate`,
      ]);
    }
  });

  it('rejects duplicates, empty and non-string items, non-arrays and bad hashes', () => {
    expect(issues(buildScenarioReportData(report({ disrupted: ['a', 'a'] })))).toEqual([
      'disrupted:duplicate',
    ]);
    expect(issues(buildScenarioReportData(report({ affected: ['a', 'a\u0301', 'á'] })))).toEqual([
      'affected:duplicate',
    ]);
    expect(issues(buildScenarioReportData(report({ affected: [''] })))).toEqual([
      'affected:invalid_item',
    ]);
    expect(issues(buildScenarioReportData(report({ flowTypes: [1] })))).toEqual([
      'flowTypes:invalid_item',
    ]);
    expect(issues(buildScenarioReportData(report({ affectedRelationships: 'r1' })))).toEqual([
      'affectedRelationships:not_an_array',
    ]);
    expect(issues(buildScenarioReportData(report({ datasetHash: H.toUpperCase() })))).toEqual([
      'datasetHash:invalid',
    ]);
    expect(issues(buildScenarioReportData(report({ datasetHash: undefined })))).toEqual([
      'datasetHash:invalid',
    ]);
    expect(issues(buildScenarioReportData(null as never))).toEqual(['input:not_an_object']);
  });

  it('ignores extra input fields such as names (they never reach the payload)', () => {
    const d = value(
      buildScenarioReportData(report({ worldName: 'Secret', email: 'a@b.c', worldId: 'uuid' })),
    );
    expect(Object.keys(d).sort()).toEqual([
      'affected',
      'affectedRelationships',
      'counts',
      'datasetHash',
      'disrupted',
      'flowTypes',
    ]);
    expect(JSON.stringify(d)).not.toMatch(/Secret|a@b\.c|uuid/);
  });
});

describe('payload key sets are pinned', () => {
  it('scenario_report, entity_state_change and dataset_snapshot keep their exact field names', () => {
    const r = value(buildScenarioReportData(report()));
    expect(Object.keys(r).sort()).toEqual([
      'affected',
      'affectedRelationships',
      'counts',
      'datasetHash',
      'disrupted',
      'flowTypes',
    ]);
    expect(Object.keys(r.counts).sort()).toEqual([
      'affected',
      'affectedRelationships',
      'disrupted',
    ]);
    const c = value(
      buildEntityStateChangeData({
        entityKey: 'e1',
        previousState: 'operational',
        newState: 'offline',
        note: 'n',
      }),
    );
    expect(Object.keys(c).sort()).toEqual(['entityKey', 'newState', 'note', 'previousState']);
    const noNote = value(
      buildEntityStateChangeData({
        entityKey: 'e1',
        previousState: 'operational',
        newState: 'offline',
      }),
    );
    expect(Object.keys(noNote).sort()).toEqual(['entityKey', 'newState', 'previousState']);
    const s = value(
      buildDatasetSnapshotData({ datasetHash: H, entityCount: 1, relationshipCount: 2 }),
    );
    expect(Object.keys(s).sort()).toEqual(['counts', 'datasetHash']);
    expect(Object.keys(s.counts).sort()).toEqual(['entities', 'relationships']);
    expect(canonicalize(s)).toBe(
      `{"counts":{"entities":1,"relationships":2},"datasetHash":"${H}"}`,
    );
  });
});

const change = (over: Record<string, unknown> = {}) =>
  ({ entityKey: 'e1', previousState: 'operational', newState: 'offline', ...over }) as never;

describe('buildEntityStateChangeData', () => {
  it('builds the documented fields and omits the note when absent', () => {
    const d = value(buildEntityStateChangeData(change()));
    expect(d).toEqual({ entityKey: 'e1', newState: 'offline', previousState: 'operational' });
    expect('note' in d).toBe(false);
    expect('note' in value(buildEntityStateChangeData(change({ note: undefined })))).toBe(false);
  });

  it('supports offline to operational', () => {
    const d = value(
      buildEntityStateChangeData(change({ previousState: 'offline', newState: 'operational' })),
    );
    expect(d.newState).toBe('operational');
  });

  it('keeps a note and normalizes it to NFC', () => {
    expect(value(buildEntityStateChangeData(change({ note: 'cafe\u0301' }))).note).toBe(
      'caf\u00e9',
    );
  });

  it('accepts a 280 character note and rejects 281 (counted in code points)', () => {
    expect(NOTE_MAX_LENGTH).toBe(280);
    expect(value(buildEntityStateChangeData(change({ note: 'x'.repeat(280) }))).note).toHaveLength(
      280,
    );
    expect(issues(buildEntityStateChangeData(change({ note: 'x'.repeat(281) })))).toEqual([
      'note:too_long',
    ]);
    const emoji280 = '😀'.repeat(280);
    expect(emoji280).toHaveLength(560);
    expect(value(buildEntityStateChangeData(change({ note: emoji280 }))).note).toBe(emoji280);
    expect(issues(buildEntityStateChangeData(change({ note: '😀'.repeat(281) })))).toEqual([
      'note:too_long',
    ]);
  });

  it('counts the note after NFC (decomposed letters that compose do not count twice)', () => {
    const nfd = 'e\u0301'.repeat(280);
    expect(nfd).toHaveLength(560);
    expect(value(buildEntityStateChangeData(change({ note: nfd }))).note).toBe(
      '\u00e9'.repeat(280),
    );
  });

  it('stores an NFC note and counts exactly 280 NFD sequences as 280 code points', () => {
    const d = value(buildEntityStateChangeData(change({ note: 'e\u0301'.repeat(280) })));
    expect(Array.from(d.note ?? '')).toHaveLength(280);
    expect(d.note).toBe((d.note ?? '').normalize('NFC'));
    expect(issues(buildEntityStateChangeData(change({ note: 'e\u0301'.repeat(281) })))).toEqual([
      'note:too_long',
    ]);
  });

  it('rejects an empty or non-string note and never truncates', () => {
    expect(issues(buildEntityStateChangeData(change({ note: '' })))).toEqual(['note:empty']);
    expect(issues(buildEntityStateChangeData(change({ note: null })))).toEqual(['note:invalid']);
    expect(issues(buildEntityStateChangeData(change({ note: 5 })))).toEqual(['note:invalid']);
  });

  it('rejects invalid states, an unchanged state and a bad entity key', () => {
    expect(issues(buildEntityStateChangeData(change({ newState: 'affected' })))).toEqual([
      'newState:invalid',
    ]);
    expect(issues(buildEntityStateChangeData(change({ previousState: 'OFFLINE' })))).toEqual([
      'previousState:invalid',
    ]);
    expect(issues(buildEntityStateChangeData(change({ newState: 'operational' })))).toEqual([
      'newState:unchanged',
    ]);
    expect(issues(buildEntityStateChangeData(change({ entityKey: '' })))).toEqual([
      'entityKey:invalid',
    ]);
    expect(issues(buildEntityStateChangeData(change({ entityKey: 4 })))).toEqual([
      'entityKey:invalid',
    ]);
    expect(issues(buildEntityStateChangeData(undefined as never))).toEqual(['input:not_an_object']);
  });
});

describe('buildDatasetSnapshotData', () => {
  it('builds hash and counts', () => {
    expect(
      value(buildDatasetSnapshotData({ datasetHash: H, entityCount: 3, relationshipCount: 0 })),
    ).toEqual({ counts: { entities: 3, relationships: 0 }, datasetHash: H });
  });
  it('accepts zero counts and rejects negative, fractional and unsafe counts', () => {
    const base = { datasetHash: H, entityCount: 0, relationshipCount: 0 };
    expect(buildDatasetSnapshotData(base).ok).toBe(true);
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 53, '1']) {
      expect(issues(buildDatasetSnapshotData({ ...base, entityCount: bad as number }))).toEqual([
        'entityCount:invalid',
      ]);
    }
    expect(issues(buildDatasetSnapshotData({ ...base, datasetHash: 'x' }))).toEqual([
      'datasetHash:invalid',
    ]);
  });
});
