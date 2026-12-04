/**
 * Push handlers of scenarios, results, reports, events, transactions and verification checks
 * (design 5.2). Immutable records are inserted and a duplicate with equal content is accepted by
 * the repositories. Scenario updates compare the revision; a replay of an update that is applied
 * already is recognised by the cloud holding the patched fields at a later revision.
 */
import { deepEqual } from '../../../core/model/immutable';
import type { Scenario, ScenarioPatch } from '../../../core/model/types';
import type { OperationPayloads } from '../operations';
import { DONE, outcomeOfError, type PushOutcome } from '../outcome';
import type { PushContext } from './context';

const worldGone = (e: { kind: string; resource?: string }): boolean =>
  e.kind === 'not_found' && e.resource === 'world';

function patchApplied(scenario: Scenario, patch: ScenarioPatch): boolean {
  return (
    (patch.name === undefined || scenario.name === patch.name) &&
    (patch.changes === undefined || deepEqual(scenario.changes, patch.changes)) &&
    (patch.flowTypes === undefined || deepEqual(scenario.flowTypes, patch.flowTypes))
  );
}

export async function pushScenarioUpsert(
  { cloud, local, op }: PushContext,
  p: OperationPayloads['scenario.upsert'],
): Promise<PushOutcome> {
  const scenarios = cloud.repositories.scenarios;
  if (p.mode === 'create') {
    const input = p.scenario;
    const created = await scenarios.createScenario(input);
    if (created.ok) {
      await local.markSynced('scenarios', input.id, created.value.revision);
      return DONE;
    }
    if (worldGone(created.error)) return { status: 'deleted_in_cloud' };
    if (created.error.kind === 'conflict' && created.error.reason === 'already_exists') {
      // A replay: the scenario was stored by an earlier attempt, possibly changed since.
      const stored = await scenarios.getScenario(input.id);
      if (!stored.ok) return outcomeOfError(stored.error);
      const same =
        stored.value.worldId === input.worldId &&
        (stored.value.revision > 1 ||
          (stored.value.name === input.name &&
            deepEqual(stored.value.changes, input.changes) &&
            deepEqual(stored.value.flowTypes, input.flowTypes)));
      if (!same) return outcomeOfError(created.error);
      await local.markSynced('scenarios', input.id, stored.value.revision);
      return DONE;
    }
    return outcomeOfError(created.error);
  }
  const base = op.baseRevision;
  if (base === undefined) return { status: 'failed', reason: 'bad_payload' };
  const updated = await scenarios.updateScenario(p.id, p.patch, base);
  if (updated.ok) {
    await local.markSynced('scenarios', p.id, updated.value.revision);
    return DONE;
  }
  if (updated.error.kind === 'conflict' && updated.error.reason === 'revision_mismatch') {
    const stored = await scenarios.getScenario(p.id);
    if (!stored.ok) return outcomeOfError(stored.error);
    if (stored.value.revision > base && patchApplied(stored.value, p.patch)) {
      await local.markSynced('scenarios', p.id, stored.value.revision);
      return DONE;
    }
    // Another device changed the scenario since this one saw it: the user chooses (design 5.4).
    return { status: 'conflict', reason: 'revision_mismatch' };
  }
  return outcomeOfError(updated.error);
}

export async function pushScenarioDelete(
  { cloud }: PushContext,
  p: OperationPayloads['scenario.delete'],
): Promise<PushOutcome> {
  const result = await cloud.repositories.scenarios.deleteScenario(p.id);
  return result.ok || result.error.kind === 'not_found' ? DONE : outcomeOfError(result.error);
}

export async function pushResultInsert(
  { cloud, local }: PushContext,
  p: OperationPayloads['result.insert'],
): Promise<PushOutcome> {
  const saved = await cloud.repositories.results.saveResult(p.record);
  if (!saved.ok) return outcomeOfError(saved.error);
  await local.markSynced('scenarioResults', p.record.id);
  return DONE;
}

export async function pushReportInsert(
  { cloud, local }: PushContext,
  p: OperationPayloads['report.insert'],
): Promise<PushOutcome> {
  const saved = await cloud.repositories.reports.saveReport(p.record);
  if (!saved.ok) return outcomeOfError(saved.error);
  await local.markSynced('reports', p.record.id);
  return DONE;
}

export async function pushReportDelete(
  { cloud }: PushContext,
  p: OperationPayloads['report.delete'],
): Promise<PushOutcome> {
  const result = await cloud.repositories.reports.deleteReport(p.id);
  return result.ok || result.error.kind === 'not_found' ? DONE : outcomeOfError(result.error);
}

export async function pushEventInsert(
  { cloud, local }: PushContext,
  p: OperationPayloads['event.insert'],
): Promise<PushOutcome> {
  const saved = await cloud.repositories.provenance.appendEvent(p.event);
  if (!saved.ok) {
    return worldGone(saved.error) ? { status: 'deleted_in_cloud' } : outcomeOfError(saved.error);
  }
  await local.markSynced('events', p.event.id);
  return DONE;
}

export async function pushEventDelete(
  { cloud }: PushContext,
  p: OperationPayloads['event.delete'],
): Promise<PushOutcome> {
  const result = await cloud.repositories.provenance.deleteEvent(p.id);
  return result.ok || result.error.kind === 'not_found' ? DONE : outcomeOfError(result.error);
}

export async function pushTxInsert(
  { cloud, local }: PushContext,
  p: OperationPayloads['tx.insert'],
): Promise<PushOutcome> {
  const saved = await cloud.repositories.provenance.addTransaction(p.eventId, p.transaction);
  if (!saved.ok) return outcomeOfError(saved.error);
  await local.markSynced('transactions', p.transaction.id);
  return DONE;
}

export async function pushTxReceipt(
  { cloud, local }: PushContext,
  p: OperationPayloads['tx.update_receipt'],
): Promise<PushOutcome> {
  const saved = await cloud.repositories.provenance.updateTransactionReceipt(
    p.transactionId,
    p.update,
  );
  if (!saved.ok) return outcomeOfError(saved.error);
  await local.markSynced('transactions', p.transactionId);
  return DONE;
}

export async function pushVerificationInsert(
  { cloud, local }: PushContext,
  p: OperationPayloads['verification.insert'],
): Promise<PushOutcome> {
  const saved = await cloud.repositories.provenance.addVerification(p.eventId, p.check);
  if (!saved.ok) return outcomeOfError(saved.error);
  await local.markSynced('verifications', p.check.id);
  return DONE;
}
