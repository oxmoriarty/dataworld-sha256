/**
 * The narrow slice of the supabase-js query builder that the cloud repositories use. Repositories
 * depend on this interface, not on the SDK, so tests pass a fake (`src/testing/fakeSupabase.ts`)
 * and the real client is passed in by the one place that creates it, as
 * `{ from: (t) => sdk.from(t) }`. `cloudClient.types.test.ts` checks at compile time that the
 * builders returned by the installed `SupabaseClient` provide these methods. (TypeScript cannot
 * compare the whole recursive builder type in one step: it reports an excessively deep
 * instantiation, so the check is made group by group.)
 *
 * Each query is a thenable that resolves (it never rejects for a database or HTTP failure) to
 * `{ data, error, status }`, like supabase-js without `throwOnError`. A network failure also
 * resolves, with `status` 0 and an `error` (postgrest-js 2.120.0, PostgrestBuilder.ts).
 */

export interface CloudError {
  readonly code: string;
  readonly message: string;
  readonly details: string;
  readonly hint: string;
}

export interface CloudResponse {
  /** Rows (an array), one row or null (after `single`/`maybeSingle`), or null. Validated by mappers. */
  readonly data: unknown;
  readonly error: CloudError | null;
  /** HTTP status of the response; 0 when no response arrived. */
  readonly status: number;
}

/** Steps available after filtering, mirroring postgrest-js's transform builder. */
export interface CloudTransform extends PromiseLike<CloudResponse> {
  /** After `insert`, `update` or `delete` this requests the affected rows back. */
  select(columns?: string): CloudTransform;
  order(column: string, options?: { readonly ascending?: boolean }): CloudTransform;
  range(from: number, to: number): CloudTransform;
  /** Exactly one row, else error PGRST116. */
  single(): PromiseLike<CloudResponse>;
  /** Zero or one row (`data` null for none), else error PGRST116. */
  maybeSingle(): PromiseLike<CloudResponse>;
}

/** Filters come before `select`, `order` and `range` in every chain the repositories build. */
export interface CloudQuery extends CloudTransform {
  eq(column: string, value: string | number | boolean): CloudQuery;
  in(column: string, values: readonly string[]): CloudQuery;
  is(column: string, value: null): CloudQuery;
}

export interface CloudTable {
  select(columns?: string): CloudQuery;
  insert(values: object | readonly object[]): CloudQuery;
  update(values: object): CloudQuery;
  delete(): CloudQuery;
}

export interface CloudClient {
  from(table: string): CloudTable;
}
