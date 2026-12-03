/**
 * Turns collected world data into the backup file text and its sizes (R-18.1, design 11.1).
 * Compression and SHA-256 are injected, so this stays free of platform code.
 */
import { backupToJson, buildBackup, type BackupFile, type Sha256 } from '../../core/backup';
import type { ProvenanceEvent } from '../../core/model/types';
import { err, ok, type Result } from '../../core/result';
import type { CollectedWorld } from './collectWorld';

export type Gzip = (bytes: Uint8Array) => Promise<Uint8Array>;

export interface PrepareDeps {
  readonly sha256: Sha256;
  readonly gzip: Gzip;
  readonly appVersion: string;
  readonly now: () => number;
}

export interface BackupCounts {
  readonly entities: number;
  readonly relationships: number;
  readonly scenarios: number;
  readonly results: number;
  readonly reports: number;
  readonly events: number;
  readonly transactions: number;
  readonly checks: number;
  readonly positions: number;
}

export interface PreparedBackup {
  readonly file: BackupFile;
  readonly text: string;
  readonly plain: Uint8Array;
  readonly gzipped: Uint8Array;
  readonly filename: string;
  readonly counts: BackupCounts;
  /** Provenance records that carry a transaction still waiting for a receipt. Shown in the UI only. */
  readonly pendingEvents: readonly ProvenanceEvent[];
  /** Entity keys whose stored position was left out (the user chose to export without them). */
  readonly droppedPositions: readonly string[];
}

export type PrepareFailure =
  | { readonly kind: 'out_of_range'; readonly nodes: readonly string[] }
  | { readonly kind: 'invalid'; readonly issues: readonly { field: string; issue: string }[] };

const OUT_OF_RANGE = /^layout\.positions\[(.*)\]$/s;

function slug(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s === '' ? 'world' : s.toLowerCase();
}

export function backupFilename(worldName: string, exportedAt: number, gzip: boolean): string {
  const day = new Date(exportedAt).toISOString().slice(0, 10).replaceAll('-', '');
  return `dataworld-backup-${slug(worldName)}-${day}.json${gzip ? '.gz' : ''}`;
}

export function hasPendingReceipt(event: ProvenanceEvent): boolean {
  return event.transactions.some((t) => t.receipt === 'pending');
}

/**
 * `dropPositions` names entities whose stored position the user agreed to leave out after the
 * builder reported them as out of range.
 */
export async function prepareBackup(
  collected: CollectedWorld,
  deps: PrepareDeps,
  dropPositions: ReadonlySet<string> = new Set(),
): Promise<Result<PreparedBackup, PrepareFailure>> {
  const exportedAt = deps.now();
  const layout: Record<string, readonly [number, number]> = {};
  const dropped: string[] = [];
  for (const key of Object.keys(collected.layout)) {
    const p = collected.layout[key];
    if (p === undefined) continue;
    if (dropPositions.has(key)) dropped.push(key);
    else
      Object.defineProperty(layout, key, {
        value: p,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }
  const built = await buildBackup(
    {
      appVersion: deps.appVersion,
      exportedAt,
      world: collected.world,
      layout: layout,
      scenarios: collected.scenarios,
      results: collected.results,
      reports: collected.reports,
      events: collected.events,
    },
    deps.sha256,
  );
  if (!built.ok) {
    const issues = built.error.issues;
    if (issues.length > 0 && issues.every((i) => i.issue === 'out_of_range')) {
      const nodes = issues.map((i) => OUT_OF_RANGE.exec(i.field)?.[1] ?? '');
      return err({ kind: 'out_of_range', nodes });
    }
    return err({
      kind: 'invalid',
      issues: issues.map((i) => ({ field: i.field, issue: i.issue })),
    });
  }
  const file = built.value;
  const text = backupToJson(file);
  const plain = new TextEncoder().encode(text);
  let gzipped: Uint8Array;
  try {
    gzipped = await deps.gzip(plain);
  } catch {
    return err({ kind: 'invalid', issues: [{ field: '(file)', issue: 'compression_failed' }] });
  }
  return ok({
    file,
    text,
    plain,
    gzipped,
    filename: backupFilename(collected.world.name, exportedAt, false),
    counts: {
      entities: file.entities.length,
      relationships: file.relationships.length,
      scenarios: file.scenarios.length,
      results: file.scenarioResults.length,
      reports: file.reports.length,
      events: file.provenance.length,
      transactions: file.provenance.reduce((n, e) => n + e.transactions.length, 0),
      checks: file.provenance.reduce((n, e) => n + e.verifications.length, 0),
      positions: Object.keys(file.layout.positions).length,
    },
    pendingEvents: collected.events.filter(hasPendingReceipt),
    droppedPositions: dropped,
  });
}

/** `1.2 MB`, `340 kB`, `85 B`: decimal units, one decimal place from kilobytes up. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${String(bytes)} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
