import { useId, type ReactNode } from 'react';
import { useConnectivity } from './connectivity';

/**
 * Every control that cannot work without a connection (R-16.4). Each one is disabled with a reason
 * when the browser is offline, and with a different reason when the browser is online but the
 * service cannot be reached (R-17.5 AC5). `connectivityOnly.repo.test.tsx` renders each control
 * offline and checks the state and the text, so a new entry needs a control and a test.
 *
 * `needs` completes "<needs> needs a connection." and "<needs> needs the cloud service.".
 * Stage 3 keeps edits on the device and queues them, so saving a world, scenario, layout or record
 * is not listed: it works offline and says it will sync.
 */
export const CONNECTIVITY_ONLY = {
  register: { label: 'Create account', needs: 'Creating an account' },
  verifyEmail: { label: 'Verify email', needs: 'Verifying your email' },
  resendCode: { label: 'Resend code', needs: 'Sending a new code' },
  login: { label: 'Log in', needs: 'Logging in' },
  forgotPassword: { label: 'Send reset email', needs: 'Password recovery' },
  resetPassword: { label: 'Change password', needs: 'Setting a new password' },
  signOutAll: { label: 'Sign out of all devices', needs: 'Signing out of other devices' },
  accountName: { label: 'Save name', needs: 'Saving your name' },
  accountPassword: { label: 'Change password', needs: 'Changing your password' },
  syncNow: { label: 'Sync now', needs: 'Syncing' },
  keepOriginalCsv: {
    label: 'Keep a copy of the original CSV file(s) in my account',
    needs: 'Keeping the original files',
  },
  keptFiles: { label: 'Delete kept file', needs: 'Deleting a kept file' },
  saveCloudBackup: {
    label: 'Save backup to my account',
    needs: 'Saving a backup to your account',
  },
  cloudBackupList: { label: 'Refresh cloud backups', needs: 'Reading your cloud backups' },
  cloudBackupDownload: {
    label: 'Download or restore a cloud backup',
    needs: 'Downloading a backup from your account',
  },
  cloudBackupDelete: { label: 'Delete cloud backup', needs: 'Deleting a backup from your account' },
  checkStoredFiles: { label: 'Check stored files', needs: 'Checking and cleaning up stored files' },
  deleteAllMyData: { label: 'Delete all my data', needs: 'Deleting your data in the cloud' },
  anchorSubmit: { label: 'Submit to Base Sepolia', needs: 'Submitting to Base Sepolia' },
  anchorReceiptCheck: { label: 'Check receipt again', needs: 'Checking a transaction receipt' },
  anchorRecover: { label: 'Find an existing anchor', needs: 'Finding an existing anchor' },
  verifyOnChain: { label: 'Check on Base Sepolia', needs: 'On-chain verification' },
} as const;

export type ConnectivityControlId = keyof typeof CONNECTIVITY_ONLY;

export function offlineReason(id: ConnectivityControlId): string {
  return `You are offline. ${CONNECTIVITY_ONLY[id].needs} needs a connection.`;
}

export function cloudUnavailableReason(id: ConnectivityControlId): string {
  return `The cloud service is unavailable. ${CONNECTIVITY_ONLY[id].needs} needs the service.`;
}

export interface ConnectionGate {
  /** True while the control cannot work. */
  readonly blocked: boolean;
  /** The reason, or null while the control can work. */
  readonly reason: string | null;
  /** Spread onto the control: links it to the reason text for assistive technology. */
  readonly describedBy: { readonly 'aria-describedby': string } | Record<string, never>;
  /** The id of the visible reason text. */
  readonly noteId: string | null;
  /** Render next to the control. Visible text, so the reason is not only for screen readers. */
  readonly note: ReactNode;
}

/** The gate of one connectivity-only control. It re-reads on the browser's online and offline events. */
export function useConnectionGate(id: ConnectivityControlId): ConnectionGate {
  const connectivity = useConnectivity();
  const noteId = useId();
  if (connectivity === 'online') {
    return { blocked: false, reason: null, noteId: null, describedBy: {}, note: null };
  }
  const reason = connectivity === 'offline' ? offlineReason(id) : cloudUnavailableReason(id);
  return {
    blocked: true,
    reason,
    noteId,
    describedBy: { 'aria-describedby': noteId },
    note: (
      <span id={noteId} role="note" className="block text-sm text-fg-muted">
        {reason}
      </span>
    ),
  };
}
