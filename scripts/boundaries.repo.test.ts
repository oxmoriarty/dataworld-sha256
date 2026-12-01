/**
 * Runs the boundary rules against this repository (`npm run check:boundaries`).
 * Rule behaviour is proven against deliberate violations in `lib/boundaries.test.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, checkBoundaries, findEntries, formatViolation } from './lib/boundaries.ts';

const root = path.resolve(import.meta.dirname, '..');

describe('repository architecture boundaries', () => {
  it('has no violations', () => {
    const violations = checkBoundaries(root);
    expect(violations.map(formatViolation)).toEqual([]);
  });

  it('actually inspects the production entry (guards against a vacuous pass)', () => {
    const { entries, problems } = findEntries(root, DEFAULT_CONFIG);
    expect(problems).toEqual([]);
    expect(entries.map((e) => path.relative(root, e))).toContain(path.join('src', 'main.tsx'));
  });

  it('knows where the verifier will live', () => {
    // Verify.tsx is the verifier route view today. If it is renamed, update DEFAULT_CONFIG.
    expect(fs.existsSync(path.join(root, 'src/app/protected/Verify.tsx'))).toBe(true);
  });
});
