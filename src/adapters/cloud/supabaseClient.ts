/**
 * The only module that imports the Supabase SDK. Nothing is constructed at import time, so the
 * app, the build and the offline shell work when no Supabase configuration is present.
 */
import { createClient, type SupabaseClient as SdkClient } from '@supabase/supabase-js';
import { err, ok, type Result } from '../../core/result';
import {
  validateSupabaseConfig,
  type SupabaseConfigError,
  type SupabaseConfigOptions,
} from './supabaseConfig';

export type SupabaseClient = SdkClient;

type Env = Readonly<Record<string, unknown>>;

/** Validates first, then builds a new client. Does not touch the network. */
export function createSupabaseClient(
  env: Env,
  options: SupabaseConfigOptions,
): Result<SupabaseClient, SupabaseConfigError> {
  const config = validateSupabaseConfig(env, options);
  if (!config.ok) return err(config.error);
  return ok(createClient(config.value.url, config.value.publishableKey));
}

let shared: SupabaseClient | undefined;

/** Returns the single shared client, creating it on first use. Failures are not cached. */
export function getSupabaseClient(
  env: Env = import.meta.env,
  options: SupabaseConfigOptions = { production: import.meta.env.PROD },
): Result<SupabaseClient, SupabaseConfigError> {
  if (shared) return ok(shared);
  const created = createSupabaseClient(env, options);
  if (created.ok) shared = created.value;
  return created;
}

/** Test seam: drops the shared client. */
export function resetSupabaseClientForTests(): void {
  shared = undefined;
}
