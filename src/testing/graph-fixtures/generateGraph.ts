/**
 * Deterministic benchmark graph generator (P4.3). Test and benchmark code only: it lives under
 * `src/testing`, which the production entry cannot reach, and it writes no files. The same
 * `GraphFixtureSpec` always yields the same entities and relationships, in the same order.
 *
 * Shape (a layered supply chain, not a chain):
 * - Entities are split into 6 tiers (10%, 20%, 30%, 20%, 12%, 8% of the connected entities).
 *   About 1% of all entities are isolated (no relationships at all).
 * - Backbone: every entity outside tier 0 gets one `supplies` relationship from a random entity of
 *   the previous tier, so each entity is reachable from tier 0 along forward flow.
 * - Remaining relationships are placed by preferential attachment: the source is drawn from a
 *   ticket pool per tier, and every pick adds a ticket, so a few entities become hubs. 80% go to
 *   the next tier, 20% skip one or more tiers (cross-tier skips).
 * - A small share (0.5%) are back-edges from a later tier to an earlier one, which creates cycles.
 * - Types: `supplies` 70%, `ships_to` 20% (both flow types) and `audits` 10% (not flow). Audits
 *   may point in any tier direction.
 * - (source, destination, type) is unique, relationship keys are unique, no self-loops.
 */

import type { Entity, Relationship } from '../../core/model/types';

export interface GraphFixtureSpec {
  readonly name: string;
  readonly seed: number;
  readonly nodes: number;
  readonly relationships: number;
}

export interface GraphFixture {
  readonly spec: GraphFixtureSpec;
  readonly entities: readonly Entity[];
  readonly relationships: readonly Relationship[];
  /** Relationship types that count as flow (everything except `audits`). */
  readonly flowTypes: readonly string[];
  /** Keys of the tier-0 entities, in key order. Natural disruption sources. */
  readonly tier0: readonly string[];
}

export const INTERACTIVE_FIXTURE: GraphFixtureSpec = {
  name: 'interactive',
  seed: 0x5eed0500,
  nodes: 500,
  relationships: 1500,
};
export const RENDERING_FIXTURE: GraphFixtureSpec = {
  name: 'rendering',
  seed: 0x5eed2000,
  nodes: 2000,
  relationships: 6000,
};
export const LARGE_FIXTURE: GraphFixtureSpec = {
  name: 'large',
  seed: 0x5eed5000,
  nodes: 5000,
  relationships: 15000,
};
export const ALL_FIXTURES: readonly GraphFixtureSpec[] = [
  INTERACTIVE_FIXTURE,
  RENDERING_FIXTURE,
  LARGE_FIXTURE,
];

/** Appears in every fixture entity description. `npm run scan:dist` fails if it reaches `dist/`. */
export const FIXTURE_MARKER = 'dataworld-graph-fixture';

export const FLOW_TYPES: readonly string[] = ['supplies', 'ships_to'];
const TIER_SHARES = [0.1, 0.2, 0.3, 0.2, 0.12, 0.08];
const TIER_TYPES = ['Raw material', 'Component', 'Assembly', 'Distributor', 'Retailer', 'Customer'];
const ISOLATED_SHARE = 0.01;
const BACK_EDGE_SHARE = 0.005;

/** mulberry32: small seeded PRNG, identical on every engine. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number): string => String(n).padStart(5, '0');

export function generateGraph(spec: GraphFixtureSpec): GraphFixture {
  const rand = mulberry32(spec.seed);
  const int = (n: number): number => Math.floor(rand() * n);

  const isolated = Math.max(1, Math.round(spec.nodes * ISOLATED_SHARE));
  const connected = spec.nodes - isolated;
  const tierSizes = TIER_SHARES.map((s) => Math.round(connected * s));
  tierSizes[tierSizes.length - 1] = connected - tierSizes.slice(0, -1).reduce((a, b) => a + b, 0);

  // Entity i belongs to tier t for connected entities; isolated entities come last.
  const tierStart: number[] = [];
  let at = 0;
  for (const size of tierSizes) {
    tierStart.push(at);
    at += size;
  }
  const entities: Entity[] = [];
  const tierOf: number[] = [];
  tierSizes.forEach((size, t) => {
    for (let i = 0; i < size; i++) {
      const n = entities.length;
      tierOf.push(t);
      entities.push({
        key: `e${pad(n)}`,
        type: `tier${String(t)}`,
        typeLabel: TIER_TYPES[t] ?? 'Entity',
        name: `Entity ${pad(n)}`,
        description: FIXTURE_MARKER,
        attributes: {},
      });
    }
  });
  for (let i = 0; i < isolated; i++) {
    const n = entities.length;
    tierOf.push(-1);
    entities.push({
      key: `e${pad(n)}`,
      type: 'isolated',
      typeLabel: 'Isolated',
      name: `Entity ${pad(n)}`,
      description: FIXTURE_MARKER,
      attributes: {},
    });
  }

  const relationships: Relationship[] = [];
  const seen = new Set<string>();
  const pools: number[][] = tierSizes.map((size, t) =>
    Array.from({ length: size }, (_, i) => (tierStart[t] ?? 0) + i),
  );
  const pickInTier = (t: number): number => {
    const pool = pools[t] ?? [];
    const chosen = pool[int(pool.length)] ?? 0;
    pool.push(chosen);
    return chosen;
  };
  const randomInTier = (t: number): number => (tierStart[t] ?? 0) + int(tierSizes[t] ?? 1);
  const pickType = (): string => {
    const r = rand();
    return r < 0.7 ? 'supplies' : r < 0.9 ? 'ships_to' : 'audits';
  };
  const add = (source: number, destination: number, type: string): boolean => {
    if (source === destination) return false;
    const id = `${String(source)}>${String(destination)}:${type}`;
    if (seen.has(id)) return false;
    seen.add(id);
    relationships.push({
      key: `r${pad(relationships.length)}`,
      type,
      typeLabel: type,
      source: `e${pad(source)}`,
      destination: `e${pad(destination)}`,
      attributes: {},
    });
    return true;
  };

  // Backbone: every non-root entity has a supplier in the previous tier.
  for (let t = 1; t < tierSizes.length; t++) {
    for (let i = 0; i < (tierSizes[t] ?? 0); i++) {
      add(pickInTier(t - 1), (tierStart[t] ?? 0) + i, 'supplies');
    }
  }

  const backEdges = Math.round(spec.relationships * BACK_EDGE_SHARE);
  const forwardTarget = spec.relationships - backEdges;
  const lastTier = tierSizes.length - 1;
  while (relationships.length < forwardTarget) {
    const type = pickType();
    if (type === 'audits') {
      const a = pickInTier(int(tierSizes.length));
      const b = randomInTier(int(tierSizes.length));
      add(a, b, type);
      continue;
    }
    const from = int(lastTier);
    const skip = rand() < 0.8 ? 1 : 2 + int(lastTier);
    const to = Math.min(lastTier, from + skip);
    add(pickInTier(from), randomInTier(to), type);
  }
  while (relationships.length < spec.relationships) {
    const from = 1 + int(lastTier);
    const to = int(from);
    add(pickInTier(from), randomInTier(to), 'supplies');
  }

  return {
    spec,
    entities,
    relationships,
    flowTypes: FLOW_TYPES,
    tier0: entities.slice(0, tierSizes[0]).map((e) => e.key),
  };
}

/** Evenly spread tier-0 keys used as multi-source BFS input by the benchmarks. */
export function benchmarkSources(fixture: GraphFixture, count = 50): string[] {
  const step = Math.max(1, Math.floor(fixture.tier0.length / count));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const key = fixture.tier0[i * step];
    if (key !== undefined) out.push(key);
  }
  return out;
}
