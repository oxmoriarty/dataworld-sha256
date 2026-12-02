/**
 * E2e-only hook (P5.8): creates a world from a generated benchmark fixture through the signed-in
 * user's repository and registers it in the world store, so the real Explorer renders it. Like the
 * other hooks it exists only in `vite build --mode e2e`; `npm run scan:dist` fails if the hook
 * name or the fixture marker reaches `dist/`.
 *
 * The protected stores live in React context only. The hook finds them by walking the React
 * fiber tree from the root element, which keeps production code free of any test seam.
 */
import { buildGraph } from '../../core/graph/buildGraph';
import { computeScenarioResult } from '../../core/simulation/compare';
import { locationOfNewWorld } from '../../app/worlds/worldLocation';
import type { NewWorld } from '../../core/model/types';
import { scenarioActions, summarizeWorld, worldActions, type ProtectedStores } from '../../state';
import {
  ALL_FIXTURES,
  benchmarkSources,
  FLOW_TYPES,
  generateGraph,
  type GraphFixtureSpec,
} from '../graph-fixtures/generateGraph';

export const E2E_EXPLORER_HOOK_NAME = '__DW_E2E_EXPLORER__';

/** What the applied scenario run holds, so the benchmark can compare it with what is styled. */
export interface E2eScenarioSummary {
  /** Time `computeScenarioResult` took in the page, ms. Not part of the Explorer timings. */
  computeMs: number;
  disrupted: string[];
  affected: string[];
  retains: string[];
  affectedRelationships: string[];
}

export interface E2eCreatedWorld {
  id: string;
  nodes: number;
  scenario?: E2eScenarioSummary;
}

export interface E2eExplorerHook {
  /**
   * Creates and registers a world from the named fixture (`interactive`, `rendering`, `large`).
   * With `applyScenario`, the benchmark disruption (`benchmarkSources`, 50 entities) is computed
   * and set as the active scenario run before the world is registered, so the Explorer opens
   * with the scenario already applied.
   */
  createWorld: (
    fixture: GraphFixtureSpec['name'],
    applyScenario?: boolean,
  ) => Promise<E2eCreatedWorld>;
}

interface Fiber {
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedProps: { value?: unknown } | null;
}

const isStores = (v: unknown): v is ProtectedStores =>
  typeof v === 'object' &&
  v !== null &&
  'repositories' in v &&
  'world' in v &&
  'userId' in v &&
  'destroy' in v;

function findStores(root: Element): ProtectedStores | null {
  const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
  if (!key) return null;
  const container = (root as unknown as Record<string, Fiber | undefined>)[key];
  if (!container) return null;
  const stack: Fiber[] = [container];
  while (stack.length > 0) {
    const f = stack.pop();
    if (!f) continue;
    const value = f.memoizedProps?.value;
    if (isStores(value)) return value;
    if (f.sibling) stack.push(f.sibling);
    if (f.child) stack.push(f.child);
  }
  return null;
}

async function createWorld(
  name: GraphFixtureSpec['name'],
  applyScenario = false,
): Promise<E2eCreatedWorld> {
  const spec = ALL_FIXTURES.find((s) => s.name === name);
  if (!spec) throw new Error(`unknown fixture ${name}`);
  const root = document.getElementById('root');
  const stores = root ? findStores(root) : null;
  if (!stores) throw new Error('protected stores are not mounted (sign in first)');
  const fixture = generateGraph(spec);
  const input: NewWorld = {
    id: crypto.randomUUID(),
    name: `Benchmark ${spec.name} (${String(spec.nodes)} nodes)`,
    sourceLabel: 'Generated benchmark fixture',
    isSynthetic: true,
    schemaVersion: 1,
    flowTypes: FLOW_TYPES,
    entities: fixture.entities,
    relationships: fixture.relationships,
  };
  const result = await stores.repositories.worlds.createWorld(input);
  if (!result.ok) throw new Error(`createWorld failed: ${JSON.stringify(result.error)}`);
  let scenario: E2eScenarioSummary | undefined;
  if (applyScenario) {
    const built = buildGraph({ entities: fixture.entities, relationships: fixture.relationships });
    if (!built.ok) throw new Error('fixture is not a valid graph');
    const disrupted = [...new Set(benchmarkSources(fixture))].sort();
    const t0 = performance.now();
    const computed = computeScenarioResult(built.value.index, disrupted, FLOW_TYPES);
    const computeMs = performance.now() - t0;
    scenarioActions.setActiveRun(stores.scenario, {
      worldId: result.value.id,
      worldRevision: result.value.revision,
      disrupted,
      flowTypes: FLOW_TYPES,
      result: computed,
    });
    const retains = [...computed.alternatives.retainsUpstreamPath]
      .filter(([key, keeps]) => keeps && computed.propagation.affected.includes(key))
      .map(([key]) => key);
    scenario = {
      computeMs,
      disrupted: [...computed.propagation.disrupted],
      affected: [...computed.propagation.affected],
      retains,
      affectedRelationships: [...computed.propagation.affectedRelationships],
    };
  }
  worldActions.addWorld(
    stores.world,
    summarizeWorld(result.value),
    locationOfNewWorld(result.value),
  );
  return { id: result.value.id, nodes: result.value.entities.length, scenario };
}

export function installE2eExplorer(target: Window): void {
  const hook: E2eExplorerHook = { createWorld };
  Object.defineProperty(target, E2E_EXPLORER_HOOK_NAME, { value: hook, configurable: true });
}
