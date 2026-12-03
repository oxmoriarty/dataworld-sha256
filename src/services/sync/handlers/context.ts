import type { OutboxOperation } from '../operations';
import type { CloudPush, LocalSyncStore } from '../ports';

/** What a push handler may use: the operation, the device and the cloud. */
export interface PushContext {
  readonly op: OutboxOperation;
  readonly local: LocalSyncStore;
  readonly cloud: CloudPush;
}
