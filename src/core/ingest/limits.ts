/**
 * Import limits (design 5.10). The values are identical for every user and are technical
 * guards for the browser, not per-user quotas.
 */
import { ATTRIBUTES_MAX_BYTES, KEY_MAX } from '../model/validate';

/** Largest CSV file read in the browser: keeps parsing and the in-memory copy within tab memory. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Most data rows per file: bounds graph size so layout and rendering stay responsive. */
export const MAX_ROWS = 50_000;

/** Most characters in one text cell: stops a single cell from dominating memory or the canvas. */
export const MAX_CELL_CHARS = 1000;

/** Most columns per file: bounds the attribute count per record. */
export const MAX_COLUMNS = 200;

/** Most UTF-8 bytes of one serialized attribute map (8 KB): bounds row size in storage. */
export const MAX_ATTRIBUTES_BYTES = ATTRIBUTES_MAX_BYTES;

/** Most characters in an entity key, relationship endpoint or type: the model's own limit. */
export const MAX_KEY_CHARS = KEY_MAX;
