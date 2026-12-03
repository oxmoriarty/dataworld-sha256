/** Test support only: a small world with every kind of record, and a SHA-256 for tests. */
import { createHash } from 'node:crypto';
import { buildGraph } from '../core/graph';
import { createAttributes } from '../core/model/serialize';
import type {
  Entity,
  ProvenanceEvent,
  Relationship,
  Scenario,
  StoredReport,
  StoredScenarioResult,
  World,
} from '../core/model/types';
import { encodeReport, encodeScenarioResult } from '../core/records';
import { buildReport } from '../core/report';
import { computeScenarioResult } from '../core/simulation';
import type { BackupInput } from '../core/backup/build';
import type { Sha256 } from '../core/backup/types';

export const sha256: Sha256 = (data) =>
  Promise.resolve(createHash('sha256').update(data).digest('hex'));

const ent = (key: string, type: string, extra: Record<string, string> = {}): Entity => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  name: `Name ${key}`,
  attributes: createAttributes(extra),
});
const rel = (key: string, source: string, destination: string): Relationship => ({
  key,
  type: 'flow',
  typeLabel: 'Flow',
  source,
  destination,
  attributes: createAttributes({}),
});

export const HASH_A = `0x${'a'.repeat(64)}` as const;
const ADDRESS = `0x${'b'.repeat(40)}` as const;

export function sampleWorld(overrides: Partial<World> = {}): World {
  return {
    id: 'world-1',
    name: 'Backup world',
    description: 'A world for backup tests',
    sourceLabel: 'CSV import',
    isSynthetic: true,
    schemaVersion: 1,
    flowTypes: ['flow'],
    entities: [
      ent('a', 'supplier', { region: 'north', note: 'ünï' }),
      ent('b', 'factory'),
      ent('c', 'store'),
    ],
    relationships: [rel('r1', 'a', 'b'), rel('r2', 'b', 'c')],
    datasetHash: HASH_A,
    createdAt: 1000,
    revision: 3,
    ...overrides,
  };
}

export function sampleInput(world: World = sampleWorld()): BackupInput {
  const built = buildGraph(world);
  if (!built.ok) throw new Error('graph');
  const run = computeScenarioResult(built.value.index, ['b'], ['flow']);
  const resultJson = encodeScenarioResult(run);
  const reportJson = encodeReport(
    buildReport(world, { scenarioId: 'scenario-1', generatedAt: 5 }, run),
  );
  if (!resultJson.ok || !reportJson.ok) throw new Error('codec');
  const scenario: Scenario = {
    id: 'scenario-1',
    worldId: world.id,
    name: 'B offline',
    changes: [{ kind: 'set_state', entityKey: 'b', state: 'offline' }],
    flowTypes: ['flow'],
    revision: 2,
  };
  const result: StoredScenarioResult = {
    id: 'result-1',
    worldId: world.id,
    scenarioId: 'scenario-1',
    datasetHash: HASH_A,
    computedAt: 2000,
    result: resultJson.value,
  };
  const report: StoredReport = {
    id: 'report-1',
    worldId: world.id,
    scenarioResultId: 'result-1',
    createdAt: 3000,
    report: reportJson.value,
  };
  const event: ProvenanceEvent = {
    id: 'event-1',
    type: 'scenario_report',
    worldId: world.id,
    schemaVersion: 1,
    canonicalJson: '{"domain":"dataworld.event","n":1}',
    salt: `0x${'11'.repeat(32)}`,
    eventHash: `0x${'22'.repeat(32)}`,
    createdAt: 1_700_000_000,
    transactions: [
      {
        id: 'tx-1',
        txHash: `0x${'33'.repeat(32)}`,
        chainId: 84532,
        contract: ADDRESS,
        submitter: `0x${'c'.repeat(40)}`,
        submittedAt: 1_700_000_100,
        receipt: 'success',
        blockNumber: '123456',
      },
      {
        id: 'tx-2',
        txHash: `0x${'44'.repeat(32)}`,
        chainId: 84532,
        contract: ADDRESS,
        submitter: `0x${'c'.repeat(40)}`,
        submittedAt: 1_700_000_200,
        receipt: 'pending',
        restored: true,
      },
    ],
    verifications: [
      {
        id: 'check-1',
        checkedAt: 1_700_000_300,
        chainId: 84532,
        contract: ADDRESS,
        submitter: `0x${'c'.repeat(40)}`,
        blockNumber: '123457',
        result: 'match',
        onchainTimestamp: '1700000050',
        restored: false,
      },
    ],
  };
  return {
    appVersion: '0.0.0+56a6d91',
    exportedAt: 1_800_000_000_000,
    world,
    layout: { a: [10.4, -20.6], b: [0, 5] },
    scenarios: [scenario],
    results: [result],
    reports: [report],
    events: [event],
  };
}
