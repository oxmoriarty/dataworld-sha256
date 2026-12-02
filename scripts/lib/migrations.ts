/**
 * SQL migration lint (P1.3, R-14.6 AC3, R-14.2 AC1, AC3 and AC6, R-14.5 AC1).
 *
 * This is a static check that needs no database. SQL is tokenised, not grepped: comments are
 * removed, string literals are masked, quoted identifiers are unquoted, and statements are split
 * at top-level semicolons (dollar-quoted function bodies stay inside their statement). Rules then
 * run on the normalised statements, so case, whitespace, comments and quoting do not matter.
 *
 * Where compliance cannot be decided (unterminated quote, dynamic SQL via EXECUTE or DO, a
 * trigger whose function body is not in the migrations) the lint fails with a diagnostic instead
 * of passing.
 *
 * Naming convention: `NNNN_snake_case_name.sql`, four digits, starting at 0001, no gaps, no
 * duplicates. Supabase applies migrations in version order, and this keeps the order explicit.
 */
import fs from 'node:fs';
import path from 'node:path';

export type MigrationRule =
  | 'file-name'
  | 'file-order'
  | 'rls-missing'
  | 'rls-disabled'
  | 'anon-grant'
  | 'security-definer'
  | 'quota-trigger'
  | 'destructive-statement'
  | 'destructive-header'
  | 'doc-placeholder'
  | 'cannot-verify';

export interface MigrationIssue {
  file: string;
  line: number;
  rule: MigrationRule;
  message: string;
}

export const MIGRATION_NAME = /^(\d{4})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;

export interface Statement {
  /** Normalised text: lower case, comments removed, strings masked as '', whitespace collapsed. */
  text: string;
  /** 1-based line where the statement starts. */
  line: number;
  /** Text of dollar-quoted bodies in this statement, normalised the same way. */
  bodies: string[];
}

export class SqlParseError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

/** Tokenise SQL into normalised statements. Throws SqlParseError on unterminated constructs. */
export function parseSql(sql: string): Statement[] {
  const statements: Statement[] = [];
  let text = '';
  let bodies: string[] = [];
  let line = 1;
  let startLine = 0;
  let i = 0;
  // Stack of open dollar-quote tags. Body text is collected per level.
  const dollarStack: { tag: string; startLine: number; buf: string }[] = [];

  const out = (s: string): void => {
    const top = dollarStack[dollarStack.length - 1];
    if (top) top.buf += s;
    else text += s;
  };
  const mark = (): void => {
    if (startLine === 0 && dollarStack.length === 0) startLine = line;
  };
  const finish = (): void => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t.length > 0) {
      statements.push({ text: t, line: startLine || line, bodies: bodies.map(clean) });
    }
    text = '';
    bodies = [];
    startLine = 0;
  };
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

  while (i < sql.length) {
    const c = sql.charAt(i);
    const next = sql.charAt(i + 1);

    if (c === '\n') {
      line += 1;
      out(' ');
      i += 1;
    } else if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      const openLine = line;
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          if (sql[i] === '\n') line += 1;
          i += 1;
        }
      }
      if (depth > 0) throw new SqlParseError('Unterminated block comment', openLine);
      out(' ');
    } else if (c === "'") {
      mark();
      const openLine = line;
      const escape =
        /[eE]$/.test(text.slice(-1)) && /(?:^|[^A-Za-z0-9_])[eE]$/.test(text.slice(-2));
      i += 1;
      let closed = false;
      while (i < sql.length) {
        if (escape && sql[i] === '\\') {
          i += 2;
        } else if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          closed = true;
          i += 1;
          break;
        } else {
          if (sql[i] === '\n') line += 1;
          i += 1;
        }
      }
      if (!closed) throw new SqlParseError('Unterminated string literal', openLine);
      out("''");
    } else if (c === '"') {
      mark();
      const openLine = line;
      let ident = '';
      i += 1;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          ident += '"';
          i += 2;
        } else if (sql[i] === '"') {
          closed = true;
          i += 1;
          break;
        } else {
          ident += sql.charAt(i);
          i += 1;
        }
      }
      if (!closed) throw new SqlParseError('Unterminated quoted identifier', openLine);
      out(ident.toLowerCase());
    } else if (c === '$') {
      const m = /^\$([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i, i + 80));
      const prev = i > 0 ? sql.charAt(i - 1) : ' ';
      const top = dollarStack[dollarStack.length - 1];
      if (top && m?.[0] === top.tag) {
        // Closing tag of the innermost dollar quote.
        dollarStack.pop();
        bodies.push(top.buf);
        out(' $body$ ');
        i += top.tag.length;
        mark();
      } else if (m && !/[\w$]/.test(prev)) {
        mark();
        dollarStack.push({ tag: m[0], startLine: line, buf: '' });
        i += m[0].length;
      } else {
        mark();
        out(c);
        i += 1;
      }
    } else if (c === ';' && dollarStack.length === 0) {
      i += 1;
      finish();
    } else {
      if (!/\s/.test(c)) mark();
      out(c.toLowerCase());
      i += 1;
    }
  }
  const open = dollarStack[0];
  if (open) throw new SqlParseError('Unterminated dollar-quoted string', open.startLine);
  finish();
  return statements;
}

/** Strips quotes, lower-cases and defaults the schema: `"Public"."T"` -> `public.t`. */
export function normalizeName(raw: string): string {
  const name = raw.replace(/"/g, '').trim().toLowerCase();
  return name.includes('.') ? name : `public.${name}`;
}

const IDENT = String.raw`[\w$]+(?:\.[\w$]+)?`;
const CREATE_TABLE = new RegExp(
  String.raw`^create\s+(?:(?:global\s+|local\s+)?(temp|temporary)\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(${IDENT})`,
);
const ENABLE_RLS = new RegExp(
  String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+(?:\*\s+)?enable\s+row\s+level\s+security\b`,
);
const DISABLE_RLS = new RegExp(
  String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+(?:\*\s+)?disable\s+row\s+level\s+security\b`,
);
const CREATE_FUNCTION = new RegExp(
  String.raw`^create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(${IDENT})\s*\(`,
);
const CREATE_TRIGGER = new RegExp(
  String.raw`^create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+(${IDENT}).*?\bexecute\s+(?:function|procedure)\s+(${IDENT})\s*\(`,
);
/** Trigger helper functions shipped by Postgres extensions that never count rows. */
const QUOTA_WORDS = /quota|per_user_limit|max_\w+_per_user/;
/**
 * Any function call that counts or collects rows. `count` is the obvious one. `sum(1)`,
 * `cardinality(array_agg(...))`, `array_length(array_agg(...))`, `row_number()` and the JSON
 * aggregates count the same rows, so they are rejected the same way. Text match, no parser.
 */
const COUNTING_CALL =
  /\b(?:count|sum|array_agg|json_agg|jsonb_agg|string_agg|cardinality|array_length|array_upper|array_lower|jsonb_array_length|json_array_length|row_number|rank|dense_rank)\s*\(|\bget\s+(?:current\s+)?diagnostics\b|\brow_count\b/;

/**
 * The only function allowed to count rows: the import completeness check (R-14.4 AC2). It compares
 * the stored rows of ONE world with the counts the client declared. Allowed only while every
 * counting statement is `count(*)` filtered on world_id, and the function never mentions user_id
 * or auth.uid(). Anything else, and any other function, is a quota candidate and fails.
 */
const WORLD_SCOPED_COUNTERS = new Set(['public.world_import_guard']);

function countingProblem(fnName: string, body: string): boolean {
  if (!COUNTING_CALL.test(body)) return false;
  if (!WORLD_SCOPED_COUNTERS.has(fnName)) return true;
  if (/\buser_id\b|\bauth\s*\.\s*uid\b/.test(body)) return true;
  // Every plpgsql statement that counts must use count(*) only and filter on world_id.
  return body.split(';').some((stmt) => {
    if (!COUNTING_CALL.test(stmt)) return false;
    const onlyCountStar =
      !/\b(?:sum|array_agg|json_agg|jsonb_agg|string_agg|cardinality|array_length|array_upper|array_lower|jsonb_array_length|json_array_length|row_number|rank|dense_rank)\s*\(|\bget\s+(?:current\s+)?diagnostics\b|\brow_count\b|\bcount\s*\(\s*(?!\*\s*\))/.test(
        stmt,
      );
    return !(onlyCountStar && /\bworld_id\s*=/.test(stmt));
  });
}

const BENIGN_TRIGGER_FUNCTIONS = new Set([
  'moddatetime',
  'extensions.moddatetime',
  'public.moddatetime',
  'tsvector_update_trigger',
  'suppress_redundant_updates_trigger',
]);

function grantees(text: string): string[] | null {
  // `grant <privileges|roles> [on <object>] to <role>, ... [with grant option] [granted by ...]`
  const m =
    /^grant\b.*?\sto\s+(.+?)(?:\s+with\s+(?:grant|admin|inherit|set)\b.*|\s+granted\s+by\b.*)?$/.exec(
      text,
    );
  if (!m?.[1]) return null;
  return m[1].split(',').map((r) =>
    r
      .trim()
      .replace(/^group\s+/, '')
      .replace(/^(?:role|user)\s+/, ''),
  );
}

/**
 * Statements that destroy or rewrite data (R-14.6 AC3, AC7). They need the export header below.
 * Not destructive for data, so allowed: DROP POLICY/TRIGGER/FUNCTION/INDEX/CONSTRAINT ... IF EXISTS
 * and CREATE OR REPLACE, which keep a migration re-runnable.
 */
const DESTRUCTIVE: { re: RegExp; what: string }[] = [
  { re: /^drop\s+(?:table|schema|database|owned)\b/, what: 'DROP TABLE/SCHEMA/DATABASE/OWNED' },
  { re: /^truncate\b/, what: 'TRUNCATE' },
  { re: /^delete\s+from\b/, what: 'DELETE FROM' },
  {
    re: /^with\b.*?\b(?:delete\s+from|update\s+(?:only\s+)?[\w."$]+(?:\s+(?:as\s+)?\w+)?\s+set)\b/,
    what: 'WITH ... DELETE/UPDATE (data-modifying CTE)',
  },
  {
    re: /^merge\b.*?\bwhen\s+(?:not\s+)?matched\b.*?\bthen\s+(?:delete|update)\b/,
    what: 'MERGE ... DELETE/UPDATE',
  },
  {
    re: /^drop\s+(?:type|extension|domain|view|materialized\s+view|sequence|function|trigger|policy|index)\b.*\bcascade\b/,
    what: 'DROP ... CASCADE',
  },
  { re: /^update\b/, what: 'UPDATE (data rewrite)' },
  {
    re: /^alter\s+table\b.*?\sdrop\s+(?!constraint\b|default\b|not\s+null\b|identity\b|expression\b)/,
    what: 'ALTER TABLE ... DROP COLUMN',
  },
  {
    re: /^alter\s+table\b.*?\salter\s+(?:column\s+)?[\w$]+\s+(?:set\s+data\s+)?type\b/,
    what: 'ALTER COLUMN ... TYPE',
  },
];

/** Strict header: one line, exact wording, id equal to the migration file name without `.sql`. */
const DESTRUCTIVE_HEADER =
  /^-- destructive-ok: export recorded in docs\/migrations\.md entry (\S+)$/;

/** Comment lines before the first statement. Returns the destructive-ok lines found there. */
function headerLines(sql: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const lines = sql.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const text = (lines[i] ?? '').trimEnd();
    if (text.trim() === '') continue;
    if (!text.startsWith('--')) break;
    if (/destructive-ok/i.test(text)) found.push({ line: i + 1, text });
  }
  return found;
}

/**
 * Checks that the migrations log document holds placeholders only (R-14.6 AC4). It must name no
 * real project reference or URL, key, token, or database password. Patterns only, no network.
 */
export function lintMigrationsDoc(name: string, text: string): MigrationIssue[] {
  const issues: MigrationIssue[] = [];
  const rules: { re: RegExp; message: string }[] = [
    {
      re: /\b[a-z0-9]{20}\.supabase\.(?:co|in|com)\b/,
      message: 'Looks like a real project URL (20 character project reference). Use <project-ref>.',
    },
    {
      re: /--project-ref[ =]+(?![<$"'])[a-z0-9]{20}\b|project[ _-]?(?:ref|id)\b[:=\s`]+[a-z]{20}\b/i,
      message: 'Looks like a real project reference. Use <project-ref>.',
    },
    {
      re: /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{10,}/,
      message: 'Looks like a Supabase API key. Use a placeholder.',
    },
    {
      re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./,
      message: 'Looks like a JWT. Use a placeholder.',
    },
    {
      re: /\bsbp_[A-Za-z0-9]{20,}/,
      message: 'Looks like a Supabase access token. Use a placeholder.',
    },
    {
      re: /\bpostgres(?:ql)?:\/\/[^\s:@/]+:(?![<$])[^\s@]+@/,
      message: 'Looks like a database URL with a password. Use a placeholder.',
    },
  ];
  text.split(/\r?\n/).forEach((l, idx) => {
    for (const r of rules) {
      if (r.re.test(l)) {
        issues.push({ file: name, line: idx + 1, rule: 'doc-placeholder', message: r.message });
      }
    }
  });
  return issues;
}

export interface MigrationFile {
  name: string;
  sql: string;
}

export function lintMigrationFiles(files: MigrationFile[]): MigrationIssue[] {
  const issues: MigrationIssue[] = [];
  const add = (file: string, line: number, rule: MigrationRule, message: string): void => {
    issues.push({ file, line, rule, message });
  };

  // File names and order.
  const numbers: { n: number; name: string }[] = [];
  for (const f of files) {
    const m = MIGRATION_NAME.exec(f.name);
    if (!m) {
      add(
        f.name,
        0,
        'file-name',
        `"${f.name}" does not match NNNN_snake_case.sql (four-digit order number, lower-case words joined by underscores).`,
      );
    } else {
      numbers.push({ n: Number(m[1]), name: f.name });
    }
  }
  const sorted = [...numbers].sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
  sorted.forEach((entry, idx) => {
    const prev = sorted[idx - 1];
    if (prev?.n === entry.n) {
      add(
        entry.name,
        0,
        'file-order',
        `Order number ${String(entry.n).padStart(4, '0')} is used by both ${prev.name} and ${entry.name}.`,
      );
    } else if (entry.n !== (prev ? prev.n + 1 : 1)) {
      const expected = String(prev ? prev.n + 1 : 1).padStart(4, '0');
      add(
        entry.name,
        0,
        'file-order',
        `${entry.name} breaks the sequence: expected order number ${expected}, found ${String(entry.n).padStart(4, '0')}.`,
      );
    }
  });

  // Parse everything first so triggers can find functions defined in earlier files.
  interface Parsed {
    name: string;
    statements: Statement[];
  }
  const parsed: Parsed[] = [];
  for (const f of files) {
    try {
      parsed.push({ name: f.name, statements: parseSql(f.sql) });
    } catch (e) {
      const err = e as SqlParseError;
      add(
        f.name,
        err.line,
        'cannot-verify',
        `${err.message}. The file cannot be checked, so it fails.`,
      );
    }
  }

  const functionBodies = new Map<string, string>();
  for (const p of parsed) {
    for (const s of p.statements) {
      const fn = CREATE_FUNCTION.exec(s.text);
      if (fn?.[1]) functionBodies.set(normalizeName(fn[1]), s.bodies.join(' ') + ' ' + s.text);
    }
  }

  for (const p of parsed) {
    const created: { name: string; line: number }[] = [];
    const enabled = new Set<string>();

    // Destructive statements need a strict header naming this migration (R-14.6 AC3, AC7).
    const stem = p.name.replace(/\.sql$/, '');
    const source = files.find((f) => f.name === p.name)?.sql ?? '';
    let headerOk = false;
    for (const h of headerLines(source)) {
      const hm = DESTRUCTIVE_HEADER.exec(h.text);
      if (!hm) {
        add(
          p.name,
          h.line,
          'destructive-header',
          'Malformed destructive-ok header. Use exactly: "-- destructive-ok: export recorded in docs/migrations.md entry <migration id>".',
        );
      } else if (hm[1] !== stem) {
        add(
          p.name,
          h.line,
          'destructive-header',
          `The header names entry ${hm[1] ?? ''} but this migration is ${stem}.`,
        );
      } else headerOk = true;
    }
    for (const s of p.statements) {
      const t = s.text;
      const destructive = DESTRUCTIVE.find((d) => d.re.test(t));
      if (destructive && !headerOk) {
        add(
          p.name,
          s.line,
          'destructive-statement',
          `${destructive.what} drops or rewrites data. Export the data first, record it in docs/migrations.md, then add the header "-- destructive-ok: export recorded in docs/migrations.md entry ${stem}" before the first statement (R-14.6 AC7).`,
        );
      }

      const ct = CREATE_TABLE.exec(t);
      if (ct?.[2] && !ct[1]) created.push({ name: normalizeName(ct[2]), line: s.line });
      else if (!ct && /^create\s+schema\b/.test(t) && /\bcreate\s+(?:\w+\s+)*table\b/.test(t)) {
        add(
          p.name,
          s.line,
          'cannot-verify',
          'CREATE SCHEMA with an embedded CREATE TABLE cannot be checked. Use separate statements.',
        );
      }
      const en = ENABLE_RLS.exec(t);
      if (en?.[1]) enabled.add(normalizeName(en[1]));
      const dis = DISABLE_RLS.exec(t);
      if (dis?.[1]) {
        add(
          p.name,
          s.line,
          'rls-disabled',
          `Row Level Security is disabled on ${normalizeName(dis[1])}. RLS must stay enabled (R-14.2 AC1).`,
        );
      }

      // Dynamic SQL hides statements from this lint.
      const dynamic =
        /^do\b/.test(t) ||
        s.bodies.some((b) => /\bexecute\b(?!\s+(?:function|procedure)\b)/.test(b));
      if (dynamic) {
        add(
          p.name,
          s.line,
          'cannot-verify',
          'Dynamic SQL (DO block or EXECUTE in a function body) cannot be checked statically. Write the statements explicitly.',
        );
      }

      // SECURITY DEFINER anywhere (function header, ALTER FUNCTION, or text between bodies).
      if (
        /\bsecurity\s+definer\b/.test(t) ||
        s.bodies.some((b) => /\bsecurity\s+definer\b/.test(b))
      ) {
        add(
          p.name,
          s.line,
          'security-definer',
          'SECURITY DEFINER is not allowed in version one (R-14.2 AC6).',
        );
      }

      // Grants to anon (and PUBLIC, which includes anon), including default privileges.
      if (
        /^grant\b/.test(t) ||
        (/^alter\s+default\s+privileges\b/.test(t) && /\bgrant\b/.test(t))
      ) {
        const body = /^alter\s+default\s+privileges\b/.test(t) ? t.slice(t.indexOf('grant')) : t;
        const targets = grantees(body);
        if (targets === null) {
          add(
            p.name,
            s.line,
            'cannot-verify',
            'GRANT statement could not be parsed, so its grantee is unknown.',
          );
        } else if (targets.some((r) => r === 'anon' || r === 'public')) {
          add(
            p.name,
            s.line,
            'anon-grant',
            `Grant to ${targets.find((r) => r === 'anon' || r === 'public') ?? 'anon'} is not allowed. The anon role (and PUBLIC) must have no privileges (R-14.2 AC3).`,
          );
        }
      }
      if (/^create\s+policy\b/.test(t)) {
        const to = /\sto\s+([\w\s,]+?)(?:\s+(?:using|with)\b|$)/.exec(t);
        if (to?.[1]?.split(',').some((r) => ['anon', 'public'].includes(r.trim()))) {
          add(
            p.name,
            s.line,
            'anon-grant',
            'Policy targets anon or PUBLIC. Policies apply to the authenticated role only (R-14.2 AC2).',
          );
        }
        if (COUNTING_CALL.test(t)) {
          add(
            p.name,
            s.line,
            'quota-trigger',
            'Policy counts rows. Per-user counting that limits usage is a quota and is not allowed (R-14.5 AC1).',
          );
        }
      }

      // Counting triggers.
      const trg = CREATE_TRIGGER.exec(t);
      if (trg?.[2]) {
        if (COUNTING_CALL.test(t)) {
          add(
            p.name,
            s.line,
            'quota-trigger',
            'Trigger definition counts rows. Per-user counting triggers are not allowed (R-14.5 AC1).',
          );
        }
        const fnName = normalizeName(trg[2]);
        const bare = trg[2].replace(/"/g, '').toLowerCase();
        const body = functionBodies.get(fnName);
        if (body === undefined && !BENIGN_TRIGGER_FUNCTIONS.has(bare)) {
          add(
            p.name,
            s.line,
            'cannot-verify',
            `Trigger ${trg[1] ?? ''} calls ${bare}, whose body is not in the migrations. It cannot be checked for quota counting.`,
          );
        } else if (body !== undefined && countingProblem(fnName, body)) {
          add(
            p.name,
            s.line,
            'quota-trigger',
            `Trigger function ${bare} counts rows (count, sum, array_agg, cardinality, array_length and similar). Per-user counting triggers are not allowed (R-14.5 AC1).`,
          );
        }
      }
      if (QUOTA_WORDS.test(t) || s.bodies.some((b) => QUOTA_WORDS.test(b))) {
        add(
          p.name,
          s.line,
          'quota-trigger',
          'Quota-style identifier found. The product has no per-user quota (R-14.5 AC1).',
        );
      }
    }
    for (const t of created) {
      if (!enabled.has(t.name)) {
        add(
          p.name,
          t.line,
          'rls-missing',
          `Table ${t.name} is created without "ALTER TABLE ${t.name} ENABLE ROW LEVEL SECURITY" in the same migration (R-14.2 AC1).`,
        );
      }
    }
  }

  return issues.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
}

/** Reads a migrations directory. A missing directory means there are no migrations yet. */
export function lintMigrationDirectory(dir: string): {
  issues: MigrationIssue[];
  fileCount: number;
  exists: boolean;
} {
  if (!fs.existsSync(dir)) return { issues: [], fileCount: 0, exists: false };
  const files: MigrationFile[] = [];
  const issues: MigrationIssue[] = [];
  for (const entry of fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === '.gitkeep') continue;
    if (entry.isDirectory() || !entry.name.endsWith('.sql')) {
      issues.push({
        file: entry.name,
        line: 0,
        rule: 'file-name',
        message: `"${entry.name}" is not a .sql migration file. Only NNNN_name.sql files belong in the migrations directory.`,
      });
      continue;
    }
    files.push({ name: entry.name, sql: fs.readFileSync(path.join(dir, entry.name), 'utf8') });
  }
  return {
    issues: [...issues, ...lintMigrationFiles(files)],
    fileCount: files.length,
    exists: true,
  };
}

export function formatIssue(i: MigrationIssue): string {
  const where = i.line > 0 ? `${i.file}:${String(i.line)}` : i.file;
  return `${where}  [${i.rule}]  ${i.message}`;
}
