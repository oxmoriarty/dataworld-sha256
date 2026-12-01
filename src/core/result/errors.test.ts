import { describe, expect, it } from 'vitest';
import {
  conflict,
  integrity,
  internal,
  notFound,
  permissionDenied,
  unavailable,
  validation,
  type AppError,
  type ResourceKind,
} from './errors';
import { assertNever } from './result';

function describeError(e: AppError): string {
  switch (e.kind) {
    case 'not_found':
      return `nf:${e.resource}`;
    case 'validation':
      return `v:${String(e.issues.length)}`;
    case 'conflict':
      return `c:${e.reason}`;
    case 'unavailable':
    case 'permission_denied':
    case 'internal':
      return e.kind;
    case 'integrity':
      return `i:${e.resource}`;
    default:
      return assertNever(e);
  }
}

describe('AppError constructors', () => {
  it('build every kind with a fixed message', () => {
    const all: AppError[] = [
      notFound('world', 'secret-id'),
      validation([{ field: 'name', issue: 'required' }]),
      conflict('scenario', 'revision_mismatch'),
      unavailable(),
      permissionDenied(),
      integrity('provenance_event', 'secret-id'),
      internal(),
    ];
    expect(all.map((e) => e.kind)).toEqual([
      'not_found',
      'validation',
      'conflict',
      'unavailable',
      'permission_denied',
      'integrity',
      'internal',
    ]);
    for (const e of all) {
      expect(e.message.length).toBeGreaterThan(0);
      expect(e.message).not.toContain('secret-id');
    }
  });

  it('omits id when not given', () => {
    expect('id' in notFound('world')).toBe(false);
    expect(notFound('world', 'x')).toMatchObject({ id: 'x' });
    expect('id' in integrity('world')).toBe(false);
  });

  it('supports exhaustive switches', () => {
    expect(describeError(conflict('world', 'already_exists'))).toBe('c:already_exists');
    expect(describeError(notFound('anchor_transaction'))).toBe('nf:anchor_transaction');
  });

  it('rejects unknown resources and reasons at compile time', () => {
    // @ts-expect-error not a known resource
    notFound('user');
    // @ts-expect-error not a known reason
    conflict('world', 'locked');
    const resources: ResourceKind[] = [
      'world',
      'scenario',
      'provenance_event',
      'anchor_transaction',
      'verification_check',
    ];
    expect(resources).toHaveLength(5);
  });

  it('narrows by kind', () => {
    const e = conflict('world', 'already_exists') as AppError;
    if (e.kind === 'conflict') {
      const reason: 'already_exists' | 'revision_mismatch' | 'invalid_transition' = e.reason;
      expect(reason).toBe('already_exists');
      expect(Object.keys(e)).not.toContain('issues');
      // @ts-expect-error issues exists only on validation errors
      expect(e.issues).toBeUndefined();
    }
  });
});
