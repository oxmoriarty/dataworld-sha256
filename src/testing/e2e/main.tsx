/**
 * Entry point of the e2e-only build (`vite build --mode e2e`). It replaces `src/main.tsx` so
 * Playwright can put the app into every session state through a FakeAuthService. The production
 * build never includes this file: the boundary check proves that `index.html` cannot reach
 * `src/testing`, and `npm run scan:dist` fails if the hook name appears in `dist/`.
 */
import { createAppSession } from '../../app/auth/appSession';
import { mountApp } from '../../app/bootstrap';
import { installE2eCsv } from './csvHook';
import { installE2eAuth } from './e2eAuth';
import { installE2eExplorer } from './explorerFixtureHook';
import { installE2eGraph } from './graphBenchHook';

const { auth, hook } = installE2eAuth(window);
const session = createAppSession(auth);
hook.attach(session.controller, session.store, session.logout, session.localData);
installE2eCsv(window);
installE2eGraph(window);
installE2eExplorer(window);
mountApp(session);
