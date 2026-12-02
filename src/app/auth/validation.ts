/**
 * Pure client-side validators for the registration form (R-13.1 AC1). They return a fixed message
 * or null. Nothing here logs or stores a value.
 */

export const FULL_NAME_MAX = 100;
export const PASSWORD_MIN = 8;
/** Longest password Supabase Auth is reported to accept. Confirmed in P15.9 [VERIFY]. */
export const PASSWORD_MAX = 72;
export const CODE_LENGTH = 6;

/** Name used for the account: trimmed. */
export function normalizeFullName(value: string): string {
  return value.trim();
}

export function validateFullName(value: string): string | null {
  const name = normalizeFullName(value);
  if (name.length === 0) return 'Enter your full name.';
  if (name.length > FULL_NAME_MAX) return `Use at most ${String(FULL_NAME_MAX)} characters.`;
  return null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export function normalizeEmail(value: string): string {
  return value.trim();
}

export function validateEmail(value: string): string | null {
  const email = normalizeEmail(value);
  if (email.length === 0) return 'Enter your email address.';
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return 'Enter a valid email address.';
  return null;
}

export function validatePassword(value: string): string | null {
  if (value.length === 0) return 'Enter a password.';
  if (value.length < PASSWORD_MIN) return `Use at least ${String(PASSWORD_MIN)} characters.`;
  if (value.length > PASSWORD_MAX) return `Use at most ${String(PASSWORD_MAX)} characters.`;
  return null;
}

export function validateConfirmation(password: string, confirmation: string): string | null {
  if (confirmation.length === 0) return 'Repeat the password.';
  if (confirmation !== password) return 'The passwords do not match.';
  return null;
}

export function normalizeCode(value: string): string {
  return value.replace(/\s+/g, '');
}

export function validateCode(value: string): string | null {
  const code = normalizeCode(value);
  if (code.length === 0) return 'Enter the code from the email.';
  if (!new RegExp(`^\\d{${String(CODE_LENGTH)}}$`).test(code)) {
    return `The code has ${String(CODE_LENGTH)} digits.`;
  }
  return null;
}
