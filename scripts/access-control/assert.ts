/** Small assertion helpers over supabase-js results. A failed expectation throws `CaseFailure`. */

export interface ResError {
  message: string;
  /** Postgres or PostgREST code (42501, 23514, PGRST301 ...). Empty for transport faults. */
  code?: string;
  /** HTTP status, when the client library reports it on the error (Storage). */
  status?: number | string;
  statusCode?: number | string;
  name?: string;
  /** Storage wraps a failed `Response` here when it cannot parse the body. */
  originalError?: { status?: number } | null;
}

export interface Res {
  data: unknown;
  error: ResError | null;
  /** HTTP status of the response, 0 or absent when there was none. */
  status?: number;
}

export type Row = Record<string, unknown>;

export class CaseFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaseFailure';
  }
}

export function fail(message: string): never {
  throw new CaseFailure(message);
}

export function check(condition: boolean, message: string): void {
  if (!condition) fail(message);
}

/** The call must succeed. Returns the data. */
export async function ok(p: PromiseLike<Res>, what: string): Promise<unknown> {
  const res = await p;
  if (res.error) fail(`${what}: expected success, got error: ${res.error.message}`);
  return res.data;
}

/** The call must succeed and return rows. */
export async function rows(p: PromiseLike<Res>, what: string): Promise<Row[]> {
  const data = await ok(p, what);
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) return fail(`${what}: expected an array`);
  return data as Row[];
}

/** Postgres codes that mean "refused by grant, RLS, constraint or guard trigger". */
const DENIAL_CODES = new Set(['42501', '23503', '23505', '23514']);
/** PostgREST JWT codes: the request was refused for its credentials. */
const AUTH_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303']);
const DENIAL_STATUS = new Set([400, 401, 403, 404, 409]);

function statusOf(res: Res): number {
  const e = res.error;
  const raw = e?.statusCode ?? e?.status ?? e?.originalError?.status ?? res.status ?? 0;
  const n = typeof raw === 'string' ? Number.parseInt(raw, 10) : raw;
  return Number.isFinite(n) ? n : 0;
}

/** True when the error is a plausible access denial and not a fault or a malformed request. */
export function isDenial(res: Res, extraCodes: readonly string[] = []): boolean {
  const e = res.error;
  if (!e) return false;
  const code = e.code ?? '';
  const status = statusOf(res);
  if (status >= 500) return false;
  if (code !== '' && (DENIAL_CODES.has(code) || AUTH_CODES.has(code) || extraCodes.includes(code)))
    return true;
  // Any other Postgres or PostgREST code (PGRST204 bad column, 22P02, 23502, 42703 ...) means the
  // request itself was wrong, which proves nothing about access.
  if (code !== '') return false;
  if (status === 0 && /fetch failed|network|ECONN|ENOTFOUND|timeout/i.test(e.message)) return false;
  // Storage errors carry only an HTTP status. 400/404 are what RLS-hidden objects return.
  return (
    DENIAL_STATUS.has(status) || /row-level security|not authorized|unauthorized/i.test(e.message)
  );
}

function inconclusive(what: string, res: Res): never {
  const e = res.error;
  return fail(
    `${what}: inconclusive, the error is not an access denial (code ${e?.code ?? 'none'}, status ${String(statusOf(res))}): ${e?.message ?? ''}`,
  );
}

/**
 * The call must be refused (grant, RLS WITH CHECK, constraint or trigger). Network faults, 5xx
 * and malformed requests fail the case as inconclusive. `extraCodes` adds codes a case expects.
 */
export async function rejected(
  p: PromiseLike<Res>,
  what: string,
  extraCodes: readonly string[] = [],
): Promise<void> {
  const res = await p;
  if (!res.error) fail(`${what}: expected a rejection, but the request succeeded`);
  if (!isDenial(res, extraCodes)) inconclusive(what, res);
}

/**
 * The call may be refused, or succeed touching nothing. It must never return or change a row.
 * A refusal must be an access denial. Faults and malformed requests are inconclusive.
 */
export async function noRows(
  p: PromiseLike<Res>,
  what: string,
  extraCodes: readonly string[] = [],
): Promise<void> {
  const res = await p;
  if (res.error) {
    if (!isDenial(res, extraCodes)) inconclusive(what, res);
    return;
  }
  const d = res.data;
  const empty = d === null || d === undefined || (Array.isArray(d) && d.length === 0);
  if (!empty) fail(`${what}: expected no rows, got data`);
}
