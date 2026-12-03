/**
 * The PROVISIONAL capacity table (design 5.10, R-14.7 AC2). Each row is a signal that means "the
 * shared Supabase project has reached a platform limit". Every row is UNVERIFIED until P16.13 records
 * real error shapes from the project; `basis` says how much support the row has today:
 *
 * - `documented`: the signal is named in current Supabase documentation (URL in `source`).
 * - `secondary`: reported by a non-official source cited in design 1.3 ("Not official. Verify.").
 * - `assumed`: inferred, with no source read. Treat it as a guess.
 *
 * "Documented" means the documentation names the SQLSTATE or HTTP status. It does not prove the exact
 * JSON that PostgREST or Storage puts on the wire, which is what P16.13 must record.
 *
 * Order matters: the first matching row names the signal, so rows for one service come before the
 * `any` row that shares their HTTP status.
 *
 * A signal matches when ANY of its `status`, `codes` or `messagePattern` matches. This is a data
 * constant: P16.13 edits rows here, not the classifier.
 */

export type CapacityTarget = 'database' | 'storage' | 'any';
export type CapacityBasis = 'documented' | 'secondary' | 'assumed';

export interface CapacitySignal {
  readonly id: string;
  readonly target: CapacityTarget;
  readonly status?: number;
  /** SQLSTATE or service error codes, compared exactly (case-insensitive). */
  readonly codes?: readonly string[];
  /** Tested against the error message and details. Never copied into a result. */
  readonly messagePattern?: RegExp;
  readonly verification: 'unverified until P16.13';
  readonly basis: CapacityBasis;
  /** A URL read during P16.6, or `assumed`. */
  readonly source: string;
  readonly note: string;
}

const DB_SIZE_DOC = 'https://supabase.com/docs/guides/platform/database-size';

export const CAPACITY_SIGNALS: readonly CapacitySignal[] = [
  {
    id: 'db_read_only_sqlstate',
    target: 'database',
    codes: ['25006'],
    verification: 'unverified until P16.13',
    basis: 'documented',
    source: DB_SIZE_DOC,
    note: 'SQLSTATE 25006 read_only_sql_transaction. The free plan database goes read-only at 95% disk use.',
  },
  {
    id: 'db_read_only_message',
    target: 'database',
    messagePattern: /read-only transaction/i,
    verification: 'unverified until P16.13',
    basis: 'documented',
    source: DB_SIZE_DOC,
    note: 'Message "cannot execute INSERT in a read-only transaction", for a response that omits the code.',
  },
  {
    id: 'db_disk_full_sqlstate',
    target: 'database',
    codes: ['53100'],
    verification: 'unverified until P16.13',
    basis: 'documented',
    source: DB_SIZE_DOC,
    note: 'SQLSTATE 53100 disk_full, which can appear during severe disk exhaustion.',
  },
  {
    id: 'db_no_space_message',
    target: 'database',
    messagePattern: /no space left on device|could not extend file/i,
    verification: 'unverified until P16.13',
    basis: 'assumed',
    source: 'assumed',
    note: 'Common PostgreSQL disk-full message text. Not read from any Supabase source.',
  },
  {
    id: 'storage_over_quota_http_402',
    target: 'storage',
    status: 402,
    verification: 'unverified until P16.13',
    basis: 'secondary',
    source: 'https://github.com/orgs/supabase/discussions/51513',
    note: 'Design 1.3: a project over its storage quota reportedly answers Storage calls with 402, deletes included. Not official.',
  },
  {
    id: 'storage_quota_code',
    target: 'storage',
    codes: ['exceed_storage_size_quota'],
    messagePattern: /exceed_storage_size_quota/i,
    verification: 'unverified until P16.13',
    basis: 'assumed',
    source: 'assumed',
    note: 'Taken from the title slug of the Supabase KB article cited in design 1.3. The page was not read, so the code is a guess.',
  },
  {
    id: 'fair_use_http_402',
    target: 'any',
    status: 402,
    verification: 'unverified until P16.13',
    basis: 'documented',
    source: DB_SIZE_DOC,
    note: 'Fair Use service restriction: the page says requests return HTTP 402 when the organization exceeds its database size quota.',
  },
];
