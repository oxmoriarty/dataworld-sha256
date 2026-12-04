import { TriangleAlert } from 'lucide-react';
import { createSyncStore, useOptionalProtectedStores, useStoreSelector } from '../../state';

const EMPTY_SYNC = createSyncStore();

/** The text of the notice. It says what was found, that nothing was overwritten, and what can be done. */
export function integrityNoticeText(count: number): string {
  const what = count === 1 ? '1 saved record' : `${String(count)} saved records`;
  return `${what} in your account differ from the copy on this device, although they should never change. Nothing was overwritten on either side and syncing is not marked complete. To keep this device's version, export a backup first. To use the account's version, clear local data in Account and sync again.`;
}

/** Shown when a pull found immutable content that differs between the account and this device (R-17.4). */
export function IntegrityNotice() {
  const stores = useOptionalProtectedStores();
  const ids = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.integrity.join(','));
  if (!stores?.deviceSync || ids === '') return null;
  return (
    <p
      role="alert"
      className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2 text-sm"
      data-testid="integrity-notice"
    >
      <TriangleAlert aria-hidden="true" size={16} />
      {integrityNoticeText(ids.split(',').length)}
    </p>
  );
}
