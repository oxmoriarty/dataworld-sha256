import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sampleInput, sampleWorld, sha256 } from '../../testing/backupFixtures';
import { createAttributes } from '../model/serialize';
import type { ValidationError } from '../result/errors';
import type { Result } from '../result/result';
import { backupToJson, buildBackup, roundPositions } from './build';
import { computeChecksum } from './checksum';
import { MAX_ISSUES, MAX_IMPORT_BYTES } from './limits';
import { parseBackup, validateBackup } from './validate';

type Obj = Record<string, unknown>;
function obj(v: unknown): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new Error('expected an object');
  return v as Obj;
}
function arr(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new Error('expected a list');
  return v as unknown[];
}
/** The first row of a top-level list of the file. */
const first = (f: Obj, name: string): Obj => obj(arr(f[name])[0]);
/** The first transaction of the first event. */
const tx0 = (f: Obj): Obj => obj(arr(first(f, 'provenance').transactions)[0]);

function value<T>(r: Result<T, ValidationError>): T {
  if (!r.ok) throw new Error(`expected ok: ${JSON.stringify(r.error.issues)}`);
  return r.value;
}
function issues<T>(r: Result<T, ValidationError>): { field: string; issue: string }[] {
  if (r.ok) throw new Error('expected an error');
  return [...r.error.issues];
}

async function built() {
  return value(await buildBackup(sampleInput(), sha256));
}

/** The file as an editable plain object, re-checksummed so only the edit under test fails. */
async function edited(
  change: (f: Record<string, unknown>) => void,
  rechecksum = true,
): Promise<string> {
  const file = JSON.parse(backupToJson(await built())) as Record<string, unknown>;
  change(file);
  if (rechecksum && file.checksum !== undefined) {
    const body: Record<string, unknown> = { ...file };
    delete body.checksum;
    file.checksum = await computeChecksum(body as never, sha256);
  }
  return JSON.stringify(file);
}

describe('buildBackup', () => {
  it('writes format 1 with every member, no worldId and no sourceFiles', async () => {
    const file = await built();
    expect(file).toMatchObject({
      format: 'dataworld.backup',
      version: 1,
      exportedAt: 1_800_000_000_000,
      appVersion: '0.0.0+56a6d91',
    });
    expect(file.checksum).toMatch(/^[0-9a-f]{64}$/);
    const text = backupToJson(file);
    expect(text).not.toContain('worldId');
    expect(text).not.toContain('sourceFiles');
    expect(Object.keys(file.world).sort()).toEqual([
      'datasetHash',
      'description',
      'flowTypes',
      'isSynthetic',
      'name',
      'schemaVersion',
      'sourceLabel',
    ]);
    expect(file.scenarios).toHaveLength(1);
    expect(file.scenarios[0]).not.toHaveProperty('revision');
    expect(file.scenarioResults[0]?.result.format).toBe(1);
    expect(file.reports[0]?.report.format).toBe(1);
  });

  it('carries every field of each transaction and check', async () => {
    const [event] = (await built()).provenance;
    expect(event?.eventType).toBe('scenario_report');
    expect(event?.transactions[0]).toEqual({
      id: 'tx-1',
      txHash: `0x${'33'.repeat(32)}`,
      chainId: 84532,
      contract: `0x${'b'.repeat(40)}`,
      submitter: `0x${'c'.repeat(40)}`,
      submittedAt: 1_700_000_100,
      receipt: 'success',
      blockNumber: '123456',
    });
    expect(event?.transactions[1]).toMatchObject({ receipt: 'pending', restored: true });
    expect(event?.verifications[0]).toEqual({
      id: 'check-1',
      checkedAt: 1_700_000_300,
      chainId: 84532,
      contract: `0x${'b'.repeat(40)}`,
      submitter: `0x${'c'.repeat(40)}`,
      blockNumber: '123457',
      result: 'match',
      onchainTimestamp: '1700000050',
      restored: false,
    });
  });

  it('rounds layout positions to whole numbers and turns -0 into 0', async () => {
    const file = await built();
    expect(file.layout.positions).toEqual({ a: [10, -21], b: [0, 5] });
    const rounded = roundPositions({ x: [-0.4, 2.5], y: [-0, 1e9 + 0.5] });
    expect(Object.is(rounded.x?.[0], 0)).toBe(true);
    expect(rounded.x?.[1]).toBe(3);
  });

  it('names each layout position outside the safe integer range as out_of_range', async () => {
    for (const bad of [1e300, -(2 ** 53), Number.NaN, Number.POSITIVE_INFINITY]) {
      const input = sampleInput();
      const r = await buildBackup(
        { ...input, layout: { a: [1, 2], b: [bad, 0], c: [0, bad] } },
        sha256,
      );
      expect(issues(r)).toEqual([
        { field: 'layout.positions[b]', issue: 'out_of_range' },
        { field: 'layout.positions[c]', issue: 'out_of_range' },
      ]);
    }
  });

  it('keeps positions at the edge of the safe range', async () => {
    const edge = Number.MAX_SAFE_INTEGER;
    const r = await buildBackup({ ...sampleInput(), layout: { a: [edge, -edge] } }, sha256);
    expect(value(r).layout.positions).toEqual({ a: [edge, -edge] });
  });

  it('writes exportedAt as epoch milliseconds, as given', async () => {
    const file = await built();
    expect(file.exportedAt).toBe(1_800_000_000_000);
    expect(String(file.exportedAt)).toHaveLength(13);
  });

  it('is deterministic', async () => {
    expect(backupToJson(await built())).toBe(backupToJson(await built()));
  });

  it('returns validation errors instead of a file the importer would refuse', async () => {
    const input = sampleInput();
    const bad = await buildBackup({ ...input, layout: { nope: [1, 1] } }, sha256);
    expect(issues(bad)[0]).toMatchObject({ issue: 'unknown_entity' });
    const proto = sampleWorld({
      entities: [
        {
          key: 'a',
          type: 't',
          typeLabel: 'T',
          name: 'A',
          attributes: createAttributes(JSON.parse('{"__proto__":"x"}') as Record<string, string>),
        },
      ],
      relationships: [],
    });
    const refused = await buildBackup(
      {
        ...sampleInput(proto),
        scenarios: [],
        results: [],
        reports: [],
        layout: {},
      },
      sha256,
    );
    expect(refused.ok).toBe(false);
  });

  it('refuses a layout coordinate that is not a finite number', async () => {
    const r = await buildBackup({ ...sampleInput(), layout: { a: [Number.NaN, 1] } }, sha256);
    expect(r.ok).toBe(false);
  });
});

describe('parseBackup round trip', () => {
  it('reads back exactly what was built, as new objects', async () => {
    const file = await built();
    const text = backupToJson(file);
    const back = value(await parseBackup(text, sha256));
    expect(back).toEqual(file);
    expect(backupToJson(back)).toBe(text);
    expect(Object.getPrototypeOf(back.entities[0]?.attributes)).toBeNull();
    expect(Object.getPrototypeOf(back.layout.positions)).toBeNull();
  });

  it('accepts reformatted and reordered JSON, because the checksum is over canonical JSON', async () => {
    const file = JSON.parse(backupToJson(await built())) as Record<string, unknown>;
    const reordered = Object.fromEntries(Object.entries(file).reverse());
    expect((await parseBackup(JSON.stringify(reordered, null, 4), sha256)).ok).toBe(true);
  });

  it('round trips arbitrary worlds (property)', async () => {
    const text = fc
      .string({ maxLength: 12 })
      .filter((s) => s.isWellFormed() && !s.includes('\u0000'));
    const attrs = fc.dictionary(
      fc
        .string({ minLength: 1, maxLength: 6 })
        .filter((s) => s.isWellFormed() && s !== '__proto__' && !s.includes('\u0000')),
      text,
      { maxKeys: 4 },
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.tuple(
            fc
              .string({ minLength: 1, maxLength: 5 })
              .filter((s) => s.isWellFormed() && s.normalize('NFC') === s && !s.includes('\u0000')),
            attrs,
          ),
          { minLength: 1, maxLength: 6 },
        ),
        fc
          .string({ minLength: 1, maxLength: 20 })
          .filter((s) => s.isWellFormed() && !s.includes('\u0000') && s.normalize('NFC') === s),
        async (rows, name) => {
          const seen = new Set<string>();
          const entities = rows
            .filter(([k]) => !seen.has(k) && !!seen.add(k))
            .map(([key, a]) => ({
              key,
              type: 't',
              typeLabel: 'T',
              name: key,
              attributes: createAttributes(
                Object.fromEntries(
                  Object.entries(a).map(([k, v]) => [k.normalize('NFC'), v.normalize('NFC')]),
                ),
              ),
            }));
          const world = sampleWorld({ name, entities, relationships: [] });
          const r = await buildBackup(
            {
              ...sampleInput(world),
              layout: {},
              scenarios: [],
              results: [],
              reports: [],
              events: [],
            },
            sha256,
          );
          if (!r.ok) return; // NFC collisions of attribute keys are refused, never written
          const back = value(await parseBackup(backupToJson(r.value), sha256));
          expect(back).toEqual(r.value);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('keeps HTML and bidirectional control characters as plain data', async () => {
    const nasty = '<img src=x onerror=alert(1)> \u202Eevil\u202C </script>';
    const world = sampleWorld({
      name: nasty.slice(0, 100),
      entities: [
        {
          key: 'a',
          type: 't',
          typeLabel: 'T',
          name: nasty.slice(0, 100),
          attributes: createAttributes({ [nasty.slice(0, 30)]: nasty }),
        },
      ],
      relationships: [],
    });
    const input = {
      ...sampleInput(world),
      layout: {},
      scenarios: [],
      results: [],
      reports: [],
      events: [],
    };
    const r = value(await buildBackup(input, sha256));
    const back = value(await parseBackup(backupToJson(r), sha256));
    expect(back.world.name).toBe(nasty.slice(0, 100));
    expect(back.entities[0]?.attributes[nasty.slice(0, 30)]).toBe(nasty);
  });

  it('keeps names such as constructor and toString as ordinary keys', async () => {
    const world = sampleWorld({
      entities: [
        {
          key: 'constructor',
          type: 't',
          typeLabel: 'T',
          name: 'N',
          attributes: createAttributes({ toString: 'x', constructor: 'y', hasOwnProperty: 'z' }),
        },
      ],
      relationships: [],
    });
    const input = {
      ...sampleInput(world),
      layout: { constructor: [1, 2] as const },
      scenarios: [],
      results: [],
      reports: [],
      events: [],
    };
    const back = value(
      await parseBackup(backupToJson(value(await buildBackup(input, sha256))), sha256),
    );
    expect(Object.entries(back.entities[0]?.attributes ?? {})).toContainEqual(['toString', 'x']);
    expect(back.layout.positions.constructor).toEqual([1, 2]);
  });
});

describe('checksum', () => {
  it('detects a changed value, a changed checksum and a missing or malformed checksum', async () => {
    const text = backupToJson(await built());
    const changed = text.replace('Backup world', 'Backup w0rld');
    expect(issues(await parseBackup(changed, sha256))).toEqual([
      { field: 'checksum', issue: 'mismatch' },
    ]);
    const file = JSON.parse(text) as { checksum: string };
    const flipped = {
      ...file,
      checksum: `${file.checksum.startsWith('0') ? '1' : '0'}${file.checksum.slice(1)}`,
    };
    expect(issues(await parseBackup(JSON.stringify(flipped), sha256))).toEqual([
      { field: 'checksum', issue: 'mismatch' },
    ]);
    expect(
      issues(
        await parseBackup(
          JSON.stringify({ ...file, checksum: file.checksum.toUpperCase() }),
          sha256,
        ),
      ),
    ).toContainEqual({ field: 'checksum', issue: 'invalid_format' });
    const without: Record<string, unknown> = { ...file };
    delete without.checksum;
    expect(issues(await parseBackup(JSON.stringify(without), sha256))).toContainEqual({
      field: 'checksum',
      issue: 'required',
    });
  });

  it('detects a change in any single member (property over the written text)', async () => {
    const text = backupToJson(await built());
    const positions = [...text.matchAll(/[a-z0-9]/g)].map((m) => m.index);
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...positions.filter((p) => p % 7 === 0)), async (at) => {
        const ch = text[at] ?? 'a';
        const swapped = text.slice(0, at) + (ch === 'q' ? 'z' : 'q') + text.slice(at + 1);
        // Either the structure or the checksum refuses it. A changed file is never accepted.
        const r = await parseBackup(swapped, sha256);
        expect(r.ok).toBe(false);
      }),
      { numRuns: 60 },
    );
  });
});

describe('hostile files', () => {
  const secret = 'SECRET-DO-NOT-ECHO';

  it('rejects a __proto__ key anywhere, including inside attributes and results', async () => {
    const text = backupToJson(await built());
    const at = text.replace('"region":"north"', '"__proto__":"x"');
    expect(issues(await parseBackup(at, sha256))).toEqual([
      { field: '(file)', issue: 'forbidden_key' },
    ]);
    const top = text.replace('"format"', '"__proto__":{"polluted":true},"format"');
    expect(issues(await parseBackup(top, sha256))).toEqual([
      { field: '(file)', issue: 'forbidden_key' },
    ]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('refuses text over the 50 MiB limit before parsing it', async () => {
    const huge = ' '.repeat(MAX_IMPORT_BYTES + 1);
    expect(issues(await parseBackup(huge, sha256))).toEqual([
      { field: '(file)', issue: 'too_large' },
    ]);
    // Multi-byte text is measured in bytes, not characters.
    const wide = '€'.repeat(Math.floor(MAX_IMPORT_BYTES / 3) + 1);
    expect(issues(await parseBackup(wide, sha256))).toEqual([
      { field: '(file)', issue: 'too_large' },
    ]);
  });

  it('refuses deep nesting and invalid JSON', async () => {
    expect(issues(await parseBackup('['.repeat(5000) + ']'.repeat(5000), sha256))[0]?.field).toBe(
      '(file)',
    );
    const deep = '{"a":'.repeat(100) + '1' + '}'.repeat(100);
    expect(issues(await parseBackup(deep, sha256))).toEqual([
      { field: '(file)', issue: 'too_deep' },
    ]);
    expect(issues(await parseBackup('{', sha256))).toEqual([
      { field: '(file)', issue: 'invalid_json' },
    ]);
    expect(issues(await parseBackup('', sha256))).toEqual([
      { field: '(file)', issue: 'invalid_json' },
    ]);
  });

  it('refuses non-object files and wrong format or version', async () => {
    for (const text of ['null', '[]', '1', '"x"']) {
      expect(issues(await parseBackup(text, sha256))).toEqual([
        { field: '(file)', issue: 'must_be_object' },
      ]);
    }
    expect(issues(await parseBackup(await edited((f) => (f.format = 'other')), sha256))).toEqual([
      { field: 'format', issue: 'unsupported_format' },
    ]);
    for (const version of [2, 0, '1', null]) {
      expect(issues(await parseBackup(await edited((f) => (f.version = version)), sha256))).toEqual(
        [{ field: 'version', issue: 'unsupported_version' }],
      );
    }
  });

  it('rejects a file that contains sourceFiles, even with a valid checksum', async () => {
    const text = await edited((f) => (f.sourceFiles = []));
    expect(issues(await parseBackup(text, sha256))).toEqual([
      { field: 'sourceFiles', issue: 'not_supported_in_v1' },
    ]);
    const withFile = await edited(
      (f) =>
        (f.sourceFiles = [
          { role: 'entities', originalName: 'a.csv', sha256: 'x', contentBase64: 'eA==' },
        ]),
    );
    expect(issues(await parseBackup(withFile, sha256))[0]?.issue).toBe('not_supported_in_v1');
  });

  it('rejects unknown members at every level', async () => {
    const cases: [(f: Record<string, unknown>) => void, string][] = [
      [(f) => (f.extra = 1), 'extra'],
      [(f) => (obj(f.world).extra = 1), 'world.extra'],
      [(f) => (first(f, 'entities').extra = 1), 'entities[0].extra'],
      [(f) => (first(f, 'scenarios').worldId = 'w'), 'scenarios[0].worldId'],
      [(f) => (first(f, 'scenarioResults').worldId = 'w'), 'scenarioResults[0].worldId'],
      [(f) => (first(f, 'reports').worldId = 'w'), 'reports[0].worldId'],
      [(f) => (first(f, 'provenance').worldId = 'w'), 'provenance[0].worldId'],
      [(f) => (obj(f.layout).extra = 1), 'layout.extra'],
    ];
    for (const [change, field] of cases) {
      const r = await parseBackup(await edited(change), sha256);
      expect(issues(r)).toContainEqual({ field, issue: 'unknown_field' });
    }
  });

  it('names wrong types by path and never echoes a value', async () => {
    const cases: ((f: Record<string, unknown>) => void)[] = [
      (f) => (f.entities = secret),
      (f) => (f.world = [secret]),
      (f) => (f.exportedAt = secret),
      (f) => (f.appVersion = 5),
      (f) => (obj(f.world).name = { secret }),
      (f) => (obj(f.world).isSynthetic = secret),
      (f) => ((f.entities as unknown[])[0] = secret),
      (f) => (first(f, 'entities').attributes = { k: secret.length }),
      (f) => (f.layout = { positions: { a: [secret, 1] } }),
      (f) => (first(f, 'scenarios').changes = secret),
      (f) => (first(f, 'scenarioResults').result = [secret]),
      (f) => (first(f, 'reports').report = secret),
      (f) => (first(f, 'provenance').transactions = secret),
      (f) => (first(f, 'provenance').salt = secret),
    ];
    for (const change of cases) {
      const r = await parseBackup(await edited(change), sha256);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain(secret);
    }
  });

  it('checks references and duplicates', async () => {
    const field = async (change: (f: Record<string, unknown>) => void) =>
      issues(await parseBackup(await edited(change), sha256));
    expect(await field((f) => (first(f, 'relationships').destination = 'zz'))).toContainEqual({
      field: 'relationships[0].destination',
      issue: 'unknown_entity',
    });
    expect(
      await field((f) => (obj(arr(first(f, 'scenarios').changes)[0]).entityKey = 'zz')),
    ).toContainEqual({ field: 'scenarios[0].changes[0].entityKey', issue: 'unknown_entity' });
    expect(await field((f) => (first(f, 'scenarioResults').scenarioId = 'nope'))).toContainEqual({
      field: 'scenarioResults[0].scenarioId',
      issue: 'unknown_scenario',
    });
    expect(await field((f) => (first(f, 'reports').scenarioResultId = 'nope'))).toContainEqual({
      field: 'reports[0].scenarioResultId',
      issue: 'unknown_result',
    });
    expect(await field((f) => (f.layout = { positions: { zz: [1, 1] } }))).toContainEqual({
      field: 'layout.positions[0]',
      issue: 'unknown_entity',
    });
    expect(
      await field(
        (f) => (f.entities = [...(f.entities as unknown[]), (f.entities as unknown[])[0]]),
      ),
    ).toContainEqual({ field: 'entities[3].key', issue: 'duplicate' });
    expect(
      await field(
        (f) => (f.scenarios = [...(f.scenarios as unknown[]), (f.scenarios as unknown[])[0]]),
      ),
    ).toContainEqual({ field: 'scenarios[1].id', issue: 'duplicate' });
    expect(
      await field((f) => arr(first(f, 'provenance').transactions).push({ ...tx0(f) })),
    ).toContainEqual({ field: 'provenance[0].transactions[2].id', issue: 'duplicate' });
    const dup = await field(
      (f) =>
        (f.provenance = [
          ...(f.provenance as unknown[]),
          { ...first(f, 'provenance'), id: 'event-2' },
        ]),
    );
    expect(dup).toContainEqual({ field: 'provenance[1].eventHash', issue: 'duplicate' });
  });

  it('applies the model rules to facts: restored needs pending, hashes and addresses are hex', async () => {
    const field = async (change: (f: Record<string, unknown>) => void) =>
      issues(await parseBackup(await edited(change), sha256));
    const tx = tx0;
    expect(await field((f) => (tx(f).restored = true))).toContainEqual({
      field: 'provenance[0].transactions[0].receipt',
      issue: 'restored_must_be_pending',
    });
    expect(await field((f) => (tx(f).txHash = '0xZZ'))).toContainEqual({
      field: 'provenance[0].transactions[0].txHash',
      issue: 'invalid_hash',
    });
    expect(await field((f) => (tx(f).chainId = 1))).toContainEqual({
      field: 'provenance[0].transactions[0].chainId',
      issue: 'unsupported',
    });
    expect(await field((f) => (tx(f).sourceFile = 'x'))).toContainEqual({
      field: 'provenance[0].transactions[0].sourceFile',
      issue: 'unknown_field',
    });
    expect(
      await field((f) => (first(f, 'provenance').canonicalJson = '{"__proto__":1}')),
    ).toContainEqual({ field: 'provenance[0].canonicalJson', issue: 'invalid_canonical_json' });
  });

  it('refuses a stored result or report whose JSON is not the codec format', async () => {
    const field = async (change: (f: Record<string, unknown>) => void) =>
      issues(await parseBackup(await edited(change), sha256));
    expect(await field((f) => (obj(first(f, 'scenarioResults').result).format = 2))).toContainEqual(
      { field: 'scenarioResults[0].result.format', issue: 'unsupported' },
    );
    expect(await field((f) => (obj(first(f, 'scenarioResults').result).extra = 1))).toContainEqual({
      field: 'scenarioResults[0].result.extra',
      issue: 'unknown_field',
    });
    expect(
      await field((f) => (obj(first(f, 'reports').report).disruptionType = 'x')),
    ).toContainEqual({
      field: 'reports[0].report.disruptionType',
      issue: 'invalid_value',
    });
  });

  it('refuses layout fractions and non-integer or huge numbers', async () => {
    const field = async (change: (f: Record<string, unknown>) => void) =>
      issues(await parseBackup(await edited(change, false), sha256));
    expect(await field((f) => (f.layout = { positions: { a: [1.5, 2] } }))).toContainEqual({
      field: 'layout.positions[0]',
      issue: 'must_be_integer_pair',
    });
    expect(await field((f) => (f.layout = { positions: { a: [1e300, 2] } }))).toContainEqual({
      field: 'layout.positions[0]',
      issue: 'must_be_integer_pair',
    });
    expect(await field((f) => (f.exportedAt = 1.5))).toContainEqual({
      field: 'exportedAt',
      issue: 'invalid_number',
    });
    expect(await field((f) => (f.exportedAt = -1))).toContainEqual({
      field: 'exportedAt',
      issue: 'invalid_number',
    });
  });

  it('limits the number of rows and of listed issues', async () => {
    expect(
      issues(
        await parseBackup(
          await edited((f) => (f.entities = Array.from({ length: 50_001 }, () => null)), false),
          sha256,
        ),
      ),
    ).toContainEqual({ field: 'entities', issue: 'too_many_rows' });
    const many = await edited((f) => (f.entities = Array.from({ length: 500 }, () => 7)), false);
    const list = issues(await parseBackup(many, sha256));
    expect(list.length).toBe(MAX_ISSUES + 1);
    expect(list[list.length - 1]).toEqual({ field: '(file)', issue: 'too_many_issues' });
  });

  it('reports keys that collide after normalization as not computable, not as a crash', async () => {
    const text = await edited((f) => {
      first(f, 'entities').attributes = {
        '\u00e9': 'a',
        'e\u0301': 'b',
      };
    }, false);
    const r = await validateBackup(JSON.parse(text), sha256);
    expect(issues(r)).toEqual([{ field: 'checksum', issue: 'not_computable' }]);
  });

  it('does not retain or modify the parsed input', async () => {
    const parsed = JSON.parse(backupToJson(await built())) as Record<string, unknown>;
    const before = JSON.stringify(parsed);
    value(await validateBackup(parsed, sha256));
    expect(JSON.stringify(parsed)).toBe(before);
  });
});
