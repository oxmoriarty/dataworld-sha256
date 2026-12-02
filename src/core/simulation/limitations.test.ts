import { describe, expect, it } from 'vitest';
import { ALTERNATIVES_STRUCTURAL_STATEMENT as FromAlternatives } from './alternatives';
import { findForbiddenTerms, FORBIDDEN_RESULT_TERMS, R14_FORBIDDEN_TERMS } from './forbiddenTerms';
import {
  ALTERNATIVES_STRUCTURAL_STATEMENT,
  buildLimitations,
  excludedTypesStatement,
  LIMITATION_AFFECTED_MEANING,
  LIMITATION_CONNECTIVITY_ONLY,
  LIMITATION_NO_OPERATIONAL_DATA,
  LIMITATION_OFFLINE_OUTGOING,
  syntheticStatement,
} from './limitations';

describe('limitations statements (R-6.7)', () => {
  it('(a) to (d) are verbatim', () => {
    expect(LIMITATION_CONNECTIVITY_ONLY).toBe('Results reflect network connectivity only.');
    expect(LIMITATION_NO_OPERATIONAL_DATA).toBe(
      'No inventory, capacity, lead time, demand, or financial data is modelled.',
    );
    expect(LIMITATION_OFFLINE_OUTGOING).toBe(
      'All outgoing relationships of an offline entity are treated as unavailable.',
    );
    expect(LIMITATION_AFFECTED_MEANING).toBe(
      'Affected means reachable downstream; it does not mean production or deliveries will stop.',
    );
  });

  it('(e) lists excluded types sorted and unique, and is null when none', () => {
    expect(excludedTypesStatement(['supplies', 'owns', 'supplies'])).toBe(
      'Relationship types excluded from propagation: owns, supplies.',
    );
    expect(excludedTypesStatement([])).toBeNull();
  });

  it('(f) appears only for synthetic datasets', () => {
    expect(syntheticStatement(true)).toBe('This dataset is synthetic.');
    expect(syntheticStatement(false)).toBeNull();
  });

  it('builds the ordered list with all six statements', () => {
    expect(buildLimitations({ excludedTypes: ['owns'], isSynthetic: true })).toEqual([
      LIMITATION_CONNECTIVITY_ONLY,
      LIMITATION_NO_OPERATIONAL_DATA,
      LIMITATION_OFFLINE_OUTGOING,
      LIMITATION_AFFECTED_MEANING,
      'Relationship types excluded from propagation: owns.',
      'This dataset is synthetic.',
    ]);
  });

  it('omits (e) and (f) when they do not apply', () => {
    expect(buildLimitations({ excludedTypes: [], isSynthetic: false })).toHaveLength(4);
    expect(buildLimitations({ excludedTypes: [], isSynthetic: true })).toHaveLength(5);
  });

  it('is deterministic', () => {
    const input = { excludedTypes: ['b', 'a'], isSynthetic: true };
    expect(buildLimitations(input)).toEqual(buildLimitations({ ...input }));
  });

  it('contains no forbidden wording, including backup and guaranteed redundancy', () => {
    const all = [
      ...buildLimitations({ excludedTypes: ['owns', 'supplies'], isSynthetic: true }),
      ALTERNATIVES_STRUCTURAL_STATEMENT,
    ].join('\n');
    expect(findForbiddenTerms(all)).toEqual([]);
  });

  it('keeps one structural statement and the term lists consistent', () => {
    expect(FromAlternatives).toBe(ALTERNATIVES_STRUCTURAL_STATEMENT);
    expect(FORBIDDEN_RESULT_TERMS).toEqual([
      ...R14_FORBIDDEN_TERMS,
      'backup',
      'guaranteed redundancy',
    ]);
  });
});
