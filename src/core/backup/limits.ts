/**
 * Size safeguards for backup files (R-19.3, design 11.1). Technical guards, identical for every
 * user, not quotas.
 */

/** Largest backup file read on import, in bytes of (decompressed) JSON text: 50 MiB. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/** Most rows in any one list of a backup (entities, relationships, scenarios, results, reports, events). */
export const MAX_BACKUP_ROWS = 50_000;

/** Most transactions or checks on one event. */
export const MAX_EVENT_FACTS = 1000;

/** Longest `appVersion` label. */
export const APP_VERSION_MAX = 100;

/** Most issues listed for one file. Further problems are summarized by one entry. */
export const MAX_ISSUES = 100;
