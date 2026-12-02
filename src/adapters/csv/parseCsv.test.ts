import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_COLUMNS, MAX_ROWS } from '../../core/ingest/limits';
import { validateModeA } from '../../core/ingest/validateImport';
import { parseCsvText, normalizeHeaders, type ParseOptions } from './parseCsv';

const H: ParseOptions = { header: true };
const N: ParseOptions = { header: false };

function ok(text: string, o: ParseOptions = H) {
  const r = parseCsvText(text, o);
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`);
  return r;
}

describe('parseCsvText', () => {
  it('parses quoted fields, embedded commas and escaped quotes', () => {
    const r = ok('a,b\n"x, y","say ""hi"""\n');
    expect(r.table.headers).toEqual(['a', 'b']);
    expect(r.table.rows[0]?.cells).toEqual(['x, y', 'say "hi"']);
    expect(r.errors).toEqual([]);
  });

  it('keeps quoted multiline fields in one cell, with CRLF and LF', () => {
    const crlf = ok('a,b\r\n"line1\r\nline2",2\r\n"x\r\ny",3\r\n');
    expect(crlf.table.rows.map((x) => x.cells)).toEqual([
      ['line1\r\nline2', '2'],
      ['x\r\ny', '3'],
    ]);
    const lf = ok('a,b\n"line1\nline2",2\n"x\ny",3\n');
    expect(lf.table.rows.map((x) => [x.row, x.cells])).toEqual([
      [2, ['line1\nline2', '2']],
      [3, ['x\ny', '3']],
    ]);
  });

  it('keeps records apart when line endings are mixed', () => {
    const r = ok('a,b\r\n1,2\n3,4\r5,6');
    expect(r.table.rows.map((x) => x.cells)).toEqual([
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ]);
  });

  it('does not merge records when LF and bare CR are mixed', () => {
    const r = ok('a,b\n1,2\r3,4\n5,6');
    expect(r.table.rows.map((x) => [x.row, x.cells])).toEqual([
      [2, ['1', '2']],
      [3, ['3', '4']],
      [4, ['5', '6']],
    ]);
  });

  it('keeps quoted line endings exactly as written, whatever the rest of the file uses', () => {
    const cells = (t: string) => ok(t).table.rows.map((x) => x.cells);
    const expected = [
      ['x\r\ny', '1'],
      ['p\nq', '2'],
      ['m\rn', '3'],
    ];
    // Pure CRLF, pure LF, pure CR, and files mixing the three outside quotes.
    expect(cells('a,b\r\n"x\r\ny",1\r\n"p\nq",2\r\n"m\rn",3')).toEqual(expected);
    expect(cells('a,b\n"x\r\ny",1\n"p\nq",2\n"m\rn",3')).toEqual(expected);
    expect(cells('a,b\r"x\r\ny",1\r"p\nq",2\r"m\rn",3')).toEqual(expected);
    expect(cells('a,b\r\n"x\r\ny",1\n"p\nq",2\r"m\rn",3')).toEqual(expected);
    expect(cells('a,b\n"x\r\ny",1\r"p\nq",2\n"m\rn",3')).toEqual(expected);
  });

  it('is not fooled by a quoted CRLF before the first line break of an LF file', () => {
    const r = ok('"a\r\nb",c\n1,2\n3,4');
    expect(r.table.headers).toEqual(['a\r\nb', 'c']);
    expect(r.table.rows.map((x) => x.cells)).toEqual([
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('strips a BOM and accepts files without one', () => {
    expect(ok('\uFEFFid,name\n1,a').table.headers).toEqual(['id', 'name']);
    expect(ok('id,name\n1,a').table.headers).toEqual(['id', 'name']);
  });

  it.each([
    [';', 'a;b\n1;2'],
    ['\t', 'a\tb\n1\t2'],
    ['|', 'a|b\n1|2'],
    [',', 'a,b\n1,2'],
  ] as const)('uses the explicit delimiter %j', (delimiter, text) => {
    const r = ok(text, { header: true, delimiter });
    expect(r.table.headers).toEqual(['a', 'b']);
    expect(r.table.rows[0]?.cells).toEqual(['1', '2']);
  });

  it('does not guess the delimiter', () => {
    expect(ok('a;b\n1;2').table.headers).toEqual(['a;b']);
  });

  it('numbers rows from 2 with a header and from 1 without, and generates names', () => {
    expect(ok('h\nx\ny').table.rows.map((r) => r.row)).toEqual([2, 3]);
    const r = ok('x,y,z\n1,2', N);
    expect(r.table.headers).toEqual(['column_1', 'column_2', 'column_3']);
    expect(r.table.rows.map((x) => x.row)).toEqual([1, 2]);
  });

  it('counts blank lines as records but does not return them', () => {
    const r = ok('a\n\n  \nx\n\n');
    expect(r.table.rows).toEqual([{ row: 4, cells: ['x'] }]);
  });

  it('makes duplicate and blank headers unique and reports them', () => {
    const r = ok('name,name,,name,column_3\n1,2,3,4,5');
    expect(r.table.headers).toEqual(['name', 'name (2)', 'column_3 (2)', 'name (3)', 'column_3']);
    expect(r.headerNotes.map((n) => [n.column, n.kind])).toEqual([
      [1, 'duplicate'],
      [2, 'blank'],
      [3, 'duplicate'],
    ]);
    expect(new Set(r.table.headers).size).toBe(5);
    expect(r.table.rows[0]?.cells).toHaveLength(5);
  });

  it('keeps prototype-like headers as plain data', () => {
    const r = ok('__proto__,constructor,toString\n1,2,3');
    expect(r.table.headers).toEqual(['__proto__', 'constructor', 'toString']);
    expect(normalizeHeaders(['__proto__', '__proto__']).headers).toEqual([
      '__proto__',
      '__proto__ (2)',
    ]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('reports an empty file and a file of blank lines', () => {
    for (const text of ['', '\n\n  \n', '\uFEFF']) {
      const r = parseCsvText(text, H);
      expect(r).toMatchObject({ ok: false, code: 'empty' });
      expect(parseCsvText(text, N)).toMatchObject({ ok: false, code: 'empty' });
    }
  });

  it('accepts a header-only file with no rows', () => {
    const r = ok('id,name\n');
    expect(r.table.rows).toEqual([]);
    expect(r.table.headers).toEqual(['id', 'name']);
  });

  it('keeps ragged rows as they are', () => {
    const r = ok('a,b,c\n1\n1,2,3,4');
    expect(r.table.rows.map((x) => x.cells.length)).toEqual([1, 4]);
  });

  it('keeps unusual Unicode and strings that look like numbers', () => {
    const r = ok('id,name\n007,"日本語 émoji 😀"\n1e3,\u0000x'.replace('\u0000', ''));
    expect(r.table.rows[0]?.cells).toEqual(['007', '日本語 émoji 😀']);
    expect(r.table.rows[1]?.cells).toEqual(['1e3', 'x']);
  });

  it('keeps empty cells', () => {
    expect(ok('a,b,c\n,,x').table.rows[0]?.cells).toEqual(['', '', 'x']);
  });

  it('returns quote problems as errors with the record number and never throws', () => {
    const r = ok('a,b\n1,"secretvalue\n2,3\n');
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.errors[0]).toMatchObject({ code: 'missing_quotes', row: 2 });
    const bad = ok('a,b\n1,"x"y\n');
    expect(bad.errors.some((e) => e.code === 'invalid_quotes' && e.row === 2)).toBe(true);
    for (const e of [...r.errors, ...bad.errors]) expect(e.message).not.toContain('secretvalue');
  });

  describe('limits', () => {
    const rows = (n: number): string => 'id\n' + Array.from({ length: n }, (_, i) => i).join('\n');

    it('accepts 50,000 data rows (header not counted) and rejects 50,001', () => {
      const r = ok(rows(MAX_ROWS));
      expect(r.table.rows).toHaveLength(MAX_ROWS);
      expect(r.table.rows.at(-1)?.row).toBe(MAX_ROWS + 1);
      const over = parseCsvText(rows(MAX_ROWS + 1), H);
      expect(over).toMatchObject({ ok: false, code: 'too_many_rows' });
      expect(over.ok ? '' : over.message).toContain('50,000');
    });

    it('applies the row limit without a header too', () => {
      expect(ok(rows(MAX_ROWS).slice(3), N).table.rows).toHaveLength(MAX_ROWS);
      expect(parseCsvText(rows(MAX_ROWS + 1).slice(3), N)).toMatchObject({
        code: 'too_many_rows',
      });
    });

    it('accepts 200 columns and rejects 201', () => {
      const cols = (n: number): string =>
        Array.from({ length: n }, (_, i) => `c${String(i)}`).join(',');
      expect(ok(cols(MAX_COLUMNS)).table.headers).toHaveLength(MAX_COLUMNS);
      expect(parseCsvText(cols(MAX_COLUMNS + 1), H)).toMatchObject({ code: 'too_many_columns' });
      expect(parseCsvText(`a\n${cols(MAX_COLUMNS + 1)}`, H)).toMatchObject({
        code: 'too_many_columns',
      });
    });

    it('never mentions a quota', () => {
      for (const text of ['', rows(MAX_ROWS + 1)]) {
        const r = parseCsvText(text, H);
        expect(r.ok ? '' : r.message.toLowerCase()).not.toContain('quota');
      }
    });
  });

  it('feeds the sample CSVs to validateModeA', () => {
    const read = (f: string): string =>
      readFileSync(new URL(`../../data/sample/${f}`, import.meta.url), 'utf8');
    const e = ok(read('entities.csv'));
    const rel = ok(read('relationships.csv'));
    const out = validateModeA(
      { table: e.table, mapping: { id: 0, type: 1, name: 2, description: 3, attributes: [4] } },
      {
        table: rel.table,
        mapping: { source: 0, destination: 1, type: 2, id: 3, attributes: [4] },
      },
      { skipInvalid: false },
    );
    expect(out.blocking).toBe(false);
    expect(out.counts.errors).toBe(0);
    expect(out.entities).toHaveLength(e.table.rows.length);
    expect(out.relationships).toHaveLength(rel.table.rows.length);
  });
});

describe('export formula guard (R-2.8)', () => {
  it('removes exactly one leading quote from cells of the guarded shape, headers included', () => {
    const r = parseCsvText("'=h,b\r\n'=x,''-1\r\n'@a,'abc\r\n", { header: true });
    if (!r.ok) throw new Error('parse failed');
    expect(r.table.headers).toEqual(['=h', 'b']);
    expect(r.table.rows.map((x) => x.cells)).toEqual([
      ['=x', "'-1"],
      ['@a', "'abc"],
    ]);
  });
});
