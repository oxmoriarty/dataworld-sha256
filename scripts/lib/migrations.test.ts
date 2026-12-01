import { afterEach, describe, expect, it } from 'vitest';
import {
  formatIssue,
  lintMigrationDirectory,
  lintMigrationFiles,
  parseSql,
  type MigrationRule,
} from './migrations.ts';
import { cleanupFixtures, makeFixture } from './testing-utils.ts';

afterEach(cleanupFixtures);

const GOOD = `
-- A compliant migration
create table public.worlds (
  id uuid primary key,
  user_id uuid not null
);
alter table public.worlds enable row level security;
revoke all on public.worlds from anon;
grant select, insert on public.worlds to authenticated;
create policy "own rows" on public.worlds for select to authenticated using ((select auth.uid()) = user_id);
`;

function lint(sql: string, name = '0001_init.sql'): MigrationRule[] {
  return lintMigrationFiles([{ name, sql }]).map((i) => i.rule);
}

describe('compliant SQL', () => {
  it('passes', () => {
    expect(lintMigrationFiles([{ name: '0001_init.sql', sql: GOOD }])).toEqual([]);
  });

  it('accepts quoted, mixed-case, schema-qualified and multi-line RLS statements', () => {
    const sql = `
      CREATE TABLE IF NOT EXISTS "Public"."Things" (id int);
      ALTER   TABLE
        public."things"
        ENABLE ROW LEVEL SECURITY ;
    `;
    expect(lint(sql)).toEqual([]);
  });

  it('ignores temporary tables', () => {
    expect(lint('create temporary table scratch (id int);')).toEqual([]);
  });

  it('allows revoke from anon and a benign trigger function', () => {
    const sql = `
      create table t (id int); alter table t enable row level security;
      revoke all on t from anon;
      create function bump() returns trigger language plpgsql as $$ begin new.revision = old.revision + 1; return new; end $$;
      create trigger t_bump before update on t for each row execute function bump();
    `;
    expect(lint(sql)).toEqual([]);
  });

  it('allows a counting query outside any trigger or policy', () => {
    const sql = `create view v as select count(*) from t;`;
    expect(lint(sql)).toEqual([]);
  });
});

describe('RLS', () => {
  it('rejects a new table without ENABLE ROW LEVEL SECURITY', () => {
    const issues = lintMigrationFiles([
      { name: '0001_init.sql', sql: 'create table public.worlds (id int);' },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: 'rls-missing', file: '0001_init.sql', line: 1 });
    expect(formatIssue(issues[0] as never)).toContain('public.worlds');
  });

  it('is not satisfied by text in a comment or a string', () => {
    const sql = `
      create table worlds (id int);
      -- alter table worlds enable row level security;
      /* alter table worlds enable row level security; */
      select 'alter table worlds enable row level security';
    `;
    expect(lint(sql)).toEqual(['rls-missing']);
  });

  it('is not satisfied by RLS on a different table or by FORCE alone', () => {
    const sql = `
      create table a (id int); create table b (id int);
      alter table a enable row level security;
      alter table b force row level security;
    `;
    const issues = lintMigrationFiles([{ name: '0001_x.sql', sql }]);
    expect(issues.map((i) => i.message.includes('public.b'))).toEqual([true]);
  });

  it('rejects disabling RLS', () => {
    expect(lint(`${GOOD}\nalter table worlds disable row level security;`)).toContain(
      'rls-disabled',
    );
  });

  it('requires RLS in the same migration', () => {
    const issues = lintMigrationFiles([
      { name: '0001_a.sql', sql: 'create table t (id int);' },
      { name: '0002_b.sql', sql: 'alter table t enable row level security;' },
    ]);
    expect(issues.map((i) => i.rule)).toEqual(['rls-missing']);
  });
});

describe('anon grants', () => {
  it.each([
    'grant select on public.worlds to anon;',
    'GRANT ALL ON TABLE public.worlds TO  ANON ;',
    'grant select on public.worlds to authenticated, anon;',
    'grant select on public.worlds to "anon" with grant option;',
    'grant usage on schema public to anon;',
    'grant all on all tables in schema public to anon, authenticated;',
    'alter default privileges in schema public grant select on tables to anon;',
    'grant select on public.worlds to public;',
    'create policy p on public.worlds for select to anon using (true);',
    'grant\n  select\n  on public.worlds\n  to\n  anon;',
  ])('rejects: %s', (stmt) => {
    expect(lint(`${GOOD}\n${stmt}`)).toContain('anon-grant');
  });

  it('is not fooled by an anon grant hidden in a comment or string', () => {
    expect(
      lint(`${GOOD}\n-- grant select on worlds to anon;\nselect 'grant select on worlds to anon';`),
    ).toEqual([]);
  });
});

describe('SECURITY DEFINER', () => {
  const fn = (clause: string): string => `
    create or replace function public.leak() returns int
    language sql
    ${clause}
    as $$ select 1 $$;
  `;

  it.each([
    ['security definer', 'security definer'],
    ['upper case', 'SECURITY DEFINER'],
    ['extra whitespace and newlines', 'SECURITY\n    DEFINER'],
    ['after set search_path', "set search_path = '' security definer"],
  ])('rejects %s', (_n, clause) => {
    expect(lint(fn(clause))).toContain('security-definer');
  });

  it('rejects ALTER FUNCTION ... SECURITY DEFINER', () => {
    expect(lint('alter function public.leak() security definer;')).toContain('security-definer');
  });

  it('accepts SECURITY INVOKER and ignores the words in comments and strings', () => {
    expect(lint(fn('security invoker'))).toEqual([]);
    expect(lint(`${fn('')}\n-- security definer\nselect 'security definer';`)).toEqual([]);
  });
});

describe('per-user counting triggers', () => {
  const countingFn = `
    create function public.enforce_limit() returns trigger language plpgsql as $$
    begin
      if (select count(*) from public.worlds where user_id = new.user_id) >= 10 then
        raise exception 'too many';
      end if;
      return new;
    end $$;
  `;
  const trigger = `create trigger worlds_limit before insert on public.worlds for each row execute function public.enforce_limit();`;
  const table =
    'create table public.worlds (id int, user_id uuid); alter table public.worlds enable row level security;';

  it('rejects a trigger whose function counts rows', () => {
    expect(lint(`${table}\n${countingFn}\n${trigger}`)).toContain('quota-trigger');
  });

  it('rejects a counting function defined in an earlier migration', () => {
    const issues = lintMigrationFiles([
      { name: '0001_a.sql', sql: `${table}\n${countingFn}` },
      { name: '0002_b.sql', sql: trigger },
    ]);
    expect(issues.map((i) => i.rule)).toEqual(['quota-trigger']);
    expect(issues[0]?.file).toBe('0002_b.sql');
  });

  it('rejects a counting condition inside the trigger definition', () => {
    const sql = `${table}
      create function f() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger t before insert on public.worlds for each row
        when ((select count(*) from public.worlds) > 5) execute function f();`;
    expect(lint(sql)).toContain('quota-trigger');
  });

  it('rejects an RLS policy that counts rows', () => {
    const sql = `${table}
      create policy cap on public.worlds for insert to authenticated
        with check ((select count(*) from public.worlds w where w.user_id = (select auth.uid())) < 10);`;
    expect(lint(sql)).toContain('quota-trigger');
  });

  it('rejects quota-style identifiers', () => {
    expect(
      lint(
        'create table t (id int); alter table t enable row level security; alter table t add column world_quota int;',
      ),
    ).toContain('quota-trigger');
  });

  it('fails with a diagnostic when the trigger function body is unknown', () => {
    const issues = lintMigrationFiles([
      {
        name: '0001_a.sql',
        sql: `${table}\ncreate trigger t before insert on public.worlds for each row execute function public.missing();`,
      },
    ]);
    expect(issues.map((i) => i.rule)).toEqual(['cannot-verify']);
  });

  it('accepts a known extension trigger function', () => {
    expect(
      lint(
        `${table}\ncreate trigger t before update on public.worlds for each row execute function extensions.moddatetime('updated_at');`,
      ),
    ).toEqual([]);
  });
});

describe('cannot-verify diagnostics', () => {
  it.each([
    ['DO block', "do $$ begin execute 'create table x (id int)'; end $$;"],
    [
      'EXECUTE in a function',
      "create function f() returns void language plpgsql as $$ begin execute format('create table %I (id int)', 't'); end $$;",
    ],
    ['unterminated string', "select 'oops;"],
    ['unterminated block comment', 'select 1; /* never closed'],
    ['unterminated dollar quote', 'create function f() returns int as $$ select 1;'],
    ['schema with embedded table', 'create schema s create table t (id int);'],
  ])('fails on %s', (_n, sql) => {
    expect(lint(sql)).toContain('cannot-verify');
  });
});

describe('file names and order', () => {
  const files = (...names: string[]) => names.map((name) => ({ name, sql: '' }));

  it('accepts a gap-free sequence', () => {
    expect(lintMigrationFiles(files('0001_a.sql', '0002_b_c.sql', '0003_d.sql'))).toEqual([]);
  });

  it.each([
    ['no prefix', 'init.sql'],
    ['too few digits', '1_init.sql'],
    ['timestamp prefix', '20240101120000_init.sql'],
    ['upper case', '0001_Init.sql'],
    ['spaces', '0001_my init.sql'],
    ['wrong extension', '0001_init.txt'],
    ['double underscore', '0001__init.sql'],
    ['no name', '0001.sql'],
  ])('rejects a bad name: %s', (_n, name) => {
    expect(lintMigrationFiles(files(name)).map((i) => i.rule)).toContain('file-name');
  });

  it('rejects a gap, a duplicate and a wrong start', () => {
    expect(lintMigrationFiles(files('0001_a.sql', '0003_b.sql')).map((i) => i.rule)).toEqual([
      'file-order',
    ]);
    expect(lintMigrationFiles(files('0001_a.sql', '0001_b.sql')).map((i) => i.rule)).toEqual([
      'file-order',
    ]);
    expect(lintMigrationFiles(files('0002_a.sql')).map((i) => i.rule)).toEqual(['file-order']);
  });
});

describe('directory handling', () => {
  it('passes when the directory does not exist yet', () => {
    const root = makeFixture({ 'README.md': 'x' });
    expect(lintMigrationDirectory(`${root}/supabase/migrations`)).toMatchObject({
      issues: [],
      exists: false,
    });
  });

  it('lints a directory and reports non-sql entries', () => {
    const root = makeFixture({
      'supabase/migrations/0001_init.sql': 'create table t (id int);',
      'supabase/migrations/notes.txt': 'x',
      'supabase/migrations/.gitkeep': '',
    });
    const { issues, fileCount } = lintMigrationDirectory(`${root}/supabase/migrations`);
    expect(fileCount).toBe(1);
    expect(issues.map((i) => i.rule).sort()).toEqual(['file-name', 'rls-missing']);
  });

  it('passes for this repository', () => {
    const { issues } = lintMigrationDirectory(`${import.meta.dirname}/../../supabase/migrations`);
    expect(issues.map(formatIssue)).toEqual([]);
  });
});

describe('tokeniser', () => {
  it('splits statements, keeps dollar bodies together and records lines', () => {
    const s = parseSql(
      "select 1;\n\n-- c\ncreate function f() returns int as $fn$ select 1; select 2; $fn$ language sql;\nselect ';';",
    );
    expect(s.map((x) => x.line)).toEqual([1, 4, 5]);
    expect(s[1]?.bodies).toEqual(['select 1; select 2;']);
    expect(s[2]?.text).toBe("select ''");
  });

  it('handles escaped quotes and E-strings', () => {
    expect(parseSql("select 'it''s; ok', E'a\\'b; c';")).toHaveLength(1);
  });
});
