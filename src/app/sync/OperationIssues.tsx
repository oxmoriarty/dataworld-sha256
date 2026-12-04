import { TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { discardIssueText, isGenericIssue, issueReason } from '../../services/sync/issueWording';
import type { DiscardPlan, OperationIssue } from '../../services/sync/resolution';
import {
  createSyncStore,
  useOptionalProtectedStores,
  useStoreSelector,
  type ProtectedStores,
} from '../../state';
import { secondaryButtonClass } from '../public/FormField';

const EMPTY_SYNC = createSyncStore();

const KIND_LABEL: Readonly<Record<string, string>> = {
  'world.create': 'Saving a new world',
  'world.upload_entities': 'Saving a new world',
  'world.upload_relationships': 'Saving a new world',
  'world.complete': 'Saving a new world',
  'world.update_meta': 'Renaming or describing a world',
  'world.delete': 'Deleting a world',
  'layout.apply': 'Saving a layout',
  'layout.reset': 'Resetting a layout',
  'layout.restore_previous': 'Restoring the previous layout',
  'scenario.upsert': 'Saving a scenario',
  'scenario.delete': 'Deleting a scenario',
  'result.insert': 'Saving a scenario result',
  'report.insert': 'Saving a report',
  'report.delete': 'Deleting a report',
  'event.insert': 'Saving a provenance record',
  'event.delete': 'Deleting a provenance record',
  'tx.insert': 'Saving a transaction record',
  'tx.update_receipt': 'Updating a transaction receipt',
  'verification.insert': 'Saving a verification check',
};

function Issue({ issue, stores }: { issue: OperationIssue; stores: ProtectedStores }) {
  const [plan, setPlan] = useState<DiscardPlan | null>(null);
  const label = KIND_LABEL[issue.kind] ?? 'A change';
  const retryable = issue.state === 'failed' || issue.blockReason === 'capacity';
  return (
    <li className="space-y-1" data-testid="operation-issue">
      <p className="flex flex-wrap items-center gap-2">
        <TriangleAlert aria-hidden="true" size={16} />
        <span>
          {label} did not reach your account. {issueReason(issue)}
          {issue.waiting > 0
            ? ` ${String(issue.waiting)} later change${issue.waiting === 1 ? ' is' : 's are'} waiting for it.`
            : ''}{' '}
          It is saved on this device.
        </span>
        {retryable ? (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void stores.outbox?.retry(issue.seq)}
          >
            Retry
          </button>
        ) : null}
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            void stores.outbox?.planDiscard(issue.seq).then(setPlan);
          }}
        >
          Discard…
        </button>
      </p>
      {plan ? (
        <p className="flex flex-wrap items-center gap-2" data-testid="issue-discard-confirm">
          <span>{discardIssueText(plan.lost)}</span>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => {
              setPlan(null);
              void stores.outbox?.discard(issue.seq);
            }}
          >
            Discard and lose these changes
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => {
              setPlan(null);
            }}
          >
            Keep them
          </button>
        </p>
      ) : null}
    </li>
  );
}

/**
 * Changes saved on this device that the account did not accept or could not take yet, with what
 * the user can do: retry, or discard after being told what is lost (design 5.5, R-17.5 AC2, AC3).
 * Conflicts and worlds deleted in the cloud have their own notices.
 */
export function OperationIssues() {
  const stores = useOptionalProtectedStores();
  const attention = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.attentionOperations);
  const [issues, setIssues] = useState<readonly OperationIssue[]>([]);
  const outbox = stores?.outbox ?? null;
  useEffect(() => {
    let live = true;
    void (outbox?.issues() ?? Promise.resolve([])).then((list) => {
      if (live) setIssues(list.filter(isGenericIssue));
    });
    return () => {
      live = false;
    };
  }, [outbox, attention]);
  if (!stores || !outbox || issues.length === 0) return null;
  return (
    <section
      className="mx-auto max-w-6xl space-y-2 px-4 py-2 text-sm"
      aria-label="Changes that need attention"
    >
      <ul className="space-y-2" role="alert">
        {issues.map((issue) => (
          <Issue key={issue.seq} issue={issue} stores={stores} />
        ))}
      </ul>
      {issues.length > 1 ? (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => void outbox.retryAll()}
        >
          Retry all
        </button>
      ) : null}
    </section>
  );
}
