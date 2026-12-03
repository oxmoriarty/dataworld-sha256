/**
 * `ScenarioResultRepository` and `ReportRepository` over the narrow cloud client (design 4.2, 16.7).
 *
 * Both tables are insert-only (immutable class, R-17.4): a duplicate id with equal content is
 * accepted again (a lost response, a retry), a duplicate id with different content is an
 * `integrity` error and nothing is overwritten. The `result` and `report` columns are JSON objects
 * with `format: 1` of at most 1 MiB (`jsonb::text`); the mappers enforce it before any request.
 */
import { deepEqual } from '../../core/model/immutable';
import type { StoredReport, StoredScenarioResult } from '../../core/model/types';
import { validateStoredReport, validateStoredScenarioResult } from '../../core/model/validate';
import { err, integrity, notFound, ok, type Result } from '../../core/result';
import type {
  FailedRecord,
  ReportRepository,
  ScenarioResultRepository,
} from '../../services/repositories';
import {
  codeOf,
  fail,
  fetchAll,
  isUuid,
  mapped,
  readableId,
  rowsOf,
  send,
  worldExists,
  type Ctx,
} from './cloudSupport';
import { reportFromRow, reportToRow, scenarioResultFromRow, scenarioResultToRow } from './mappers';

export function createScenarioResultRepository(ctx: Ctx): ScenarioResultRepository {
  const table = () => ctx.client.from('scenario_results');

  async function byId(id: string): Promise<Result<StoredScenarioResult>> {
    if (!isUuid(id)) return err(notFound('scenario_result', id));
    const o = await send(ctx, table().select('*').eq('id', id).maybeSingle());
    if (!o.ok) return fail(o);
    if (o.data === null || o.data === undefined) return err(notFound('scenario_result', id));
    return mapped(() => scenarioResultFromRow(o.data, { userId: ctx.userId }), id);
  }

  return {
    async saveResult(input) {
      const v = validateStoredScenarioResult(input);
      if (!v.ok) return v;
      const row = mapped(() => scenarioResultToRow(v.value));
      if (!row.ok) return row;
      const o = await send(ctx, table().insert(row.value).select('*').single());
      if (o.ok)
        return mapped(() => scenarioResultFromRow(o.data, { userId: ctx.userId }), v.value.id);
      const code = codeOf(o);
      if (code === '23503') return err(notFound('scenario', v.value.scenarioId));
      if (code === '23505') {
        const prior = await byId(v.value.id);
        if (!prior.ok) return prior;
        return deepEqual(prior.value, v.value)
          ? prior
          : err(integrity('scenario_result', v.value.id));
      }
      return fail(o);
    },

    getResult: byId,

    async listResults(scenarioId) {
      if (!isUuid(scenarioId)) return err(notFound('scenario', scenarioId));
      const sc = await send(
        ctx,
        ctx.client.from('scenarios').select('id').eq('id', scenarioId).maybeSingle(),
      );
      if (!sc.ok) return fail(sc);
      if (sc.data === null || sc.data === undefined) return err(notFound('scenario', scenarioId));
      const rows = await fetchAll(ctx, (from, to) =>
        table()
          .select('*')
          .eq('scenario_id', scenarioId)
          .order('computed_at')
          .order('id')
          .range(from, to),
      );
      if (!rows.ok) return rows;
      const results: StoredScenarioResult[] = [];
      const failed: FailedRecord[] = [];
      for (const row of rows.value) {
        const r = mapped(() => scenarioResultFromRow(row, { userId: ctx.userId }));
        if (r.ok) results.push(r.value);
        else failed.push({ id: readableId(row), reason: 'invalid_record' });
      }
      return ok({ results, failed });
    },
  };
}

export function createReportRepository(ctx: Ctx): ReportRepository {
  const table = () => ctx.client.from('impact_reports');

  async function byId(id: string): Promise<Result<StoredReport>> {
    if (!isUuid(id)) return err(notFound('impact_report', id));
    const o = await send(ctx, table().select('*').eq('id', id).maybeSingle());
    if (!o.ok) return fail(o);
    if (o.data === null || o.data === undefined) return err(notFound('impact_report', id));
    return mapped(() => reportFromRow(o.data, { userId: ctx.userId }), id);
  }

  return {
    async saveReport(input) {
      const v = validateStoredReport(input);
      if (!v.ok) return v;
      const row = mapped(() => reportToRow(v.value));
      if (!row.ok) return row;
      const o = await send(ctx, table().insert(row.value).select('*').single());
      if (o.ok) return mapped(() => reportFromRow(o.data, { userId: ctx.userId }), v.value.id);
      const code = codeOf(o);
      if (code === '23503') return err(notFound('scenario_result', v.value.scenarioResultId));
      if (code === '23505') {
        const prior = await byId(v.value.id);
        if (!prior.ok) return prior;
        return deepEqual(prior.value, v.value)
          ? prior
          : err(integrity('impact_report', v.value.id));
      }
      return fail(o);
    },

    getReport: byId,

    async deleteReport(id) {
      if (!isUuid(id)) return err(notFound('impact_report', id));
      const o = await send(ctx, table().delete().eq('id', id).select('id'));
      if (!o.ok) return fail(o);
      return rowsOf(o.data).length === 0 ? err(notFound('impact_report', id)) : ok(undefined);
    },

    async listReports(worldId) {
      const exists = await worldExists(ctx, worldId);
      if (!exists.ok) return exists;
      if (!exists.value) return err(notFound('world', worldId));
      const rows = await fetchAll(ctx, (from, to) =>
        table().select('*').eq('world_id', worldId).order('created_at').order('id').range(from, to),
      );
      if (!rows.ok) return rows;
      const reports: StoredReport[] = [];
      const failed: FailedRecord[] = [];
      for (const row of rows.value) {
        const r = mapped(() => reportFromRow(row, { userId: ctx.userId }));
        if (r.ok) reports.push(r.value);
        else failed.push({ id: readableId(row), reason: 'invalid_record' });
      }
      return ok({ reports, failed });
    },
  };
}
