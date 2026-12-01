import { routes } from './app/routes';
import { Router } from './app/router/Router';

export function App() {
  return <Router routes={routes} />;
}
