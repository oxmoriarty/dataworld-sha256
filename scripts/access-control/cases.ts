/** The full case list. Order matters only in that destructive lifecycle cases run last. */
import { behaviourCases } from './cases-behaviour.ts';
import { storageCases } from './cases-storage.ts';
import { tableCases } from './cases-tables.ts';
import type { AccessCase, ManualCase } from './types.ts';

export function allCases(): AccessCase[] {
  const behaviour = behaviourCases();
  const isLifecycle = (c: AccessCase): boolean =>
    c.id.startsWith('cascade.') || c.id.startsWith('setnull.') || c.id.startsWith('nocount.');
  return [
    ...tableCases(),
    ...storageCases(),
    ...behaviour.filter((c) => !isLifecycle(c)),
    ...behaviour.filter(isLifecycle),
  ];
}

/** Checks the harness does not perform. Listed so nothing is silently skipped. */
export const MANUAL_CASES: ManualCase[] = [
  {
    id: 'manual.catalog_sql',
    description:
      'Catalog checks: RLS on every table, no anon or PUBLIC policy, anon holds no table privilege, no SECURITY DEFINER function, triggers present, no counting trigger, private buckets, three storage.objects policies',
    reason:
      'PostgREST cannot read pg_catalog and no SQL function may be added. Run supabase/verification/catalog_checks.sql in the SQL Editor and compare with the expected results in its comments (R-19.1 AC3).',
  },
  {
    id: 'manual.route_guard_browser',
    description: 'Every protected route redirects without a session and shows no application UI',
    reason:
      'Needs a browser. Covered by the Playwright route-guard tests (R-13.2 AC7, R-19.1 AC6).',
  },
  {
    id: 'manual.multi_tab_session',
    description: 'A login, logout or switch in one tab is reflected in other tabs within seconds',
    reason: 'Needs two browser tabs (R-13.3 AC7).',
  },
  {
    id: 'manual.account_switch_local_data',
    description: "A different user never sees the previous user's IndexedDB data, outbox or cache",
    reason: 'Browser storage is outside this harness (R-13.3 AC5, R-16.7).',
  },
  {
    id: 'manual.deployed_configuration',
    description:
      'Repeat the key-only and cross-user checks with the URL and publishable key the deployed app uses',
    reason:
      'Release step for the owner (R-19.1 AC7). Run the suite with those values in the environment.',
  },
  {
    id: 'manual.user_delete_cascade',
    description: 'Deleting an auth account removes all of its rows (user_id foreign keys cascade)',
    reason:
      'Exercised implicitly by the final cleanup of the two test accounts, which the suite cannot observe afterwards. Confirm in the dashboard that no test rows remain.',
  },
];
