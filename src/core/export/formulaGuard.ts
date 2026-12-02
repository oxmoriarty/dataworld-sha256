/**
 * Formula-injection guard for CSV cells (R-2.8 AC1) and its inverse used by the importer.
 *
 * Export: a cell that begins with `=`, `+`, `-`, `@`, tab or CR gets one leading single quote, so
 * a spreadsheet shows text instead of running a formula.
 *
 * Reversibility (R-2.8 AC2): a plain "strip one leading quote" would corrupt a real value such as
 * `'=x`. So the guard also quotes a cell that is already one or more quotes followed by a trigger
 * character (`'=x` is exported as `''=x`), and the importer strips exactly one quote from every
 * cell of that shape. Both directions use the same pattern, so unguard(guard(v)) === v for every
 * string v. Cells that do not match the pattern are never changed by either direction.
 */

/** Trigger characters: `=`, `+`, `-`, `@`, tab, CR. */
const TRIGGER = /^[=+\-@\t\r]/;
/** One or more quotes followed by a trigger character. */
const QUOTED_TRIGGER = /^'+[=+\-@\t\r]/;

/** Value as it must be written to a CSV cell (before RFC 4180 quoting). */
export function guardCell(value: string): string {
  return TRIGGER.test(value) || QUOTED_TRIGGER.test(value) ? `'${value}` : value;
}

/** Inverse of `guardCell`. Removes exactly one leading quote from a cell of the guarded shape. */
export function unguardCell(cell: string): string {
  return QUOTED_TRIGGER.test(cell) ? cell.slice(1) : cell;
}
