/**
 * Terms that must never appear in simulation output text. Two sources:
 * - R-1.4: the UI and reports must not present "shortage", "loss", "delay", "revenue" or "cost"
 *   as computed results.
 * - R-6.4 AC4: alternative findings never use "backup" or "guaranteed redundancy".
 * Tests match them case-insensitively on word boundaries, including the inflections "-s", "-es",
 * "-ed" and "-ing" and the irregular "lost" (see `findForbiddenTerms`).
 */
export const R14_FORBIDDEN_TERMS: readonly string[] = [
  'shortage',
  'loss',
  'delay',
  'revenue',
  'cost',
];

/** R-6.4 AC4. Applies to scenario result text only; "backup" is legitimate elsewhere. */
export const ALTERNATIVE_FORBIDDEN_TERMS: readonly string[] = ['backup', 'guaranteed redundancy'];

export const FORBIDDEN_RESULT_TERMS: readonly string[] = [
  ...R14_FORBIDDEN_TERMS,
  ...ALTERNATIVE_FORBIDDEN_TERMS,
];

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Irregular forms that the suffix group cannot produce. */
const IRREGULAR_FORMS: Readonly<Record<string, readonly string[]>> = { loss: ['lost', 'losing'] };

/**
 * Returns the forbidden terms found in `text`, case-insensitive, whole words or phrases only.
 * Each term also matches with a trailing "s", "es", "ed" or "ing" ("delays", "losses", "costed",
 * "delaying") plus listed irregular forms ("lost", "losing"). Unrelated words that merely start
 * with a term ("costly", "closely") and hyphenated compounds do not count as inflections, but a
 * hyphen is a word boundary, so "cost-free" is flagged.
 */
export function findForbiddenTerms(
  text: string,
  terms: readonly string[] = FORBIDDEN_RESULT_TERMS,
): string[] {
  return terms.filter((t) => {
    const base = `${escape(t).replace(/ /g, '\\s+')}(?:es|s|ed|ing)?`;
    const irregular = (IRREGULAR_FORMS[t] ?? []).map(escape);
    return new RegExp(`\\b(?:${[base, ...irregular].join('|')})\\b`, 'i').test(text);
  });
}
