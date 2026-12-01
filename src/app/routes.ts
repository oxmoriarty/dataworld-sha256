import type { RouteDef } from './router/match';

/**
 * Route table (design.md 3.6). Every view is loaded with import(), so protected modules are
 * never statically imported and end up in their own chunks.
 */
export const routes: readonly RouteDef[] = [
  { path: '/', access: 'public', title: 'Data World', load: () => import('./public/Landing') },
  {
    path: '/register',
    access: 'public',
    title: 'Create an account',
    load: () => import('./public/Register'),
  },
  {
    path: '/verify-email',
    access: 'public',
    title: 'Verify your email',
    load: () => import('./public/VerifyEmail'),
  },
  { path: '/login', access: 'public', title: 'Log in', load: () => import('./public/Login') },
  {
    path: '/forgot-password',
    access: 'public',
    title: 'Forgot your password',
    load: () => import('./public/ForgotPassword'),
  },
  {
    path: '/reset-password',
    access: 'public',
    title: 'Reset your password',
    load: () => import('./public/ResetPassword'),
  },
  {
    path: '/privacy',
    access: 'public',
    title: 'Privacy notice',
    load: () => import('./public/Privacy'),
  },
  {
    path: '/app',
    access: 'protected',
    title: 'Dashboard',
    load: () => import('./protected/Dashboard'),
  },
  {
    path: '/app/explorer',
    access: 'protected',
    title: 'Explorer',
    load: () => import('./protected/Explorer'),
  },
  {
    path: '/app/import',
    access: 'protected',
    title: 'Import',
    load: () => import('./protected/Import'),
  },
  {
    path: '/app/scenarios',
    access: 'protected',
    title: 'Scenario Lab',
    load: () => import('./protected/ScenarioLab'),
  },
  {
    path: '/app/reports',
    access: 'protected',
    title: 'Reports',
    load: () => import('./protected/Reports'),
  },
  {
    path: '/app/provenance',
    access: 'protected',
    title: 'Provenance',
    load: () => import('./protected/Provenance'),
  },
  {
    path: '/app/verify',
    access: 'protected',
    title: 'Verify',
    load: () => import('./protected/Verify'),
  },
  {
    path: '/app/backup',
    access: 'protected',
    title: 'Backup & Data',
    load: () => import('./protected/Backup'),
  },
  {
    path: '/app/account',
    access: 'protected',
    title: 'Account',
    load: () => import('./protected/Account'),
  },
];
