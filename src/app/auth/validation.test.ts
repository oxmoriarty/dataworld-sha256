import { describe, expect, it } from 'vitest';
import {
  normalizeCode,
  validateCode,
  validateConfirmation,
  validateEmail,
  validateFullName,
  validatePassword,
} from './validation';

describe('validateFullName', () => {
  it('requires a trimmed name of 1 to 100 characters', () => {
    expect(validateFullName('')).not.toBeNull();
    expect(validateFullName('   ')).not.toBeNull();
    expect(validateFullName(' A ')).toBeNull();
    expect(validateFullName('a'.repeat(100))).toBeNull();
    expect(validateFullName(` ${'a'.repeat(100)} `)).toBeNull();
    expect(validateFullName('a'.repeat(101))).not.toBeNull();
  });
});

describe('validateEmail', () => {
  it.each(['', 'plain', 'a@b', 'a@@b.co', 'a b@c.co', '@c.co', 'a@.co', 'a@c..co'])(
    'rejects %j',
    (value) => {
      expect(validateEmail(value)).not.toBeNull();
    },
  );
  it.each(['a@b.co', ' a.b+c@sub.example.org '])('accepts %j', (value) => {
    expect(validateEmail(value)).toBeNull();
  });
});

describe('validatePassword', () => {
  it('requires 8 to 72 characters', () => {
    expect(validatePassword('')).not.toBeNull();
    expect(validatePassword('1234567')).not.toBeNull();
    expect(validatePassword('12345678')).toBeNull();
    expect(validatePassword('a'.repeat(72))).toBeNull();
    expect(validatePassword('a'.repeat(73))).not.toBeNull();
  });
});

describe('validateConfirmation', () => {
  it('requires the same password', () => {
    expect(validateConfirmation('abcdefgh', '')).not.toBeNull();
    expect(validateConfirmation('abcdefgh', 'abcdefgi')).not.toBeNull();
    expect(validateConfirmation('abcdefgh', 'abcdefgh')).toBeNull();
  });
});

describe('validateCode', () => {
  it('requires six digits and ignores spaces', () => {
    expect(validateCode('')).not.toBeNull();
    expect(validateCode('12345')).not.toBeNull();
    expect(validateCode('1234567')).not.toBeNull();
    expect(validateCode('12345a')).not.toBeNull();
    expect(validateCode('123456')).toBeNull();
    expect(validateCode('123 456')).toBeNull();
    expect(normalizeCode(' 123 456 ')).toBe('123456');
  });
});
