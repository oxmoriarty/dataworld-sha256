import { createSupabaseAuthService, defaultAuthRedirects } from '../../adapters/cloud/auth';
import { getSupabaseClient } from '../../adapters/cloud/supabaseClient';
import type { AuthService } from '../../services/auth';
import { createUnavailableAuthService } from './unavailableAuthService';

/** Supabase when the configuration is valid, otherwise a service that reads as signed out. */
export function createAppAuth(): AuthService {
  const client = getSupabaseClient();
  if (!client.ok) return createUnavailableAuthService();
  return createSupabaseAuthService(client.value, {
    redirects: defaultAuthRedirects(window.location.origin),
  });
}
