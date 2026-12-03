/**
 * Recovery panel shown by `ErrorBoundary`. Fixed text only: it receives no error value, so a
 * message, stack or component stack cannot reach the DOM. It uses plain markup and no router,
 * session or store, so it still renders when those are what failed.
 */
export function ErrorFallback({ onRetry, level }: { onRetry: () => void; level: 'app' | 'view' }) {
  return (
    <section role="alert" aria-labelledby="error-fallback-title" className="space-y-4 p-6">
      <h1 id="error-fallback-title" className="text-2xl font-semibold">
        Something went wrong
      </h1>
      <p className="text-fg-muted">
        This page stopped working. Your saved data was not changed by this error. Try again, or
        reload the page.
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md bg-accent px-4 py-2 font-medium text-fg-inverse hover:bg-accent-hover"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={() => {
            window.location.reload();
          }}
          className="rounded-md border px-4 py-2 font-medium"
        >
          Reload the page
        </button>
        {level === 'app' ? (
          <a href="/" className="px-4 py-2 font-medium text-accent underline">
            Go to the home page
          </a>
        ) : null}
      </div>
    </section>
  );
}
