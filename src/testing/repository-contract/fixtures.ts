import { hashCanonicalJson } from '../../core/events';
import { referenceKeccak256 } from '../referenceKeccak';
import type {
  AnchorTx,
  Hex,
  NewProvenanceEvent,
  NewScenario,
  NewWorld,
  StoredReport,
  StoredScenarioResult,
  VerificationCheck,
} from '../../core/model/types';

const ADDRESS_A: Hex = `0x${'a'.repeat(40)}`;
const ADDRESS_B: Hex = `0x${'b'.repeat(40)}`;

/** A 32-byte hash made from one hex digit, e.g. hash('1'). */
export function hash(digit: string): Hex {
  return `0x${digit.repeat(64)}`;
}

function attrs(values: Record<string, string>): Record<string, string> {
  return Object.assign(Object.create(null) as Record<string, string>, values);
}

export function makeWorld(overrides: Partial<NewWorld> = {}): NewWorld {
  return {
    id: 'world-1',
    name: 'Test world',
    description: 'A small supply chain',
    sourceLabel: 'Sample copy',
    isSynthetic: true,
    schemaVersion: 1,
    flowTypes: ['goods'],
    entities: [
      {
        key: 'a',
        type: 'supplier',
        typeLabel: 'Supplier',
        name: 'Alpha',
        attributes: attrs({ region: 'north' }),
      },
      { key: 'b', type: 'factory', typeLabel: 'Factory', name: 'Beta', attributes: attrs({}) },
      { key: 'c', type: 'store', typeLabel: 'Store', name: 'Gamma', attributes: attrs({}) },
    ],
    relationships: [
      {
        key: 'r1',
        type: 'supplies',
        typeLabel: 'Supplies',
        source: 'a',
        destination: 'b',
        attributes: attrs({}),
      },
      {
        key: 'r2',
        type: 'supplies',
        typeLabel: 'Supplies',
        source: 'b',
        destination: 'c',
        attributes: attrs({}),
      },
    ],
    ...overrides,
  };
}

export function makeScenario(overrides: Partial<NewScenario> = {}): NewScenario {
  return {
    id: 'scenario-1',
    worldId: 'world-1',
    name: 'Alpha offline',
    changes: [{ kind: 'set_state', entityKey: 'a', state: 'offline' }],
    flowTypes: ['goods'],
    ...overrides,
  };
}

/**
 * The real event hash of a canonical JSON text. Events in the fixtures carry genuine hashes
 * because the cloud repository recomputes `keccak256(canonicalJson)` on write and on every load.
 */
export function eventHashOf(canonicalJson: string): Hex {
  const h = hashCanonicalJson(canonicalJson, referenceKeccak256);
  if (!h.ok) throw new Error('fixture canonical JSON cannot be hashed');
  return h.value;
}

/** `digit` makes the id and event hash unique: makeEvent('1') and makeEvent('2') never collide. */
export function makeEvent(
  digit = '1',
  overrides: Partial<NewProvenanceEvent> = {},
): NewProvenanceEvent {
  return {
    id: `event-${digit}`,
    type: 'scenario_report',
    worldId: 'world-1',
    schemaVersion: 1,
    canonicalJson: `{"n":"${digit}"}`,
    salt: `0x${'11'.repeat(32)}`,
    eventHash: eventHashOf(`{"n":"${digit}"}`),
    ...overrides,
  };
}

export function makeTransaction(digit = '1', overrides: Partial<AnchorTx> = {}): AnchorTx {
  return {
    id: `tx-${digit}`,
    txHash: hash(digit),
    chainId: 84532,
    contract: ADDRESS_A,
    submitter: ADDRESS_B,
    submittedAt: 1000,
    receipt: 'pending',
    ...overrides,
  };
}

export function makeVerification(
  digit = '1',
  overrides: Partial<VerificationCheck> = {},
): VerificationCheck {
  return {
    id: `check-${digit}`,
    // Distinct per digit: checks with equal times have no defined order in a database.
    checkedAt: 2000 + (Number.parseInt(digit, 10) || 0),
    chainId: 84532,
    contract: ADDRESS_A,
    submitter: ADDRESS_B,
    blockNumber: '123',
    result: 'match',
    ...overrides,
  };
}

export function makeStoredResult(
  overrides: Partial<StoredScenarioResult> = {},
): StoredScenarioResult {
  return {
    id: 'result-1',
    worldId: 'world-1',
    scenarioId: 'scenario-1',
    datasetHash: hash('a'),
    computedAt: 5000,
    result: { format: 1, disrupted: ['a'], note: 'x' },
    ...overrides,
  };
}

export function makeStoredReport(overrides: Partial<StoredReport> = {}): StoredReport {
  return {
    id: 'report-1',
    worldId: 'world-1',
    scenarioResultId: 'result-1',
    createdAt: 6000,
    report: { format: 1, title: 'Report' },
    ...overrides,
  };
}
