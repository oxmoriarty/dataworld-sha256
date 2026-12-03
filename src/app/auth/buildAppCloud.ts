/**
 * Builds the cloud backend from the real Supabase client. Loaded only through `loadAppCloud`
 * (a dynamic import), so the Keccak implementation (viem) and the cloud repositories stay out of
 * the entry bundle when the switch is off (R-13.2, scripts/boundaries.repo.test.ts).
 */
import { viemKeccak256 } from '../../adapters/chain/keccak';
import { createCloudBackend } from '../../adapters/cloud/cloudBackend';
import type { CloudTable } from '../../adapters/cloud/cloudClient';
import { getSupabaseClient } from '../../adapters/cloud/supabaseClient';
import type { CloudBackend } from '../../services/cloud/CloudBackend';

/** `null` when Supabase is not configured. */
export function buildAppCloud(env: Readonly<Record<string, unknown>>): CloudBackend | null {
  const client = getSupabaseClient(env, { production: import.meta.env.PROD });
  if (!client.ok) return null;
  const sdk = client.value;
  return createCloudBackend({
    // `tsc` cannot compare the whole recursive query builder with `CloudTable` ("excessively
    // deep"); `cloudClient.types.test.ts` checks the methods the repositories use, group by group.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    client: { from: (table) => sdk.from(table) as unknown as CloudTable },
    storage: { from: (bucket) => sdk.storage.from(bucket) },
    keccak256: viemKeccak256,
    isOnline: () => navigator.onLine,
  });
}
