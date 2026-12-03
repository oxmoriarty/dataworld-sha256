/**
 * Test support only: stores a world with every kind of record through a repository set, the way
 * the app would have, and returns what was stored. Used by the backup export and restore tests.
 */
import { computeDatasetHash } from '../core/events';
import type { NewScenario, NewWorld, ProvenanceEvent, Scenario, World } from '../core/model/types';
import type { RepositorySet } from '../services/repositories';
import { referenceKeccak256 } from './referenceKeccak';
import { sampleInput } from './backupFixtures';
import { makeEvent, makeTransaction, makeVerification } from './repository-contract';

export interface SeedOptions {
  readonly worldId?: string;
  readonly name?: string;
  /** Ids of the scenario, result and report. */
  readonly ids?: { readonly scenario: string; readonly result: string; readonly report: string };
  /** Makes the id of an event, transaction or check from a label (UUIDs for the cloud). */
  readonly idOf?: (label: string) => string;
  readonly layout?: Readonly<Record<string, readonly [number, number]>>;
}

export interface Seeded {
  readonly world: World;
  readonly scenarioId: string;
  readonly resultId: string;
  readonly reportId: string;
  readonly events: readonly ProvenanceEvent[];
}

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }, what: string): T {
  if (!r.ok) throw new Error(`seed failed: ${what} ${JSON.stringify(r.error)}`);
  return r.value;
}

/** A world with a scenario, a saved result, a report, a layout and two provenance records. */
export async function seedWorld(repos: RepositorySet, options: SeedOptions = {}): Promise<Seeded> {
  const worldId = options.worldId ?? 'world-1';
  const idOf = options.idOf ?? ((label: string) => label);
  const ids = options.ids ?? { scenario: 'scenario-1', result: 'result-1', report: 'report-1' };
  const base = sampleInput();
  const rest: Partial<World> = { ...base.world };
  Reflect.deleteProperty(rest, 'revision');
  Reflect.deleteProperty(rest, 'createdAt');
  const datasetHash = computeDatasetHash(base.world, referenceKeccak256);
  if (!datasetHash.ok) throw new Error('seed: dataset hash');
  const newWorld: NewWorld = {
    ...(rest as NewWorld),
    id: worldId,
    name: options.name ?? base.world.name,
    datasetHash: datasetHash.value,
  };
  const world = must(await repos.worlds.createWorld(newWorld), 'world');
  const scenarioSrc = base.scenarios[0];
  const resultSrc = base.results[0];
  const reportSrc = base.reports[0];
  if (!scenarioSrc || !resultSrc || !reportSrc) throw new Error('fixture');
  const scenario: Partial<Scenario> = { ...scenarioSrc };
  Reflect.deleteProperty(scenario, 'revision');
  must(
    await repos.scenarios.createScenario({
      ...(scenario as NewScenario),
      id: ids.scenario,
      worldId,
    }),
    'scenario',
  );
  must(
    await repos.results.saveResult({
      ...resultSrc,
      id: ids.result,
      worldId,
      scenarioId: ids.scenario,
    }),
    'result',
  );
  must(
    await repos.reports.saveReport({
      ...reportSrc,
      id: ids.report,
      worldId,
      scenarioResultId: ids.result,
    }),
    'report',
  );
  if (options.layout) {
    must(await repos.layouts.applyLayout(worldId, options.layout, 0), 'layout');
  }
  const one = must(
    await repos.provenance.appendEvent(makeEvent('1', { worldId, id: idOf(`${worldId}-event-1`) })),
    'event 1',
  );
  must(
    await repos.provenance.addTransaction(
      one.id,
      makeTransaction('1', { id: idOf(`${worldId}-tx-1`), receipt: 'success', blockNumber: '100' }),
    ),
    'tx',
  );
  must(
    await repos.provenance.addVerification(
      one.id,
      makeVerification('1', { id: idOf(`${worldId}-c-1`) }),
    ),
    'check',
  );
  const two = must(
    await repos.provenance.appendEvent(makeEvent('2', { worldId, id: idOf(`${worldId}-event-2`) })),
    'event 2',
  );
  must(
    await repos.provenance.addTransaction(
      two.id,
      makeTransaction('2', { id: idOf(`${worldId}-tx-2`), receipt: 'pending' }),
    ),
    'tx 2',
  );
  const events = must(await repos.provenance.listEvents({ worldId }), 'events').events;
  return {
    world,
    scenarioId: ids.scenario,
    resultId: ids.result,
    reportId: ids.report,
    events,
  };
}
