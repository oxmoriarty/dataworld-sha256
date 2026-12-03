import { describe, expect, it } from 'vitest';
import { offlineText } from './SessionBanner';
import { syncChipText } from './SyncStatus';

const base = { status: 'idle', pending: 0, attention: 0, lastSyncedAt: 1 } as const;

describe('sync chip text', () => {
  it('says synced only when nothing waits, nothing needs attention and a sync completed', () => {
    expect(syncChipText(base)).toBe('Sync: synced');
    expect(syncChipText({ ...base, lastSyncedAt: null })).toBe('Sync: not synced yet');
    expect(syncChipText({ ...base, pending: 1 })).toBe('Sync: 1 change waiting to sync');
    expect(syncChipText({ ...base, pending: 3 })).toBe('Sync: 3 changes waiting to sync');
    expect(syncChipText({ ...base, attention: 2 })).toBe('Sync: needs attention (2)');
    expect(syncChipText({ ...base, attention: 1, reason: 'cloud storage full' })).toBe(
      'Sync: needs attention: cloud storage full (1)',
    );
  });

  it('says where an offline change is kept, and never that it reached the account', () => {
    expect(syncChipText({ ...base, status: 'offline', pending: 2 })).toBe(
      'Sync: offline, 2 changes saved on this device',
    );
    expect(syncChipText({ ...base, status: 'offline' })).toBe('Sync: offline');
    expect(syncChipText({ ...base, status: 'cloud_unavailable', pending: 1 })).toBe(
      'Sync: cloud unavailable, 1 change saved on this device',
    );
    expect(syncChipText({ ...base, status: 'syncing' })).toBe('Sync: syncing');
  });
});

describe('offline banner text', () => {
  it('promises a device copy and a later sync, with the last synced time', () => {
    const text = offlineText('offline', Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(text).toContain('You are offline.');
    expect(text).toContain('saved on this device and will sync when you are back online');
    expect(text).toContain('a world that is not on this device cannot be opened');
    expect(text).toContain('Last synced');
    expect(offlineText('cloud', null)).toContain('Nothing has synced on this device yet.');
    expect(offlineText('cloud', null)).toContain('Cloud unavailable.');
  });
});
