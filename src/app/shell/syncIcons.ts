import {
  CheckCircle2,
  Cloud,
  Clock,
  CloudOff,
  RefreshCw,
  TriangleAlert,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import type { SyncStateKind } from './syncDisplay';

/** The icon for each state, so no state relies on text or colour alone. */
export const SYNC_STATE_ICON: Record<SyncStateKind, LucideIcon> = {
  synced: CheckCircle2,
  not_synced_yet: Cloud,
  syncing: RefreshCw,
  pending: Clock,
  offline: WifiOff,
  cloud_unavailable: CloudOff,
  attention: TriangleAlert,
  local_draft: Cloud,
};
