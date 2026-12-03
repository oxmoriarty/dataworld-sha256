/**
 * Reads `app_notices` (migration 0003 and 0004): the one table without an owner. Signed-in users
 * may read its active rows and nothing else; the project administrator edits it in the dashboard.
 * Rows are validated like every other read: a row that fails is an integrity error, and nothing of
 * a bad row is shown.
 */
import { ok, type Result } from '../../core/result';
import type { AppNotice, NoticeSeverity, NoticeSource } from '../../services/cloud/notices';
import type { CloudClient } from './cloudClient';
import { fetchAll, mapped, type Reporter } from './cloudSupport';
import { column, isRecord, oneOf, str, timestampToMs, uuid } from './rowCodec';
import { readSink } from './rowErrors';

const SEVERITIES: readonly NoticeSeverity[] = ['info', 'warning'];
/** The message column holds at most 1,000 characters (migration 0003). */
const MAX_MESSAGE = 1000;

function noticeFromRow(row: unknown): AppNotice {
  const s = readSink('app_notices');
  if (!isRecord(row)) return s.fail('row', 'wrong_type');
  return {
    id: uuid(s, 'id', column(s, row, 'id')),
    message: str(s, 'message', column(s, row, 'message'), 1, MAX_MESSAGE),
    severity: oneOf(s, 'severity', column(s, row, 'severity'), SEVERITIES),
    createdAt: timestampToMs(s, 'created_at', column(s, row, 'created_at')),
  };
}

export function createNoticeSource(
  options: { readonly client: CloudClient } & Reporter,
): NoticeSource {
  return {
    async list(): Promise<Result<readonly AppNotice[]>> {
      const rows = await fetchAll(options, (from, to) =>
        options.client
          .from('app_notices')
          .select('id,message,severity,created_at')
          .eq('active', true)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      );
      if (!rows.ok) return rows;
      const parsed = mapped(() => rows.value.map(noticeFromRow));
      return parsed.ok ? ok(parsed.value) : parsed;
    },
  };
}
