/**
 * Revision conflicts on world metadata and scenarios (design 5.4, R-17.4 AC1, AC6).
 *
 * An update is sent with the revision this device last saw (`baseRevision`). When the cloud is at
 * another revision and does not hold the change already, the handler answers `conflict` and the
 * runner holds the operation (`blocked`, `revision_conflict`) with every later change to the same
 * record. The user sees both versions and chooses:
 *
 * - **Keep mine**: the held changes are sent again on top of the cloud's current revision. Only the
 *   fields this device changed are written; the cloud keeps its values for the others.
 * - **Use cloud version**: the held changes are dropped and the record goes back to the cloud's
 *   version at the next pull.
 * - **Keep both** (scenarios only): this device's version is saved as a new scenario, then the
 *   original goes back to the cloud's version.
 *
 * Only revisions decide anything here. No clock of this device is read or compared, and the
 * cloud's own timestamps are never shown as an ordering.
 */
import type { Scenario, ScenarioChange, WorldSummary } from '../../core/model/types';
import { NAME_MAX } from '../../core/model/validate';
import type { RepositorySet } from '../repositories';
import type { OperationKind, OutboxOperation } from './operations';
import type { LocalSyncStore } from './ports';
import { dependenciesOf, malformed } from './registry';

export type ConflictSubject = 'world' | 'scenario';
export type ConflictChoice = 'mine' | 'cloud' | 'both';

/** One held record: the first operation that met the conflict and the later changes behind it. */
export interface RevisionConflict {
  readonly subject: ConflictSubject;
  /** `world:<id>` or `scenario:<id>`. */
  readonly key: string;
  readonly id: string;
  readonly worldId: string;
  /** The operation that met the conflict. */
  readonly seq: number;
  /** The changes held for this record, in order (the first one is `seq`). */
  readonly operations: readonly OutboxOperation[];
}

const UPDATE_KINDS: readonly OperationKind[] = ['world.update_meta', 'scenario.upsert'];

function isUpdate(op: OutboxOperation): boolean {
  if (!UPDATE_KINDS.includes(op.kind)) return false;
  return op.kind === 'world.update_meta' || (op.payload as { mode?: unknown }).mode === 'update';
}

/** The records whose changes are held because the cloud holds another version. */
export function conflictsOf(ops: readonly OutboxOperation[]): readonly RevisionConflict[] {
  const out: RevisionConflict[] = [];
  const seen = new Set<string>();
  for (const op of ops) {
    if (op.state !== 'blocked' || op.blockReason !== 'revision_conflict') continue;
    if (!isUpdate(op) || malformed(op) !== null || op.worldId === null) continue;
    const key = dependenciesOf(op).subject;
    if (seen.has(key)) continue;
    seen.add(key);
    const operations = ops.filter(
      (o) =>
        o.seq >= op.seq &&
        o.state !== 'quarantined' &&
        isUpdate(o) &&
        malformed(o) === null &&
        dependenciesOf(o).subject === key,
    );
    out.push({
      subject: key.startsWith('world:') ? 'world' : 'scenario',
      key,
      id: key.slice(key.indexOf(':') + 1),
      worldId: op.worldId,
      seq: op.seq,
      operations,
    });
  }
  return out;
}

export async function listRevisionConflicts(
  local: LocalSyncStore,
): Promise<readonly RevisionConflict[]> {
  return conflictsOf(await local.outbox.list());
}

/** One row of the comparison the dialog shows. */
export interface ConflictField {
  readonly label: string;
  readonly mine: string;
  readonly cloud: string;
  readonly differs: boolean;
}

export interface ConflictView {
  readonly seq: number;
  readonly subject: ConflictSubject;
  readonly id: string;
  readonly worldId: string;
  /** The name to call the record in the dialog (this device's version). */
  readonly name: string;
  readonly fields: readonly ConflictField[];
  /** The revision of the cloud's version, the one the held changes would be applied on. */
  readonly cloudRevision: number;
  /** Only scenarios can be kept as a copy. */
  readonly canKeepBoth: boolean;
}

const list = (values: readonly string[]): string =>
  values.length === 0 ? 'none' : values.join(', ');

function changeText(change: ScenarioChange): string {
  return `${change.entityKey} ${change.state}`;
}

function field(label: string, mine: string, cloud: string): ConflictField {
  return { label, mine, cloud, differs: mine !== cloud };
}

export function worldFields(mine: WorldSummary, cloud: WorldSummary): readonly ConflictField[] {
  return [
    field('Name', mine.name, cloud.name),
    field('Description', mine.description ?? 'none', cloud.description ?? 'none'),
    field('Flow types', list(mine.flowTypes), list(cloud.flowTypes)),
  ];
}

export function scenarioFields(mine: Scenario, cloud: Scenario): readonly ConflictField[] {
  return [
    field('Name', mine.name, cloud.name),
    field(
      'Disabled entities',
      list(mine.changes.map(changeText)),
      list(cloud.changes.map(changeText)),
    ),
    field('Flow types', list(mine.flowTypes), list(cloud.flowTypes)),
  ];
}

export interface ConflictDeps {
  readonly local: LocalSyncStore;
  /** The device's repositories (this device's version, and where a copy is saved). */
  readonly device: RepositorySet;
  /** The cloud's repositories (the other version). */
  readonly cloud: RepositorySet;
  /** Ids for the copy that "Keep both" saves. */
  readonly newId?: () => string;
}

/** Both versions of a held record, or null when either cannot be read now (offline, deleted). */
export async function loadConflictView(
  deps: ConflictDeps,
  conflict: RevisionConflict,
): Promise<ConflictView | null> {
  if (conflict.subject === 'world') {
    const [mine, theirs] = await Promise.all([
      deps.device.worlds.listWorlds(),
      deps.cloud.worlds.listWorlds(),
    ]);
    if (!mine.ok || !theirs.ok) return null;
    const m = mine.value.find((w) => w.id === conflict.id);
    const c = theirs.value.find((w) => w.id === conflict.id);
    if (!m || !c) return null;
    return {
      seq: conflict.seq,
      subject: 'world',
      id: conflict.id,
      worldId: conflict.worldId,
      name: m.name,
      fields: worldFields(m, c),
      cloudRevision: c.revision,
      canKeepBoth: false,
    };
  }
  const [mine, theirs] = await Promise.all([
    deps.device.scenarios.getScenario(conflict.id),
    deps.cloud.scenarios.getScenario(conflict.id),
  ]);
  if (!mine.ok || !theirs.ok) return null;
  return {
    seq: conflict.seq,
    subject: 'scenario',
    id: conflict.id,
    worldId: conflict.worldId,
    name: mine.value.name,
    fields: scenarioFields(mine.value, theirs.value),
    cloudRevision: theirs.value.revision,
    canKeepBoth: true,
  };
}

/** The name of the copy that "Keep both" saves, within the name limit. */
export function copyName(name: string): string {
  const suffix = ' (my copy)';
  return `${name.slice(0, NAME_MAX - suffix.length)}${suffix}`;
}

export type ResolveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'unavailable' | 'not_held' | 'copy_failed' };

/**
 * Settles one held record. `cloudRevision` is the revision of the version the user saw in the
 * dialog (`ConflictView.cloudRevision`). If the cloud moved on since, "Keep mine" is sent against
 * that revision, meets a new conflict and the dialog comes back with the newer version.
 */
export async function resolveRevisionConflict(
  deps: ConflictDeps,
  seq: number,
  choice: ConflictChoice,
  cloudRevision: number,
): Promise<ResolveResult> {
  const conflict = conflictsOf(await deps.local.outbox.list()).find((c) => c.seq === seq);
  if (!conflict) return { ok: false, reason: 'not_held' };
  const { local } = deps;

  if (choice === 'mine') {
    let revision = cloudRevision;
    for (const op of conflict.operations) {
      await local.outbox.update(op.seq, {
        state: 'queued',
        blockReason: null,
        lastError: null,
        attempts: 0,
        nextAttemptAt: 0,
        baseRevision: revision,
      });
      revision += 1;
    }
    // The device now stands one revision per held change above the cloud's.
    await local.rebaseLocal(conflict.key, revision);
    return { ok: true };
  }

  if (choice === 'both') {
    if (conflict.subject !== 'scenario') return { ok: false, reason: 'not_held' };
    const mine = await deps.device.scenarios.getScenario(conflict.id);
    if (!mine.ok) return { ok: false, reason: 'unavailable' };
    const newId = deps.newId ?? ((): string => globalThis.crypto.randomUUID());
    const copy = await deps.device.scenarios.createScenario({
      id: newId(),
      worldId: mine.value.worldId,
      name: copyName(mine.value.name),
      changes: mine.value.changes,
      flowTypes: mine.value.flowTypes,
    });
    // Nothing is dropped unless the copy is safely on the device.
    if (!copy.ok) return { ok: false, reason: 'copy_failed' };
  }

  // Use the cloud version (also the second half of "Keep both").
  for (const op of conflict.operations) await local.outbox.remove(op.seq);
  await local.discardLocal([{ subject: conflict.key, remove: false }]);
  return { ok: true };
}
