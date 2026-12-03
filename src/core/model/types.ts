/** Core domain types (design 4.1). Independent of every adapter. */

export type Hex = `0x${string}`;
export type Address = `0x${string}`;

export type Attributes = Readonly<Record<string, string>>;

export interface Entity {
  readonly key: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly name: string;
  readonly description?: string;
  readonly attributes: Attributes;
}

export interface Relationship {
  readonly key: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly source: string;
  readonly destination: string;
  readonly attributes: Attributes;
}

export interface World {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly sourceLabel: string;
  readonly isSynthetic: boolean;
  readonly schemaVersion: 1;
  readonly flowTypes: readonly string[];
  readonly entities: readonly Entity[];
  readonly relationships: readonly Relationship[];
  readonly datasetHash?: Hex;
  readonly createdAt: number;
  readonly revision: number;
}

export interface ScenarioChange {
  readonly kind: 'set_state';
  readonly entityKey: string;
  readonly state: 'offline';
}

export interface Scenario {
  readonly id: string;
  readonly worldId: string;
  readonly name: string;
  readonly changes: readonly ScenarioChange[];
  readonly flowTypes: readonly string[];
  readonly revision: number;
}

export type ProvenanceEventType = 'scenario_report' | 'entity_state_change' | 'dataset_snapshot';
export type Receipt = 'pending' | 'success' | 'reverted' | 'dropped';
export type TerminalReceipt = Exclude<Receipt, 'pending'>;

export interface AnchorTx {
  readonly id: string;
  readonly txHash: Hex;
  readonly chainId: 84532;
  readonly contract: Address;
  readonly submitter: Address;
  readonly submittedAt: number;
  readonly receipt: Receipt;
  readonly blockNumber?: string;
  readonly restored?: boolean;
}

export interface VerificationCheck {
  readonly id: string;
  readonly checkedAt: number;
  readonly chainId: 84532;
  readonly contract: Address;
  readonly submitter: Address;
  readonly blockNumber: string;
  readonly result: 'match' | 'mismatch' | 'not_found';
  readonly onchainTimestamp?: string;
  /**
   * true only for a historical check imported by a restore (R-18.4). Absent means false (a check
   * made in this environment). A restored check is history: it is never a fresh, independently
   * confirmed verification, and restoring it does not re-verify anything on Base Sepolia.
   */
  readonly restored?: boolean;
}

export interface ProvenanceEvent {
  readonly id: string;
  readonly type: ProvenanceEventType;
  readonly worldId: string | null;
  readonly entityKey?: string;
  readonly schemaVersion: 1;
  readonly canonicalJson: string;
  readonly salt: Hex;
  readonly eventHash: Hex;
  readonly createdAt: number;
  readonly transactions: readonly AnchorTx[];
  readonly verifications: readonly VerificationCheck[];
}

/** Input types. Server-assigned fields are omitted. */
export type NewWorld = Omit<World, 'revision' | 'createdAt'>;

export type WorldSummary = Omit<World, 'entities' | 'relationships'> & {
  readonly entityCount: number;
  readonly relationshipCount: number;
};

export interface WorldMetadataPatch {
  readonly name?: string;
  /** `null` clears the description. */
  readonly description?: string | null;
  readonly flowTypes?: readonly string[];
}

/** Manually moved nodes only: entity key to [x, y] (top-left, flow coordinates). */
export type StoredPositions = Readonly<Record<string, readonly [number, number]>>;

/** The layout overrides of one world (design 4.1). Revision 0 means nothing was ever stored. */
export interface StoredLayout {
  readonly worldId: string;
  readonly positions: StoredPositions;
  readonly revision: number;
  /** The layout before the latest change. Absent until a change has replaced a stored layout. */
  readonly previous?: { readonly positions: StoredPositions; readonly revision: number };
}

export type NewScenario = Omit<Scenario, 'revision'>;

export interface ScenarioPatch {
  readonly name?: string;
  readonly changes?: readonly ScenarioChange[];
  readonly flowTypes?: readonly string[];
}

export type NewProvenanceEvent = Omit<
  ProvenanceEvent,
  'createdAt' | 'transactions' | 'verifications'
>;

export interface ReceiptUpdate {
  readonly receipt: TerminalReceipt;
  readonly blockNumber?: string;
}

/** A JSON value as stored in a `jsonb` column. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = Readonly<Record<string, JsonValue>>;

/**
 * A persisted scenario result (design 16.7, table `scenario_results`). `result` is the JSON
 * written by the core records codec (`format: 1`, at most 1 MiB). Insert-only.
 */
export interface StoredScenarioResult {
  readonly id: string;
  readonly worldId: string;
  readonly scenarioId: string;
  readonly datasetHash: Hex;
  /** Epoch milliseconds supplied by the caller. */
  readonly computedAt: number;
  readonly result: JsonObject;
}

/**
 * A persisted impact report (design 16.7, table `impact_reports`). Always linked to a stored
 * scenario result. `report` is the codec JSON (`format: 1`, at most 1 MiB). Insert-only.
 */
export interface StoredReport {
  readonly id: string;
  readonly worldId: string;
  readonly scenarioResultId: string;
  /** Epoch milliseconds supplied by the caller. */
  readonly createdAt: number;
  readonly report: JsonObject;
}
