/** Warnings for saved records that could not be read on load (owner decision 16.11). The record is never shown. */

export function unreadableResultsText(count: number): string {
  return count === 1
    ? '1 saved result could not be read.'
    : `${String(count)} saved results could not be read.`;
}

export function unreadableReportsText(count: number): string {
  return count === 1
    ? '1 saved report could not be read.'
    : `${String(count)} saved reports could not be read.`;
}
