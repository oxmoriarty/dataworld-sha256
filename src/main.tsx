import { createAppSession } from './app/auth/appSession';
import { loadAppCloud } from './app/auth/createAppCloud';
import { mountApp } from './app/bootstrap';

const session = createAppSession();
// Resolves at once (and imports nothing) unless the cloud worlds switch is on.
void loadAppCloud().then((cloud) => {
  mountApp(session, cloud);
});
