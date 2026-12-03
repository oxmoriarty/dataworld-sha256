/**
 * Classification of a failed cloud call (design 5.5, R-17.5 AC1, R-14.7 AC2, R-14.8 AC4).
 *
 * `classifyCloudError(err, context)` reads the SHAPE of a failure, never its text for display, and
 * returns a class plus safe metadata. It accepts what the Supabase SDK produces: a PostgREST error
 * (`{ code, message, details, hint }` plus the response status), an Auth error (`name`, `status`,
 * `code`), a Storage error (`name`, `status`, `statusCode`, `code`), a failed `fetch` (`TypeError`),
 * an `AbortError`, or anything else. It never throws, and it never copies a server message, detail,
 * hint, URL or value into its result, so the result is safe to show or log.
 *
 * Classes (design 5.5), with the handling the caller applies:
 * - `offline`: no network (the caller says `online: false`). Wait for the `online` event.
 * - `cloud_unavailable`: unreachable while the browser is online, or 502/503/504 and PostgREST
 *   connection codes. A paused project is expected to look like this (R-14.8). Back off like
 *   `transient`. Never treat it as an expired session.
 * - `transient`: timeout, 429, 408, other 5xx, lock and connection pressure. Back off with jitter.
 * - `auth`: 401, an expired or invalid JWT, a missing or revoked session. Pause and ask to sign in.
 * - `capacity`: a platform limit or restriction (`capacitySignals.ts`, checked against documentation in
 *   P16.13, shapes not yet recorded: docs/capacity-signals.md). Hold; no tight retry.
 * - `too_large`: 413 or an "entity too large" answer. Halve the chunk; else report a specific error.
 * - `permanent`: RLS denial, constraint violation, invalid payload, not found, bad request.
 * - `unknown`: anything else. The caller retries a few times, then shows a failed state.
 *
 * Decision recorded for the owner (design 5.5 lists 5xx under `transient` and also says a server
 * error yields `cloud_unavailable`): 502, 503 and 504 and unreachable-while-online are
 * `cloud_unavailable`; every other 5xx and 429 are `transient`.
 */
import { CAPACITY_SIGNALS, type CapacityKind, type CapacitySignal } from './capacitySignals';

export type CloudErrorClass =
  | 'offline'
  | 'cloud_unavailable'
  | 'transient'
  | 'auth'
  | 'capacity'
  | 'too_large'
  | 'permanent'
  | 'unknown';

export type CloudErrorReason =
  | 'unrecognized'
  | 'no_network'
  | 'unreachable'
  | 'timeout'
  | 'rate_limited'
  | 'server_error'
  | 'connection_pressure'
  | 'unauthorized'
  | 'session_expired'
  | 'capacity_signal'
  | 'request_too_large'
  | 'file_too_large'
  | 'permission_denied'
  | 'unique_violation'
  | 'foreign_key_violation'
  | 'check_violation'
  | 'not_null_violation'
  | 'constraint_violation'
  | 'invalid_data'
  | 'bad_request'
  | 'not_found'
  | 'single_row_expected'
  | 'conflict'
  | 'schema_missing'
  | 'client_error';

export interface CloudErrorContext {
  /** The HTTP status of the response, when the SDK returned it beside the error. */
  readonly status?: number;
  /** `navigator.onLine`. Only `false` is taken as proof that the device is offline. */
  readonly online?: boolean;
}

export interface CloudErrorClassification {
  readonly class: CloudErrorClass;
  readonly reason: CloudErrorReason;
  /** HTTP status, only when it is an integer from 100 to 599. */
  readonly status?: number;
  /** A short machine code (letters, digits, underscore). Never free text. */
  readonly code?: string;
  /** The id of the matching row of the capacity table, when the class is `capacity`. */
  readonly capacitySignal?: string;
  /** `space`: out of room, so freeing data may help. `service`: a restriction only the administrator lifts. */
  readonly capacityKind?: CapacityKind;
}

interface Shape {
  readonly name: string;
  readonly message: string;
  readonly code: string;
  readonly status: number | undefined;
  readonly isStorage: boolean;
}

const SAFE_CODE = /^[A-Za-z0-9_]{1,40}$/;
const MAX_TEXT = 2000;

const AUTH_CODES = new Set([
  'pgrst301',
  'pgrst302',
  'pgrst303',
  'session_not_found',
  'session_expired',
  'refresh_token_not_found',
  'refresh_token_already_used',
  'bad_jwt',
  'no_authorization',
  'invalidjwt',
]);
const AUTH_NAMES = new Set([
  'AuthSessionMissingError',
  'AuthInvalidJwtError',
  'AuthRefreshDiscardedError',
]);
const RATE_CODES = new Set([
  'over_request_rate_limit',
  'over_email_send_rate_limit',
  'over_sms_send_rate_limit',
  'slowdown',
]);
const UNREACHABLE_CODES = new Set(['pgrst000', 'pgrst001', 'pgrst002', '57p03']);
const TRANSIENT_CODES = new Map<string, CloudErrorReason>([
  ['pgrst003', 'connection_pressure'],
  ['53300', 'connection_pressure'],
  ['53200', 'server_error'],
  ['40001', 'connection_pressure'],
  ['40p01', 'connection_pressure'],
  ['57014', 'timeout'],
  ['55p03', 'connection_pressure'],
  ['resourcelocked', 'connection_pressure'],
  ['locktimeout', 'connection_pressure'],
  ['databasetimeout', 'connection_pressure'],
]);
const TOO_LARGE_PATTERN =
  /request entity too large|payload too large|request too large|entity too large|body is too large/i;
const NETWORK_PATTERN = /failed to fetch|network ?error|load failed|fetch failed|networkerror/i;

function read(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function asStatus(v: unknown): number | undefined {
  const n = typeof v === 'string' && /^\d{3}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 599 ? n : undefined;
}

function asText(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, MAX_TEXT) : '';
}

function shapeOf(input: unknown, ctx: CloudErrorContext): Shape {
  if (typeof input === 'string') {
    return {
      name: '',
      message: asText(input),
      code: '',
      status: asStatus(ctx.status),
      isStorage: false,
    };
  }
  if (typeof input !== 'object' || input === null) {
    return { name: '', message: '', code: '', status: asStatus(ctx.status), isStorage: false };
  }
  const name = asText(read(input, 'name'));
  const statusCode = read(input, 'statusCode');
  const status =
    asStatus(read(input, 'status')) ?? asStatus(statusCode) ?? asStatus(ctx.status) ?? undefined;
  return {
    name,
    message: [asText(read(input, 'message')), asText(read(input, 'details'))].join(' '),
    code: asText(read(input, 'code')),
    status,
    isStorage:
      name === 'StorageApiError' ||
      name === 'StorageError' ||
      name === 'StorageUnknownError' ||
      (typeof statusCode === 'string' && name !== 'AuthApiError'),
  };
}

/** PostgreSQL echoes row values into the messages of these classes, so a message there proves nothing. */
const ECHOING_CLASSES = ['22', '23', '42'];

function matchesSignal(sig: CapacitySignal, shape: Shape): boolean {
  if (sig.target === 'storage' && !shape.isStorage) return false;
  if (sig.target === 'database' && shape.isStorage) return false;
  const code = shape.code.toLowerCase();
  if (sig.status !== undefined && shape.status === sig.status) return true;
  if (sig.codes?.some((c) => c.toLowerCase() === code)) return true;
  if (!sig.messagePattern) return false;
  if (sig.messageNeedsStatus !== undefined && shape.status !== sig.messageNeedsStatus) return false;
  if (/^[0-9a-z]{5}$/.test(code) && ECHOING_CLASSES.some((c) => code.startsWith(c))) return false;
  return sig.messagePattern.test(shape.message);
}

function result(
  cls: CloudErrorClass,
  reason: CloudErrorReason,
  shape: Shape,
  capacity?: { readonly id: string; readonly kind: CapacityKind },
): CloudErrorClassification {
  const status = shape.status !== undefined && shape.status >= 100 ? shape.status : undefined;
  return Object.freeze({
    class: cls,
    reason,
    ...(status === undefined ? {} : { status }),
    ...(SAFE_CODE.test(shape.code) ? { code: shape.code } : {}),
    ...(capacity === undefined ? {} : { capacitySignal: capacity.id, capacityKind: capacity.kind }),
  });
}

function classifyShape(shape: Shape, ctx: CloudErrorContext): CloudErrorClassification {
  const code = shape.code.toLowerCase();
  const status = shape.status;

  // Capacity first: 25006, 53100 and 402 would otherwise read as a generic 4xx/5xx.
  const sig = CAPACITY_SIGNALS.find((s) => matchesSignal(s, shape));
  if (sig) return result('capacity', 'capacity_signal', shape, { id: sig.id, kind: sig.kind });

  if (shape.name === 'AbortError' || shape.name === 'TimeoutError' || code === 'abort_err') {
    return result('transient', 'timeout', shape);
  }
  if (/^abort(error)?:/i.test(shape.message) || /^timeouterror/i.test(shape.message)) {
    return result('transient', 'timeout', shape);
  }

  const noResponse =
    status === 0 ||
    shape.name === 'AuthRetryableFetchError' ||
    (shape.name === 'TypeError' && NETWORK_PATTERN.test(shape.message)) ||
    (status === undefined && code === '' && NETWORK_PATTERN.test(shape.message));
  if (noResponse && (status === undefined || status === 0)) {
    return result(
      ctx.online === false ? 'offline' : 'cloud_unavailable',
      ctx.online === false ? 'no_network' : 'unreachable',
      shape,
    );
  }

  if (
    status === 401 ||
    AUTH_CODES.has(code) ||
    AUTH_NAMES.has(shape.name) ||
    /jwt expired/i.test(shape.message)
  ) {
    return result('auth', status === 401 ? 'unauthorized' : 'session_expired', shape);
  }

  if (status === 413 || code === 'entitytoolarge' || TOO_LARGE_PATTERN.test(shape.message)) {
    return result('too_large', shape.isStorage ? 'file_too_large' : 'request_too_large', shape);
  }

  if (status === 429 || status === 408 || RATE_CODES.has(code)) {
    return result('transient', 'rate_limited', shape);
  }

  // Supabase platform codes (documented): 540 the project is paused, 544 the API gateway timed out.
  if (status === 540) return result('cloud_unavailable', 'unreachable', shape);
  if (status === 544) return result('transient', 'timeout', shape);

  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (status !== undefined && status >= 520 && status <= 526) ||
    UNREACHABLE_CODES.has(code) ||
    code.startsWith('08')
  ) {
    return result('cloud_unavailable', 'unreachable', shape);
  }

  const transient = TRANSIENT_CODES.get(code);
  if (transient) return result('transient', transient, shape);
  if (status !== undefined && status >= 500 && status <= 599) {
    return result('transient', 'server_error', shape);
  }

  if (code === '42501' || status === 403) return result('permanent', 'permission_denied', shape);
  if (code === '23505') return result('permanent', 'unique_violation', shape);
  if (code === '23503') return result('permanent', 'foreign_key_violation', shape);
  if (code === '23514') return result('permanent', 'check_violation', shape);
  if (code === '23502') return result('permanent', 'not_null_violation', shape);
  if (code.startsWith('23')) return result('permanent', 'constraint_violation', shape);
  if (code.startsWith('22')) return result('permanent', 'invalid_data', shape);
  if (code === 'pgrst116') return result('permanent', 'single_row_expected', shape);
  if (code === '42p01' || code === 'pgrst205' || code === 'pgrst202' || code === 'pgrst204') {
    return result('permanent', 'schema_missing', shape);
  }
  if (code.startsWith('pgrst1') || status === 400 || code.startsWith('42')) {
    return result('permanent', 'bad_request', shape);
  }
  if (status === 404) return result('permanent', 'not_found', shape);
  if (status === 409) return result('permanent', 'conflict', shape);
  if (status !== undefined && status >= 400 && status <= 499) {
    return result('permanent', 'client_error', shape);
  }
  return result('unknown', 'unrecognized', shape);
}

/** Never throws. Anything it cannot place is `unknown`. */
export function classifyCloudError(
  input: unknown,
  context: CloudErrorContext = {},
): CloudErrorClassification {
  try {
    return classifyShape(shapeOf(input, context), context);
  } catch {
    return Object.freeze({ class: 'unknown', reason: 'unrecognized' } as const);
  }
}
