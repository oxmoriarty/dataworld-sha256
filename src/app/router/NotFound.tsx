import { Link } from './Link';

export function NotFound() {
  return (
    <section aria-labelledby="not-found-title" className="space-y-4">
      <h1 id="not-found-title" className="text-2xl font-semibold">
        Page not found
      </h1>
      <p className="text-fg-muted">The address you opened does not match any page in Data World.</p>
      <Link to="/" className="font-medium text-accent underline hover:text-accent-hover">
        Go to the home page
      </Link>
    </section>
  );
}
