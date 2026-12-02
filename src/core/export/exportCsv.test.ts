import { describe, expect, it } from 'vitest';
import { createAttributes, deepFreeze, frozenCopy } from '../model';
import type { World } from '../model/types';
import { exportWorldCsv, quoteCsvCell } from './exportCsv';
import { guardCell, unguardCell } from './formulaGuard';

const world = (overrides: Partial<World> = {}): World => ({
  id: 'w',
  name: 'W',
  sourceLabel: 'Test',
  isSynthetic: false,
  schemaVersion: 1,
  flowTypes: ['goods'],
  entities: [
    {
      key: 'a',
      type: 'supplier',
      typeLabel: 'Supplier',
      name: 'Alpha, Inc.',
      description: 'He said "hi"\nsecond line',
      attributes: createAttributes([['note', 'x']]),
    },
    {
      key: 'b',
      type: 'unknown',
      typeLabel: 'unknown',
      name: 'b',
      attributes: createAttributes([['note', '']]),
    },
  ],
  relationships: [
    {
      key: 'r1',
      type: 'supplies',
      typeLabel: 'supplies',
      source: 'a',
      destination: 'b',
      attributes: createAttributes([]),
    },
  ],
  createdAt: 1,
  revision: 1,
  ...overrides,
});

describe('quoteCsvCell', () => {
  it('quotes commas, quotes, CR and LF and doubles inner quotes', () => {
    expect(quoteCsvCell('plain')).toBe('plain');
    expect(quoteCsvCell('a,b')).toBe('"a,b"');
    expect(quoteCsvCell('say "x"')).toBe('"say ""x"""');
    expect(quoteCsvCell('a\nb')).toBe('"a\nb"');
    expect(quoteCsvCell('a\rb')).toBe('"a\rb"');
  });
});

describe('formula guard', () => {
  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=x', '\r=x'])('prefixes a quote for %j', (v) => {
    expect(guardCell(v)).toBe(`'${v}`);
    expect(unguardCell(guardCell(v))).toBe(v);
  });
  it('quotes values that already look guarded so the guard is reversible', () => {
    expect(guardCell("'=x")).toBe("''=x");
    expect(unguardCell("''=x")).toBe("'=x");
    expect(guardCell("''-1")).toBe("'''-1");
  });
  it('leaves other values alone in both directions', () => {
    for (const v of ['', 'abc', "'abc", "'", "''", 'a=b', "x'=y"]) {
      expect(guardCell(v)).toBe(v);
      expect(unguardCell(v)).toBe(v);
    }
  });
});

describe('exportWorldCsv', () => {
  it('writes the importer columns, CRLF rows and RFC 4180 quoting', () => {
    const { entitiesCsv, relationshipsCsv } = exportWorldCsv(world());
    expect(entitiesCsv).toBe(
      'id,type,name,description,note\r\n' +
        'a,Supplier,"Alpha, Inc.","He said ""hi""\nsecond line",x\r\n' +
        'b,unknown,b,,\r\n',
    );
    expect(relationshipsCsv).toBe(
      'source id,destination id,relationship type,relationship id\r\na,b,supplies,r1\r\n',
    );
  });

  it('prefixes a single quote to cells that start with = + - @ tab or CR', () => {
    const w = world({
      entities: ['=1+1', '+1', '-1', '@a', '\tt', '\rr'].map((v, i) => ({
        key: `k${String(i)}`,
        type: 'x',
        typeLabel: 'x',
        name: v,
        attributes: createAttributes([['=attr', v]]),
      })),
      relationships: [],
    });
    const { entitiesCsv } = exportWorldCsv(w);
    expect(entitiesCsv.split('\r\n')[0]).toBe("id,type,name,description,'=attr");
    expect(entitiesCsv).toContain("k0,x,'=1+1,,'=1+1\r\n");
    expect(entitiesCsv).toContain("k1,x,'+1,,'+1\r\n");
    expect(entitiesCsv).toContain("k2,x,'-1,,'-1\r\n");
    expect(entitiesCsv).toContain("k3,x,'@a,,'@a\r\n");
    expect(entitiesCsv).toContain("k4,x,'\tt,,'\tt\r\n");
    expect(entitiesCsv).toContain('k5,x,"\'\rr",,"\'\rr"\r\n');
  });

  it('guards ids and relationship cells too', () => {
    const w = world({
      relationships: [
        {
          key: '=rel',
          type: 'x',
          typeLabel: '-x',
          source: 'a',
          destination: 'b',
          attributes: createAttributes([]),
        },
      ],
    });
    expect(exportWorldCsv(w).relationshipsCsv).toContain("a,b,'-x,'=rel\r\n");
  });

  it('is deterministic and does not mutate a frozen World', () => {
    const frozen = deepFreeze(frozenCopy(world()));
    const before = JSON.stringify(frozen);
    const one = exportWorldCsv(frozen);
    const two = exportWorldCsv(frozen);
    expect(one).toEqual(two);
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it('orders attribute columns by code unit and fills gaps with empty cells', () => {
    const w = world({
      entities: [
        {
          key: 'a',
          type: 't',
          typeLabel: 't',
          name: 'a',
          attributes: createAttributes([['z', '1']]),
        },
        {
          key: 'b',
          type: 't',
          typeLabel: 't',
          name: 'b',
          attributes: createAttributes([['B', '2']]),
        },
      ],
      relationships: [],
    });
    expect(exportWorldCsv(w).entitiesCsv).toBe(
      'id,type,name,description,B,z\r\na,t,a,,,1\r\nb,t,b,,2,\r\n',
    );
  });
});
