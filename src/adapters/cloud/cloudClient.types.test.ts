import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CloudQuery, CloudResponse } from './cloudClient';
import type { CloudStorage } from './cloudStorage';

type Filters = Pick<CloudQuery, 'eq' | 'in' | 'is'>;
type Transforms = Pick<CloudQuery, 'select' | 'order' | 'range'>;
type Terminals = Pick<CloudQuery, 'single' | 'maybeSingle'>;

describe('CloudClient', () => {
  it('is satisfied by the real query builders, in parts (checked at compile time)', () => {
    // Compile-time assertions only: no client is created and nothing touches the network.
    // TypeScript cannot compare the whole recursive builder type ("excessively deep"), so each
    // group of methods is checked against every builder the repositories start from.
    const check = (real: SupabaseClient): void => {
      const table = real.from('worlds');
      const builders = [
        table.select('*'),
        table.insert({}),
        table.update({}),
        table.delete(),
      ] as const;
      for (const b of builders) {
        const filters: Filters = b;
        const transforms: Transforms = b;
        const terminals: Terminals = b;
        const thenable: PromiseLike<CloudResponse> = b;
        expect([filters, transforms, terminals, thenable]).toBeDefined();
      }
    };
    expect(typeof check).toBe('function');
  });

  it('has a Storage slice that the real Storage client provides (checked at compile time)', () => {
    const check = (real: SupabaseClient): void => {
      const storage: CloudStorage = { from: (bucket) => real.storage.from(bucket) };
      expect(storage).toBeDefined();
    };
    expect(typeof check).toBe('function');
  });
});
