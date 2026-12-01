import type { AppError } from './errors';

export type Result<T, E = AppError> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): { readonly ok: true; readonly value: T } {
  return { ok: true, value };
}

export function err<E>(error: E): { readonly ok: false; readonly error: E } {
  return { ok: false, error };
}

export function map<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result;
}

export function mapErr<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  return result.ok ? result : err(fn(result.error));
}

export function andThen<T, U, E>(
  result: Result<T, E>,
  fn: (value: T) => Result<U, E>,
): Result<U, E> {
  return result.ok ? fn(result.value) : result;
}

export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback;
}

/** Use in the default branch of a switch so a missing case fails to compile. */
export function assertNever(x: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(x)}`);
}

/**
 * Runs `fn` and converts a throw into an error only when `classify` recognizes it.
 * An unclassified throw is rethrown so programming errors stay loud.
 */
export function tryCatch<T>(
  fn: () => T,
  classify: (e: unknown) => AppError | undefined,
): Result<T> {
  try {
    return ok(fn());
  } catch (e) {
    const error = classify(e);
    if (error === undefined) throw e;
    return err(error);
  }
}

export async function tryCatchAsync<T>(
  fn: () => Promise<T>,
  classify: (e: unknown) => AppError | undefined,
): Promise<Result<T>> {
  try {
    return ok(await fn());
  } catch (e) {
    const error = classify(e);
    if (error === undefined) throw e;
    return err(error);
  }
}
