/** Why a selected world could not be opened. Offline, a world that is not stored on this device cannot be opened (R-16.3 AC3). */
export const NOT_ON_DEVICE_TEXT =
  'This world is not on this device yet, and you are offline. Connect to the internet to open it. Worlds already on this device stay available.';

export const LOAD_FAILED_TEXT = 'Could not load this world. Try selecting it again.';

export function WorldLoadError({ notOnDevice }: { notOnDevice: boolean }) {
  return <p role="alert">{notOnDevice ? NOT_ON_DEVICE_TEXT : LOAD_FAILED_TEXT}</p>;
}
