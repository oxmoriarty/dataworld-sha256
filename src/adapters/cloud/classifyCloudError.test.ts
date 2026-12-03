import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CAPACITY_SIGNALS } from './capacitySignals';
import {
  classifyCloudError,
  type CloudErrorClass,
  type CloudErrorContext,
  type CloudErrorReason,
} from './classifyCloudError';

const pg = (code: string, message = 'm', status?: number) => ({
  input: { code, message, details: '', hint: '' },
  ctx: status === undefined ? {} : { status },
});

interface Row {
  readonly name: string;
  readonly input: unknown;
  readonly ctx?: CloudErrorContext;
  readonly class: CloudErrorClass;
  readonly reason: CloudErrorReason;
  readonly capacitySignal?: string;
  readonly capacityKind?: 'space' | 'service';
}

const networkTypeError = Object.assign(new TypeError('Failed to fetch'), {});
const abort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

/** Synthetic shapes of what supabase-js, postgrest-js, auth-js and storage-js produce. */
const TABLE: readonly Row[] = [
  // offline and unreachable
  {
    name: 'postgrest fetch failure, device offline',
    input: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' },
    ctx: { status: 0, online: false },
    class: 'offline',
    reason: 'no_network',
  },
  {
    name: 'postgrest fetch failure, online (paused or down)',
    input: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' },
    ctx: { status: 0, online: true },
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'postgrest fetch failure, online unknown',
    input: {
      message: 'TypeError: NetworkError when attempting to fetch resource.',
      details: '',
      hint: '',
      code: '',
    },
    ctx: { status: 0 },
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'a thrown fetch TypeError',
    input: networkTypeError,
    ctx: { online: false },
    class: 'offline',
    reason: 'no_network',
  },
  {
    name: 'Safari "Load failed"',
    input: new TypeError('Load failed'),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'AuthRetryableFetchError with no response',
    input: { name: 'AuthRetryableFetchError', message: 'x', status: 0 },
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'AuthRetryableFetchError 503',
    input: { name: 'AuthRetryableFetchError', message: 'x', status: 503 },
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'HTTP 502',
    ...pg('', 'Bad Gateway', 502),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'HTTP 503',
    ...pg('', 'Service Unavailable', 503),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'HTTP 504',
    ...pg('', 'Gateway Timeout', 504),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'Cloudflare 522',
    ...pg('', 'x', 522),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'PGRST000 cannot connect to the database',
    ...pg('PGRST000', 'x', 503),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'PGRST001 internal connection error',
    ...pg('PGRST001', 'x'),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'PGRST002 schema cache unavailable',
    ...pg('PGRST002', 'x', 503),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'SQLSTATE 57P03 cannot connect now',
    ...pg('57P03'),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'SQLSTATE 08006 connection failure',
    ...pg('08006'),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  // transient
  { name: 'AbortError', input: abort, class: 'transient', reason: 'timeout' },
  {
    name: 'postgrest abort answer',
    input: {
      message: 'AbortError: signal is aborted without reason',
      details: '',
      hint: 'Request was aborted (timeout or manual cancellation)',
      code: '',
    },
    ctx: { status: 0 },
    class: 'transient',
    reason: 'timeout',
  },
  {
    name: 'TimeoutError',
    input: { name: 'TimeoutError', message: 'x' },
    class: 'transient',
    reason: 'timeout',
  },
  {
    name: 'HTTP 429',
    ...pg('', 'Too Many Requests', 429),
    class: 'transient',
    reason: 'rate_limited',
  },
  { name: 'HTTP 408', ...pg('', 'x', 408), class: 'transient', reason: 'rate_limited' },
  {
    name: 'auth over_request_rate_limit',
    input: { name: 'AuthApiError', message: 'x', status: 429, code: 'over_request_rate_limit' },
    class: 'transient',
    reason: 'rate_limited',
  },
  {
    name: 'storage SlowDown',
    input: {
      name: 'StorageApiError',
      message: 'x',
      status: 503,
      statusCode: '503',
      code: 'SlowDown',
    },
    class: 'transient',
    reason: 'rate_limited',
  },
  { name: 'HTTP 500', ...pg('', 'x', 500), class: 'transient', reason: 'server_error' },
  { name: 'HTTP 501', ...pg('', 'x', 501), class: 'transient', reason: 'server_error' },
  {
    name: 'PGRST003 pool timeout',
    ...pg('PGRST003', 'x'),
    class: 'transient',
    reason: 'connection_pressure',
  },
  {
    name: 'SQLSTATE 53300 too many connections',
    ...pg('53300'),
    class: 'transient',
    reason: 'connection_pressure',
  },
  {
    name: 'SQLSTATE 40001 serialization failure',
    ...pg('40001'),
    class: 'transient',
    reason: 'connection_pressure',
  },
  {
    name: 'SQLSTATE 40P01 deadlock',
    ...pg('40P01'),
    class: 'transient',
    reason: 'connection_pressure',
  },
  {
    name: 'SQLSTATE 57014 statement timeout',
    ...pg('57014'),
    class: 'transient',
    reason: 'timeout',
  },
  {
    name: 'storage ResourceLocked 423',
    input: {
      name: 'StorageApiError',
      message: 'x',
      status: 423,
      statusCode: '423',
      code: 'ResourceLocked',
    },
    class: 'transient',
    reason: 'connection_pressure',
  },
  // auth
  { name: 'HTTP 401', ...pg('', 'x', 401), class: 'auth', reason: 'unauthorized' },
  {
    name: 'anon denied: 42501 with 401',
    ...pg('42501', 'permission denied for table worlds', 401),
    class: 'auth',
    reason: 'unauthorized',
  },
  {
    name: 'PGRST301 JWT invalid',
    ...pg('PGRST301', 'JWSError', 401),
    class: 'auth',
    reason: 'unauthorized',
  },
  {
    name: 'PGRST303 JWT expired',
    ...pg('PGRST303', 'JWT expired'),
    class: 'auth',
    reason: 'session_expired',
  },
  {
    name: 'message "JWT expired" with no code',
    ...pg('', 'JWT expired', 400),
    class: 'auth',
    reason: 'session_expired',
  },
  {
    name: 'auth session_expired',
    input: { name: 'AuthApiError', message: 'x', status: 403, code: 'session_expired' },
    class: 'auth',
    reason: 'session_expired',
  },
  {
    name: 'auth refresh_token_not_found',
    input: { name: 'AuthApiError', message: 'x', status: 400, code: 'refresh_token_not_found' },
    class: 'auth',
    reason: 'session_expired',
  },
  {
    name: 'AuthSessionMissingError',
    input: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 },
    class: 'auth',
    reason: 'session_expired',
  },
  {
    name: 'storage InvalidJWT',
    input: {
      name: 'StorageApiError',
      message: 'x',
      status: 400,
      statusCode: '400',
      code: 'InvalidJWT',
    },
    class: 'auth',
    reason: 'session_expired',
  },
  // too large
  {
    name: 'HTTP 413',
    ...pg('', 'Payload Too Large', 413),
    class: 'too_large',
    reason: 'request_too_large',
  },
  {
    name: 'request entity too large message',
    ...pg('', 'Request Entity Too Large', 400),
    class: 'too_large',
    reason: 'request_too_large',
  },
  {
    name: 'storage EntityTooLarge',
    input: {
      name: 'StorageApiError',
      message: 'The object exceeded the maximum allowed size',
      status: 413,
      statusCode: '413',
      code: 'EntityTooLarge',
    },
    class: 'too_large',
    reason: 'file_too_large',
  },
  // capacity: one row per signal of the table (below), plus shape variants
  {
    name: 'capacity: read-only SQLSTATE 25006',
    ...pg('25006', 'cannot execute INSERT in a read-only transaction', 400),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'db_read_only_sqlstate',
    capacityKind: 'space',
  },
  {
    name: 'capacity: read-only message without code',
    ...pg('', 'cannot execute UPDATE in a read-only transaction', 400),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'db_read_only_message',
  },
  {
    name: 'capacity: disk full SQLSTATE 53100',
    ...pg('53100', 'x', 500),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'db_disk_full_sqlstate',
  },
  {
    name: 'capacity: no space left message',
    ...pg('XX000', 'could not write block: No space left on device', 500),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'db_no_space_message',
  },
  {
    name: 'capacity: unnamed 402 restriction from PostgREST',
    ...pg('', 'x', 402),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'restriction_http_402',
    capacityKind: 'service',
  },
  {
    name: 'capacity: Storage 402',
    input: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'storage_http_402',
    capacityKind: 'space',
  },
  {
    name: 'capacity: 402 that names the storage quota in its text',
    ...pg(
      '',
      'Service for this project is restricted due to the following violations: exceed_storage_size_quota. Please reach out to support.',
      402,
    ),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'quota_storage_size',
    capacityKind: 'space',
  },
  {
    name: 'capacity: Storage quota code in the code field',
    input: {
      name: 'StorageApiError',
      message: 'x',
      status: 400,
      statusCode: '400',
      code: 'exceed_storage_size_quota',
    },
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'quota_storage_size',
    capacityKind: 'space',
  },
  {
    name: 'capacity: 402 that names the database size quota',
    ...pg('', 'restricted: exceed_db_size_quota', 402),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'quota_db_size',
    capacityKind: 'space',
  },
  {
    name: 'capacity: 402 for egress (bandwidth, not space)',
    ...pg('', 'restricted: exceed_egress_quota', 402),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'quota_egress',
    capacityKind: 'service',
  },
  {
    name: 'capacity: 402 for an overdue payment',
    ...pg('', 'restricted: overdue_payment', 402),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'quota_other',
    capacityKind: 'service',
  },
  {
    name: 'capacity: 402 for another exceeded quota',
    ...pg('', 'restricted: exceed_realtime_peak_connections_quota', 402),
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'quota_other',
    capacityKind: 'service',
  },
  {
    name: 'capacity: an Auth call answered 402',
    input: { name: 'AuthApiError', message: 'restricted', status: 402 },
    class: 'capacity',
    reason: 'capacity_signal',
    capacitySignal: 'restriction_http_402',
    capacityKind: 'service',
  },
  // platform codes 540 and 544 (documented)
  {
    name: 'HTTP 540 project paused',
    ...pg('', 'x', 540),
    class: 'cloud_unavailable',
    reason: 'unreachable',
  },
  {
    name: 'HTTP 544 API gateway timeout',
    ...pg('', 'x', 544),
    class: 'transient',
    reason: 'timeout',
  },
  // permanent
  {
    name: 'RLS denial 42501 with 403',
    ...pg('42501', 'new row violates row-level security policy', 403),
    class: 'permanent',
    reason: 'permission_denied',
  },
  { name: 'HTTP 403', ...pg('', 'x', 403), class: 'permanent', reason: 'permission_denied' },
  {
    name: 'unique violation 23505',
    ...pg('23505', 'duplicate key value violates unique constraint "x"', 409),
    class: 'permanent',
    reason: 'unique_violation',
  },
  {
    name: 'foreign key violation 23503',
    ...pg('23503', 'x', 409),
    class: 'permanent',
    reason: 'foreign_key_violation',
  },
  {
    name: 'check violation 23514',
    ...pg('23514', 'x', 400),
    class: 'permanent',
    reason: 'check_violation',
  },
  {
    name: 'not null violation 23502',
    ...pg('23502', 'x', 400),
    class: 'permanent',
    reason: 'not_null_violation',
  },
  {
    name: 'other constraint 23P01',
    ...pg('23P01', 'x', 409),
    class: 'permanent',
    reason: 'constraint_violation',
  },
  {
    name: 'invalid text 22P02',
    ...pg('22P02', 'x', 400),
    class: 'permanent',
    reason: 'invalid_data',
  },
  {
    name: 'NUL character 22P05',
    ...pg('22P05', 'x', 400),
    class: 'permanent',
    reason: 'invalid_data',
  },
  {
    name: 'out of range 22003',
    ...pg('22003', 'x', 400),
    class: 'permanent',
    reason: 'invalid_data',
  },
  {
    name: 'PGRST116 single row',
    ...pg('PGRST116', 'x', 406),
    class: 'permanent',
    reason: 'single_row_expected',
  },
  {
    name: 'PGRST205 table not in schema cache',
    ...pg('PGRST205', 'x', 404),
    class: 'permanent',
    reason: 'schema_missing',
  },
  {
    name: '42P01 undefined table',
    ...pg('42P01', 'x', 404),
    class: 'permanent',
    reason: 'schema_missing',
  },
  {
    name: 'PGRST204 missing column',
    ...pg('PGRST204', 'x', 400),
    class: 'permanent',
    reason: 'schema_missing',
  },
  {
    name: 'PGRST100 parse error',
    ...pg('PGRST100', 'x', 400),
    class: 'permanent',
    reason: 'bad_request',
  },
  {
    name: '42703 undefined column',
    ...pg('42703', 'x', 400),
    class: 'permanent',
    reason: 'bad_request',
  },
  { name: 'HTTP 400', ...pg('', 'x', 400), class: 'permanent', reason: 'bad_request' },
  { name: 'HTTP 404', ...pg('', 'x', 404), class: 'permanent', reason: 'not_found' },
  { name: 'HTTP 409', ...pg('', 'x', 409), class: 'permanent', reason: 'conflict' },
  { name: 'HTTP 416', ...pg('', 'x', 416), class: 'permanent', reason: 'client_error' },
  {
    name: 'auth invalid_credentials 400',
    input: { name: 'AuthApiError', message: 'x', status: 400, code: 'invalid_credentials' },
    class: 'permanent',
    reason: 'bad_request',
  },
  // unknown
  {
    name: 'an error with nothing recognizable',
    input: { message: 'weird' },
    class: 'unknown',
    reason: 'unrecognized',
  },
  { name: 'a plain Error', input: new Error('boom'), class: 'unknown', reason: 'unrecognized' },
  {
    name: 'an unrecognized code with a 3xx status',
    ...pg('ZZ999', 'x', 302),
    class: 'unknown',
    reason: 'unrecognized',
  },
];

describe('classifyCloudError table', () => {
  it.each(TABLE.map((r) => [r.name, r] as const))('%s', (_name, row) => {
    const c = classifyCloudError(row.input, row.ctx);
    expect({ class: c.class, reason: c.reason }).toEqual({ class: row.class, reason: row.reason });
    if (row.capacitySignal !== undefined) expect(c.capacitySignal).toBe(row.capacitySignal);
    if (row.capacityKind !== undefined) expect(c.capacityKind).toBe(row.capacityKind);
    if (c.class !== 'capacity') {
      expect(c.capacitySignal).toBeUndefined();
      expect(c.capacityKind).toBeUndefined();
    }
  });

  it('covers every class of design 5.5 and every row of the capacity table', () => {
    const classes = new Set(TABLE.map((r) => r.class));
    for (const c of [
      'offline',
      'cloud_unavailable',
      'transient',
      'auth',
      'capacity',
      'too_large',
      'permanent',
      'unknown',
    ] as const) {
      expect(classes.has(c)).toBe(true);
    }
    const signals = new Set(TABLE.map((r) => r.capacitySignal).filter(Boolean));
    for (const s of CAPACITY_SIGNALS) expect(signals.has(s.id)).toBe(true);
  });

  it('reports only a numeric status and a short machine code', () => {
    const c = classifyCloudError(
      { code: 'PGRST303', message: 'JWT expired for user a@b.c', details: 'token abc', hint: '' },
      { status: 401 },
    );
    expect(c).toEqual({ class: 'auth', reason: 'unauthorized', status: 401, code: 'PGRST303' });
    // A code that is free text is dropped rather than copied.
    const odd = classifyCloudError(
      { code: 'secret value with spaces', message: 'x' },
      { status: 400 },
    );
    expect(odd.code).toBeUndefined();
    expect(classifyCloudError({ status: 99_999, message: 'x' }).status).toBeUndefined();
  });

  it('prefers a status in the error over the one in the context, and reads Storage `statusCode` strings', () => {
    expect(classifyCloudError({ status: 401, message: 'x' }, { status: 500 }).class).toBe('auth');
    expect(
      classifyCloudError({ name: 'StorageApiError', statusCode: '413', message: 'x' }).class,
    ).toBe('too_large');
  });
});

describe('the capacity table', () => {
  it('records for every row that no real response was recorded, and gives a source', () => {
    expect(CAPACITY_SIGNALS.length).toBeGreaterThanOrEqual(10);
    for (const s of CAPACITY_SIGNALS) {
      expect(s.shape).toBe('not_recorded');
      expect(['documented', 'secondary', 'assumed']).toContain(s.basis);
      expect(['space', 'service']).toContain(s.kind);
      if (s.basis === 'assumed') expect(s.source).toBe('assumed');
      else expect(s.source).toMatch(/^https:\/\//);
      expect(
        s.status !== undefined || s.codes !== undefined || s.messagePattern !== undefined,
      ).toBe(true);
      expect(s.note.length).toBeGreaterThan(10);
    }
    expect(new Set(CAPACITY_SIGNALS.map((s) => s.id)).size).toBe(CAPACITY_SIGNALS.length);
  });

  it('keeps the unofficial and guessed rows labelled as such', () => {
    const byId = new Map(CAPACITY_SIGNALS.map((s) => [s.id, s]));
    expect(byId.get('storage_http_402')?.basis).toBe('secondary');
    expect(byId.get('db_no_space_message')?.basis).toBe('assumed');
    expect(byId.get('db_read_only_sqlstate')?.basis).toBe('documented');
    expect(byId.get('db_disk_full_sqlstate')?.basis).toBe('documented');
    expect(byId.get('quota_storage_size')?.basis).toBe('documented');
    expect(byId.get('restriction_http_402')?.basis).toBe('documented');
  });

  it('does not treat a Storage-only signal as a database one, or the reverse', () => {
    const plain402 = classifyCloudError({ message: 'x' }, { status: 402 });
    expect(plain402.capacitySignal).toBe('restriction_http_402');
    const storage402 = classifyCloudError({
      name: 'StorageApiError',
      status: 402,
      statusCode: '402',
      message: 'x',
    });
    expect(storage402.capacitySignal).toBe('storage_http_402');
    // The database SQLSTATE is not a Storage signal.
    const storage25006 = classifyCloudError({
      name: 'StorageApiError',
      status: 500,
      statusCode: '500',
      code: '25006',
      message: 'x',
    });
    expect(storage25006.class).not.toBe('capacity');
  });

  it('does not read a user value echoed in a constraint message as a platform limit', () => {
    // PostgreSQL echoes the offending key into the details of a unique violation.
    const echoed = classifyCloudError(
      {
        code: '23505',
        message: 'duplicate key value violates unique constraint "entities_pkey"',
        details: 'Key (world_id, key)=(w, exceed_db_size_quota) already exists.',
        hint: '',
      },
      { status: 409 },
    );
    expect(echoed.class).toBe('permanent');
    const readOnlyText = classifyCloudError(
      {
        code: '23514',
        message: 'x',
        details: 'Failing row contains (cannot execute INSERT in a read-only transaction).',
        hint: '',
      },
      { status: 400 },
    );
    expect(readOnlyText.class).toBe('permanent');
    // A quota name in a message counts only on a 402.
    expect(classifyCloudError({ message: 'exceed_db_size_quota' }, { status: 400 }).class).toBe(
      'permanent',
    );
    expect(classifyCloudError({ message: 'exceed_db_size_quota' }, { status: 402 }).class).toBe(
      'capacity',
    );
  });

  it('keeps a capacity answer apart from a paused project and from a timeout', () => {
    expect(classifyCloudError(pg('', 'x', 540).input, { status: 540 }).class).toBe(
      'cloud_unavailable',
    );
    expect(classifyCloudError(pg('', 'x', 544).input, { status: 544 }).class).toBe('transient');
    // A full disk that stops Postgres is indistinguishable from an unreachable project.
    expect(classifyCloudError(pg('PGRST000', 'x', 503).input, { status: 503 }).class).toBe(
      'cloud_unavailable',
    );
  });

  it('is distinct from permanent and transient (R-14.7 AC2)', () => {
    for (const row of TABLE.filter((r) => r.class === 'capacity')) {
      expect(classifyCloudError(row.input, row.ctx).class).toBe('capacity');
    }
    expect(classifyCloudError(pg('23514', 'x', 400).input).class).toBe('permanent');
    expect(classifyCloudError(pg('', 'x', 500).input, { status: 500 }).class).toBe('transient');
  });
});

describe('classifyCloudError never throws and never echoes', () => {
  const odd: unknown[] = [
    undefined,
    null,
    '',
    'a string',
    0,
    42,
    NaN,
    true,
    Symbol('s'),
    10n,
    () => 1,
    [],
    [1, 2],
    {},
    { code: 5 },
    { code: null, message: null, status: 'x' },
    { message: { toString: () => 'x' } },
    new Date(0),
    Object.create(null),
    Object.assign(Object.create(null) as object, { code: '42501' }),
    new Proxy(
      {},
      {
        get: () => {
          throw new Error('trap');
        },
      },
    ),
    new Proxy({}, { get: () => 'x'.repeat(100000) }),
    {
      get code(): string {
        throw new Error('getter');
      },
    },
    { name: 'StorageApiError' },
    { status: -1 },
    { status: 1.5 },
    { status: '4o4' },
  ];

  it('returns unknown or a class for odd input, without throwing', () => {
    for (const input of odd) {
      expect(() => classifyCloudError(input)).not.toThrow();
      const c = classifyCloudError(input);
      expect(typeof c.class).toBe('string');
      expect(Object.isFrozen(c)).toBe(true);
    }
    expect(classifyCloudError(undefined)).toEqual({ class: 'unknown', reason: 'unrecognized' });
    expect(classifyCloudError(null)).toEqual({ class: 'unknown', reason: 'unrecognized' });
    expect(classifyCloudError({})).toEqual({ class: 'unknown', reason: 'unrecognized' });
    expect(classifyCloudError('plain text')).toEqual({ class: 'unknown', reason: 'unrecognized' });
    expect(classifyCloudError(42)).toEqual({ class: 'unknown', reason: 'unrecognized' });
  });

  it('survives a bad context', () => {
    for (const ctx of [null, 5, 'x', { status: 'x' }, { online: 'no' }] as unknown[]) {
      expect(() => classifyCloudError({ message: 'x' }, ctx as CloudErrorContext)).not.toThrow();
    }
  });

  it('never throws for arbitrary values (property)', () => {
    fc.assert(
      fc.property(fc.anything(), fc.option(fc.anything(), { nil: undefined }), (input, ctx) => {
        const c = classifyCloudError(input, ctx as CloudErrorContext | undefined);
        expect(c.class.length).toBeGreaterThan(0);
      }),
      { numRuns: 500 },
    );
    fc.assert(
      fc.property(
        fc.record({
          code: fc.string(),
          message: fc.string(),
          details: fc.string(),
          hint: fc.string(),
          status: fc.integer({ min: -5, max: 700 }),
        }),
        (shape) => {
          const c = classifyCloudError(shape);
          // Whatever the input said, the result carries no free text. The one field it may keep is
          // an identifier-only `code` (SAFE_CODE), so a free-text field that happens to be part of
          // that code is not an echo (fast-check found code === details === "uments").
          const text = JSON.stringify(c);
          for (const field of [shape.message, shape.details, shape.hint]) {
            if (field.length >= 6 && !shape.code.includes(field)) expect(text).not.toContain(field);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it('keeps an identifier-only code even when a free-text field repeats it', () => {
    const c = classifyCloudError({
      code: 'uments',
      message: '',
      details: 'uments',
      hint: '',
      status: 0,
    });
    expect(c.code).toBe('uments');
    expect(classifyCloudError({ code: 'has space', details: 'has space' }).code).toBeUndefined();
  });

  it('does not copy a server message, a hint, a value or a URL into its result', () => {
    const secret = 'SECRET-user@example.com-https://x.supabase.co/rest/v1/worlds?id=eq.123';
    for (const row of TABLE) {
      const input =
        typeof row.input === 'object' && row.input !== null
          ? {
              ...row.input,
              message: `${secret} ${(row.input as { message?: string }).message ?? ''}`,
              details: secret,
              hint: secret,
            }
          : row.input;
      const c = classifyCloudError(input, row.ctx);
      expect(JSON.stringify(c)).not.toContain('SECRET');
      expect(JSON.stringify(c)).not.toContain('example.com');
      expect(JSON.stringify(c)).not.toContain('supabase');
    }
  });
});
