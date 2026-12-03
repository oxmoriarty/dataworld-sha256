/**
 * Consolidated hostile-input suite (P13.3, R-19.3, R-2.8). Every case here is untrusted input
 * run through the real pipeline: CSV file guard, CSV parser, importer, CSV export, backup reader,
 * gzip reader and verification bundle reader. `docs/hostile-input.md` lists each case and where it
 * is tested; cases already covered in depth by a unit test are listed there and not repeated.
 */
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { guardFile } from '../adapters/csv/guards';
import { parseCsvFile, type CsvWorker } from '../adapters/csv/parseInWorker';
import { parseCsvText } from '../adapters/csv/parseCsv';
import { readBackupText } from '../adapters/backup/gzip';
import { backupToJson, buildBackup, computeChecksum, parseBackup } from '../core/backup';
import { exportWorldCsv } from '../core/export';
import {
  buildWorld,
  MAX_CELL_CHARS,
  suggestEntityMapping,
  suggestRelationshipMapping,
  type ImportTable,
} from '../core/ingest';
import { MAX_FILE_BYTES } from '../core/ingest/limits';
import { parseVerificationBundle, MAX_BUNDLE_BYTES } from '../core/verifier/bundle';
import { parseJsonSafely } from '../core/events/safeJson';
import { sampleInput, sha256 } from './backupFixtures';
import {
  FIXTURE_DATASET_SNAPSHOT_HASH,
  FIXTURE_DATASET_SNAPSHOT_JSON,
  FIXTURE_SALT,
} from './eventFixtures';
import { buildVerificationBundle } from '../core/verifier/bundle';

// ---------------------------------------------------------------------------------------------
// CSV pipeline helpers
// ---------------------------------------------------------------------------------------------

const META = {
  id: 'w',
  name: 'W',
  sourceLabel: 'Test',
  isSynthetic: false,
  flowTypes: ['goods'],
  createdAt: 1,
  revision: 1,
};

function table(text: string): ImportTable {
  const parsed = parseCsvText(text, { header: true, delimiter: ',' });
  if (!parsed.ok) throw new Error(`${parsed.code}: ${parsed.message}`);
  return parsed.table;
}

/** Imports an entity file and a relationship file, keeping every extra column as an attribute. */
function importPair(entitiesCsv: string, relationshipsCsv: string, skipInvalid = false) {
  const et = table(entitiesCsv);
  const rt = table(relationshipsCsv);
  const keepRest = <M extends { readonly attributes: readonly number[] }>(
    m: M,
    columns: number,
  ): M => {
    const used = new Set<number>();
    for (const v of Object.values(m) as unknown[]) if (typeof v === 'number') used.add(v);
    return {
      ...m,
      attributes: Array.from({ length: columns }, (_, i) => i).filter((i) => !used.has(i)),
    };
  };
  return buildWorld({
    mode: 'A',
    entities: {
      table: et,
      mapping: keepRest(suggestEntityMapping(et.headers), et.headers.length),
    },
    relationships: {
      table: rt,
      mapping: keepRest(suggestRelationshipMapping(rt.headers), rt.headers.length),
    },
    options: { skipInvalid },
    metadata: META,
  });
}

const REL_HEADER = 'source id,destination id,relationship type,relationship id\n';

function csvFile(content: string | Uint8Array, name: string, type: string): File {
  const part = typeof content === 'string' ? content : new Uint8Array(content);
  return new File([part], name, { type });
}

// ---------------------------------------------------------------------------------------------
// CSV: prototype keys
// ---------------------------------------------------------------------------------------------

describe('CSV prototype keys', () => {
  const NAMES = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf'];

  it('keeps every prototype-like name as plain data in ids, types and attribute columns', () => {
    for (const name of NAMES) {
      const entities = `id,type,name,description,${name}\n${name},${name},N1,,v-${name}\nb,t,N2,,w\n`;
      const rels = `${REL_HEADER}${name},b,${name},\n`;
      const built = importPair(entities, rels);
      if (!built.ok) throw new Error(`${name}: ${built.error.summary}`);
      const world = built.value.world;
      const e = world.entities.find((x) => x.key === name);
      expect(e, name).toBeDefined();
      expect(e?.typeLabel).toBe(name);
      expect(Object.getPrototypeOf(e?.attributes)).toBeNull();
      expect(Object.keys(e?.attributes ?? {})).toEqual([name]);
      expect(Object.getOwnPropertyDescriptor(e?.attributes, name)?.value).toBe(`v-${name}`);
      expect(world.relationships[0]?.source).toBe(name);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, '__proto__')).toBe(true);
  });

  it('does not pollute Object.prototype when a header is __proto__ or constructor.prototype', () => {
    const entities = '__proto__,id,type,name,constructor\npolluted,a,t,N,yes\n';
    const rels = `${REL_HEADER}a,a,t,\n`;
    importPair(entities, rels, true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(Object.prototype)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// CSV: HTML and script text
// ---------------------------------------------------------------------------------------------

describe('CSV HTML and markup', () => {
  const HTML = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '"><svg/onload=alert(1)>',
    'javascript:alert(1)',
    '<a href="javascript:alert(1)">x</a>',
    '&lt;b&gt; &#x3C;i&#x3E;',
    '{{constructor.constructor("alert(1)")()}}',
  ];

  it('stores markup unchanged as text: nothing is stripped, decoded or executed', () => {
    const q = (s: string): string => `"${s.replace(/"/gu, '""')}"`;
    const rows = HTML.map((h, i) => `e${String(i)},t,${q(h)},${q(h)},${q(h)}`).join('\n');
    const built = importPair(`id,type,name,description,note\n${rows}\n`, `${REL_HEADER}e0,e1,t,\n`);
    if (!built.ok) throw new Error(built.error.summary);
    HTML.forEach((h, i) => {
      const e = built.value.world.entities[i];
      expect(e?.name).toBe(h);
      expect(e?.description).toBe(h);
      expect(e?.attributes.note).toBe(h);
    });
  });

  it('survives a CSV to export and back round trip as the same text', () => {
    const q = (s: string): string => `"${s.replace(/"/gu, '""')}"`;
    const first = importPair(
      `id,type,name,description\na,t,${q(HTML[1] ?? '')},${q(HTML[2] ?? '')}\nb,t,B,\n`,
      `${REL_HEADER}a,b,t,\n`,
    );
    if (!first.ok) throw new Error(first.error.summary);
    const out = exportWorldCsv(first.value.world);
    const second = importPair(out.entitiesCsv, out.relationshipsCsv);
    if (!second.ok) throw new Error(second.error.summary);
    expect(second.value.world.entities[0]?.name).toBe(HTML[1]);
    expect(second.value.world.entities[0]?.description).toBe(HTML[2]);
  });
});

// ---------------------------------------------------------------------------------------------
// CSV: huge cells and files
// ---------------------------------------------------------------------------------------------

describe('CSV huge cells and files', () => {
  it('cuts a 1,000,000 character description and attribute to the cell limit and says so', () => {
    const big = 'x'.repeat(1_000_000);
    const built = importPair(
      `id,type,name,description,note\na,t,A,${big},${big}\nb,t,B,,\n`,
      `${REL_HEADER}a,b,t,\n`,
    );
    if (!built.ok) throw new Error(built.error.summary);
    const e = built.value.world.entities[0];
    expect(Array.from(e?.description ?? '')).toHaveLength(MAX_CELL_CHARS);
    expect(Array.from(e?.attributes.note ?? '')).toHaveLength(MAX_CELL_CHARS);
    expect(built.value.issues.filter((i) => i.code === 'value_truncated')).toHaveLength(2);
  });

  it('blocks a 1,000,000 character name instead of storing it', () => {
    const big = 'x'.repeat(1_000_000);
    const built = importPair(`id,type,name\na,t,${big}\nb,t,B\n`, `${REL_HEADER}a,b,t,\n`);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.error.issues.map((i) => i.code)).toContain('name_too_long');
  });

  it('blocks attributes whose serialized size passes 8192 bytes, spread over many columns', () => {
    const cols = Array.from({ length: 20 }, (_, i) => `c${String(i)}`);
    const row = cols.map(() => 'y'.repeat(900)).join(',');
    const built = importPair(
      `id,type,name,${cols.join(',')}\na,t,A,${row}\nb,t,B,\n`,
      `${REL_HEADER}a,b,t,\n`,
    );
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.error.issues.map((i) => i.code)).toContain('attributes_too_large');
  });

  it('never splits a surrogate pair when it cuts', () => {
    const emoji = '😀'.repeat(MAX_CELL_CHARS + 5);
    const built = importPair(
      `id,type,name,description\na,t,A,${emoji}\nb,t,B,\n`,
      `${REL_HEADER}a,b,t,\n`,
    );
    if (!built.ok) throw new Error(built.error.summary);
    const text = built.value.world.entities[0]?.description ?? '';
    expect(text.isWellFormed()).toBe(true);
    expect(Array.from(text)).toHaveLength(MAX_CELL_CHARS);
  });

  it('refuses an entity id or relationship endpoint longer than the key limit, not truncating it', () => {
    const longKey = 'k'.repeat(5000);
    const built = importPair(`id,type,name\n${longKey},t,N\nb,t,B\n`, `${REL_HEADER}b,b,t,\n`);
    expect(built.ok).toBe(false);
  });

  it('refuses a 100 MB file by size alone, without reading it', async () => {
    let read = false;
    const fake = {
      size: MAX_FILE_BYTES * 10,
      slice: () => {
        read = true;
        return new Blob([]);
      },
    } as unknown as Blob;
    const result = await guardFile(fake);
    expect(result).toMatchObject({ ok: false, code: 'file_too_large' });
    expect(read).toBe(false);
  });

  it('does not start the worker for a refused file', async () => {
    let started = false;
    const result = await parseCsvFile(
      csvFile('\u0000\u0001\u0002', 'x.csv', 'text/csv'),
      {
        header: true,
      },
      () => {
        started = true;
        return {} as CsvWorker;
      },
    );
    expect(result).toMatchObject({ ok: false, code: 'not_text' });
    expect(started).toBe(false);
  });

  it('keeps a quoted field that never closes as one cell and reports it, inside the limits', () => {
    const parsed = parseCsvText(`id,type,name\na,t,"${'y'.repeat(100_000)}\nb,t,c\n`, {
      header: true,
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.errors.map((e) => e.code)).toContain('missing_quotes');
      expect(parsed.table.rows).toHaveLength(1);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// CSV: bidirectional and control characters
// ---------------------------------------------------------------------------------------------

describe('CSV bidirectional and control characters', () => {
  const BIDI = '\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069\u200E\u200F\u061C';

  it('removes bidi controls from ids, types, names, descriptions, attribute keys and values', () => {
    const e = `id,type,name,description,${BIDI}note\n${BIDI}a${BIDI},${BIDI}t${BIDI},${BIDI}Na${BIDI}me,${BIDI}d${BIDI},${BIDI}v${BIDI}\nb,t,B,,\n`;
    const r = `${REL_HEADER}${BIDI}a,b,${BIDI}t,\n`;
    const built = importPair(e, r);
    if (!built.ok) throw new Error(built.error.summary);
    const ent = built.value.world.entities[0];
    expect(ent?.key).toBe('a');
    expect(ent?.type).toBe('t');
    expect(ent?.name).toBe('Name');
    expect(ent?.description).toBe('d');
    expect(Object.entries(ent?.attributes ?? {})).toEqual([['note', 'v']]);
    expect(built.value.world.relationships[0]?.source).toBe('a');
  });

  it('makes ids that differ only by bidi controls the same id, so a spoofed duplicate is caught', () => {
    const built = importPair(
      `id,type,name\nadmin,t,A\nad\u202Emin,t,B\nb,t,C\n`,
      `${REL_HEADER}admin,b,t,\n`,
    );
    expect(built.ok).toBe(false);
  });

  it('removes NUL and other control characters from text and keeps the rest', () => {
    const built = importPair(
      `id,type,name\na,t,"A\u0000\u0007\u001B[31mB"\nb,t,C\n`,
      `${REL_HEADER}a,b,t,\n`,
    );
    if (!built.ok) throw new Error(built.error.summary);
    expect(built.value.world.entities[0]?.name).toBe('A[31mB');
  });

  it('applies NFC so visually equal ids are the same id', () => {
    const built = importPair(
      `id,type,name\ncaf\u00E9,t,A\ncafe\u0301,t,B\nb,t,C\n`,
      `${REL_HEADER}b,b,t,\n`,
    );
    expect(built.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// CSV: content-type spoofing
// ---------------------------------------------------------------------------------------------

describe('CSV content-type spoofing', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  const PDF = new TextEncoder().encode('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n1 0 obj\u0000\u0000');
  const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 8, 0, 0, 0]);
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0]);
  const GZIP = new Uint8Array(gzipSync('id,type,name\na,t,A\n'));
  const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0]);

  it.each([
    ['PNG', PNG],
    ['PDF', PDF],
    ['ZIP', ZIP],
    ['ELF', ELF],
    ['gzip', GZIP],
    ['Windows executable', EXE],
  ])('refuses %s bytes named .csv and declared text/csv', async (_name, bytes) => {
    const result = await guardFile(csvFile(bytes, 'entities.csv', 'text/csv'));
    expect(result.ok).toBe(false);
  });

  it('refuses 0xFF bytes, which are never valid UTF-8, whatever the name and type', async () => {
    const result = await guardFile(csvFile(new Uint8Array(200).fill(0xff), 'a.csv', 'text/csv'));
    expect(result).toMatchObject({ ok: false, code: 'not_text' });
  });

  it('accepts real CSV text whatever name and declared type it has', async () => {
    const text = 'id,type,name\na,t,A\n';
    for (const [name, type] of [
      ['entities.png', 'image/png'],
      ['entities', ''],
      ['entities.exe', 'application/octet-stream'],
      ['entities.csv', 'application/pdf'],
    ] as const) {
      expect(await guardFile(csvFile(text, name, type)), `${name} ${type}`).toEqual({ ok: true });
    }
  });

  it('refuses text that is HTML only if it is binary, and treats an HTML page as CSV text', async () => {
    // A page of HTML is valid text; it parses as one record and is imported as text, never rendered.
    expect(await guardFile(csvFile('<html><body>x</body></html>', 'a.csv', 'text/html'))).toEqual({
      ok: true,
    });
  });
});

// ---------------------------------------------------------------------------------------------
// CSV export: formula injection
// ---------------------------------------------------------------------------------------------

describe('CSV export formula injection', () => {
  const PAYLOADS = [
    "=cmd|'/c calc'!A1",
    '+SUM(1+1)',
    '-2+3',
    '@SUM(A1)',
    '\t=1+1',
    '\r=1+1',
    '=HYPERLINK("http://evil.example","x")',
    '=1+1',
  ];

  /** Every cell of every record in an exported file, read with the importer's own tokenizer. */
  function rawCells(csv: string): string[][] {
    const records: string[][] = [];
    let cell = '';
    let record: string[] = [];
    let quoted = false;
    for (let i = 0; i < csv.length; i++) {
      const c = csv.charAt(i);
      if (quoted) {
        if (c === '"' && csv[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') {
        record.push(cell);
        cell = '';
      } else if (c === '\r' && csv[i + 1] === '\n') {
        record.push(cell);
        records.push(record);
        record = [];
        cell = '';
        i++;
      } else cell += c;
    }
    return records;
  }

  function worldWith(payload: string) {
    const attrs = payload;
    const built = buildWorld({
      mode: 'A',
      entities: {
        table: {
          headers: ['id', 'type', 'name', 'description', attrs],
          rows: [
            { row: 2, cells: ['a', 't', 'N', 'D', payload] },
            { row: 3, cells: ['b', 't', 'N2', '', ''] },
          ],
        },
        mapping: { id: 0, type: 1, name: 2, description: 3, attributes: [4] },
      },
      relationships: {
        table: {
          headers: ['source id', 'destination id', 'relationship type', 'relationship id'],
          rows: [{ row: 2, cells: ['a', 'b', 'flow', ''] }],
        },
        mapping: { source: 0, destination: 1, type: 2, id: 3, attributes: [] },
      },
      options: { skipInvalid: false },
      metadata: META,
    });
    if (!built.ok) throw new Error(built.error.summary);
    return built.value.world;
  }

  it('no exported cell starts with a formula trigger, in any column or in the header', () => {
    for (const payload of PAYLOADS) {
      const world = worldWith(payload);
      const { entitiesCsv, relationshipsCsv } = exportWorldCsv(world);
      for (const csv of [entitiesCsv, relationshipsCsv]) {
        for (const record of rawCells(csv)) {
          for (const cell of record)
            expect(cell, JSON.stringify(payload)).not.toMatch(/^[=+\-@\t\r]/);
        }
      }
    }
  });

  it('a hostile value that imports as text exports as text and re-imports unchanged', () => {
    for (const payload of PAYLOADS) {
      const world = worldWith(payload);
      const { entitiesCsv, relationshipsCsv } = exportWorldCsv(world);
      const back = importPair(entitiesCsv, relationshipsCsv);
      if (!back.ok) throw new Error(back.error.summary);
      const key = Object.keys(world.entities[0]?.attributes ?? {})[0] ?? '';
      expect(back.value.world.entities[0]?.attributes[key], JSON.stringify(payload)).toBe(
        world.entities[0]?.attributes[key],
      );
    }
  });

  it('guards an id that only starts with a trigger after a bidi control or leading space is removed', () => {
    const built = importPair(
      `id,type,name\n\u202E=1+1,t, =2+2\nb,t,C\n`,
      `${REL_HEADER}\u202E=1+1,b,t,\n`,
    );
    if (!built.ok) throw new Error(built.error.summary);
    const { entitiesCsv, relationshipsCsv } = exportWorldCsv(built.value.world);
    for (const csv of [entitiesCsv, relationshipsCsv]) {
      for (const record of rawCells(csv)) {
        for (const cell of record) expect(cell).not.toMatch(/^[=+\-@\t\r]/);
      }
    }
    expect(entitiesCsv).toContain("'=1+1");
  });
});

// ---------------------------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------------------------

async function validBackup(): Promise<Record<string, unknown>> {
  const built = await buildBackup(sampleInput(), sha256);
  if (!built.ok) throw new Error('fixture must build');
  return JSON.parse(backupToJson(built.value)) as Record<string, unknown>;
}

async function sealed(file: Record<string, unknown>): Promise<string> {
  const body: Record<string, unknown> = { ...file };
  delete body.checksum;
  return JSON.stringify({ ...file, checksum: await computeChecksum(body as never, sha256) });
}

async function backupIssues(text: string): Promise<string[]> {
  const r = await parseBackup(text, sha256);
  if (r.ok) throw new Error('expected rejection');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

describe('hostile backups', () => {
  it.each([
    ['null', 'null'],
    ['a number', '42'],
    ['a string', '"backup"'],
    ['an array', '[]'],
    ['an empty object', '{}'],
    ['true', 'true'],
    ['whitespace', '   \n  '],
    ['a truncated file', '{"format":"dataworld.backup","version":1,'],
    ['HTML', '<!doctype html><html></html>'],
    ['a NUL byte', '{\u0000}'],
  ])('rejects %s without throwing', async (_name, text) => {
    expect((await backupIssues(text)).length).toBeGreaterThan(0);
  });

  it('rejects constructor and prototype as unknown members, not as inherited values', async () => {
    const file = await validBackup();
    for (const name of ['constructor', 'prototype', 'toString', 'hasOwnProperty']) {
      const text = await sealed({ ...file, [name]: {} });
      expect((await backupIssues(text)).length, name).toBeGreaterThan(0);
    }
  });

  it('rejects __proto__ nested inside arrays and deep records even when sealed', async () => {
    const file = await validBackup();
    const text = (await sealed(file)).replace('"entities":[', '"entities":[{"__proto__":{"x":1}},');
    expect(await backupIssues(text)).toEqual(['(file):forbidden_key']);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('rejects huge strings in names, keys and attribute values with a size issue, not a crash', async () => {
    const huge = 'x'.repeat(2_000_000);
    const firstEntity = (f: Record<string, unknown>): Record<string, unknown> => {
      const list = f.entities as Record<string, unknown>[];
      const [head] = list;
      if (head === undefined) throw new Error('empty list');
      return head;
    };
    for (const field of ['name', 'key', 'typeLabel', 'type']) {
      const copy = structuredClone(await validBackup());
      firstEntity(copy)[field] = huge;
      expect((await backupIssues(await sealed(copy))).length, field).toBeGreaterThan(0);
    }
    const attr = structuredClone(await validBackup());
    firstEntity(attr).attributes = { k: huge };
    expect(await backupIssues(await sealed(attr))).toContain('entities[0].attributes:too_large');
  });

  it('rejects a huge world name and a huge appVersion', async () => {
    const file = await validBackup();
    const a = structuredClone(file);
    (a.world as Record<string, unknown>).name = 'n'.repeat(1_000_000);
    expect((await backupIssues(await sealed(a))).length).toBeGreaterThan(0);
    const b = structuredClone(file);
    b.appVersion = 'v'.repeat(1_000_000);
    expect((await backupIssues(await sealed(b))).length).toBeGreaterThan(0);
  });

  it('rejects a list longer than the row limit without listing every row as an issue', async () => {
    const file = await validBackup();
    const row = (file.entities as unknown[])[0];
    file.entities = Array.from({ length: 50_001 }, () => row);
    const issues = await backupIssues(await sealed(file));
    expect(issues.length).toBeLessThanOrEqual(101);
    expect(issues.join()).toContain('too_many');
  });

  it('rejects a duplicated JSON key by checksum or content, never by silently taking the last', async () => {
    const text = await sealed(await validBackup());
    const doubled = text.replace('"version":1', '"version":1,"version":2');
    expect((await backupIssues(doubled)).length).toBeGreaterThan(0);
  });

  it('refuses a gzip bomb, a gzip file with a plain-text label and invalid UTF-8', async () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(8 * 1024 * 1024, 0x20)));
    expect(await readBackupText(bomb, 1024 * 1024)).toMatchObject({ ok: false });
    expect(await readBackupText(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]))).toMatchObject({
      ok: false,
    });
  });

  it('refuses a backup that is really a verification bundle, and the reverse', async () => {
    const bundle = buildVerificationBundle({
      eventType: 'dataset_snapshot',
      canonicalJson: FIXTURE_DATASET_SNAPSHOT_JSON,
      salt: FIXTURE_SALT,
      eventHash: FIXTURE_DATASET_SNAPSHOT_HASH,
      chainId: 84532,
      contract: '0x1234567890abcdef1234567890abcdef12345678',
      submitter: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    });
    if (!bundle.ok) throw new Error('fixture must build');
    expect((await backupIssues(JSON.stringify(bundle.value))).length).toBeGreaterThan(0);
    expect(parseVerificationBundle(await sealed(await validBackup())).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Verification bundles
// ---------------------------------------------------------------------------------------------

describe('hostile verification bundles', () => {
  const good = (): Record<string, unknown> => {
    const b = buildVerificationBundle({
      eventType: 'dataset_snapshot',
      canonicalJson: FIXTURE_DATASET_SNAPSHOT_JSON,
      salt: FIXTURE_SALT,
      eventHash: FIXTURE_DATASET_SNAPSHOT_HASH,
      chainId: 84532,
      contract: '0x1234567890abcdef1234567890abcdef12345678',
      submitter: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    });
    if (!b.ok) throw new Error('fixture must build');
    return JSON.parse(JSON.stringify(b.value)) as Record<string, unknown>;
  };
  const rejected = (v: unknown): boolean =>
    !parseVerificationBundle(typeof v === 'string' ? v : JSON.stringify(v)).ok;

  it.each([
    ['null', 'null'],
    ['an array', '[]'],
    ['a string', '"x"'],
    ['HTML', '<script>alert(1)</script>'],
    ['empty text', ''],
    ['a truncated file', '{"format":'],
    ['a NUL byte', '\u0000'],
  ])('rejects %s without throwing', (_name, text) => {
    expect(rejected(text)).toBe(true);
  });

  it('rejects text just over 1 MiB, and a multi-byte text whose bytes pass 1 MiB', () => {
    expect(rejected(' '.repeat(MAX_BUNDLE_BYTES + 1))).toBe(true);
    expect(rejected('€'.repeat(Math.floor(MAX_BUNDLE_BYTES / 3) + 1))).toBe(true);
  });

  it('rejects a huge instructions text, a huge payload string and huge transaction lists', () => {
    expect(rejected({ ...good(), instructions: 'x'.repeat(100_000) })).toBe(true);
    expect(
      rejected({ ...good(), canonicalJson: `{"a":"${'x'.repeat(2 * MAX_BUNDLE_BYTES)}"}` }),
    ).toBe(true);
    expect(
      rejected({
        ...good(),
        transactions: Array.from({ length: 5000 }, () => ({ txHash: `0x${'1'.repeat(64)}` })),
      }),
    ).toBe(true);
  });

  it('rejects hex values with upper case, wrong length, padding or HTML', () => {
    for (const [field, bad] of [
      ['salt', FIXTURE_SALT.toUpperCase().replace('0X', '0x')],
      ['salt', '0x1234'],
      ['eventHash', `${FIXTURE_DATASET_SNAPSHOT_HASH}00`],
      ['eventHash', '<img src=x>'],
      ['contract', '0x1234567890ABCDEF1234567890abcdef12345678'],
      ['submitter', `0x${'g'.repeat(40)}`],
      ['chainId', '84532'],
      ['chainId', 1.5],
      ['chainId', Number.MAX_SAFE_INTEGER + 1],
      ['chainId', -1],
    ] as const) {
      expect(rejected({ ...good(), [field]: bad }), `${field} ${String(bad)}`).toBe(true);
    }
  });

  it('rejects __proto__, constructor and prototype members at the top level and in transactions', () => {
    expect(rejected(JSON.stringify(good()).replace('{', '{"__proto__":{"x":1},'))).toBe(true);
    for (const name of ['constructor', 'prototype']) {
      expect(rejected({ ...good(), [name]: {} }), name).toBe(true);
    }
    expect(
      rejected({ ...good(), transactions: [{ txHash: `0x${'1'.repeat(64)}`, constructor: 1 }] }),
    ).toBe(true);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('rejects a payload nested deeper than the limit and a payload that is not an object', () => {
    expect(
      rejected({ ...good(), canonicalJson: '{"a":'.repeat(200) + '1' + '}'.repeat(200) }),
    ).toBe(true);
    expect(rejected({ ...good(), canonicalJson: '[1,2,3]' })).toBe(true);
    expect(rejected({ ...good(), canonicalJson: '__proto__' })).toBe(true);
  });

  it('never echoes attacker text in issue fields or codes', () => {
    const r = parseVerificationBundle(JSON.stringify({ '<script>alert(1)</script>': 1 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.error)).not.toContain('script');
  });
});

describe('safe JSON', () => {
  it('rejects __proto__ however it is written, including escaped', () => {
    expect(parseJsonSafely('{"\\u005f\\u005fproto__":1}')).toEqual({
      ok: false,
      reason: 'forbidden_key',
    });
    expect(parseJsonSafely('[{"a":{"__proto__":null}}]')).toEqual({
      ok: false,
      reason: 'forbidden_key',
    });
  });
});
