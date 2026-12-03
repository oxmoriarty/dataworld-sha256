/**
 * The per-table access matrix of design 4.3 against the real migrations (R-14.2, R-14.3).
 * The expected values are written out here once, from the design, so a change to a grant, policy
 * or trigger in the SQL fails this test until the design, this table and supabase/README.md agree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSql } from './lib/migrations.ts';

const dir = path.resolve(import.meta.dirname, '../supabase/migrations');
const rawSql = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
  .join('\n');
const statements = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .flatMap((f) => parseSql(fs.readFileSync(path.join(dir, f), 'utf8')).map((s) => s.text));

interface Expect {
  /** Privileges granted to authenticated. `update` entries list the updatable columns. */
  select: boolean;
  insert: boolean;
  update: string[] | null;
  delete: boolean;
  triggers: string[];
}

const ALL = (cols: string[] | null, ins = true, del = true, triggers: string[] = []): Expect => ({
  select: true,
  insert: ins,
  update: cols,
  delete: del,
  triggers,
});

/** Insert policies that pin the start state of a state machine row. */
const START_STATE: Record<string, string> = {
  worlds: "import_status = 'uploading'",
  source_files: "upload_state = 'reserved'",
  world_backups: "upload_state = 'reserved'",
  anchor_transactions: "receipt = 'pending'",
};

const MATRIX: Record<string, Expect> = {
  worlds: ALL(
    [
      'name',
      'description',
      'flow_types',
      'import_status',
      'dataset_hash',
      'entity_count',
      'relationship_count',
    ],
    true,
    true,
    ['bump_revision', 'block_user_id_change', 'world_import_guard'],
  ),
  entities: ALL(null, true, false, ['world_import_guard_rows']),
  relationships: ALL(null, true, false, ['world_import_guard_rows']),
  world_layouts: ALL(['positions'], true, true, ['layout_versioning', 'block_user_id_change']),
  scenarios: ALL(['name', 'changes', 'flow_types'], true, true, [
    'bump_revision',
    'block_user_id_change',
  ]),
  scenario_results: ALL(null),
  impact_reports: ALL(null),
  provenance_events: ALL(null),
  anchor_transactions: ALL(['receipt', 'block_number', 'confirmed_at'], true, false, [
    'block_user_id_change',
    'anchor_tx_guard',
  ]),
  verification_checks: ALL(null, true, false),
  source_files: ALL(['upload_state'], true, true, ['block_user_id_change', 'file_state_guard']),
  world_backups: ALL(['upload_state'], true, true, ['block_user_id_change', 'file_state_guard']),
  app_notices: ALL(null, false, false),
};

const grantsFor = (table: string): string[] =>
  statements.filter((s) => s.startsWith('grant ') && s.includes(` on public.${table} to `));

describe('access matrix (design 4.3)', () => {
  it('covers every table created by the migrations', () => {
    const created = statements
      .map((s) => /^create table (?:if not exists )?public\.(\w+)/.exec(s)?.[1])
      .filter((n): n is string => n !== undefined)
      .sort();
    expect(Object.keys(MATRIX).sort()).toEqual(created);
  });

  describe.each(Object.entries(MATRIX))('%s', (table, want) => {
    it('revokes everything from anon and authenticated, and grants nothing to anon', () => {
      expect(statements).toContain(`revoke all on public.${table} from anon`);
      expect(statements).toContain(`revoke all on public.${table} from authenticated`);
      for (const g of grantsFor(table)) expect(g).toMatch(/ to authenticated$/);
    });

    it('grants authenticated exactly the matrix privileges', () => {
      const grants = grantsFor(table);
      expect(grants).toHaveLength(1);
      const g = grants[0] ?? '';
      const list = g.slice('grant '.length, g.indexOf(` on public.${table} `));
      const upd = /update \(([^)]*)\)/.exec(list);
      expect(/\bselect\b/.test(list)).toBe(want.select);
      expect(/\binsert\b/.test(list)).toBe(want.insert);
      expect(/\bdelete\b/.test(list)).toBe(want.delete);
      expect(/\bupdate\b/.test(list)).toBe(want.update !== null);
      if (want.update) {
        expect(upd?.[1]?.split(',').map((c) => c.trim())).toEqual(want.update);
      }
      expect(/\btruncate\b|\breferences\b|\btrigger\b|\ball\b/.test(list)).toBe(false);
    });

    it('has one authenticated policy per granted operation and none for other operations', () => {
      const policies = statements.filter(
        (s) => s.startsWith(`create policy `) && s.includes(` on public.${table} `),
      );
      const ops = policies.map((p) => /\bfor (select|insert|update|delete)\b/.exec(p)?.[1]).sort();
      const expected = [
        'select',
        ...(want.insert ? ['insert'] : []),
        ...(want.update ? ['update'] : []),
        ...(want.delete ? ['delete'] : []),
      ].sort();
      expect(ops).toEqual(expected);
      for (const p of policies) {
        expect(p).toContain(' to authenticated ');
        if (table !== 'app_notices') expect(p).toContain('(select auth.uid()) = user_id');
        if (/\bfor (insert|update)\b/.test(p)) expect(p).toContain(' with check (');
        const start = START_STATE[table];
        if (start && /\bfor insert\b/.test(p)) {
          // String literals are masked in parsed statements, so check the raw SQL for the value.
          expect(rawSql).toContain(
            `create policy ${table}_insert on public.${table} for insert to authenticated with check ((select auth.uid()) = user_id and ${start});`,
          );
        }
      }
    });

    it('has exactly the matrix triggers', () => {
      const found = statements
        .filter((s) => s.startsWith('create trigger ') && s.includes(` on public.${table} `))
        .map((s) => /execute function public\.(\w+)\(/.exec(s)?.[1])
        .sort();
      expect(found).toEqual([...want.triggers].sort());
    });

    it('fires every trigger before the row change, per row, on the right event', () => {
      const trg = statements.filter(
        (s) => s.startsWith('create trigger ') && s.includes(` on public.${table} `),
      );
      for (const s of trg) {
        const fn = /execute function public\.(\w+)\(/.exec(s)?.[1];
        const event = fn === 'world_import_guard_rows' ? 'insert' : 'update';
        expect(s).toMatch(
          new RegExp(
            `^create trigger \\w+ before ${event} on public\\.${table} for each row (when \\(old\\.import_status = ''\\) )?execute function `,
          ),
        );
        // The only WHEN clause is on the worlds revision bump: completing an upload must not bump.
        const hasWhen = s.includes(' when (');
        expect(hasWhen).toBe(s.startsWith('create trigger worlds_bump_revision '));
      }
    });
  });

  it("skips the worlds revision bump unless the old import_status is 'complete'", () => {
    // parseSql blanks string literals, so the literal is checked on the raw file text.
    const raw = fs.readFileSync(path.join(dir, '0005_triggers.sql'), 'utf8');
    expect(raw).toMatch(
      /create trigger worlds_bump_revision before update on public\.worlds\s+for each row when \(old\.import_status = 'complete'\) execute function public\.bump_revision\(\);/,
    );
    expect(raw.match(/\bwhen \(/gi)?.length).toBe(1);
  });

  it('defines every trigger function as security invoker with an empty search_path', () => {
    const fns = statements.filter((s) => s.startsWith('create or replace function public.'));
    expect(fns.length).toBeGreaterThanOrEqual(7);
    for (const f of fns) {
      expect(f).toContain('security invoker');
      expect(f).toContain("set search_path = ''");
      expect(f).toContain('returns trigger');
    }
  });
});

describe('verification_checks.restored', () => {
  const create = statements.find((s) =>
    /create table if not exists public\.verification_checks\b/i.test(s),
  );

  it('is a boolean, not null, default false column of the table', () => {
    expect(create).toBeDefined();
    expect(create).toMatch(/\brestored\s+boolean\s+not\s+null\s+default\s+false\b/i);
  });

  it('stays immutable: the table is insert-only, with no UPDATE grant and no trigger', () => {
    const grants = statements.filter((s) => /^grant\b.*public\.verification_checks\b/is.test(s));
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) expect(g).not.toMatch(/\bupdate\b|\ball\b/i);
    expect(rawSql).not.toMatch(
      /create policy \w+ on public\.verification_checks for (update|all)/i,
    );
    expect(rawSql).not.toMatch(/on public\.verification_checks\s+for each/i);
  });
});
