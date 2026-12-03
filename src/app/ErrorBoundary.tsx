import { Component, type ReactNode } from 'react';
import { logError } from '../adapters/log/logger';
import { ErrorFallback } from './ErrorFallback';

interface Props {
  children: ReactNode;
  /** `app` wraps everything and can lose the shell. `view` sits inside the shell. */
  level: 'app' | 'view';
  /** When this value changes, a shown fallback is cleared (for example on navigation). */
  resetKey?: string;
}

interface State {
  failed: boolean;
}

/**
 * Catches render, lifecycle and lazy-load errors below it (R-19.2 AC3, R-9.3 AC5). The error
 * itself is never kept in state or rendered. Its name is logged through the redacting logger.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    logError('ui', `render_failed_${this.props.level}`, error);
  }

  override componentDidUpdate(prev: Props): void {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  private readonly retry = (): void => {
    this.setState({ failed: false });
  };

  override render(): ReactNode {
    if (this.state.failed) {
      return <ErrorFallback level={this.props.level} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}
