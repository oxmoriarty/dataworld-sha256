import { describe, expect, it } from 'vitest';
import { exportWorldCsv } from '../../core/export';
import type { World } from '../../core/model/types';
import { FLOW_TYPES, LARGE_FIXTURE, generateGraph } from './generateGraph';

describe('exporting a world above the Explorer render threshold (R-4.10 AC4)', () => {
  it('exports every entity and relationship of the 5,000-node fixture', () => {
    const f = generateGraph(LARGE_FIXTURE);
    const world: World = {
      id: 'large',
      name: 'Large',
      sourceLabel: 'fixture',
      isSynthetic: true,
      schemaVersion: 1,
      flowTypes: FLOW_TYPES,
      entities: f.entities,
      relationships: f.relationships,
      createdAt: 0,
      revision: 1,
    };
    const { entitiesCsv, relationshipsCsv } = exportWorldCsv(world);
    const lines = (t: string) => t.split(/\r?\n/).filter((l) => l !== '').length;
    expect(lines(entitiesCsv)).toBeGreaterThanOrEqual(f.entities.length + 1);
    expect(lines(relationshipsCsv)).toBeGreaterThanOrEqual(f.relationships.length + 1);
  });
});
