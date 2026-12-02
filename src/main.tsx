import { createAppSession } from './app/auth/appSession';
import { mountApp } from './app/bootstrap';

mountApp(createAppSession());
