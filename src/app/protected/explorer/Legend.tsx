import type { TypeStyle } from './palette';

/** Lists the entity types present in the world with the icon and colour used on the canvas. */
export function Legend({ styles }: { styles: ReadonlyMap<string, TypeStyle> }) {
  return (
    <section aria-label="Legend" className="rounded-md border border-border bg-surface p-3">
      <h2 className="mb-2 text-sm font-semibold">Legend</h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {[...styles.values()].map((s) => (
          <li key={s.entityType} className="flex items-center gap-1.5">
            <s.Icon aria-hidden="true" size={16} color={s.color.ink} />
            <span>{s.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
