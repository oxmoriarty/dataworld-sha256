// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ConnectedGroupsLabel } from './metricLabels';

afterEach(cleanup);

describe('ConnectedGroupsLabel tooltip', () => {
  it('can be dismissed with Escape while focused, and returns after focus leaves', async () => {
    const user = userEvent.setup();
    render(
      <>
        <ConnectedGroupsLabel />
        <button type="button">other</button>
      </>,
    );
    const tip = screen.getByTestId('connected-groups-tooltip');
    expect(tip.getAttribute('data-dismissed')).toBe('false');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByTestId('connected-groups-label'));
    await user.keyboard('{Escape}');
    expect(tip.getAttribute('data-dismissed')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('connected-groups-label'));
    await user.tab();
    expect(tip.getAttribute('data-dismissed')).toBe('false');
  });

  it('shows again after the pointer leaves', () => {
    render(<ConnectedGroupsLabel />);
    const label = screen.getByTestId('connected-groups-label');
    fireEvent.keyDown(label, { key: 'Escape' });
    const tip = screen.getByTestId('connected-groups-tooltip');
    expect(tip.getAttribute('data-dismissed')).toBe('true');
    fireEvent.mouseLeave(label.parentElement as HTMLElement);
    expect(tip.getAttribute('data-dismissed')).toBe('false');
  });
});
