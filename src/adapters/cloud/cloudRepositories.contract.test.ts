import { aliasIds, createFakeCloud } from '../../testing/fakeCloud';
import { runRepositoryContracts } from '../../testing/repository-contract';

// The shared contract suite, run unchanged against the cloud repositories on the in-memory fake.
// The fake is a model of the SQL, not the real project (see src/testing/fakeSupabase.ts).
runRepositoryContracts('cloud (fake client)', () => aliasIds(createFakeCloud().repos));

// Results without `order(...)` come back reversed here, so a repository that relied on the
// unspecified order of an unordered query would fail.
runRepositoryContracts('cloud (fake client, reversed unordered results)', () =>
  aliasIds(createFakeCloud({ fake: { unorderedOrder: 'reverse' } }).repos),
);
