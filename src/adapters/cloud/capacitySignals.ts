/**
 * The capacity table (design 5.10, R-14.7 AC2). Each row is a signal that means "the shared
 * Supabase project (or its organization) has reached a platform limit or is under a service
 * restriction". P16.13 checked every row against current Supabase documentation (URLs in `source`);
 * no live project exists yet, so NO real response body has been recorded. `shape: 'not_recorded'`
 * says so on every row, and docs/capacity-signals.md lists what is still unverified.
 *
 * `basis` says how much support a row has:
 * - `documented`: named on an official Supabase documentation or knowledge-base page.
 * - `secondary`: reported by users on GitHub discussions or in design 1.3. Not official.
 * - `assumed`: inferred, no source read. Treat it as a guess.
 *
 * `kind` says what the user is told. `space` means the platform is out of room (database disk,
 * database size, file storage), so freeing data may help. `service` means a restriction whose cause
 * is not space or is unknown (egress, an overdue bill, an unnamed 402), where freeing data does not
 * help and only the project administrator can act.
 *
 * Order matters: the first matching row names the signal, so specific rows come before the general
 * `any` row that shares their HTTP status.
 *
 * A signal matches when ANY of its `status`, `codes` or `messagePattern` matches, with two limits
 * that stop a user's own text from reading as a capacity signal. A `messagePattern` is ignored when
 * the error carries a data or constraint SQLSTATE (class 22, 23 or 42), because PostgreSQL echoes
 * row values into those messages (a CSV key such as "exceed_db_size_quota" would otherwise look
 * like a platform limit). A `messageNeedsStatus` row counts a message only on that HTTP status.
 *
 * This is a data constant: new real signals are added here, not in the classifier.
 */

export type CapacityTarget = 'database' | 'storage' | 'any';
export type CapacityBasis = 'documented' | 'secondary' | 'assumed';
export type CapacityKind = 'space' | 'service';

export interface CapacitySignal {
  readonly id: string;
  readonly target: CapacityTarget;
  readonly kind: CapacityKind;
  readonly status?: number;
  /** SQLSTATE or service error codes, compared exactly (case-insensitive). */
  readonly codes?: readonly string[];
  /** Tested against the error message and details. Never copied into a result. */
  readonly messagePattern?: RegExp;
  /** When set, `messagePattern` counts only on this HTTP status. */
  readonly messageNeedsStatus?: number;
  /** No real response of the project has been recorded for any row. */
  readonly shape: 'not_recorded';
  readonly basis: CapacityBasis;
  /** A URL read during P16.6 or P16.13, or `assumed`. */
  readonly source: string;
  readonly note: string;
}

const DB_SIZE_DOC = 'https://supabase.com/docs/guides/platform/database-size';
const POSTGREST_DOC = 'https://supabase.com/docs/guides/api/rest/postgrest-error-codes';
const STATUS_DOC = 'https://supabase.com/docs/guides/monitoring-troubleshooting/http-status-codes';
const FAIR_USE_DOC = 'https://supabase.com/docs/guides/platform/billing-faq';
const STORAGE_KB =
  'https://supabase.com/kb/troubleshooting/storage-unexpectedly-high-usage-or-exceed_storage_size_quota-errors-ae21a5';
const STORAGE_402_REPORT = 'https://github.com/orgs/supabase/discussions/51513';

export const CAPACITY_SIGNALS: readonly CapacitySignal[] = [
  {
    id: 'db_read_only_sqlstate',
    target: 'database',
    kind: 'space',
    codes: ['25006'],
    shape: 'not_recorded',
    basis: 'documented',
    source: POSTGREST_DOC,
    note: 'SQLSTATE 25006 read_only_sql_transaction. PostgREST answers it with HTTP 405 (documented). The free plan disk is 2 GB and the database goes read-only at 95% disk use.',
  },
  {
    id: 'db_read_only_message',
    target: 'database',
    kind: 'space',
    messagePattern: /read-only transaction/i,
    shape: 'not_recorded',
    basis: 'documented',
    source: DB_SIZE_DOC,
    note: 'Message "cannot execute INSERT in a read-only transaction", for a response that omits the code.',
  },
  {
    id: 'db_disk_full_sqlstate',
    target: 'database',
    kind: 'space',
    codes: ['53100'],
    shape: 'not_recorded',
    basis: 'documented',
    source: POSTGREST_DOC,
    note: 'SQLSTATE 53100 disk_full, documented as appearing alongside 25006 during severe disk exhaustion (HTTP 503 by the 53* rule). If the disk fills completely Postgres shuts down and the failure looks like an unreachable project instead.',
  },
  {
    id: 'db_no_space_message',
    target: 'database',
    kind: 'space',
    messagePattern: /no space left on device|could not extend file/i,
    shape: 'not_recorded',
    basis: 'assumed',
    source: 'assumed',
    note: 'Common PostgreSQL disk-full message text. Not read from any Supabase source.',
  },
  {
    id: 'quota_db_size',
    target: 'any',
    kind: 'space',
    codes: ['exceed_db_size_quota'],
    messagePattern: /exceed(?:ed)?_db_size_quota/i,
    messageNeedsStatus: 402,
    shape: 'not_recorded',
    basis: 'documented',
    source: STATUS_DOC,
    note: 'A 402 service restriction comes with a description that can contain exceed_db_size_quota (database size over the plan quota, an organization-wide average). Which field of the body carries the description is not documented.',
  },
  {
    id: 'quota_storage_size',
    target: 'any',
    kind: 'space',
    codes: ['exceed_storage_size_quota'],
    messagePattern: /exceed(?:ed)?_storage_size_quota/i,
    messageNeedsStatus: 402,
    shape: 'not_recorded',
    basis: 'documented',
    source: STORAGE_KB,
    note: 'exceed_storage_size_quota is named by a Supabase knowledge-base article. It appears in the text of a 402 restriction answer (a user report quotes "Service for this project is restricted due to the following violations").',
  },
  {
    id: 'quota_egress',
    target: 'any',
    kind: 'service',
    codes: ['exceed_egress_quota', 'exceed_cached_egress_quota'],
    messagePattern: /exceed(?:ed)?_(?:cached_)?egress_quota/i,
    messageNeedsStatus: 402,
    shape: 'not_recorded',
    basis: 'documented',
    source: STATUS_DOC,
    note: 'exceed_egress_quota is the documented example of an exceeded_* code. Bandwidth, not space: deleting data does not lift it.',
  },
  {
    id: 'quota_other',
    target: 'any',
    kind: 'service',
    codes: ['overdue_payment'],
    messagePattern: /exceed(?:ed)?_[a-z_]+_quota|overdue_payment/i,
    messageNeedsStatus: 402,
    shape: 'not_recorded',
    basis: 'documented',
    source: STATUS_DOC,
    note: 'Any other exceeded_*_quota code, and overdue_payment (an unpaid bill). The plan limit or the bill is the cause, not the data.',
  },
  {
    id: 'storage_http_402',
    target: 'storage',
    kind: 'space',
    status: 402,
    shape: 'not_recorded',
    basis: 'secondary',
    source: STORAGE_402_REPORT,
    note: 'Users report that once the storage quota is exceeded every Storage call answers 402, remove() and list() included, and so does the S3 endpoint. The official page says only that restricted projects answer 402.',
  },
  {
    id: 'restriction_http_402',
    target: 'any',
    kind: 'service',
    status: 402,
    shape: 'not_recorded',
    basis: 'documented',
    source: FAIR_USE_DOC,
    note: 'Fair Use service restriction: an organization that keeps exceeding a plan quota (or has an overdue bill) can have requests answered with HTTP 402 and a description of why. Reasons other than the ones above fall here.',
  },
];
