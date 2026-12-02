import { err, ok } from '../../core/result';
import { authFailure, type AuthService } from '../../services/auth';

/**
 * Used when no Supabase configuration is present or valid (for example a local build without
 * `VITE_SUPABASE_*`). The app then runs signed out and every auth call reports that the cloud is
 * unavailable. No network request is ever made.
 */
export function createUnavailableAuthService(): AuthService {
  const unavailable = () => Promise.resolve(err(authFailure('cloud_unavailable')));
  return {
    register: unavailable,
    verifyEmailCode: unavailable,
    resendVerification: unavailable,
    login: unavailable,
    logout: () => Promise.resolve(ok(undefined)),
    requestPasswordReset: unavailable,
    completePasswordReset: unavailable,
    updateProfile: unavailable,
    changePassword: unavailable,
    currentProfile: unavailable,
    currentSession: () => Promise.resolve({ kind: 'none' }),
    onChange: () => () => undefined,
  };
}
