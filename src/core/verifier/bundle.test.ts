import { describe, expect, it } from 'vitest';
import {
  FIXTURE_DATASET_SNAPSHOT_HASH,
  FIXTURE_DATASET_SNAPSHOT_JSON,
  FIXTURE_SALT,
} from '../../testing/eventFixtures';
import {
  BUNDLE_FORMAT,
  MAX_BUNDLE_BYTES,
  buildVerificationBundle,
  parseVerificationBundle,
  serializeVerificationBundle,
  type BundleInput,
} from './bundle';

const BASE: BundleInput = {
  eventType: 'dataset_snapshot',
  canonicalJson: FIXTURE_DATASET_SNAPSHOT_JSON,
  salt: FIXTURE_SALT,
  eventHash: FIXTURE_DATASET_SNAPSHOT_HASH,
  chainId: 84532,
  contract: '0x1234567890abcdef1234567890abcdef12345678',
  submitter: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
  transactions: [{ txHash: `0x${'ab'.repeat(32)}`, blockNumber: '12345' }],
};

function file(overrides: Record<string, unknown> = {}, drop: string[] = []): string {
  const built = buildVerificationBundle(BASE);
  if (!built.ok) throw new Error('fixture must build');
  const obj: Record<string, unknown> = { ...built.value, ...overrides };
  return JSON.stringify(Object.fromEntries(Object.entries(obj).filter(([k]) => !drop.includes(k))));
}

function issues(text: string): string[] {
  const r = parseVerificationBundle(text);
  if (r.ok) throw new Error('expected rejection');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

describe('bundle round trip', () => {
  it('serialize then parse returns the same bundle, with the closed field set', () => {
    const built = buildVerificationBundle(BASE);
    if (!built.ok) throw new Error('build failed');
    expect(Object.keys(built.value)).toEqual([
      'format',
      'version',
      'eventType',
      'canonicalJson',
      'salt',
      'eventHash',
      'chainId',
      'contract',
      'submitter',
      'transactions',
      'instructions',
    ]);
    const parsed = parseVerificationBundle(serializeVerificationBundle(built.value));
    expect(parsed).toEqual({ ok: true, value: built.value });
    expect(built.value.format).toBe(BUNDLE_FORMAT);
    expect(built.value.canonicalJson).toBe(FIXTURE_DATASET_SNAPSHOT_JSON);
  });

  it('transactions may be empty or lack a block number', () => {
    expect(parseVerificationBundle(file({ transactions: [] })).ok).toBe(true);
    expect(parseVerificationBundle(file({ transactions: [{ txHash: BASE.eventHash }] })).ok).toBe(
      true,
    );
  });

  it('accepts a byte order mark', () => {
    expect(parseVerificationBundle(`\uFEFF${file()}`).ok).toBe(true);
  });
});

describe('strict validation', () => {
  it('rejects text over 1 MiB, by bytes not characters', () => {
    expect(issues(' '.repeat(MAX_BUNDLE_BYTES + 1))).toEqual(['bundle:too_large']);
    // 400k three-byte characters are 1.2 MB but only 400k UTF-16 units.
    expect(issues('€'.repeat(400_000))).toEqual(['bundle:too_large']);
  });

  it.each(['', 'not json', '[]', 'null', '"x"', '42'])('rejects %j', (text) => {
    expect(parseVerificationBundle(text).ok).toBe(false);
  });

  it('rejects unknown format and version', () => {
    expect(issues(file({ format: 'other' }))).toEqual(['format:unsupported_format']);
    expect(issues(file({ version: 2 }))).toEqual(['version:unsupported_version']);
  });

  it.each([
    ['userId', 'u-1'],
    ['user_id', 'u-1'],
    ['worldId', 'w-1'],
    ['world_id', 'w-1'],
    ['id', 'e-1'],
    ['name', 'Acme'],
    ['email', 'a@b.example'],
    ['ownerEmail', 'a@b.example'],
  ])('rejects an extra top-level field %s (no Supabase ids, names or emails)', (key, value) => {
    expect(issues(file({ [key]: value }))).toEqual(['bundle:unexpected_field']);
  });

  it('rejects extra fields inside a transaction', () => {
    expect(issues(file({ transactions: [{ txHash: BASE.eventHash, userId: 'u' }] }))).toEqual([
      'transactions[0].:unexpected_field',
    ]);
  });

  it('rejects missing fields', () => {
    expect(issues(file({}, ['salt', 'chainId']))).toEqual(['salt:missing', 'chainId:missing']);
  });

  it.each([
    ['salt', '0x12'],
    ['salt', `0x${'AB'.repeat(32)}`],
    ['eventHash', 'abc'],
    ['eventHash', `0x${'g'.repeat(64)}`],
    ['contract', '0x12'],
    ['contract', `0x${'AB'.repeat(20)}`],
    ['submitter', `0x${'a'.repeat(41)}`],
    ['chainId', '84532'],
    ['chainId', 1.5],
    ['chainId', 0],
    ['chainId', -1],
    ['eventType', 'other'],
    ['instructions', 5],
    ['instructions', 'x'.repeat(2001)],
  ])('rejects invalid %s = %j', (field, value) => {
    expect(issues(file({ [field]: value }))).toEqual([`${field}:invalid`]);
  });

  it('checks every transaction', () => {
    expect(issues(file({ transactions: [{ txHash: 'nope' }] }))).toEqual([
      'transactions[0].txHash:invalid',
    ]);
    expect(
      issues(file({ transactions: [{ txHash: BASE.eventHash, blockNumber: '0x10' }] })),
    ).toEqual(['transactions[0].blockNumber:invalid']);
    expect(issues(file({ transactions: 'x' }))).toEqual(['transactions:invalid']);
    expect(
      issues(
        file({ transactions: Array.from({ length: 51 }, () => ({ txHash: BASE.eventHash })) }),
      ),
    ).toEqual(['transactions:too_many']);
  });
});

describe('prototype-safe parsing', () => {
  it('rejects __proto__ at the top level of the file', () => {
    const text = file().replace('{', '{"__proto__":{"polluted":true},');
    expect(issues(text)).toEqual(['bundle:forbidden_key']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects __proto__ inside canonicalJson', () => {
    expect(issues(file({ canonicalJson: '{"__proto__":{"x":1}}' }))).toEqual([
      'canonicalJson:forbidden_key',
    ]);
  });

  it('rejects canonicalJson that is not a JSON object', () => {
    expect(issues(file({ canonicalJson: '[1]' }))).toEqual(['canonicalJson:not_an_object']);
    expect(issues(file({ canonicalJson: '{oops' }))).toEqual(['canonicalJson:invalid_json']);
    expect(issues(file({ canonicalJson: '' }))).toEqual(['canonicalJson:invalid']);
  });

  it('does not accept a payload that was modified: that is for verification to flag', () => {
    const tampered = FIXTURE_DATASET_SNAPSHOT_JSON.replace('"entities":2', '"entities":3');
    expect(parseVerificationBundle(file({ canonicalJson: tampered })).ok).toBe(true);
  });

  it('error issues never echo input values', () => {
    const r = parseVerificationBundle(file({ secretField: 'hunter2', salt: 'hunter2' }));
    expect(JSON.stringify(r)).not.toContain('hunter2');
    expect(JSON.stringify(r)).not.toContain('secretField');
  });
});

describe('building', () => {
  it('refuses invalid input', () => {
    expect(buildVerificationBundle({ ...BASE, salt: 'x' }).ok).toBe(false);
  });
});
