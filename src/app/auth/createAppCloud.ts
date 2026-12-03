import type { CloudBackend } from '../../services/cloud/CloudBackend';

/**
 * Why the app has no cloud backend. `not_configured`: the Supabase URL or publishable key is
 * missing or invalid. `load_failed`: the cloud code chunk could not be loaded (network error,
 * stale deployment).
 */
export type CloudUnavailableReason = 'not_configured' | 'load_failed';

export type AppCloudStartup =
  | { readonly kind: 'ready'; readonly cloud: CloudBackend }
  | { readonly kind: 'unavailable'; readonly reason: CloudUnavailableReason };

interface BuildModule {
  buildAppCloud: (env: Readonly<Record<string, unknown>>) => CloudBackend | null;
}

/**
 * The cloud backend for the live app. Cloud mode is always on (design 16, item 1), so there is no
 * switch: the result is either a backend or the reason there is none. The app never falls back to
 * device storage for worlds. The builder is imported lazily so viem and the cloud repositories stay
 * out of the entry chunk (R-13.2, scripts/boundaries.repo.test.ts).
 */
export async function loadAppCloud(
  env: Readonly<Record<string, unknown>> = import.meta.env,
  load: () => Promise<BuildModule> = () => import('./buildAppCloud'),
): Promise<AppCloudStartup> {
  let module: BuildModule;
  try {
    module = await load();
  } catch {
    return { kind: 'unavailable', reason: 'load_failed' };
  }
  try {
    const cloud = module.buildAppCloud(env);
    return cloud ? { kind: 'ready', cloud } : { kind: 'unavailable', reason: 'not_configured' };
  } catch {
    return { kind: 'unavailable', reason: 'load_failed' };
  }
}
