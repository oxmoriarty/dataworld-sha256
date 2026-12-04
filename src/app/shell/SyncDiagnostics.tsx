import { useStoreSelector, type ProtectedStores } from '../../state';
import {
  operationKindText,
  SYNC_REASON_TEXT,
  type OperationView,
} from '../../state/syncDiagnostics';
import { useOnline } from '../connectivity';
import { SYNC_STATE_ICON } from './syncIcons';
import { effectiveHold, holdSentence, nextAttemptOf, worldSyncState } from './syncDisplay';

export const SYNC_DETAILS_ID = 'sync-details';

const STATE_TEXT: Record<OperationView['state'], string> = {
  queued: 'Queued',
  in_progress: 'Sending',
  blocked: 'On hold',
  failed: 'Failed',
  quarantined: 'Set aside',
};

function when(time: number | null): string {
  return time === null ? 'Not scheduled' : new Date(time).toLocaleString();
}

/**
 * The sync details (R-17.3 AC3): the last successful sync, each world's state, the queued
 * operations and the problems. Every text comes from a fixed list or from the user's own world
 * names. Payloads, stored error text, salts and tokens are not in the state it reads.
 */
export function SyncDiagnostics({ stores }: { stores: ProtectedStores }) {
  const operations = useStoreSelector(stores.sync, (s) => s.operations);
  const lastSyncedAt = useStoreSelector(stores.sync, (s) => s.lastSyncedAt);
  const status = useStoreSelector(stores.sync, (s) => s.status);
  const storedHold = useStoreSelector(stores.sync, (s) => s.hold);
  const worlds = useStoreSelector(stores.world, (s) => s.worlds);
  const online = useOnline();
  const effective = !online && status !== 'syncing' ? 'offline' : status;
  const hold = effectiveHold(storedHold, operations);
  const holdText = holdSentence(hold, nextAttemptOf(operations));
  const nameOf = (id: string | null): string => {
    if (id === null) return 'No world';
    return worlds.find((w) => w.summary.id === id)?.summary.name ?? 'A world not on this device';
  };
  const problems = operations.filter((op) => op.state !== 'queued' && op.state !== 'in_progress');
  const retrying = operations.filter(
    (op) => op.state === 'queued' && (op.reason === 'retrying' || op.reason === 'sign_in'),
  );
  const listed = [...problems, ...retrying];
  return (
    <section
      id={SYNC_DETAILS_ID}
      aria-labelledby="sync-details-title"
      className="mx-auto max-w-6xl space-y-3 px-4 py-3 text-sm"
    >
      <h2 id="sync-details-title" className="text-base font-semibold">
        Sync details
      </h2>
      <p>
        {lastSyncedAt === null
          ? 'Nothing has synced on this device yet.'
          : `Last successful sync: ${new Date(lastSyncedAt).toLocaleString()}.`}
      </p>

      {holdText ? <p>{holdText}</p> : null}

      <div>
        <h3 className="font-medium">Worlds</h3>
        {worlds.length === 0 ? (
          <p>No worlds.</p>
        ) : (
          <ul aria-label="Sync state per world" className="space-y-1">
            {worlds.map((item) => {
              const state = worldSyncState({
                location: item.location,
                status: effective,
                hold,
                operations,
                worldId: item.summary.id,
              });
              if (!state) {
                return (
                  <li key={item.summary.id}>
                    {item.summary.name}: this session only, never synced
                  </li>
                );
              }
              const Icon = SYNC_STATE_ICON[state.kind];
              return (
                <li key={item.summary.id} className="flex items-center gap-2">
                  <Icon aria-hidden="true" size={16} />
                  <span>
                    {item.summary.name}: {state.text}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div>
        <h3 className="font-medium">Waiting changes</h3>
        {operations.length === 0 ? (
          <p>No changes are waiting.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">Changes in the queue on this device</caption>
              <thead>
                <tr>
                  <th scope="col" className="pr-3">
                    Change
                  </th>
                  <th scope="col" className="pr-3">
                    World
                  </th>
                  <th scope="col" className="pr-3">
                    State
                  </th>
                  <th scope="col" className="pr-3">
                    Attempts
                  </th>
                  <th scope="col" className="pr-3">
                    Reason
                  </th>
                  <th scope="col">Next attempt</th>
                </tr>
              </thead>
              <tbody>
                {operations.map((op) => (
                  <tr key={op.seq}>
                    <td className="pr-3">{operationKindText(op.kind)}</td>
                    <td className="pr-3">{nameOf(op.worldId)}</td>
                    <td className="pr-3">{STATE_TEXT[op.state]}</td>
                    <td className="pr-3">{op.attempts}</td>
                    <td className="pr-3">{SYNC_REASON_TEXT[op.reason]}</td>
                    <td>{when(op.nextAttemptAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <h3 className="font-medium">Problems</h3>
        {listed.length === 0 ? (
          <p>No problems.</p>
        ) : (
          <ul aria-label="Sync problems" className="list-disc space-y-1 pl-5">
            {listed.map((op) => (
              <li key={op.seq}>
                {operationKindText(op.kind)} ({nameOf(op.worldId)}): {SYNC_REASON_TEXT[op.reason]}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
