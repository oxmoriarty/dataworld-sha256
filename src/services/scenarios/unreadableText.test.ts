import { describe, expect, it } from 'vitest';
import { unreadableRecordsText } from '../../app/protected/provenance/wording';
import { unreadableReportsText, unreadableResultsText } from './savedText';

describe('unreadable record warnings', () => {
  it('uses the singular for one and the count for several', () => {
    expect(unreadableReportsText(1)).toBe('1 saved report could not be read.');
    expect(unreadableReportsText(3)).toBe('3 saved reports could not be read.');
    expect(unreadableResultsText(1)).toBe('1 saved result could not be read.');
    expect(unreadableResultsText(2)).toBe('2 saved results could not be read.');
    expect(unreadableRecordsText(1)).toBe('1 record could not be read.');
    expect(unreadableRecordsText(4)).toBe('4 records could not be read.');
  });
});
