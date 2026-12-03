// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';
import { installGlobalErrorLogging } from './globalErrorLogging';

const SECRET = 'password=hunter2 ada@example.com https://rpc.example/KEY123456';

function Boom({ explode = true }: { explode?: boolean }): React.ReactNode {
  if (explode) {
    const error = new Error(`render failed ${SECRET}`);
    error.stack = 'Error: render failed\n    at SecretComponent (src/app/Secret.tsx:9:9)';
    throw error;
  }
  return <p>recovered content</p>;
}

let errorCalls: unknown[][] = [];
let warnCalls: unknown[][] = [];
beforeEach(() => {
  // React 19 reports caught errors to console.error. Both are captured to inspect the output.
  errorCalls = [];
  warnCalls = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errorCalls.push(args);
  });
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnCalls.push(args);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('renders a plain fallback without the message, stack or component names', () => {
    render(
      <ErrorBoundary level="app">
        <Boom />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Something went wrong');
    expect(document.body.textContent).not.toMatch(
      /hunter2|ada@example|KEY123456|render failed|SecretComponent|Secret\.tsx|\bat \w+ \(/,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toBeTruthy();
  });

  it('logs only the error name through the redacting logger', () => {
    render(
      <ErrorBoundary level="view">
        <Boom />
      </ErrorBoundary>,
    );
    const ours = errorCalls.filter(
      (call) => typeof call[0] === 'string' && call[0].startsWith('[data-world]'),
    );
    expect(ours).toHaveLength(1);
    expect(JSON.stringify(ours)).not.toMatch(/hunter2|ada@example|KEY123456|render failed/);
    expect(JSON.stringify(ours)).toContain('render_failed_view');
  });

  it('recovers with Try again once the cause is gone', async () => {
    function Harness() {
      const [explode, setExplode] = useState(true);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setExplode(false);
            }}
          >
            fix
          </button>
          <ErrorBoundary level="view">
            <Boom explode={explode} />
          </ErrorBoundary>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.queryByText('recovered content')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'fix' }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('recovered content')).toBeTruthy();
  });

  it('clears the fallback when the reset key changes', () => {
    const { rerender } = render(
      <ErrorBoundary level="view" resetKey="/app/a">
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(
      <ErrorBoundary level="view" resetKey="/app/b">
        <Boom explode={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('recovered content')).toBeTruthy();
  });

  it('does not show the view-level home link inside the shell', () => {
    render(
      <ErrorBoundary level="view">
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.queryByRole('link', { name: 'Go to the home page' })).toBeNull();
  });

  it('keeps unrelated warnings quiet', () => {
    render(
      <ErrorBoundary level="app">
        <Boom explode={false} />
      </ErrorBoundary>,
    );
    expect(warnCalls).toHaveLength(0);
  });
});

describe('installGlobalErrorLogging', () => {
  it('logs uncaught errors and rejections by name and can be removed', () => {
    const uninstall = installGlobalErrorLogging(window);
    window.dispatchEvent(new ErrorEvent('error', { error: new RangeError(SECRET) }));
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(rejection, 'reason', { value: `token ${SECRET}` });
    window.dispatchEvent(rejection);
    const calls = errorCalls.filter((c) => typeof c[0] === 'string' && c[0].includes('window'));
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls)).not.toMatch(/hunter2|ada@example|KEY123456/);
    expect(JSON.stringify(calls)).toContain('RangeError');
    uninstall();
    window.dispatchEvent(rejection);
    expect(
      errorCalls.filter((c) => typeof c[0] === 'string' && c[0].includes('window')),
    ).toHaveLength(2);
  });
});
