interface ViewStubProps {
  title: string;
  description: string;
}

/** Placeholder layout shared by all route stubs. No product behaviour lives here. */
export function ViewStub({ title, description }: ViewStubProps) {
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        {title}
      </h1>
      <p className="max-w-prose text-fg-muted">{description}</p>
      <p className="inline-block rounded-md border border-border bg-surface-subtle px-3 py-1 text-sm text-fg-muted">
        Placeholder view. Not implemented yet.
      </p>
    </section>
  );
}
