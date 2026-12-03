import type { WorldLocation } from '../../state';

/**
 * Wording for where a world lives (R-1.2 AC5). `session` worlds exist only in memory: the text
 * must never suggest they are saved to the cloud or on this device. A local draft is on this device
 * only: the text must never suggest it is in the cloud. A world that is saved on this device and
 * waiting to be sent says so; "synced" is shown only for a world the account holds.
 */
export const LOCATION_LABEL: Record<WorldLocation, string> = {
  'cloud-synced': 'Cloud: synced',
  'cloud-pending': 'Cloud: changes pending',
  'device-queued': 'Saved on this device, will sync',
  'local-draft': 'Local draft: on this device, not in the cloud',
  sample: 'Bundled sample: this session only',
  session: 'This session only: not saved',
};

export function LocationBadge({ location }: { location: WorldLocation }) {
  return (
    <span
      data-location={location}
      className="inline-block rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-xs text-fg-muted"
    >
      {LOCATION_LABEL[location]}
    </span>
  );
}

/** `onDark` is for use inside the dark header, where the default muted text has too little contrast. */
export function SyntheticLabel({ onDark = false }: { onDark?: boolean }) {
  const colours = onDark
    ? 'border-border-on-dark text-fg-inverse-muted'
    : 'border-border text-fg-muted';
  return (
    <span className={`inline-block rounded-md border px-2 py-0.5 text-xs ${colours}`}>
      Synthetic data
    </span>
  );
}
