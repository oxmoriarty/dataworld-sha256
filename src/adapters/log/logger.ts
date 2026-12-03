/**
 * The only module in `src` allowed to call `console` (checked by
 * `scripts/error-handling.repo.test.ts`). Every call is redacted first, see
 * `src/core/log/redact.ts`. Call sites pass a scope, a short code, optionally the caught value
 * (reduced to its name) and a few primitive facts. Never pass a message, payload or token.
 */
import { describeError, safeLabel, sanitizeContext, type LogContext } from '../../core/log/redact';

type Level = 'warn' | 'error';

function emit(level: Level, scope: string, code: string, fields: LogContext | undefined): void {
  const line = `[data-world] ${safeLabel(scope)} ${safeLabel(code)}`;
  const safe = sanitizeContext(fields);
  console[level](line, safe);
}

export function logWarn(scope: string, code: string, context?: LogContext): void {
  emit('warn', scope, code, context);
}

/** `cause` is reduced to its error name. Its message and stack are not logged. */
export function logError(scope: string, code: string, cause?: unknown, context?: LogContext): void {
  emit('error', scope, code, {
    ...context,
    ...(cause === undefined ? {} : { errorName: describeError(cause) }),
  });
}
