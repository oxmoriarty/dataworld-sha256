import { describe, expect, it } from 'vitest';
import {
  makeEvent,
  makeScenario,
  makeTransaction,
  makeVerification,
  makeWorld,
} from '../../testing/repository-contract/fixtures';
import type { ValidationError } from '../result';
import {
  validateAnchorTx,
  validateNewProvenanceEvent,
  validateNewScenario,
  validateNewWorld,
  validateReceiptUpdate,
  validateScenarioPatch,
  validateVerificationCheck,
  validateWorldMetadataPatch,
} from './validate';

function fields(r: { ok: boolean; error?: ValidationError }): string[] {
  return r.error?.issues.map((i) => i.field) ?? [];
}

function failure(r: { ok: true } | { ok: false; error: ValidationError }): ValidationError {
  if (r.ok) throw new Error('expected failure');
  return r.error;
}

describe('validateNewWorld', () => {
  it('accepts a valid world', () => {
    expect(validateNewWorld(makeWorld()).ok).toBe(true);
  });

  it.each([
    ['empty name', { name: '' }, 'name'],
    ['long name', { name: 'x'.repeat(121) }, 'name'],
    ['long description', { description: 'x'.repeat(2001) }, 'description'],
    ['empty source label', { sourceLabel: '' }, 'sourceLabel'],
    ['schema version', { schemaVersion: 2 as never }, 'schemaVersion'],
    ['bad dataset hash', { datasetHash: '0x1' as never }, 'datasetHash'],
    ['non-string flow type', { flowTypes: [1] as never }, 'flowTypes'],
  ])('rejects %s', (_n, patch, field) => {
    expect(fields(validateNewWorld(makeWorld(patch)))).toContain(field);
  });

  it('accepts boundary lengths', () => {
    expect(
      validateNewWorld(makeWorld({ name: 'x'.repeat(120), description: 'y'.repeat(2000) })).ok,
    ).toBe(true);
  });

  it('limits the serialized attributes of an entity and of a relationship to 8192 bytes (R-2.5 AC3)', () => {
    const w = makeWorld();
    const first = <T extends object>(list: readonly T[]): T => {
      const [head] = list;
      if (head === undefined) throw new Error('empty list');
      return head;
    };
    // {"k":"..."} is 8 bytes of structure around the value.
    const atLimit = Object.assign(Object.create(null) as Record<string, string>, {
      k: 'x'.repeat(8192 - 8),
    });
    const over = Object.assign(Object.create(null) as Record<string, string>, {
      k: 'x'.repeat(8192 - 7),
    });
    const withEntity = (attributes: Record<string, string>) =>
      makeWorld({
        entities: [{ ...first(w.entities), attributes }, ...w.entities.slice(1)],
      });
    const withRelationship = (attributes: Record<string, string>) =>
      makeWorld({
        relationships: [{ ...first(w.relationships), attributes }, ...w.relationships.slice(1)],
      });
    expect(validateNewWorld(withEntity(atLimit)).ok).toBe(true);
    expect(fields(validateNewWorld(withEntity(over)))).toEqual(['entities[0].attributes']);
    expect(validateNewWorld(withRelationship(atLimit)).ok).toBe(true);
    expect(fields(validateNewWorld(withRelationship(over)))).toEqual([
      'relationships[0].attributes',
    ]);
    // Bytes, not characters: 3-byte characters reach the limit sooner.
    expect(
      fields(validateNewWorld(withEntity({ k: '€'.repeat(Math.floor((8192 - 8) / 3) + 1) }))),
    ).toEqual(['entities[0].attributes']);
  });

  it('rejects duplicate entity and relationship keys and unknown endpoints', () => {
    const w = makeWorld();
    const dupE = makeWorld({
      entities: [...w.entities, ...w.entities.slice(0, 1)],
    });
    expect(fields(validateNewWorld(dupE))).toContain('entities[3].key');
    const dupR = makeWorld({
      relationships: [...w.relationships, ...w.relationships.slice(0, 1)],
    });
    expect(fields(validateNewWorld(dupR))).toContain('relationships[2].key');
    const badEnd = makeWorld({
      relationships: [
        { key: 'r', type: 't', typeLabel: 'T', source: 'a', destination: 'zz', attributes: {} },
      ],
    });
    expect(fields(validateNewWorld(badEnd))).toContain('relationships[0].destination');
  });

  it('rejects entity keys outside 1..200 and non-string attributes', () => {
    const e = { key: '', type: 't', typeLabel: 'T', name: 'n', attributes: {} };
    expect(fields(validateNewWorld(makeWorld({ entities: [e], relationships: [] })))).toContain(
      'entities[0].key',
    );
    const long = { ...e, key: 'k'.repeat(201) };
    expect(fields(validateNewWorld(makeWorld({ entities: [long], relationships: [] })))).toContain(
      'entities[0].key',
    );
    const attr = { ...e, key: 'k', attributes: { a: 1 as never } };
    expect(fields(validateNewWorld(makeWorld({ entities: [attr], relationships: [] })))).toContain(
      'entities[0].attributes',
    );
  });

  it('rejects non-objects and never echoes values', () => {
    expect(validateNewWorld(null).ok).toBe(false);
    expect(validateNewWorld('str').ok).toBe(false);
    const secret = 'TOP-SECRET-VALUE';
    const e = failure(validateNewWorld(makeWorld({ name: '', description: secret.repeat(300) })));
    expect(JSON.stringify(e)).not.toContain(secret);
    expect(e.issues.every((i) => /^[a-z_]+$/.test(i.issue))).toBe(true);
  });
});

describe('validateWorldMetadataPatch', () => {
  it('accepts partial patches including null description', () => {
    expect(validateWorldMetadataPatch({ name: 'x' }).ok).toBe(true);
    expect(validateWorldMetadataPatch({ description: null }).ok).toBe(true);
    expect(validateWorldMetadataPatch({ flowTypes: ['a'] }).ok).toBe(true);
  });

  it('rejects empty and invalid patches', () => {
    expect(fields(validateWorldMetadataPatch({}))).toEqual(['patch']);
    expect(validateWorldMetadataPatch({ name: '' }).ok).toBe(false);
    expect(validateWorldMetadataPatch({ name: 'x'.repeat(121) }).ok).toBe(false);
    expect(validateWorldMetadataPatch({ description: 'x'.repeat(2001) }).ok).toBe(false);
    expect(validateWorldMetadataPatch({ flowTypes: 'a' }).ok).toBe(false);
    expect(validateWorldMetadataPatch(undefined).ok).toBe(false);
  });
});

describe('scenario validation', () => {
  it('accepts a valid scenario and patch', () => {
    expect(validateNewScenario(makeScenario()).ok).toBe(true);
    expect(validateScenarioPatch({ name: 'n' }).ok).toBe(true);
    expect(validateScenarioPatch({ changes: [] }).ok).toBe(true);
  });

  it('rejects bad names, changes and empty patches', () => {
    expect(fields(validateNewScenario(makeScenario({ name: '' })))).toContain('name');
    expect(fields(validateNewScenario(makeScenario({ name: 'x'.repeat(121) })))).toContain('name');
    const bad = makeScenario({ changes: [{ kind: 'x', entityKey: '', state: 'online' } as never] });
    expect(fields(validateNewScenario(bad))).toEqual(
      expect.arrayContaining(['changes[0].kind', 'changes[0].state', 'changes[0].entityKey']),
    );
    expect(fields(validateScenarioPatch({}))).toEqual(['patch']);
    expect(validateScenarioPatch({ changes: 'x' }).ok).toBe(false);
    expect(validateNewScenario(5).ok).toBe(false);
  });
});

describe('validateNewProvenanceEvent', () => {
  it('accepts valid events including a null world', () => {
    expect(validateNewProvenanceEvent(makeEvent('1')).ok).toBe(true);
    expect(validateNewProvenanceEvent(makeEvent('1', { worldId: null, entityKey: 'a' })).ok).toBe(
      true,
    );
  });

  it.each([
    ['type', { type: 'other' as never }, 'type'],
    ['schema', { schemaVersion: 2 as never }, 'schemaVersion'],
    ['json', { canonicalJson: '' }, 'canonicalJson'],
    ['salt case', { salt: '0xABCD' as never }, 'salt'],
    ['salt prefix', { salt: 'abcd' as never }, 'salt'],
    ['hash length', { eventHash: '0x12' as never }, 'eventHash'],
    ['hash case', { eventHash: `0x${'A'.repeat(64)}` as never }, 'eventHash'],
    ['world', { worldId: '' }, 'worldId'],
  ])('rejects bad %s', (_n, patch, field) => {
    expect(fields(validateNewProvenanceEvent(makeEvent('1', patch)))).toContain(field);
  });
});

describe('validateAnchorTx', () => {
  it('accepts valid transactions', () => {
    expect(validateAnchorTx(makeTransaction('1')).ok).toBe(true);
    expect(
      validateAnchorTx(makeTransaction('1', { receipt: 'success', blockNumber: '12' })).ok,
    ).toBe(true);
    expect(validateAnchorTx(makeTransaction('1', { restored: true })).ok).toBe(true);
    expect(
      validateAnchorTx(makeTransaction('1', { restored: false, receipt: 'reverted' })).ok,
    ).toBe(true);
  });

  it.each(['success', 'reverted', 'dropped'] as const)(
    'rejects a restored transaction with receipt %s, without echoing values',
    (receipt) => {
      const r = validateAnchorTx(
        makeTransaction('1', { receipt, blockNumber: '12', restored: true }),
      );
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.kind).toBe('validation');
        expect(r.error.issues).toEqual([{ field: 'receipt', issue: 'restored_must_be_pending' }]);
        expect(JSON.stringify(r.error)).not.toContain('12');
      }
    },
  );

  it('reports only the receipt issue once for a restored transaction with an unknown receipt', () => {
    const r = validateAnchorTx(makeTransaction('1', { receipt: 'ok' as never, restored: true }));
    expect(r.ok ? [] : r.error.issues.map((i) => i.issue)).not.toContain(
      'restored_must_be_pending',
    );
  });

  it.each([
    ['chain', { chainId: 1 as never }, 'chainId'],
    ['upper-case address', { contract: `0x${'A'.repeat(40)}` as never }, 'contract'],
    ['short submitter', { submitter: '0x12' as never }, 'submitter'],
    ['hash', { txHash: '0xabc' as never }, 'txHash'],
    ['receipt', { receipt: 'ok' as never }, 'receipt'],
    ['block', { blockNumber: '1x' }, 'blockNumber'],
    ['time', { submittedAt: -1 }, 'submittedAt'],
    ['restored', { restored: 'yes' as never }, 'restored'],
  ])('rejects bad %s', (_n, patch, field) => {
    expect(fields(validateAnchorTx(makeTransaction('1', patch)))).toContain(field);
  });
});

describe('validateVerificationCheck and validateReceiptUpdate', () => {
  it('accepts valid values', () => {
    expect(validateVerificationCheck(makeVerification('1', { onchainTimestamp: '99' })).ok).toBe(
      true,
    );
    expect(validateVerificationCheck(makeVerification('1', { restored: true })).ok).toBe(true);
    expect(validateVerificationCheck(makeVerification('1', { restored: false })).ok).toBe(true);
    expect(validateReceiptUpdate({ receipt: 'success', blockNumber: '5' }).ok).toBe(true);
    expect(validateReceiptUpdate({ receipt: 'dropped' }).ok).toBe(true);
  });

  it('rejects invalid values', () => {
    expect(
      fields(validateVerificationCheck(makeVerification('1', { result: 'x' as never }))),
    ).toContain('result');
    expect(
      fields(validateVerificationCheck(makeVerification('1', { blockNumber: '-1' }))),
    ).toContain('blockNumber');
    expect(
      fields(validateVerificationCheck(makeVerification('1', { chainId: 2 as never }))),
    ).toContain('chainId');
    expect(
      fields(validateVerificationCheck(makeVerification('1', { onchainTimestamp: 'x' }))),
    ).toContain('onchainTimestamp');
    expect(
      fields(validateVerificationCheck(makeVerification('1', { restored: 'yes' as never }))),
    ).toContain('restored');
    expect(
      fields(validateVerificationCheck(makeVerification('1', { restored: 0 as never }))),
    ).toContain('restored');
    expect(validateReceiptUpdate({ receipt: 'pending' }).ok).toBe(false);
    expect(validateReceiptUpdate({ receipt: 'success', blockNumber: 'x' }).ok).toBe(false);
    expect(validateReceiptUpdate(null).ok).toBe(false);
  });
});
