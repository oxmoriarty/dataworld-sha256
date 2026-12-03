/**
 * Backup file, format v1 (design 11.1 as amended by 16.8).
 *
 * One file holds one world. Ids of the world are not in the file, so scenarios, results, reports
 * and events carry no `worldId`; links between them (`scenarioId`, `scenarioResultId`) use the ids
 * written in the file and are replaced by new ids on restore. `sourceFiles` is not part of v1: the
 * builder never writes it and the validator rejects a file that contains it.
 */
import type {
  AnchorTx,
  Entity,
  Hex,
  JsonObject,
  ProvenanceEventType,
  Relationship,
  ScenarioChange,
  VerificationCheck,
} from '../model/types';

export const BACKUP_FORMAT = 'dataworld.backup';
export const BACKUP_VERSION = 1;

export interface BackupWorld {
  readonly name: string;
  readonly description?: string;
  readonly sourceLabel: string;
  readonly isSynthetic: boolean;
  readonly flowTypes: readonly string[];
  readonly datasetHash?: Hex;
  readonly schemaVersion: 1;
}

export interface BackupScenario {
  readonly id: string;
  readonly name: string;
  readonly changes: readonly ScenarioChange[];
  readonly flowTypes: readonly string[];
}

export interface BackupScenarioResult {
  readonly id: string;
  readonly scenarioId: string;
  readonly datasetHash: Hex;
  /** Epoch milliseconds. */
  readonly computedAt: number;
  /** The codec JSON (`format: 1`). */
  readonly result: JsonObject;
}

export interface BackupReport {
  readonly id: string;
  readonly scenarioResultId: string;
  /** Epoch milliseconds. */
  readonly createdAt: number;
  /** The codec JSON (`format: 1`). */
  readonly report: JsonObject;
}

export interface BackupEvent {
  readonly id: string;
  readonly eventType: ProvenanceEventType;
  readonly entityKey?: string;
  readonly schemaVersion: 1;
  readonly canonicalJson: string;
  readonly salt: Hex;
  readonly eventHash: Hex;
  /** Unix seconds, as stored on the event. */
  readonly createdAt: number;
  /** Every field the `AnchorTx` validator knows, as stored. */
  readonly transactions: readonly AnchorTx[];
  /** Every field the `VerificationCheck` validator knows, as stored. */
  readonly verifications: readonly VerificationCheck[];
}

/** Positions of manually moved nodes. Whole numbers: the checksum uses canonical JSON (integers only). */
export type BackupPositions = Readonly<Record<string, readonly [number, number]>>;

export interface BackupBody {
  readonly format: typeof BACKUP_FORMAT;
  readonly version: typeof BACKUP_VERSION;
  /** Epoch milliseconds. */
  readonly exportedAt: number;
  /** A label such as `0.0.0+56a6d91`. Not a security check. */
  readonly appVersion: string;
  readonly world: BackupWorld;
  readonly entities: readonly Entity[];
  readonly relationships: readonly Relationship[];
  readonly layout: { readonly positions: BackupPositions };
  readonly scenarios: readonly BackupScenario[];
  readonly scenarioResults: readonly BackupScenarioResult[];
  readonly reports: readonly BackupReport[];
  readonly provenance: readonly BackupEvent[];
}

export interface BackupFile extends BackupBody {
  /** SHA-256 (64 lower-case hex) of the canonical JSON of every other member. Detects corruption only. */
  readonly checksum: string;
}

/** SHA-256 of raw bytes as 64 lower-case hex digits. Injected: core has no crypto. */
export type Sha256 = (data: Uint8Array) => Promise<string>;
