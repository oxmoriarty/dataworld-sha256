/**
 * Maps SDK errors to domain failures. Raw SDK errors, messages and codes never leave this
 * folder. Classification uses the SDK error classes and the HTTP status, not message text.
 */
import {
  isAuthApiError,
  isAuthError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
  isAuthWeakPasswordError,
} from '@supabase/supabase-js';
import { authFailure, type AuthFailure, type AuthFailureKind } from '../../../services/auth';

export type AuthErrorContext = 'general' | 'login' | 'verify';

const RATE_LIMIT_CODES = new Set([
  'over_request_rate_limit',
  'over_email_send_rate_limit',
  'over_sms_send_rate_limit',
]);
const CODE_FAILURE_CODES = new Set(['otp_expired', 'otp_disabled']);
const SESSION_CODES = new Set([
  'session_not_found',
  'session_expired',
  'refresh_token_not_found',
  'refresh_token_already_used',
  'bad_jwt',
  'no_authorization',
  'user_not_found',
]);

/** Retryable fetch errors are status 0 (no response) or a 5xx answer. */
export function unreachableReason(error: unknown): 'network' | 'cloud_unavailable' | null {
  if (!isAuthRetryableFetchError(error)) return null;
  return error.status === 0 ? 'network' : 'cloud_unavailable';
}

export function classifyAuthError(error: unknown, context: AuthErrorContext): AuthFailureKind {
  const unreachable = unreachableReason(error);
  if (unreachable) return unreachable;
  if (isAuthWeakPasswordError(error)) return 'weak_password';
  if (isAuthSessionMissingError(error)) return 'session_required';
  if (isAuthApiError(error)) {
    const code = error.code ?? '';
    if (error.status === 429 || RATE_LIMIT_CODES.has(code)) return 'rate_limited';
    if (code === 'email_not_confirmed') return 'email_not_confirmed';
    if (code === 'invalid_credentials') return 'invalid_credentials';
    if (code === 'same_password') return 'same_password';
    if (code === 'weak_password') return 'weak_password';
    if (CODE_FAILURE_CODES.has(code)) return 'invalid_code';
    if (SESSION_CODES.has(code)) return 'session_required';
    if (context === 'login' && error.status >= 400 && error.status < 500) {
      return 'invalid_credentials';
    }
    if (context === 'verify' && error.status >= 400 && error.status < 500) return 'invalid_code';
    return 'unknown';
  }
  // A non-Auth throw is a failed request (for example a fetch that never produced a response).
  if (!isAuthError(error)) return 'network';
  return 'unknown';
}

export function toFailure(error: unknown, context: AuthErrorContext = 'general'): AuthFailure {
  return authFailure(classifyAuthError(error, context));
}

/**
 * True only for an answer that definitively rejects the refresh token (HTTP 400, 401 or 403 from
 * the Auth endpoint). Unreachable, 5xx, 429 and unrecognised errors are never a rejection.
 */
export function isDefinitiveRejection(error: unknown): boolean {
  return (
    isAuthApiError(error) && (error.status === 400 || error.status === 401 || error.status === 403)
  );
}

export { isAuthRetryableFetchError };
