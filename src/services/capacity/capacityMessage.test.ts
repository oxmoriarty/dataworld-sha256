import { describe, expect, it } from 'vitest';
import { PER_USER_WORDING } from '../../testing/capacityWording';
import {
  CAPACITY_ACTION_LABELS,
  CAPACITY_TEXT_KEPT_ON_DEVICE,
  capacityMessage,
} from './capacityMessage';

const CASES = [
  { kind: 'space', kept: false },
  { kind: 'space', kept: true },
  { kind: 'service', kept: false },
  { kind: 'service', kept: true },
] as const;

describe('capacity message', () => {
  it('uses the sentence of R-14.7 AC3 when the work is kept on this device', () => {
    expect(capacityMessage({ kind: 'space', workKeptOnDevice: true }).text).toBe(
      'The cloud storage for this app is full. Your work is saved on this device and will sync when space is available.',
    );
    expect(CAPACITY_TEXT_KEPT_ON_DEVICE).toBe(
      capacityMessage({ kind: 'space', workKeptOnDevice: true }).text,
    );
  });

  it('does not claim the work is saved on this device when nothing is queued (stage 2)', () => {
    const text = capacityMessage({ kind: 'space' }).text;
    expect(text).toContain('The cloud storage for this app is full.');
    expect(text).toContain('was not saved to the cloud');
    expect(text).not.toMatch(/saved on this device|will sync/);
    expect(capacityMessage({ kind: 'service' }).text).not.toMatch(/saved on this device|will sync/);
  });

  it('offers Export backup, Delete data I no longer need and Retry when space is the problem', () => {
    const m = capacityMessage({ kind: 'space' });
    expect(m.actions.map((a) => CAPACITY_ACTION_LABELS[a])).toEqual([
      'Export backup',
      'Delete data I no longer need',
      'Retry',
    ]);
  });

  it('does not suggest deleting data when the restriction is not about space', () => {
    const m = capacityMessage({ kind: 'service' });
    expect(m.actions.map((a) => CAPACITY_ACTION_LABELS[a])).toEqual(['Export backup', 'Retry']);
    expect(m.text).toMatch(/project administrator/);
  });

  it('says the administrator has to free space when a deletion was refused too (R-14.7 AC5)', () => {
    const m = capacityMessage({ kind: 'space', deletionRefused: true });
    expect(m.text).toMatch(/Deleting data may not free space until the project administrator acts/);
    expect(capacityMessage({ kind: 'space' }).text).not.toMatch(/project administrator/);
  });

  it.each(
    CASES.flatMap((c) => [[c.kind, c.kept, false] as const, [c.kind, c.kept, true] as const]),
  )(
    'has no per-user or blaming wording (%s, kept on device %s, deletion refused %s)',
    (kind, kept, deletion) => {
      const { text } = capacityMessage({ kind, workKeptOnDevice: kept, deletionRefused: deletion });
      expect(text).not.toMatch(PER_USER_WORDING);
      for (const label of Object.values(CAPACITY_ACTION_LABELS)) {
        expect(label).not.toMatch(PER_USER_WORDING);
      }
    },
  );
});
