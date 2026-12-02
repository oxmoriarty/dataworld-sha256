import { describe, expect, it } from 'vitest';
import { readNext, sanitizeNext } from './safeNext';

describe('sanitizeNext', () => {
  it.each([
    ['/app', '/app'],
    ['/app/', '/app/'],
    ['/app/explorer', '/app/explorer'],
    ['/app/explorer?x=1', '/app/explorer?x=1'],
    ['/app/explorer?world=a%20b', '/app/explorer?world=a%20b'],
    ['/app/explorer#frag', '/app/explorer'],
  ])('accepts %s', (input, expected) => {
    expect(sanitizeNext(input)).toBe(expected);
  });

  it.each([
    'https://evil.example',
    'http://evil.example/app',
    'https://evil.example/app/explorer',
    '//evil',
    '//evil.example/app',
    '///evil',
    '/\\evil',
    '\\\\evil',
    '/app\\..\\evil',
    '/app/..\\evil',
    '/\t/evil',
    '/\n/evil',
    '/app/explorer\r\nSet-Cookie: a=b',
    ' /app',
    '/app ',
    '/app/\u0000',
    'javascript:alert(1)',
    'data:text/html,x',
    '/appx',
    '/app-evil',
    '/application',
    '/login',
    '/',
    '/app/../login',
    '/app/./../login',
    '/app/%2e%2e/login',
    '/app/%2E%2E/login',
    '%2f%2fevil',
    '%2F%2Fevil',
    '/%2fevil',
    '/%5cevil',
    '/app/%5c..%5cevil',
    '/app/%0d%0aLocation:%20x',
    '/app/%09',
    '%252f%252fevil',
    '/%255cevil',
    'app/explorer',
    '',
    '/app/%E0%A4%A',
    `/app/${'a'.repeat(600)}`,
  ])('rejects %j', (input) => {
    expect(sanitizeNext(input)).toBeNull();
  });

  it.each([null, undefined, 42, {}, ['/app']])('rejects non-string %j', (input) => {
    expect(sanitizeNext(input)).toBeNull();
  });
});

describe('readNext', () => {
  it('reads an encoded safe path', () => {
    expect(readNext(`?next=${encodeURIComponent('/app/explorer?x=1')}`)).toBe('/app/explorer?x=1');
  });

  it('rejects next=https://evil.example and next=//evil', () => {
    expect(readNext('?next=https://evil.example')).toBeNull();
    expect(readNext('?next=//evil')).toBeNull();
    expect(readNext('?next=%2F%2Fevil')).toBeNull();
    expect(readNext('?next=%252F%252Fevil')).toBeNull();
    expect(readNext('?next=%2Fapp%2F..%2F..%2Fevil')).toBeNull();
  });

  it('returns null when absent', () => {
    expect(readNext('')).toBeNull();
    expect(readNext('?reason=expired')).toBeNull();
  });
});
