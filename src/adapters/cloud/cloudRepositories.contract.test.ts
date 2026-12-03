import { aliasIds, createFakeCloud, uuidFor } from '../../testing/fakeCloud';
import type { FakeSupabase } from '../../testing/fakeSupabase';
import { runRepositoryContracts, type BadRecordHooks } from '../../testing/repository-contract';
import type { RepositorySet } from '../../services/repositories';

// The shared contract suite, run unchanged against the cloud repositories on the in-memory fake.
// The fake is a model of the SQL, not the real project (see src/testing/fakeSupabase.ts).
const backends = new WeakMap<RepositorySet, FakeSupabase>();

function make(options: Parameters<typeof createFakeCloud>[0] = {}): RepositorySet {
  const cloud = createFakeCloud(options);
  const set = aliasIds(cloud.repos);
  backends.set(set, cloud.backend);
  return set;
}

const backendOf = (set: RepositorySet): FakeSupabase => {
  const b = backends.get(set);
  if (!b) throw new Error('unknown set');
  return b;
};

// Rows damaged behind the repository's back, as corrupt storage or an administrator could.
const hooks: BadRecordHooks = {
  damageResult: (set, id) => {
    backendOf(set).tamper(
      'scenario_results',
      (r) => r.id === uuidFor(id),
      (r) => ({ ...r, result: { format: 9 } }),
    );
  },
  damageReport: (set, id) => {
    backendOf(set).tamper(
      'impact_reports',
      (r) => r.id === uuidFor(id),
      (r) => ({ ...r, report: { format: 9 } }),
    );
  },
  damageEvent: (set, id) => {
    backendOf(set).tamper(
      'provenance_events',
      (r) => r.id === uuidFor(id),
      (r) => ({ ...r, event_hash: 'not-a-hash' }),
    );
  },
};

runRepositoryContracts('cloud (fake client)', () => make(), hooks);

// Results without `order(...)` come back reversed here, so a repository that relied on the
// unspecified order of an unordered query would fail.
runRepositoryContracts(
  'cloud (fake client, reversed unordered results)',
  () => make({ fake: { unorderedOrder: 'reverse' } }),
  hooks,
);
