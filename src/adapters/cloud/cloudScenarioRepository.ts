/**
 * `ScenarioRepository` over the narrow cloud client (design 4.2, 5.4).
 *
 * Updates are compare-and-set: `update ... where id = ? and revision = ?`. The `bump_revision`
 * trigger increments the revision, so the client never sends it. When no row changes, a second
 * read tells a missing scenario from a stale revision.
 */
import type { Scenario } from '../../core/model/types';
import { validateNewScenario, validateScenarioPatch } from '../../core/model/validate';
import { conflict, err, notFound, ok, validation, type Result } from '../../core/result';
import type { ScenarioRepository } from '../../services/repositories';
import {
  codeOf,
  fail,
  fetchAll,
  field,
  isUuid,
  mapped,
  missingEntityKeys,
  rowsOf,
  send,
  worldExists,
  type Ctx,
} from './cloudSupport';
import { scenarioFromRow, scenarioPatchToRow, scenarioToRow } from './mappers';

export function createScenarioRepository(ctx: Ctx): ScenarioRepository {
  const scenarios = () => ctx.client.from('scenarios');

  async function scenarioRow(id: string): Promise<Result<unknown>> {
    const o = await send(ctx, scenarios().select('*').eq('id', id).maybeSingle());
    if (!o.ok) return fail(o);
    return o.data === null || o.data === undefined ? err(notFound('scenario', id)) : ok(o.data);
  }

  async function unknownKeyIssues(
    worldId: string,
    changes: readonly { entityKey: string }[],
  ): Promise<Result<{ field: string; issue: string }[]>> {
    const missing = await missingEntityKeys(
      ctx,
      worldId,
      changes.map((c) => c.entityKey),
    );
    if (!missing.ok) return missing;
    return ok(
      changes.flatMap((c, i) =>
        missing.value.has(c.entityKey)
          ? [{ field: `changes[${String(i)}].entityKey`, issue: 'unknown_entity' }]
          : [],
      ),
    );
  }

  return {
    async createScenario(input) {
      const v = validateNewScenario(input);
      if (!v.ok) return v;
      const row = mapped(() => scenarioToRow(v.value));
      if (!row.ok) return row;
      const exists = await worldExists(ctx, v.value.worldId);
      if (!exists.ok) return exists;
      if (!exists.value) return err(notFound('world', v.value.worldId));
      const issues = await unknownKeyIssues(v.value.worldId, row.value.changes);
      if (!issues.ok) return issues;
      if (issues.value.length > 0) return err(validation(issues.value));
      const o = await send(ctx, scenarios().insert(row.value).select('*').single());
      if (!o.ok) {
        const code = codeOf(o);
        if (code === '23505') return err(conflict('scenario', 'already_exists'));
        if (code === '23503') return err(notFound('world', v.value.worldId));
        return fail(o);
      }
      return mapped(() => scenarioFromRow(o.data, { userId: ctx.userId }), v.value.id);
    },

    async getScenario(id) {
      if (!isUuid(id)) return err(notFound('scenario', id));
      const row = await scenarioRow(id);
      if (!row.ok) return row;
      return mapped(() => scenarioFromRow(row.value, { userId: ctx.userId }), id);
    },

    async listScenarios(worldId) {
      const exists = await worldExists(ctx, worldId);
      if (!exists.ok) return exists;
      if (!exists.value) return err(notFound('world', worldId));
      const rows = await fetchAll(ctx, (from, to) =>
        scenarios()
          .select('*')
          .eq('world_id', worldId)
          .order('created_at')
          .order('id')
          .range(from, to),
      );
      if (!rows.ok) return rows;
      const out: Scenario[] = [];
      for (const row of rows.value) {
        const s = mapped(
          () => scenarioFromRow(row, { userId: ctx.userId }),
          String(field(row, 'id')),
        );
        if (!s.ok) return s;
        out.push(s.value);
      }
      return ok(out);
    },

    async updateScenario(id, patch, expectedRevision) {
      const v = validateScenarioPatch(patch);
      if (!v.ok) return v;
      const row = mapped(() => scenarioPatchToRow(v.value));
      if (!row.ok) return row;
      if (!isUuid(id)) return err(notFound('scenario', id));
      const current = await scenarioRow(id);
      if (!current.ok) return current;
      if (row.value.changes !== undefined) {
        const worldId = field(current.value, 'world_id');
        const issues = await unknownKeyIssues(
          typeof worldId === 'string' ? worldId : '',
          row.value.changes,
        );
        if (!issues.ok) return issues;
        if (issues.value.length > 0) return err(validation(issues.value));
      }
      if (Number.isSafeInteger(expectedRevision) && expectedRevision >= 1) {
        const o = await send(
          ctx,
          scenarios().update(row.value).eq('id', id).eq('revision', expectedRevision).select('*'),
        );
        if (!o.ok) return fail(o);
        const updated = rowsOf(o.data)[0];
        if (updated !== undefined) {
          return mapped(() => scenarioFromRow(updated, { userId: ctx.userId }), id);
        }
        const again = await scenarioRow(id);
        if (!again.ok) return again;
      }
      return err(conflict('scenario', 'revision_mismatch'));
    },

    async deleteScenario(id) {
      if (!isUuid(id)) return err(notFound('scenario', id));
      const o = await send(ctx, scenarios().delete().eq('id', id).select('id'));
      if (!o.ok) return fail(o);
      return rowsOf(o.data).length === 0 ? err(notFound('scenario', id)) : ok(undefined);
    },
  };
}
