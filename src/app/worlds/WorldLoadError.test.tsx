// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOAD_FAILED_TEXT, NOT_ON_DEVICE_TEXT, WorldLoadError } from './WorldLoadError';

describe('world load error', () => {
  afterEach(cleanup);

  it('says a world is not on this device when the read failed offline (R-16.3 AC3)', () => {
    render(<WorldLoadError notOnDevice />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(NOT_ON_DEVICE_TEXT);
    expect(NOT_ON_DEVICE_TEXT).toContain('not on this device');
    expect(NOT_ON_DEVICE_TEXT).toContain('offline');
  });

  it('keeps the generic message for any other failure', () => {
    render(<WorldLoadError notOnDevice={false} />);
    expect(screen.getByRole('alert').textContent).toBe(LOAD_FAILED_TEXT);
  });
});
