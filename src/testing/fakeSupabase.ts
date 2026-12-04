/**
 * An in-memory fake of the PostgREST/supabase-js surface used by the cloud repositories, with the
 * schema of `supabase/migrations/0001` to `0005` re-stated as data (and `0003` for the file tables). TEST SUPPORT ONLY: it is
 * NOT proof that the real project behaves this way. Nothing here has been compared with a live
 * Supabase project (P16.5 and P16.13 do that), and the SQL itself has never been applied.
 *
 * What it emulates (each item is a reading of the SQL files or of PostgREST as documented):
 * - Query chains: `select(cols)` with `alias:col`, `col::text` and `*`; `insert`, `update`,
 *   `delete` with `.select()`; `eq`, `in`, `is(null)`; `order`, `range`; `single`, `maybeSingle`.
 * - PostgREST row cap (`maxRows`, default 1000) applied to every read and returned write.
 * - Unordered results come back in insertion order, or reversed with `unorderedOrder: 'reverse'`,
 *   so a test can prove a repository does not depend on an unspecified order.
 * - Column types: uuid, text, int, bigint, boolean, timestamptz, jsonb, text[]. Input is coerced
 *   from JSON; bigint is returned as a JSON NUMBER (rounded above 2^53) unless the select casts
 *   `::text`; timestamptz is returned like `2026-01-02T03:04:05.123456+00:00`; jsonb key order and
 *   duplicate keys are normalized like PostgreSQL (shorter keys first, then bytewise).
 * - Text rules: U+0000 is refused (22P05) and a lone surrogate is refused (22P02).
 * - Constraints: primary keys, unique constraints, every CHECK of the migrations (lengths count code
 *   points; `jsonb::text` byte sizes are computed by an independent implementation), composite
 *   foreign keys with MATCH SIMPLE, `on delete cascade` and `set null (world_id)`.
 * - Privileges and RLS: no table privilege for anon (401, 42501); per-table column grants for
 *   `authenticated`; select/update/delete see only the caller's rows; insert with another
 *   `user_id` is refused (42501); policy conditions on `worlds` and `anchor_transactions` inserts.
 * - scenario_results and impact_reports (insert-only in practice, delete by cascade or owner).
 * - Triggers: bump_revision (worlds only once complete), layout_versioning, block_user_id_change, world_import_guard (rows and
 *   completion counts), anchor_tx_guard, file_state_guard.
 * - source_files, world_backups and app_notices with their checks, grants and policies. app_notices
 *   has no owner column: signed-in users read its active rows and nothing else, and `seed` plays the
 *   administrator who writes it in the dashboard.
 * - Each request is atomic: a failing multi-row insert changes nothing.
 * - Fault injection (`failNext`) for network failures, capacity answers and other shapes, including
 *   a response lost after the write committed (`commit: true`).
 * - A request-size limit (`maxRequestBytes`) answered with HTTP 413, for the chunked upload.
 * - Test back doors `tamper` and `remove`, which change stored rows the way an administrator or
 *   corruption could (bypassing grants, RLS and triggers). The application cannot do this.
 *
 * What it does NOT emulate: auth.users and its cascade;
 * Storage (`fakeStorage.ts` re-states the Storage policies of migration 0006); collations (text sorts by UTF-16 code unit);
 * statement timeouts; concurrent transactions (requests run one at a time); URL length limits;
 * `Prefer` headers; PostgREST's coercion of non-string JSON scalars into text columns (the fake is
 * stricter and refuses them). Error messages echo values the way PostgreSQL does, on purpose, so
 * tests can prove that nothing downstream repeats them.
 */
import type {
  CloudClient,
  CloudError,
  CloudQuery,
  CloudResponse,
} from '../adapters/cloud/cloudClient';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type ColType = 'uuid' | 'text' | 'int' | 'bigint' | 'bool' | 'timestamptz' | 'jsonb' | 'text[]';
type Row = Readonly<Record<string, unknown>>;
type Operation = 'select' | 'insert' | 'update' | 'delete';

const UID = { $default: 'auth.uid()' } as const;
const NOW = { $default: 'now()' } as const;
const GEN_UUID = { $default: 'gen_random_uuid()' } as const;

interface ColDef {
  readonly name: string;
  readonly type: ColType;
  readonly notNull?: boolean;
  readonly default?: Json | typeof UID | typeof NOW | typeof GEN_UUID;
}

interface FkDef {
  readonly name: string;
  readonly cols: readonly string[];
  readonly refTable: string;
  readonly refCols: readonly string[];
  /** `cascade`, or the columns set to null (`on delete set null (col)`). */
  readonly onDelete: 'cascade' | readonly string[];
}

interface Grants {
  readonly select: boolean;
  readonly insert: boolean;
  readonly update: readonly string[];
  readonly delete: boolean;
}

interface TableDef {
  readonly name: string;
  readonly cols: readonly ColDef[];
  readonly pk: readonly string[];
  readonly uniques: readonly { readonly name: string; readonly cols: readonly string[] }[];
  readonly checks: readonly { readonly name: string; readonly ok: (r: Row) => boolean }[];
  readonly fks: readonly FkDef[];
  readonly grants: Grants;
  readonly insertPolicy?: (r: Row) => boolean;
  /** Which stored rows a signed-in user can see, update and delete. Default: the caller's own rows. */
  readonly visible?: (r: Row) => boolean;
}

interface PgFailure {
  readonly code: string;
  readonly message: string;
  readonly details?: string;
  readonly status: number;
}

class PgError extends Error {
  readonly failure: PgFailure;
  constructor(failure: PgFailure) {
    super(failure.message);
    this.failure = failure;
  }
}

function pgFail(code: string, message: string, status: number, details = ''): never {
  throw new PgError({ code, message, status, details });
}

// ---------------------------------------------------------------------------------------------
// helpers (independent of the production codec on purpose)
// ---------------------------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const HASH_RE = /^0x[0-9a-f]{64}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const FILE_STATES = ['reserved', 'uploaded'];
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const encoder = new TextEncoder();

/** Text of a value for an error message. */
const show = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'bigint' ? v.toString() : JSON.stringify(v);
const cp = (s: string): number => Array.from(s).length;
const bytes = (s: string): number => encoder.encode(s).length;
const between = (v: unknown, lo: number, hi: number): boolean =>
  typeof v === 'string' && cp(v) >= lo && cp(v) <= hi;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function plainNumber(n: number): string {
  const text = JSON.stringify(n);
  if (!text.includes('e')) return text;
  const [mantissa = '', exp = '0'] = text.split('e');
  const negative = mantissa.startsWith('-');
  const [intPart = '', fracPart = ''] = mantissa.replace('-', '').split('.');
  const shift = Number(exp);
  const digits = intPart + fracPart;
  const point = intPart.length + shift;
  let out: string;
  if (point <= 0) out = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return negative ? `-${out}` : out;
}

function jsonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (c === 8) out += '\\b';
    else if (c === 12) out += '\\f';
    else if (c === 10) out += '\\n';
    else if (c === 13) out += '\\r';
    else if (c === 9) out += '\\t';
    else if (c < 0x20) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** PostgreSQL key order for jsonb objects: shorter UTF-8 keys first, then bytewise. */
function jsonbKeyOrder(a: string, b: string): number {
  const ea = encoder.encode(a);
  const eb = encoder.encode(b);
  if (ea.length !== eb.length) return ea.length - eb.length;
  for (let i = 0; i < ea.length; i++) {
    const d = (ea[i] ?? 0) - (eb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The text PostgreSQL prints for `jsonb::text`: `": "` after keys, `", "` between items. */
export function pgJsonbText(v: unknown): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return plainNumber(v);
  if (typeof v === 'string') return jsonString(v);
  if (Array.isArray(v)) return `[${(v as unknown[]).map(pgJsonbText).join(', ')}]`;
  if (isObj(v)) {
    const keys = Object.keys(v).sort(jsonbKeyOrder);
    return `{${keys.map((k) => `${jsonString(k)}: ${pgJsonbText(v[k])}`).join(', ')}}`;
  }
  return 'null';
}

function checkJsonText(v: unknown): void {
  if (typeof v === 'string') {
    if (v.includes('\u0000')) {
      pgFail(
        '22P05',
        'unsupported Unicode escape sequence',
        400,
        '\\u0000 cannot be converted to text.',
      );
    }
    if (LONE_SURROGATE_RE.test(v)) {
      pgFail(
        '22P02',
        'invalid input syntax for type json',
        400,
        'Unicode surrogate must be paired.',
      );
    }
  } else if (Array.isArray(v)) {
    (v as unknown[]).forEach(checkJsonText);
  } else if (isObj(v)) {
    for (const k of Object.keys(v)) {
      checkJsonText(k);
      checkJsonText(v[k]);
    }
  }
}

/** jsonb input normalization: duplicate keys collapse (a plain JS object already did that). */
function normalizeJsonb(v: unknown): unknown {
  if (Array.isArray(v)) return (v as unknown[]).map(normalizeJsonb);
  if (isObj(v)) {
    const out = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(v).sort(jsonbKeyOrder)) {
      Object.defineProperty(out, k, {
        value: normalizeJsonb(v[k]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return out;
  }
  return v;
}

function micros(iso: string): bigint {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(
      iso,
    );
  if (!m) return pgFail('22007', 'invalid input syntax for type timestamp with time zone', 400);
  const [, y, mo, d, h, mi, s, frac = '', zone = 'Z'] = m;
  const base = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  const check = new Date(base);
  if (
    Number(mo) < 1 ||
    Number(mo) > 12 ||
    Number(h) > 23 ||
    Number(mi) > 59 ||
    Number(s) > 59 ||
    check.getUTCDate() !== Number(d) ||
    check.getUTCMonth() !== Number(mo) - 1
  ) {
    return pgFail('22008', 'date/time field value out of range', 400);
  }
  let offset = 0;
  if (zone !== 'Z') {
    const digits = zone.slice(1).replace(':', '');
    offset =
      (zone.startsWith('-') ? -1 : 1) *
      (Number(digits.slice(0, 2)) * 60 + (digits.length > 2 ? Number(digits.slice(2, 4)) : 0));
  }
  return (BigInt(base) - BigInt(offset) * 60000n) * 1000n + BigInt(frac.padEnd(6, '0'));
}

function formatMicros(us: bigint): string {
  const ms = Number(us / 1000n);
  const rest = Number(us % 1000n);
  const iso = new Date(ms).toISOString(); // 2026-01-02T03:04:05.123Z
  const [date = '', time = ''] = iso.slice(0, -1).split('T');
  const [hms = '', msPart = '000'] = time.split('.');
  const fraction = (msPart + String(rest).padStart(3, '0')).replace(/0+$/, '');
  return `${date}T${hms}${fraction === '' ? '' : `.${fraction}`}+00:00`;
}

// ---------------------------------------------------------------------------------------------
// the schema (a restatement of supabase/migrations/0001 to 0005)
// ---------------------------------------------------------------------------------------------

const col = (
  name: string,
  type: ColType,
  options: { notNull?: boolean; default?: Json | typeof UID | typeof NOW | typeof GEN_UUID } = {},
): ColDef => ({ name, type, ...options });

const userId = col('user_id', 'uuid', { notNull: true, default: UID });
const attrsOk = (r: Row): boolean => {
  const a = r.attributes;
  return isObj(a) && bytes(pgJsonbText(a)) <= 8592;
};
const attrsObject = (r: Row): boolean => isObj(r.attributes);

const TABLES: readonly TableDef[] = [
  {
    name: 'worlds',
    cols: [
      col('id', 'uuid', { notNull: true }),
      userId,
      col('name', 'text', { notNull: true }),
      col('description', 'text'),
      col('source_label', 'text', { notNull: true }),
      col('is_synthetic', 'bool', { notNull: true }),
      col('schema_version', 'int', { notNull: true, default: 1 }),
      col('flow_types', 'text[]', { notNull: true, default: [] }),
      col('entity_count', 'int', { notNull: true, default: 0 }),
      col('relationship_count', 'int', { notNull: true, default: 0 }),
      col('import_status', 'text', { notNull: true, default: 'uploading' }),
      col('dataset_hash', 'text'),
      col('revision', 'int', { notNull: true, default: 1 }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
      col('updated_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [{ name: 'worlds_id_user_id_key', cols: ['id', 'user_id'] }],
    checks: [
      { name: 'worlds_name_length', ok: (r) => between(r.name, 1, 120) },
      {
        name: 'worlds_description_length',
        ok: (r) => r.description === null || between(r.description, 0, 2000),
      },
      { name: 'worlds_source_label_length', ok: (r) => between(r.source_label, 1, 200) },
      { name: 'worlds_schema_version', ok: (r) => r.schema_version === 1 },
      {
        name: 'worlds_counts_nonnegative',
        ok: (r) => (r.entity_count as number) >= 0 && (r.relationship_count as number) >= 0,
      },
      {
        name: 'worlds_import_status',
        ok: (r) => r.import_status === 'uploading' || r.import_status === 'complete',
      },
      {
        name: 'worlds_dataset_hash_format',
        ok: (r) =>
          r.dataset_hash === null ||
          (typeof r.dataset_hash === 'string' && HASH_RE.test(r.dataset_hash)),
      },
      { name: 'worlds_revision_positive', ok: (r) => (r.revision as number) >= 1 },
    ],
    fks: [],
    grants: {
      select: true,
      insert: true,
      update: [
        'name',
        'description',
        'flow_types',
        'import_status',
        'dataset_hash',
        'entity_count',
        'relationship_count',
      ],
      delete: true,
    },
    insertPolicy: (r) => r.import_status === 'uploading',
  },
  {
    name: 'entities',
    cols: [
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('key', 'text', { notNull: true }),
      col('type', 'text', { notNull: true }),
      col('type_label', 'text', { notNull: true }),
      col('name', 'text', { notNull: true }),
      col('description', 'text'),
      col('attributes', 'jsonb', { notNull: true, default: {} }),
    ],
    pk: ['world_id', 'key'],
    uniques: [],
    checks: [
      { name: 'entities_key_length', ok: (r) => between(r.key, 1, 200) },
      { name: 'entities_type_length', ok: (r) => between(r.type, 1, 1000) },
      { name: 'entities_type_label_length', ok: (r) => between(r.type_label, 1, 1000) },
      { name: 'entities_name_length', ok: (r) => between(r.name, 1, 1000) },
      {
        name: 'entities_description_length',
        ok: (r) => r.description === null || between(r.description, 0, 1000),
      },
      { name: 'entities_attributes_object', ok: attrsObject },
      { name: 'entities_attributes_size', ok: attrsOk },
    ],
    fks: [
      {
        name: 'entities_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: [], delete: false },
  },
  {
    name: 'relationships',
    cols: [
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('key', 'text', { notNull: true }),
      col('source_key', 'text', { notNull: true }),
      col('destination_key', 'text', { notNull: true }),
      col('type', 'text', { notNull: true }),
      col('type_label', 'text', { notNull: true }),
      col('attributes', 'jsonb', { notNull: true, default: {} }),
    ],
    pk: ['world_id', 'key'],
    uniques: [],
    checks: [
      { name: 'relationships_key_length', ok: (r) => between(r.key, 1, 200) },
      { name: 'relationships_type_length', ok: (r) => between(r.type, 1, 1000) },
      { name: 'relationships_type_label_length', ok: (r) => between(r.type_label, 1, 1000) },
      { name: 'relationships_attributes_object', ok: attrsObject },
      { name: 'relationships_attributes_size', ok: attrsOk },
    ],
    fks: [
      {
        name: 'relationships_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
      {
        name: 'relationships_source_fkey',
        cols: ['world_id', 'source_key'],
        refTable: 'entities',
        refCols: ['world_id', 'key'],
        onDelete: 'cascade',
      },
      {
        name: 'relationships_destination_fkey',
        cols: ['world_id', 'destination_key'],
        refTable: 'entities',
        refCols: ['world_id', 'key'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: [], delete: false },
  },
  {
    name: 'world_layouts',
    cols: [
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('positions', 'jsonb', { notNull: true, default: {} }),
      col('revision', 'int', { notNull: true, default: 1 }),
      col('previous_positions', 'jsonb'),
      col('previous_revision', 'int'),
      col('updated_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['world_id'],
    uniques: [],
    checks: [
      { name: 'world_layouts_positions_object', ok: (r) => isObj(r.positions) },
      {
        name: 'world_layouts_positions_size',
        ok: (r) => bytes(pgJsonbText(r.positions)) <= 524288,
      },
      { name: 'world_layouts_revision_positive', ok: (r) => (r.revision as number) >= 1 },
      {
        name: 'world_layouts_previous_pair',
        ok: (r) => (r.previous_positions === null) === (r.previous_revision === null),
      },
      {
        name: 'world_layouts_previous_object',
        ok: (r) => r.previous_positions === null || isObj(r.previous_positions),
      },
      {
        name: 'world_layouts_previous_size',
        ok: (r) =>
          r.previous_positions === null || bytes(pgJsonbText(r.previous_positions)) <= 524288,
      },
      {
        name: 'world_layouts_previous_revision',
        ok: (r) =>
          r.previous_revision === null ||
          ((r.previous_revision as number) >= 1 &&
            (r.previous_revision as number) < (r.revision as number)),
      },
    ],
    fks: [
      {
        name: 'world_layouts_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: ['positions'], delete: true },
  },
  {
    name: 'scenarios',
    cols: [
      col('id', 'uuid', { notNull: true }),
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('name', 'text', { notNull: true }),
      col('changes', 'jsonb', { notNull: true, default: [] }),
      col('flow_types', 'text[]', { notNull: true, default: [] }),
      col('revision', 'int', { notNull: true, default: 1 }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
      col('updated_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [
      { name: 'scenarios_id_user_id_key', cols: ['id', 'user_id'] },
      { name: 'scenarios_id_world_user_key', cols: ['id', 'world_id', 'user_id'] },
    ],
    checks: [
      { name: 'scenarios_name_length', ok: (r) => between(r.name, 1, 120) },
      { name: 'scenarios_changes_array', ok: (r) => Array.isArray(r.changes) },
      { name: 'scenarios_changes_size', ok: (r) => bytes(pgJsonbText(r.changes)) <= 262144 },
      { name: 'scenarios_revision_positive', ok: (r) => (r.revision as number) >= 1 },
    ],
    fks: [
      {
        name: 'scenarios_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: ['name', 'changes', 'flow_types'], delete: true },
  },
  {
    name: 'scenario_results',
    cols: [
      col('id', 'uuid', { notNull: true }),
      col('scenario_id', 'uuid', { notNull: true }),
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('dataset_hash', 'text', { notNull: true }),
      col('result', 'jsonb', { notNull: true }),
      col('computed_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [{ name: 'scenario_results_id_world_user_key', cols: ['id', 'world_id', 'user_id'] }],
    checks: [
      {
        name: 'scenario_results_dataset_hash_format',
        ok: (r) => typeof r.dataset_hash === 'string' && /^0x[0-9a-f]{64}$/.test(r.dataset_hash),
      },
      { name: 'scenario_results_result_object', ok: (r) => isObj(r.result) },
      {
        name: 'scenario_results_result_size',
        ok: (r) => bytes(pgJsonbText(r.result)) <= 1048576,
      },
    ],
    fks: [
      {
        name: 'scenario_results_scenario_fkey',
        cols: ['scenario_id', 'world_id', 'user_id'],
        refTable: 'scenarios',
        refCols: ['id', 'world_id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: [], delete: true },
  },
  {
    name: 'impact_reports',
    cols: [
      col('id', 'uuid', { notNull: true }),
      col('scenario_result_id', 'uuid', { notNull: true }),
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('report', 'jsonb', { notNull: true }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [],
    checks: [
      { name: 'impact_reports_report_object', ok: (r) => isObj(r.report) },
      {
        name: 'impact_reports_report_size',
        ok: (r) => bytes(pgJsonbText(r.report)) <= 1048576,
      },
    ],
    fks: [
      {
        name: 'impact_reports_result_fkey',
        cols: ['scenario_result_id', 'world_id', 'user_id'],
        refTable: 'scenario_results',
        refCols: ['id', 'world_id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: [], delete: true },
  },
  {
    name: 'provenance_events',
    cols: [
      col('id', 'uuid', { notNull: true }),
      userId,
      col('world_id', 'uuid'),
      col('entity_key', 'text'),
      col('event_type', 'text', { notNull: true }),
      col('schema_version', 'int', { notNull: true, default: 1 }),
      col('canonical_json', 'text', { notNull: true }),
      col('salt', 'text', { notNull: true }),
      col('event_hash', 'text', { notNull: true }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [
      { name: 'provenance_events_id_user_id_key', cols: ['id', 'user_id'] },
      { name: 'provenance_events_user_hash_key', cols: ['user_id', 'event_hash'] },
    ],
    checks: [
      {
        name: 'provenance_events_type',
        ok: (r) =>
          ['scenario_report', 'entity_state_change', 'dataset_snapshot'].includes(
            r.event_type as string,
          ),
      },
      { name: 'provenance_events_schema_version', ok: (r) => r.schema_version === 1 },
      {
        name: 'provenance_events_entity_key_length',
        ok: (r) => r.entity_key === null || between(r.entity_key, 1, 200),
      },
      {
        name: 'provenance_events_canonical_json_size',
        ok: (r) =>
          bytes(r.canonical_json as string) >= 1 && bytes(r.canonical_json as string) <= 1048576,
      },
      {
        name: 'provenance_events_salt_format',
        ok: (r) => typeof r.salt === 'string' && HASH_RE.test(r.salt),
      },
      {
        name: 'provenance_events_hash_format',
        ok: (r) => typeof r.event_hash === 'string' && HASH_RE.test(r.event_hash),
      },
    ],
    fks: [
      {
        name: 'provenance_events_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: ['world_id'],
      },
    ],
    grants: { select: true, insert: true, update: [], delete: true },
  },
  {
    name: 'anchor_transactions',
    cols: [
      col('id', 'uuid', { notNull: true }),
      col('event_id', 'uuid', { notNull: true }),
      userId,
      col('chain_id', 'int', { notNull: true, default: 84532 }),
      col('contract_address', 'text', { notNull: true }),
      col('submitter_address', 'text', { notNull: true }),
      col('tx_hash', 'text', { notNull: true }),
      col('submitted_at', 'timestamptz', { notNull: true, default: NOW }),
      col('receipt', 'text', { notNull: true, default: 'pending' }),
      col('restored', 'bool', { notNull: true, default: false }),
      col('block_number', 'bigint'),
      col('confirmed_at', 'timestamptz'),
    ],
    pk: ['id'],
    uniques: [
      { name: 'anchor_transactions_chain_tx_user_key', cols: ['chain_id', 'tx_hash', 'user_id'] },
    ],
    checks: [
      { name: 'anchor_transactions_chain', ok: (r) => r.chain_id === 84532 },
      {
        name: 'anchor_transactions_contract_format',
        ok: (r) => typeof r.contract_address === 'string' && ADDR_RE.test(r.contract_address),
      },
      {
        name: 'anchor_transactions_submitter_format',
        ok: (r) => typeof r.submitter_address === 'string' && ADDR_RE.test(r.submitter_address),
      },
      {
        name: 'anchor_transactions_hash_format',
        ok: (r) => typeof r.tx_hash === 'string' && HASH_RE.test(r.tx_hash),
      },
      {
        name: 'anchor_transactions_receipt',
        ok: (r) => ['pending', 'success', 'reverted', 'dropped'].includes(r.receipt as string),
      },
      {
        name: 'anchor_transactions_block_number',
        ok: (r) => r.block_number === null || (r.block_number as bigint) >= 0n,
      },
      {
        name: 'anchor_transactions_pending_unconfirmed',
        ok: (r) => r.receipt !== 'pending' || (r.block_number === null && r.confirmed_at === null),
      },
    ],
    fks: [
      {
        name: 'anchor_transactions_event_owner_fkey',
        cols: ['event_id', 'user_id'],
        refTable: 'provenance_events',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: {
      select: true,
      insert: true,
      update: ['receipt', 'block_number', 'confirmed_at'],
      delete: false,
    },
    insertPolicy: (r) => r.receipt === 'pending',
  },
  {
    name: 'verification_checks',
    cols: [
      col('id', 'uuid', { notNull: true }),
      col('event_id', 'uuid', { notNull: true }),
      userId,
      col('checked_at', 'timestamptz', { notNull: true, default: NOW }),
      col('chain_id', 'int', { notNull: true, default: 84532 }),
      col('contract_address', 'text', { notNull: true }),
      col('submitter_address', 'text', { notNull: true }),
      col('block_number', 'bigint', { notNull: true }),
      col('result', 'text', { notNull: true }),
      col('onchain_timestamp', 'bigint'),
      col('restored', 'bool', { notNull: true, default: false }),
    ],
    pk: ['id'],
    uniques: [],
    checks: [
      { name: 'verification_checks_chain', ok: (r) => r.chain_id === 84532 },
      {
        name: 'verification_checks_contract_format',
        ok: (r) => typeof r.contract_address === 'string' && ADDR_RE.test(r.contract_address),
      },
      {
        name: 'verification_checks_submitter_format',
        ok: (r) => typeof r.submitter_address === 'string' && ADDR_RE.test(r.submitter_address),
      },
      { name: 'verification_checks_block_number', ok: (r) => (r.block_number as bigint) >= 0n },
      {
        name: 'verification_checks_result',
        ok: (r) => ['match', 'mismatch', 'not_found'].includes(r.result as string),
      },
      {
        name: 'verification_checks_onchain_timestamp',
        ok: (r) => r.onchain_timestamp === null || (r.onchain_timestamp as bigint) >= 0n,
      },
    ],
    fks: [
      {
        name: 'verification_checks_event_owner_fkey',
        cols: ['event_id', 'user_id'],
        refTable: 'provenance_events',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: [], delete: false },
  },
  {
    name: 'source_files',
    cols: [
      col('id', 'uuid', { notNull: true }),
      col('world_id', 'uuid', { notNull: true }),
      userId,
      col('role', 'text', { notNull: true }),
      col('original_name', 'text', { notNull: true }),
      col('size_bytes', 'int', { notNull: true }),
      col('sha256', 'text', { notNull: true }),
      col('storage_path', 'text', { notNull: true }),
      col('upload_state', 'text', { notNull: true, default: 'reserved' }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [
      { name: 'source_files_storage_path_key', cols: ['storage_path'] },
      { name: 'source_files_world_sha256_key', cols: ['world_id', 'sha256'] },
    ],
    checks: [
      {
        name: 'source_files_role',
        ok: (r) => ['entities', 'relationships', 'edge_list'].includes(r.role as string),
      },
      { name: 'source_files_name_length', ok: (r) => between(r.original_name, 1, 255) },
      {
        name: 'source_files_size',
        ok: (r) => (r.size_bytes as number) >= 1 && (r.size_bytes as number) <= 10485760,
      },
      {
        name: 'source_files_sha256_format',
        ok: (r) => typeof r.sha256 === 'string' && SHA256_RE.test(r.sha256),
      },
      {
        name: 'source_files_path_format',
        ok: (r) => r.storage_path === `${show(r.user_id)}/${show(r.world_id)}/${show(r.id)}.csv`,
      },
      {
        name: 'source_files_upload_state',
        ok: (r) => FILE_STATES.includes(r.upload_state as string),
      },
    ],
    fks: [
      {
        name: 'source_files_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: 'cascade',
      },
    ],
    grants: { select: true, insert: true, update: ['upload_state'], delete: true },
    insertPolicy: (r) => r.upload_state === 'reserved',
  },
  {
    name: 'world_backups',
    cols: [
      col('id', 'uuid', { notNull: true }),
      userId,
      col('world_id', 'uuid'),
      col('world_name', 'text', { notNull: true }),
      col('size_bytes', 'int', { notNull: true }),
      col('sha256', 'text', { notNull: true }),
      col('storage_path', 'text', { notNull: true }),
      col('upload_state', 'text', { notNull: true, default: 'reserved' }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [{ name: 'world_backups_storage_path_key', cols: ['storage_path'] }],
    checks: [
      { name: 'world_backups_name_length', ok: (r) => between(r.world_name, 1, 120) },
      {
        name: 'world_backups_size',
        ok: (r) => (r.size_bytes as number) >= 1 && (r.size_bytes as number) <= 50000000,
      },
      {
        name: 'world_backups_sha256_format',
        ok: (r) => typeof r.sha256 === 'string' && SHA256_RE.test(r.sha256),
      },
      {
        name: 'world_backups_path_format',
        ok: (r) =>
          r.storage_path === `${show(r.user_id)}/${show(r.id)}.dataworld.json` ||
          r.storage_path === `${show(r.user_id)}/${show(r.id)}.dataworld.json.gz`,
      },
      {
        name: 'world_backups_upload_state',
        ok: (r) => FILE_STATES.includes(r.upload_state as string),
      },
    ],
    fks: [
      {
        name: 'world_backups_world_owner_fkey',
        cols: ['world_id', 'user_id'],
        refTable: 'worlds',
        refCols: ['id', 'user_id'],
        onDelete: ['world_id'],
      },
    ],
    grants: { select: true, insert: true, update: ['upload_state'], delete: true },
    insertPolicy: (r) => r.upload_state === 'reserved',
  },
  {
    name: 'app_notices',
    cols: [
      col('id', 'uuid', { notNull: true, default: GEN_UUID }),
      col('message', 'text', { notNull: true }),
      col('severity', 'text', { notNull: true, default: 'info' }),
      col('active', 'bool', { notNull: true, default: true }),
      col('created_at', 'timestamptz', { notNull: true, default: NOW }),
    ],
    pk: ['id'],
    uniques: [],
    checks: [
      { name: 'app_notices_message_length', ok: (r) => between(r.message, 1, 1000) },
      {
        name: 'app_notices_severity',
        ok: (r) => ['info', 'warning'].includes(r.severity as string),
      },
    ],
    fks: [],
    // grant select to authenticated only; policy app_notices_select using (active).
    grants: { select: true, insert: false, update: [], delete: false },
    visible: (r) => r.active === true,
  },
];

const TABLE_BY_NAME = new Map(TABLES.map((t) => [t.name, t]));

// ---------------------------------------------------------------------------------------------
// engine
// ---------------------------------------------------------------------------------------------

type Store = Map<string, Map<string, Row>>;

export interface FakeSupabaseOptions {
  /** Milliseconds clock behind `now()`. Defaults to `Date.now`. Each call is made strictly later. */
  readonly now?: () => number;
  /** PostgREST `db-max-rows`. Supabase's default is 1000. */
  readonly maxRows?: number;
  /** Order of results that have no `order(...)`. */
  readonly unorderedOrder?: 'insertion' | 'reverse';
  /**
   * The largest request body (JSON text, in UTF-16 units) an insert or update may carry. A larger
   * one is answered with HTTP 413 "Request Entity Too Large" and changes nothing. The real limit is
   * a platform value in bytes (design 1.3, to be verified); this stand-in only makes the
   * request-too-large path of the chunked upload testable. Default: no limit.
   */
  readonly maxRequestBytes?: number;
  /** State from `exportState()` of an earlier fake, so a page reload can keep its project. */
  readonly restore?: string;
}

export interface FailureSpec {
  readonly table?: string;
  readonly operation?: Operation;
  /** How many matching requests fail. Default 1. */
  readonly times?: number;
  /** How many matching requests succeed first (so a failure can hit the second chunk). Default 0. */
  readonly after?: number;
  readonly status: number;
  readonly error: CloudError;
  /**
   * The request is executed and committed, and only then answered with the failure: a response
   * lost on the way back (the database changed, the client saw an error). Default false.
   */
  readonly commit?: boolean;
  /**
   * The request is never answered (a tab closed mid-request, a connection that never comes back).
   * With `commit` the change is stored first. `status` and `error` are ignored.
   */
  readonly hang?: boolean;
}

export interface FakeCall {
  readonly user: string | null;
  readonly table: string;
  readonly operation: Operation;
  /** Number of rows sent in an insert, otherwise 0. */
  readonly rows: number;
  readonly failed: boolean;
}

export interface FakeSupabase {
  /** A client that acts as the given user (`null` is the anon role: the publishable key only). */
  client(userId: string | null): CloudClient;
  /** The stored rows of a table, as stored (all users). Read only. */
  rows(table: string): readonly Row[];
  /** Makes the next matching requests fail with the given answer. */
  failNext(spec: FailureSpec): void;
  /**
   * Test back door: rewrites the stored rows of `table` that satisfy `where`, bypassing grants,
   * RLS, triggers and checks, as a database administrator (or corruption) could. Returns the number
   * of rows changed. Not part of what the application can do.
   */
  tamper(
    table: string,
    where: (row: Row) => boolean,
    change: (row: Row) => Record<string, unknown>,
  ): number;
  /** Test back door: removes the stored rows of `table` that satisfy `where`, with no cascade. */
  remove(table: string, where: (row: Row) => boolean): number;
  /**
   * Test back door: inserts one row as the project administrator would in the dashboard (no grant,
   * policy or trigger applies; defaults, types and CHECKs do). Used for `app_notices`, which no
   * API role can write.
   */
  seed(table: string, values: Record<string, unknown>): void;
  /**
   * The stored rows as text (JSON, bigint as tagged strings), for `FakeSupabaseOptions.restore`.
   * Pending failures and recorded calls are not part of it. The e2e build uses it to keep the
   * fake project across a page reload.
   */
  exportState(): string;
  readonly calls: readonly FakeCall[];
  /** Forgets the recorded calls (stored rows and pending failures stay). */
  clearCalls(): void;
  /** The number of rows a read returns at most. */
  readonly maxRows: number;
}

const HANG = Symbol('hang');

export const NETWORK_FAILURE: CloudError = {
  code: '',
  message: 'TypeError: Failed to fetch',
  details: '',
  hint: '',
};

function keyOf(r: Row, cols: readonly string[]): string | null {
  const parts: string[] = [];
  for (const c of cols) {
    const v = r[c];
    if (v === null || v === undefined) return null;
    parts.push(
      typeof v === 'bigint' ? v.toString() : typeof v === 'object' ? JSON.stringify(v) : show(v),
    );
  }
  return parts.join('\u0001');
}

function sameJsonValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createFakeSupabase(options: FakeSupabaseOptions = {}): FakeSupabase {
  const clock = options.now ?? (() => Date.now());
  const maxRows = options.maxRows ?? 1000;
  const maxRequestBytes = options.maxRequestBytes ?? Number.POSITIVE_INFINITY;
  const unordered = options.unorderedOrder ?? 'insertion';
  let store: Store = new Map(TABLES.map((t) => [t.name, new Map<string, Row>()]));
  let lastMicros = 0n;
  const failures: { spec: FailureSpec; left: number; skip: number }[] = [];
  const calls: FakeCall[] = [];

  const nowMicros = (): bigint => {
    let t = BigInt(Math.trunc(clock())) * 1000n;
    if (t <= lastMicros) t = lastMicros + 1n;
    lastMicros = t;
    return t;
  };

  const tableRows = (name: string): Map<string, Row> => {
    const m = store.get(name);
    if (!m) return pgFail('42P01', `relation "public.${name}" does not exist`, 404);
    return m;
  };

  let uuidCounter = 0;
  if (options.restore !== undefined) {
    const saved = JSON.parse(options.restore, (_k, v: unknown) =>
      typeof v === 'object' && v !== null && '$bigint' in v
        ? BigInt((v as { $bigint: string }).$bigint)
        : v,
    ) as { tables: Record<string, [string, Row][]>; lastMicros: string; uuidCounter: number };
    store = new Map(
      TABLES.map((t) => [t.name, new Map<string, Row>(saved.tables[t.name] ?? [])] as const),
    );
    lastMicros = BigInt(saved.lastMicros);
    uuidCounter = saved.uuidCounter;
  }
  /** gen_random_uuid() stand-in: unique and deterministic per fake. */
  const nextUuid = (): string => {
    uuidCounter += 1;
    const n = uuidCounter.toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${n}`;
  };

  const snapshot = (): Store => new Map([...store].map(([k, v]) => [k, new Map(v)]));

  function coerce(def: TableDef, c: ColDef, value: unknown): unknown {
    if (value === null || value === undefined) return null;
    switch (c.type) {
      case 'uuid':
        if (typeof value !== 'string' || !UUID_RE.test(value)) {
          return pgFail('22P02', `invalid input syntax for type uuid: "${show(value)}"`, 400);
        }
        return value.toLowerCase();
      case 'text':
        if (typeof value !== 'string') {
          return pgFail('22P02', `invalid input for text column "${c.name}"`, 400);
        }
        checkJsonText(value);
        return value;
      case 'int': {
        const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isInteger(n)) {
          return pgFail('22P02', `invalid input syntax for type integer: "${show(value)}"`, 400);
        }
        if (n > 2147483647 || n < -2147483648) {
          return pgFail('22003', 'integer out of range', 400);
        }
        return n;
      }
      case 'bigint': {
        if (typeof value === 'number' && Number.isInteger(value)) value = BigInt(value);
        else if (typeof value === 'string' && /^-?\d+$/.test(value)) value = BigInt(value);
        if (typeof value !== 'bigint') {
          return pgFail('22P02', `invalid input syntax for type bigint: "${show(value)}"`, 400);
        }
        if (value > 9223372036854775807n || value < -9223372036854775808n) {
          return pgFail('22003', 'bigint out of range', 400);
        }
        return value;
      }
      case 'bool':
        if (typeof value !== 'boolean') {
          return pgFail('22P02', `invalid input syntax for type boolean: "${show(value)}"`, 400);
        }
        return value;
      case 'timestamptz':
        if (typeof value !== 'string') {
          return pgFail('22007', 'invalid input syntax for type timestamp with time zone', 400);
        }
        return micros(value);
      case 'jsonb':
        checkJsonText(value);
        return normalizeJsonb(value);
      case 'text[]':
        if (!Array.isArray(value) || (value as unknown[]).some((e) => typeof e !== 'string')) {
          return pgFail('22P02', `malformed array literal for "${def.name}.${c.name}"`, 400);
        }
        (value as string[]).forEach((e) => {
          checkJsonText(e);
        });
        return [...(value as string[])];
    }
  }

  function wire(c: ColDef, value: unknown, cast: string | undefined): unknown {
    if (value === null || value === undefined) return null;
    if (cast !== undefined) {
      if (cast !== 'text') return pgFail('42846', `cannot cast type to ${cast}`, 400);
      if (c.type === 'bigint' || c.type === 'int' || c.type === 'uuid') return show(value);
      if (c.type === 'bool') return value === true ? 'true' : 'false';
      if (c.type === 'timestamptz') return formatMicros(value as bigint);
      if (c.type === 'jsonb') return pgJsonbText(value);
      if (c.type === 'text') return value;
      return pgFail('42846', 'cannot cast type', 400);
    }
    switch (c.type) {
      case 'bigint':
        return Number(value);
      case 'timestamptz':
        return formatMicros(value as bigint);
      case 'jsonb':
        return JSON.parse(JSON.stringify(value)) as unknown;
      case 'text[]':
        return [...(value as string[])];
      default:
        return value;
    }
  }

  function project(def: TableDef, row: Row, columns: string | undefined): Record<string, unknown> {
    const spec = (columns ?? '*').trim();
    const out: Record<string, unknown> = {};
    const items = spec === '' ? ['*'] : spec.split(',').map((s) => s.trim());
    for (const item of items) {
      if (item === '*') {
        for (const c of def.cols) out[c.name] = wire(c, row[c.name], undefined);
        continue;
      }
      const m = /^(?:([A-Za-z_]\w*):)?([A-Za-z_]\w*)(?:::([a-z]+))?$/.exec(item);
      if (!m) return pgFail('PGRST100', 'failed to parse select parameter', 400);
      const [, alias, name = '', cast] = m;
      const c = def.cols.find((x) => x.name === name);
      if (!c) return pgFail('42703', `column ${def.name}.${name} does not exist`, 400);
      if (cast !== undefined && cast !== 'text') {
        return pgFail('42846', `cannot cast type to ${cast}`, 400);
      }
      out[alias ?? name] = wire(c, row[name], cast);
    }
    return out;
  }

  const colOf = (def: TableDef, name: string): ColDef => {
    const c = def.cols.find((x) => x.name === name);
    return c ?? pgFail('42703', `column ${def.name}.${name} does not exist`, 400);
  };

  function checkRow(def: TableDef, row: Row, op: 'insert' | 'update'): void {
    for (const c of def.cols) {
      if (c.notNull && (row[c.name] === null || row[c.name] === undefined)) {
        pgFail(
          '23502',
          `null value in column "${c.name}" of relation "${def.name}" violates not-null constraint`,
          400,
        );
      }
    }
    for (const chk of def.checks) {
      if (!chk.ok(row)) {
        pgFail(
          '23514',
          `new row for relation "${def.name}" violates check constraint "${chk.name}"`,
          400,
          `Failing row contains (${op}).`,
        );
      }
    }
  }

  function checkUnique(def: TableDef, rows: Map<string, Row>, row: Row, ownKey?: string): void {
    const constraints = [{ name: `${def.name}_pkey`, cols: def.pk }, ...def.uniques];
    for (const u of constraints) {
      const k = keyOf(row, u.cols);
      if (k === null) continue;
      for (const [pk, other] of rows) {
        if (pk === ownKey) continue;
        if (keyOf(other, u.cols) === k) {
          pgFail(
            '23505',
            `duplicate key value violates unique constraint "${u.name}"`,
            409,
            `Key (${u.cols.join(', ')})=(${k.replace('\u0001', ', ')}) already exists.`,
          );
        }
      }
    }
  }

  function checkForeignKeys(def: TableDef, row: Row): void {
    for (const fk of def.fks) {
      const k = keyOf(row, fk.cols);
      if (k === null) continue; // MATCH SIMPLE: a null column skips the check
      const ref = tableRows(fk.refTable);
      let found = false;
      for (const other of ref.values()) {
        if (keyOf(other, fk.refCols) === k) {
          found = true;
          break;
        }
      }
      if (!found) {
        pgFail(
          '23503',
          `insert or update on table "${def.name}" violates foreign key constraint "${fk.name}"`,
          409,
          `Key (${fk.cols.join(', ')}) is not present in table "${fk.refTable}".`,
        );
      }
    }
  }

  function cascadeDelete(parent: TableDef, deleted: readonly Row[]): void {
    for (const child of TABLES) {
      for (const fk of child.fks) {
        if (fk.refTable !== parent.name) continue;
        const keys = new Set(
          deleted.map((d) => keyOf(d, fk.refCols)).filter((k): k is string => k !== null),
        );
        if (keys.size === 0) continue;
        const rows = tableRows(child.name);
        const hit: [string, Row][] = [];
        for (const [pk, r] of rows) {
          const k = keyOf(r, fk.cols);
          if (k !== null && keys.has(k)) hit.push([pk, r]);
        }
        if (hit.length === 0) continue;
        if (fk.onDelete === 'cascade') {
          for (const [pk] of hit) rows.delete(pk);
          cascadeDelete(
            child,
            hit.map(([, r]) => r),
          );
        } else {
          for (const [pk, r] of hit) {
            const next: Record<string, unknown> = { ...r };
            for (const c of fk.onDelete) next[c] = null;
            rows.set(pk, next);
          }
        }
      }
    }
  }

  function deny(def: TableDef, uid: string | null): never {
    return pgFail('42501', `permission denied for table ${def.name}`, uid === null ? 401 : 403);
  }

  function beforeInsert(def: TableDef, row: Record<string, unknown>): void {
    if (def.name === 'entities' || def.name === 'relationships') {
      const world = [...tableRows('worlds').values()].find(
        (w) => w.id === row.world_id && w.user_id === row.user_id,
      );
      if (!world) pgFail('23503', 'world not found', 409);
      if (world.import_status !== 'uploading')
        pgFail('23514', 'world import is already complete', 400);
    }
  }

  function beforeUpdate(def: TableDef, old: Row, next: Record<string, unknown>, now: bigint): void {
    const blockUser = (): void => {
      if (next.user_id !== old.user_id) pgFail('42501', 'user_id cannot be changed', 403);
    };
    switch (def.name) {
      case 'worlds': {
        blockUser();
        // worlds_bump_revision has WHEN (old.import_status = 'complete'): the update that completes
        // an upload (and any update while uploading) leaves revision and updated_at alone.
        if (old.import_status === 'complete') {
          next.revision = (old.revision as number) + 1;
          next.updated_at = now;
          for (const c of ['import_status', 'entity_count', 'relationship_count', 'dataset_hash']) {
            if (!sameJsonValue(next[c], old[c])) {
              pgFail('23514', 'import columns cannot change after the import is complete', 400);
            }
          }
        } else if (next.import_status === 'complete') {
          const count = (t: string): number =>
            [...tableRows(t).values()].filter((r) => r.world_id === old.id).length;
          if (
            count('entities') !== next.entity_count ||
            count('relationships') !== next.relationship_count
          ) {
            pgFail('23514', 'stored rows do not match the declared counts', 400);
          }
          if (next.dataset_hash === null)
            pgFail('23514', 'dataset_hash is required to complete an import', 400);
        }
        return;
      }
      case 'scenarios':
        blockUser();
        next.revision = (old.revision as number) + 1;
        next.updated_at = now;
        return;
      case 'world_layouts':
        blockUser();
        next.previous_positions = old.positions;
        next.previous_revision = old.revision;
        next.revision = (old.revision as number) + 1;
        next.updated_at = now;
        return;
      case 'anchor_transactions': {
        blockUser();
        if (old.receipt !== 'pending')
          pgFail('23514', 'a finished transaction cannot be updated', 400);
        if (next.receipt === 'pending') pgFail('23514', 'receipt must move to a final value', 400);
        for (const c of def.cols) {
          if (['receipt', 'block_number', 'confirmed_at'].includes(c.name)) continue;
          if (!sameJsonValue(wire(c, next[c.name], undefined), wire(c, old[c.name], undefined))) {
            pgFail('23514', 'only the receipt columns can change', 400);
          }
        }
        return;
      }
      case 'source_files':
      case 'world_backups': {
        blockUser();
        // file_state_guard (migration 0005): only upload_state changes, and only reserved -> uploaded.
        for (const c of def.cols) {
          if (c.name === 'upload_state' || c.name === 'world_id') continue;
          if (!sameJsonValue(wire(c, next[c.name], undefined), wire(c, old[c.name], undefined))) {
            pgFail('23514', 'only upload_state can change', 400);
          }
        }
        if (next.world_id !== old.world_id && next.world_id !== null) {
          pgFail('23514', 'world_id can only be cleared', 400);
        }
        if (
          next.upload_state !== old.upload_state &&
          !(old.upload_state === 'reserved' && next.upload_state === 'uploaded')
        ) {
          pgFail('23514', 'upload_state can only move from reserved to uploaded', 400);
        }
        return;
      }
      default:
    }
  }

  // ---- request execution -------------------------------------------------------------------

  type Filter = (r: Row) => boolean;
  interface Plan {
    readonly def: TableDef;
    readonly op: Operation;
    readonly body?: readonly Record<string, unknown>[] | Record<string, unknown>;
    filters: Filter[];
    returning: boolean;
    columns: string | undefined;
    orders: { column: string; ascending: boolean }[];
    range?: { from: number; to: number };
    single: 'none' | 'single' | 'maybe';
    /** An error raised while building the chain (bad column, bad filter value), reported on await. */
    deferred?: PgError;
  }

  function execute(uid: string | null, plan: Plan): { data: unknown; status: number } {
    const { def, op } = plan;
    if (plan.deferred) throw plan.deferred;
    if (uid === null) deny(def, uid);
    if (op === 'select' && !def.grants.select) deny(def, uid);
    if (op === 'insert' && !def.grants.insert) deny(def, uid);
    if (op === 'delete' && !def.grants.delete) deny(def, uid);
    if (op === 'select' || plan.returning) project(def, {}, plan.columns); // reports a bad column before any row is read
    const rows = tableRows(def.name);
    const now = nowMicros();
    const touched: Row[] = [];

    if (op === 'insert') {
      const list = Array.isArray(plan.body)
        ? plan.body
        : plan.body === undefined
          ? []
          : [plan.body];
      for (const input of list) {
        if (!isObj(input)) pgFail('22P02', 'invalid request body', 400);
        for (const k of Object.keys(input)) {
          if (!def.cols.some((c) => c.name === k)) {
            pgFail(
              'PGRST204',
              `Could not find the '${k}' column of '${def.name}' in the schema cache`,
              400,
            );
          }
        }
        const row: Record<string, unknown> = {};
        for (const c of def.cols) {
          const given = Object.prototype.hasOwnProperty.call(input, c.name)
            ? input[c.name]
            : undefined;
          if (given !== undefined) row[c.name] = coerce(def, c, given);
          else if (c.default === UID) row[c.name] = uid;
          else if (c.default === NOW) row[c.name] = now;
          else if (c.default === GEN_UUID) row[c.name] = nextUuid();
          else if (c.default !== undefined) row[c.name] = coerce(def, c, c.default);
          else row[c.name] = null;
        }
        beforeInsert(def, row);
        if (row.user_id !== uid || (def.insertPolicy && !def.insertPolicy(row))) {
          pgFail(
            '42501',
            `new row violates row-level security policy for table "${def.name}"`,
            403,
          );
        }
        checkRow(def, row, 'insert');
        checkUnique(def, rows, row);
        checkForeignKeys(def, row);
        rows.set(keyOf(row, def.pk) ?? '', row);
        touched.push(row);
      }
    } else {
      const visible = [...rows.entries()].filter(
        ([, r]) =>
          (def.visible ? def.visible(r) : r.user_id === uid) && plan.filters.every((f) => f(r)),
      );
      if (op === 'update') {
        const patch = plan.body;
        if (!isObj(patch)) pgFail('22P02', 'invalid request body', 400);
        for (const k of Object.keys(patch)) {
          if (!def.cols.some((c) => c.name === k)) {
            pgFail(
              'PGRST204',
              `Could not find the '${k}' column of '${def.name}' in the schema cache`,
              400,
            );
          }
          if (!def.grants.update.includes(k)) deny(def, uid);
        }
        for (const [pk, old] of visible) {
          const next: Record<string, unknown> = { ...old };
          for (const k of Object.keys(patch)) next[k] = coerce(def, colOf(def, k), patch[k]);
          beforeUpdate(def, old, next, now);
          checkRow(def, next, 'update');
          checkUnique(def, rows, next, pk);
          checkForeignKeys(def, next);
          rows.set(pk, next);
          touched.push(next);
        }
      } else if (op === 'delete') {
        for (const [pk, r] of visible) {
          rows.delete(pk);
          touched.push(r);
        }
        cascadeDelete(def, touched);
      } else {
        touched.push(...visible.map(([, r]) => r));
      }
    }

    let result: Row[] = touched;
    if (op === 'select' || plan.returning) {
      if (plan.orders.length > 0) {
        result = [...result].sort((a, b) => {
          for (const o of plan.orders) {
            const c = colOf(def, o.column);
            const x = a[c.name];
            const y = b[c.name];
            if (x === y) continue;
            let d: number;
            if (x === null) d = 1;
            else if (y === null) d = -1;
            else if (c.type === 'bigint' || c.type === 'timestamptz')
              d = (x as bigint) < (y as bigint) ? -1 : 1;
            else {
              const sx =
                typeof x === 'object' ? JSON.stringify(x) : (x as string | number | boolean);
              const sy =
                typeof y === 'object' ? JSON.stringify(y) : (y as string | number | boolean);
              d = sx < sy ? -1 : 1;
            }
            return o.ascending ? d : -d;
          }
          return 0;
        });
      } else if (unordered === 'reverse') {
        result = [...result].reverse();
      }
      const from = plan.range?.from ?? 0;
      const limit = plan.range ? plan.range.to - plan.range.from + 1 : Number.POSITIVE_INFINITY;
      result = result.slice(from, from + Math.min(limit, maxRows));
    }

    const status = op === 'insert' ? 201 : op === 'select' || plan.returning ? 200 : 204;
    if (op !== 'select' && !plan.returning) return { data: null, status };
    const projected = result.map((r) => project(def, r, plan.columns));
    if (plan.single === 'none') return { data: projected, status };
    if (projected.length === 1) return { data: projected[0] ?? null, status };
    if (plan.single === 'maybe' && projected.length === 0) return { data: null, status: 200 };
    return pgFail(
      'PGRST116',
      'JSON object requested, multiple (or no) rows returned',
      406,
      `The result contains ${String(projected.length)} rows`,
    );
  }

  function run(uid: string | null, plan: Plan): CloudResponse | typeof HANG {
    const rowsSent = Array.isArray(plan.body) ? plan.body.length : plan.op === 'insert' ? 1 : 0;
    const injected = failures.find(
      (f) =>
        f.left > 0 &&
        (f.spec.table === undefined || f.spec.table === plan.def.name) &&
        (f.spec.operation === undefined || f.spec.operation === plan.op),
    );
    if (
      plan.body !== undefined &&
      (plan.op === 'insert' || plan.op === 'update') &&
      JSON.stringify(plan.body).length > maxRequestBytes
    ) {
      calls.push({
        user: uid,
        table: plan.def.name,
        operation: plan.op,
        rows: rowsSent,
        failed: true,
      });
      return {
        data: null,
        error: { code: '', message: 'Request Entity Too Large', details: '', hint: '' },
        status: 413,
      };
    }
    if (injected && injected.skip > 0) {
      injected.skip -= 1; // this request is let through
    } else if (injected) {
      injected.left -= 1;
      if (injected.spec.commit === true && !plan.deferred) {
        // The write happens; only the answer is lost.
        const before = store;
        if (plan.op !== 'select') store = snapshot();
        try {
          execute(uid, plan);
        } catch (e) {
          store = before;
          if (!(e instanceof PgError)) throw e;
        }
      }
      calls.push({
        user: uid,
        table: plan.def.name,
        operation: plan.op,
        rows: rowsSent,
        failed: true,
      });
      if (injected.spec.hang === true) return HANG;
      return { data: null, error: injected.spec.error, status: injected.spec.status };
    }
    const before = store;
    if (plan.op !== 'select') store = snapshot(); // reads change nothing, so they need no undo copy
    try {
      const out = execute(uid, plan);
      calls.push({
        user: uid,
        table: plan.def.name,
        operation: plan.op,
        rows: rowsSent,
        failed: false,
      });
      return { data: out.data, error: null, status: out.status };
    } catch (e) {
      store = before;
      calls.push({
        user: uid,
        table: plan.def.name,
        operation: plan.op,
        rows: rowsSent,
        failed: true,
      });
      if (e instanceof PgError) {
        const f = e.failure;
        return {
          data: null,
          error: { code: f.code, message: f.message, details: f.details ?? '', hint: '' },
          status: f.status,
        };
      }
      throw e;
    }
  }

  function builder(
    uid: string | null,
    def: TableDef,
    op: Operation,
    body?: Plan['body'],
    columns?: string,
  ): CloudQuery {
    const plan: Plan = {
      def,
      op,
      ...(body === undefined ? {} : { body: JSON.parse(JSON.stringify(body)) as Plan['body'] }),
      filters: [],
      returning: op === 'select',
      columns,
      orders: [],
      single: 'none',
    };
    const lazy = (): { then: PromiseLike<CloudResponse>['then'] } => {
      let cached: Promise<CloudResponse> | undefined;
      return {
        then: (onfulfilled, onrejected) => {
          cached ??= Promise.resolve().then(() => {
            const response = run(uid, plan);
            return response === HANG ? new Promise<CloudResponse>(() => undefined) : response;
          });
          return cached.then(onfulfilled, onrejected);
        },
      };
    };
    const guard = (f: () => void): void => {
      try {
        f();
      } catch (e) {
        if (!(e instanceof PgError)) throw e;
        plan.deferred ??= e;
      }
    };
    const q: CloudQuery = {
      select: (cols) => {
        plan.returning = true;
        plan.columns = cols ?? plan.columns;
        return q;
      },
      eq: (c, v) => {
        guard(() => {
          const want = coerce(def, colOf(def, c), v);
          plan.filters.push((r) => sameJsonValue(wireless(r[c]), wireless(want)));
        });
        return q;
      },
      in: (c, vs) => {
        guard(() => {
          const cd = colOf(def, c);
          const wants = vs.map((v) => JSON.stringify(wireless(coerce(def, cd, v))));
          plan.filters.push((r) => wants.includes(JSON.stringify(wireless(r[c]))));
        });
        return q;
      },
      is: (c, v) => {
        guard(() => {
          colOf(def, c);
          plan.filters.push((r) => (r[c] ?? null) === v);
        });
        return q;
      },
      order: (c, o) => {
        guard(() => {
          colOf(def, c);
          plan.orders.push({ column: c, ascending: o?.ascending ?? true });
        });
        return q;
      },
      range: (from, to) => {
        plan.range = { from, to };
        return q;
      },
      single: () => {
        plan.single = 'single';
        return lazy();
      },
      maybeSingle: () => {
        plan.single = 'maybe';
        return lazy();
      },
      then: lazy().then,
    };
    return q;
  }

  function missingTable(name: string): CloudQuery {
    const response: CloudResponse = {
      data: null,
      error: {
        code: 'PGRST205',
        message: `Could not find the table 'public.${name}' in the schema cache`,
        details: '',
        hint: '',
      },
      status: 404,
    };
    const done: PromiseLike<CloudResponse> = Promise.resolve(response);
    const q: CloudQuery = {
      select: () => q,
      eq: () => q,
      in: () => q,
      is: () => q,
      order: () => q,
      range: () => q,
      single: () => done,
      maybeSingle: () => done,
      then: done.then.bind(done),
    };
    return q;
  }

  /** Comparable form of a stored or coerced value (bigint cannot be JSON-stringified). */
  function wireless(v: unknown): unknown {
    return typeof v === 'bigint' ? v.toString() : v;
  }

  return {
    client: (uid) => ({
      from: (name) => {
        const def = TABLE_BY_NAME.get(name);
        if (!def) {
          const missing = (): CloudQuery => missingTable(name);
          return { select: missing, insert: missing, update: missing, delete: missing };
        }
        return {
          select: (cols) => builder(uid, def, 'select', undefined, cols ?? '*'),
          insert: (values) => builder(uid, def, 'insert', values as Plan['body']),
          update: (values) => builder(uid, def, 'update', values as Plan['body']),
          delete: () => builder(uid, def, 'delete'),
        };
      },
    }),
    rows: (table) => [...tableRows(table).values()],
    failNext: (spec) => {
      failures.push({ spec, left: spec.times ?? 1, skip: spec.after ?? 0 });
    },
    tamper: (table, where, change) => {
      const rows = tableRows(table);
      let n = 0;
      for (const [pk, r] of [...rows]) {
        if (!where(r)) continue;
        rows.set(pk, { ...r, ...change(r) });
        n += 1;
      }
      return n;
    },
    remove: (table, where) => {
      const rows = tableRows(table);
      let n = 0;
      for (const [pk, r] of [...rows]) {
        if (!where(r)) continue;
        rows.delete(pk);
        n += 1;
      }
      return n;
    },
    seed: (table, values) => {
      const def = TABLE_BY_NAME.get(table);
      if (!def) return pgFail('42P01', `relation "public.${table}" does not exist`, 404);
      const row: Record<string, unknown> = {};
      for (const c of def.cols) {
        const given = Object.prototype.hasOwnProperty.call(values, c.name)
          ? values[c.name]
          : undefined;
        if (given !== undefined) row[c.name] = coerce(def, c, given);
        else if (c.default === NOW) row[c.name] = nowMicros();
        else if (c.default === GEN_UUID) row[c.name] = nextUuid();
        else if (c.default === UID) row[c.name] = null;
        else if (c.default !== undefined) row[c.name] = coerce(def, c, c.default);
        else row[c.name] = null;
      }
      checkRow(def, row, 'insert');
      tableRows(table).set(keyOf(row, def.pk) ?? '', row);
    },
    exportState: () =>
      JSON.stringify(
        {
          tables: Object.fromEntries([...store].map(([name, rows]) => [name, [...rows]])),
          lastMicros: lastMicros.toString(),
          uuidCounter,
        },
        (_k, v: unknown) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v),
      ),
    calls,
    clearCalls: () => {
      calls.length = 0;
    },
    maxRows,
  };
}
