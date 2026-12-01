import type { AuthFailure, AuthFailureKind } from './AuthService';

const MESSAGES: Readonly<Record<AuthFailureKind, string>> = {
  network: 'No connection. Check your network and try again.',
  cloud_unavailable: 'Cloud unavailable. The service may be paused or down.',
  rate_limited: 'Too many attempts. Wait a moment and try again.',
  invalid_credentials: 'The email or password is not correct.',
  email_not_confirmed: 'Verify your email address before logging in.',
  invalid_code: 'The code is not valid or has expired.',
  weak_password: 'Choose a stronger password.',
  same_password: 'Choose a password you have not used before.',
  session_required: 'Log in to continue.',
  unknown: 'Something went wrong. Try again.',
};

export function authFailure(kind: AuthFailureKind): AuthFailure {
  return { kind, message: MESSAGES[kind] };
}
