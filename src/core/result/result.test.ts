import { describe, expect, it } from 'vitest';
import { notFound } from './errors';
import {
  andThen,
  assertNever,
  err,
  map,
  mapErr,
  ok,
  tryCatch,
  tryCatchAsync,
  unwrapOr,
  type Result,
} from './result';

describe('Result helpers', () => {
  it('ok and err build the discriminated union', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('x')).toEqual({ ok: false, error: 'x' });
  });

  it('map and mapErr transform one side only', () => {
    const good = (): Result<number, string> => ok(2);
    const bad = (): Result<number, string> => err('e');
    expect(map(good(), (n) => n * 2)).toEqual(ok(4));
    expect(map(bad(), (n) => n * 2)).toEqual(err('e'));
    expect(mapErr(bad(), (e) => e.length)).toEqual(err(1));
    expect(mapErr(good(), (e) => e.length)).toEqual(ok(2));
  });

  it('andThen chains and short-circuits', () => {
    const half = (n: number): Result<number, string> => (n % 2 === 0 ? ok(n / 2) : err('odd'));
    expect(andThen(ok(4) as Result<number, string>, half)).toEqual(ok(2));
    expect(andThen(ok(3) as Result<number, string>, half)).toEqual(err('odd'));
    expect(andThen(err('first') as Result<number, string>, half)).toEqual(err('first'));
  });

  it('unwrapOr returns the fallback on error', () => {
    expect(unwrapOr(ok(1), 9)).toBe(1);
    expect(unwrapOr(err('e') as Result<number, string>, 9)).toBe(9);
  });

  it('narrows on ok', () => {
    const r = ok(1) as Result<number, string>;
    if (r.ok) {
      const n: number = r.value;
      expect(n).toBe(1);
    } else {
      const e: string = r.error;
      expect(e).toBe('');
    }
  });

  it('assertNever throws if reached', () => {
    expect(() => assertNever('x' as never)).toThrow();
  });

  it('tryCatch converts only classified throws', () => {
    const classify = (e: unknown) => (e instanceof RangeError ? notFound('world') : undefined);
    expect(
      tryCatch(() => {
        throw new RangeError('x');
      }, classify),
    ).toMatchObject({ ok: false, error: { kind: 'not_found' } });
    expect(tryCatch(() => 5, classify)).toEqual(ok(5));
    expect(() =>
      tryCatch(() => {
        throw new TypeError('bug');
      }, classify),
    ).toThrow(TypeError);
  });

  it('tryCatchAsync converts only classified rejections', async () => {
    const classify = (e: unknown) => (e instanceof RangeError ? notFound('world') : undefined);
    expect(await tryCatchAsync(() => Promise.resolve(5), classify)).toEqual(ok(5));
    const bad = await tryCatchAsync(() => Promise.reject(new RangeError('x')), classify);
    expect(bad.ok).toBe(false);
    await expect(
      tryCatchAsync(() => Promise.reject(new TypeError('bug')), classify),
    ).rejects.toThrow(TypeError);
  });
});
