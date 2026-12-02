/**
 * Storage migration 0006 against design 4.4 and R-15.1, R-15.2. The expected values are written
 * out here once, from the design, so a change to the SQL fails until the design agrees.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSql } from './lib/migrations.ts';

const file = path.resolve(
  import.meta.dirname,
  '../supabase/migrations/0006_storage_buckets_and_policies.sql',
);
const raw = fs.readFileSync(file, 'utf8');
// parseSql blanks string literals, so literal values are checked on comment-free, space-normalized
// text. The statement count is cross-checked against the parser.
const statements = raw
  .replace(/^--.*$/gm, '')
  .split(';')
  .map((s) => s.replace(/\s+/g, ' ').trim())
  .filter((s) => s !== '');
const policies = statements.filter((s) => s.startsWith('create policy'));
it('is parsed into the same number of statements by the migration lint parser', () => {
  expect(parseSql(raw)).toHaveLength(statements.length);
});

const OWN_FOLDER = '(storage.foldername(name))[1] = (select auth.uid())::text';

describe('0006 buckets', () => {
  const insert = statements.find((s) => s.startsWith('insert into storage.buckets')) ?? '';

  it('creates exactly source-csv and backups, both private', () => {
    expect(insert).toContain('(id, name, public, file_size_limit, allowed_mime_types)');
    const rows = [
      ...insert.matchAll(/\('([\w-]+)',\s*'([\w-]+)',\s*(\w+),\s*(\d+),\s*array\[([^\]]*)\]\)/g),
    ];
    expect(rows.map((r) => r[1])).toEqual(['source-csv', 'backups']);
    for (const r of rows) {
      expect(r[2]).toBe(r[1]);
      expect(r[3]).toBe('false');
    }
    expect(insert).toMatch(/set public = false/);
  });

  it('matches the design limits and MIME lists', () => {
    const rows = Object.fromEntries<{ size: number; mime: (string | undefined)[] }>(
      [...insert.matchAll(/\('([\w-]+)',\s*'[\w-]+',\s*\w+,\s*(\d+),\s*array\[([^\]]*)\]\)/g)].map(
        (r) => [
          r[1] ?? '',
          { size: Number(r[2]), mime: [...(r[3] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]) },
        ],
      ),
    );
    expect(rows['source-csv']).toEqual({
      size: 10 * 1024 * 1024,
      mime: ['text/csv', 'text/plain', 'application/vnd.ms-excel'],
    });
    expect(rows.backups).toEqual({
      size: 50 * 1024 * 1024,
      mime: ['application/json', 'application/gzip'],
    });
  });
});

describe('0006 storage.objects policies', () => {
  it('has exactly read, insert and delete policies, no update', () => {
    expect(policies).toHaveLength(3);
    const ops = policies.map((p) => /\sfor\s+(\w+)\s/.exec(p)?.[1]).sort();
    expect(ops).toEqual(['delete', 'insert', 'select']);
    expect(policies.every((p) => p.includes('on storage.objects'))).toBe(true);
  });

  it('is TO authenticated only, with no anon, public or PUBLIC target', () => {
    for (const p of policies) {
      expect(p).toMatch(/\sto authenticated\s/);
      expect(p).not.toMatch(/\sto\s+(anon|public)\b/);
    }
    const noComments = raw.replace(/^--.*$/gm, '');
    expect(noComments).not.toMatch(/\banon\b/i);
    expect(noComments).not.toMatch(/\bgrant\b/i);
    expect(noComments).not.toMatch(/public\s*=\s*true/i);
  });

  it('limits every policy to the two buckets and the caller folder', () => {
    for (const p of policies) {
      expect(p).toContain(OWN_FOLDER);
      expect(p).toContain("'source-csv'");
      expect(p).toContain("'backups'");
    }
  });

  it('allows insert only for a reserved row of the caller in the matching table', () => {
    const ins = (policies.find((p) => /\sfor insert\s/.test(p)) ?? '').replace(/\(\s+/g, '(');
    expect(ins).toMatch(
      /bucket_id = 'source-csv' and exists \(select 1 from public\.source_files f where f\.storage_path = name and f\.user_id = \(select auth\.uid\(\)\) and f\.upload_state = 'reserved'\)/,
    );
    expect(ins).toMatch(
      /bucket_id = 'backups' and exists \(select 1 from public\.world_backups b where b\.storage_path = name and b\.user_id = \(select auth\.uid\(\)\) and b\.upload_state = 'reserved'\)/,
    );
  });

  it('uses no SECURITY DEFINER, dynamic SQL, counting or storage row deletes', () => {
    const noComments = raw.replace(/^--.*$/gm, '');
    expect(noComments).not.toMatch(/security\s+definer/i);
    expect(noComments).not.toMatch(/\bexecute\b|\bdo\s+\$/i);
    expect(noComments).not.toMatch(/\bcount\s*\(/i);
    expect(noComments).not.toMatch(/delete\s+from\s+storage/i);
    expect(noComments).not.toMatch(/alter\s+table/i);
  });
});
