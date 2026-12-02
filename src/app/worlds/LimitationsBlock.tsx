import { excludedTypeLabels } from '../../core/report';
import { buildLimitations } from '../../core/simulation';

export { excludedTypeLabels };

/** The full R-6.7 limitations block, shared by the Scenario Lab and the Explorer. */
export function LimitationsBlock({
  excludedTypes,
  isSynthetic,
  titleId,
}: {
  excludedTypes: readonly string[];
  isSynthetic: boolean;
  titleId: string;
}) {
  return (
    <section aria-labelledby={titleId} className="space-y-1" data-testid="limitations">
      <h2 id={titleId} className="text-lg font-semibold">
        Limitations
      </h2>
      <ul className="list-disc pl-6">
        {buildLimitations({ excludedTypes, isSynthetic }).map((statement) => (
          <li key={statement}>{statement}</li>
        ))}
      </ul>
    </section>
  );
}
