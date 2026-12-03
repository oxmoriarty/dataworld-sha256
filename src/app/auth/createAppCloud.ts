import type { CloudBackend } from '../../services/cloud/CloudBackend';

/** The name of the build switch. Anything other than `on` leaves the app as it was (default). */
export const CLOUD_WORLDS_VAR = 'VITE_CLOUD_WORLDS';

/** Whether this build writes worlds through to the cloud. Off unless the variable is exactly `on`. */
export function cloudWorldsEnabled(env: Readonly<Record<string, unknown>>): boolean {
  return env[CLOUD_WORLDS_VAR] === 'on';
}

/**
 * The cloud backend for the live app, or `null` when the switch is off, Supabase is not
 * configured, or the cloud code cannot be loaded. A missing configuration never turns the switch
 * on by itself: the app then behaves as it does with the switch off. With the switch off nothing
 * is imported, so the default build carries no extra code on the entry path.
 */
export async function loadAppCloud(
  env: Readonly<Record<string, unknown>> = import.meta.env,
): Promise<CloudBackend | null> {
  if (!cloudWorldsEnabled(env)) return null;
  try {
    const { buildAppCloud } = await import('./buildAppCloud');
    return buildAppCloud(env);
  } catch {
    return null;
  }
}
