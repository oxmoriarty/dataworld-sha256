/**
 * Shared plumbing of the cloud repositories: sending a query without ever throwing, turning a
 * failed response into an `AppError` through `classifyCloudError`, paging reads, and converting
 * mapper errors into `AppError`s. No message from the server reaches an `AppError`.
 */
import type { Keccak256 } from '../../core/events';
import {
  err,
  integrity,
  internal,
  ok,
  permissionDenied,
  unavailable,
  validation,
  type AppError,
  type ResourceKind,
  type Result,
} from '../../core/result';
import type { CloudClient, CloudError, CloudResponse } from './cloudClient';
import { classifyCloudError, type CloudErrorClassification } from './classifyCloudError';
import { isRecord, ownValue } from './rowCodec';
import { DataIntegrityError, RowValidationError, type RowTable } from './rowErrors';

export interface CloudRepositoryOptions {
  readonly client: CloudClient;
  /** The signed-in user. Every row read must carry this `user_id` (R-19.3 AC3). */
  readonly userId: string;
  /** Injected Keccak-256 (design 10.5). Used to compute the dataset hash that completes a world. */
  readonly keccak256: Keccak256;
  /**
   * Called with the classification of every failed cloud call, so the sync layer (P17) and the
   * capacity UI (P16.13) can see `capacity`, `auth` or `cloud_unavailable` even though the
   * repository result only carries an `AppError`.
   */
  readonly onCloudError?: (classification: CloudErrorClassification) => void;
  /** `navigator.onLine`, for telling `offline` from `cloud_unavailable`. */
  readonly isOnline?: () => boolean;
}

export interface Ctx {
  readonly client: CloudClient;
  readonly userId: string;
  readonly keccak256: Keccak256;
  readonly onCloudError?: (classification: CloudErrorClassification) => void;
  readonly isOnline?: () => boolean;
}

/** What `send` needs from a context: where to report a classification and whether the browser is online. */
export type Reporter = Pick<Ctx, 'onCloudError' | 'isOnline'>;

export type Outcome =
  | { readonly ok: true; readonly data: unknown; readonly status: number }
  | {
      readonly ok: false;
      readonly error: CloudError;
      readonly status: number;
      readonly classification: CloudErrorClassification;
    };

export const PAGE_SIZE = 1000;
/** Rows per request when writing entities and relationships. P16.7 replaces this with adaptive halving. */
export const WRITE_CHUNK = 500;
/** Values per `in(...)` filter, which keeps the request URL short. */
export const IN_CHUNK = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);

export const RESOURCE_OF_TABLE: Record<RowTable, ResourceKind> = {
  worlds: 'world',
  entities: 'world',
  relationships: 'world',
  world_layouts: 'layout',
  scenarios: 'scenario',
  scenario_results: 'scenario_result',
  impact_reports: 'impact_report',
  provenance_events: 'provenance_event',
  anchor_transactions: 'anchor_transaction',
  verification_checks: 'verification_check',
  source_files: 'stored_file',
  world_backups: 'stored_file',
  app_notices: 'notice',
};

export function createCtx(options: CloudRepositoryOptions): Ctx {
  return {
    client: options.client,
    userId: options.userId,
    keccak256: options.keccak256,
    ...(options.onCloudError ? { onCloudError: options.onCloudError } : {}),
    ...(options.isOnline ? { isOnline: options.isOnline } : {}),
  };
}

const NETWORK_ERROR: CloudError = { code: '', message: '', details: '', hint: '' };

/** Awaits a query. A thrown error is treated like a failed request. Never throws. */
export async function send(ctx: Reporter, query: PromiseLike<CloudResponse>): Promise<Outcome> {
  let response: CloudResponse;
  try {
    response = await query;
  } catch (e) {
    const classification = classifyCloudError(e, onlineContext(ctx));
    ctx.onCloudError?.(classification);
    return { ok: false, error: NETWORK_ERROR, status: 0, classification };
  }
  if (response.error === null) return { ok: true, data: response.data, status: response.status };
  const classification = classifyCloudError(response.error, {
    status: response.status,
    ...onlineContext(ctx),
  });
  ctx.onCloudError?.(classification);
  return { ok: false, error: response.error, status: response.status, classification };
}

function onlineContext(ctx: Reporter): { online?: boolean } {
  return ctx.isOnline ? { online: ctx.isOnline() } : {};
}

/** The SQLSTATE or PostgREST code of a failed outcome, or `''`. */
export function codeOf(o: Outcome): string {
  return o.ok ? '' : o.error.code;
}

/**
 * The `AppError` for a failed call that the caller did not handle specifically. Only fixed
 * messages are produced: availability problems become `unavailable`, a denial or a lost session
 * becomes `permission_denied`, and a rejection the mappers should have prevented becomes `internal`.
 */
export function appError(o: Extract<Outcome, { ok: false }>): AppError {
  switch (o.classification.class) {
    case 'auth':
      return permissionDenied();
    case 'permanent':
      return o.classification.reason === 'permission_denied' ? permissionDenied() : internal();
    case 'offline':
    case 'cloud_unavailable':
    case 'transient':
    case 'capacity':
    case 'too_large':
    case 'unknown':
      return unavailable();
  }
}

export function fail<T>(o: Extract<Outcome, { ok: false }>): Result<T> {
  return err(appError(o));
}

/** The rows of a successful read, or `[]` when the body is not an array. */
export function rowsOf(data: unknown): unknown[] {
  return Array.isArray(data) ? (data as unknown[]) : [];
}

export function field(row: unknown, name: string): unknown {
  return isRecord(row) ? ownValue(row, name).value : undefined;
}

/** The id of a row for a skipped-record report: the UUID, or `null` when it is missing or not a UUID. */
export function readableId(row: unknown): string | null {
  const id = field(row, 'id');
  return isUuid(id) ? id : null;
}

/** Reads every page of a query. Stops at the first empty page, so a server row cap cannot truncate it. */
export async function fetchAll(
  ctx: Reporter,
  page: (from: number, to: number) => PromiseLike<CloudResponse>,
): Promise<Result<unknown[]>> {
  const all: unknown[] = [];
  for (;;) {
    const o = await send(ctx, page(all.length, all.length + PAGE_SIZE - 1));
    if (!o.ok) return fail(o);
    const rows = rowsOf(o.data);
    if (rows.length === 0) return ok(all);
    all.push(...rows);
  }
}

/** Runs a mapper. A write-time error becomes `validation`, a read-time error becomes `integrity`. */
export function mapped<T>(run: () => T, id?: string): Result<T> {
  try {
    return ok(run());
  } catch (e) {
    if (e instanceof RowValidationError) {
      return err(validation([{ field: e.column, issue: e.reason }]));
    }
    if (e instanceof DataIntegrityError) {
      // The id may come from a row that failed validation, so it is included only when it is a
      // UUID. A hostile or oversized value never reaches the error object.
      return err(integrity(RESOURCE_OF_TABLE[e.table], isUuid(id) ? id : undefined));
    }
    throw e;
  }
}

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whether a COMPLETE world with this id is visible to the caller (R-14.4 AC3). */
export async function worldExists(ctx: Ctx, worldId: string): Promise<Result<boolean>> {
  if (!isUuid(worldId)) return ok(false);
  const o = await send(
    ctx,
    ctx.client
      .from('worlds')
      .select('id')
      .eq('id', worldId)
      .eq('import_status', 'complete')
      .maybeSingle(),
  );
  if (!o.ok) return fail(o);
  return ok(o.data !== null && o.data !== undefined);
}

/** Which of `keys` are NOT entities of the world. Keys are checked in short `in(...)` batches. */
export async function missingEntityKeys(
  ctx: Ctx,
  worldId: string,
  keys: readonly string[],
): Promise<Result<Set<string>>> {
  const wanted = [...new Set(keys)];
  const found = new Set<string>();
  for (const batch of chunks(wanted, 20)) {
    const o = await send(
      ctx,
      ctx.client.from('entities').select('key').eq('world_id', worldId).in('key', batch),
    );
    if (!o.ok) return fail(o);
    for (const row of rowsOf(o.data)) {
      const k = field(row, 'key');
      if (typeof k === 'string') found.add(k);
    }
  }
  return ok(new Set(wanted.filter((k) => !found.has(k))));
}
