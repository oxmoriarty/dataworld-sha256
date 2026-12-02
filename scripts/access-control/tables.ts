/**
 * One entry per application table (migrations 0001 to 0003). The generated cases in cases.ts
 * run for every entry, and a unit test checks this list against supabase/migrations.
 * Payloads satisfy every CHECK, so a rejection can only come from RLS, grants or triggers.
 */
import type { Row } from './assert.ts';
import type { Seed } from './types.ts';

export interface Gen {
  uuid: () => string;
  hex: (bytes: number) => string;
}

export interface TableSpec {
  table: string;
  /** False for app_notices, which has no owner column. */
  owned: boolean;
  /** Filter that matches the one seeded row of the seed's owner. */
  keyOf: (s: Seed) => Row;
  /** A column the owner may not update, and a value for it. */
  patch: Row;
  /** A change the owner is allowed to make (column grant in 0004). Absent when none is granted. */
  granted?: Row;
  /** A valid new row for `userId`, attached to the parents in `s`. */
  newRow: (userId: string, s: Seed, g: Gen) => Row;
  /**
   * Rows the positive control inserts into the throwaway world BEFORE `newRow`, in order, so the
   * payload's composite foreign keys resolve there. Absent when the parents already exist.
   */
  prerequisites?: (userId: string, s: Seed) => { table: string; row: Row }[];
  /** Update and delete privileges the migrations grant (0004), checked against the behaviour. */
  canUpdate: boolean;
  canDelete: boolean;
}

const addr = (g: Gen): string => `0x${g.hex(20)}`;
const h32 = (g: Gen): string => `0x${g.hex(32)}`;

export const TABLES: TableSpec[] = [
  {
    table: 'worlds',
    owned: true,
    keyOf: (s) => ({ id: s.worldId }),
    patch: { is_synthetic: false },
    granted: { name: 'ac-granted' },
    canUpdate: true,
    canDelete: true,
    newRow: (userId, _s, g) => ({
      id: g.uuid(),
      user_id: userId,
      name: 'ac forged world',
      source_label: 'ac',
      is_synthetic: true,
    }),
  },
  {
    table: 'entities',
    owned: true,
    keyOf: (s) => ({ world_id: s.worldId, key: s.entityKeys[0] }),
    patch: { name: 'ac-changed' },
    canUpdate: false,
    canDelete: false,
    newRow: (userId, s, g) => ({
      world_id: s.openWorldId,
      user_id: userId,
      key: `forged-${g.hex(4)}`,
      type: 't',
      type_label: 'T',
      name: 'ac forged entity',
    }),
  },
  {
    table: 'relationships',
    owned: true,
    keyOf: (s) => ({ world_id: s.worldId, key: s.relationshipKey }),
    patch: { type: 'ac-changed' },
    canUpdate: false,
    canDelete: false,
    // The source and destination keys must exist as entities in the same world.
    prerequisites: (userId, s) =>
      s.entityKeys.map((key) => ({
        table: 'entities',
        row: {
          world_id: s.openWorldId,
          user_id: userId,
          key,
          type: 't',
          type_label: 'T',
          name: 'ac control entity',
        },
      })),
    newRow: (userId, s, g) => ({
      world_id: s.openWorldId,
      user_id: userId,
      key: `forged-${g.hex(4)}`,
      source_key: s.entityKeys[0],
      destination_key: s.entityKeys[1],
      type: 't',
      type_label: 'T',
    }),
  },
  {
    table: 'world_layouts',
    owned: true,
    keyOf: (s) => ({ world_id: s.worldId }),
    patch: { revision: 99 },
    granted: { positions: {} },
    canUpdate: true,
    canDelete: true,
    newRow: (userId, s) => ({ world_id: s.openWorldId, user_id: userId, positions: {} }),
  },
  {
    table: 'scenarios',
    owned: true,
    keyOf: (s) => ({ id: s.scenarioId }),
    patch: { revision: 99 },
    granted: { name: 'ac-granted' },
    canUpdate: true,
    canDelete: true,
    newRow: (userId, s, g) => ({
      id: g.uuid(),
      world_id: s.worldId,
      user_id: userId,
      name: 'ac forged scenario',
    }),
  },
  {
    table: 'scenario_results',
    owned: true,
    keyOf: (s) => ({ id: s.resultId }),
    patch: { result: { changed: true } },
    canUpdate: false,
    canDelete: true,
    newRow: (userId, s, g) => ({
      id: g.uuid(),
      scenario_id: s.scenarioId,
      world_id: s.worldId,
      user_id: userId,
      dataset_hash: h32(g),
      result: {},
    }),
  },
  {
    table: 'impact_reports',
    owned: true,
    keyOf: (s) => ({ id: s.reportId }),
    patch: { report: { changed: true } },
    canUpdate: false,
    canDelete: true,
    newRow: (userId, s, g) => ({
      id: g.uuid(),
      scenario_result_id: s.resultId,
      world_id: s.worldId,
      user_id: userId,
      report: {},
    }),
  },
  {
    table: 'provenance_events',
    owned: true,
    keyOf: (s) => ({ id: s.eventId }),
    patch: { canonical_json: '{"changed":true}' },
    canUpdate: false,
    canDelete: true,
    newRow: (userId, s, g) => ({
      id: g.uuid(),
      user_id: userId,
      world_id: s.worldId,
      event_type: 'dataset_snapshot',
      canonical_json: '{}',
      salt: h32(g),
      event_hash: h32(g),
    }),
  },
  {
    table: 'anchor_transactions',
    owned: true,
    keyOf: (s) => ({ id: s.txId }),
    patch: { tx_hash: `0x${'0'.repeat(64)}` },
    granted: { receipt: 'success' },
    canUpdate: true,
    canDelete: false,
    newRow: (userId, s, g) => ({
      id: g.uuid(),
      event_id: s.eventId,
      user_id: userId,
      contract_address: addr(g),
      submitter_address: addr(g),
      tx_hash: h32(g),
    }),
  },
  {
    table: 'verification_checks',
    owned: true,
    keyOf: (s) => ({ id: s.checkId }),
    patch: { result: 'mismatch' },
    canUpdate: false,
    canDelete: false,
    newRow: (userId, s, g) => ({
      id: g.uuid(),
      event_id: s.eventId,
      user_id: userId,
      contract_address: addr(g),
      submitter_address: addr(g),
      block_number: 1,
      result: 'match',
    }),
  },
  {
    table: 'source_files',
    owned: true,
    keyOf: (s) => ({ id: s.sourceFileId }),
    patch: { sha256: '0'.repeat(64) },
    granted: { upload_state: 'uploaded' },
    canUpdate: true,
    canDelete: true,
    newRow: (userId, s, g) => {
      const id = g.uuid();
      return {
        id,
        world_id: s.worldId,
        user_id: userId,
        role: 'entities',
        original_name: 'forged.csv',
        size_bytes: 1,
        sha256: g.hex(32),
        storage_path: `${userId}/${s.worldId}/${id}.csv`,
      };
    },
  },
  {
    table: 'world_backups',
    owned: true,
    keyOf: (s) => ({ id: s.backupId }),
    patch: { world_name: 'ac-changed' },
    granted: { upload_state: 'uploaded' },
    canUpdate: true,
    canDelete: true,
    newRow: (userId, s, g) => {
      const id = g.uuid();
      return {
        id,
        user_id: userId,
        world_id: s.worldId,
        world_name: 'ac forged backup',
        size_bytes: 1,
        sha256: g.hex(32),
        storage_path: `${userId}/${id}.dataworld.json`,
      };
    },
  },
  {
    table: 'app_notices',
    owned: false,
    keyOf: () => ({ severity: 'info' }),
    patch: { message: 'ac-changed' },
    canUpdate: false,
    canDelete: false,
    newRow: () => ({ message: 'ac forged notice' }),
  },
];

export const BUCKETS = ['source-csv', 'backups'] as const;
