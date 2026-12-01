import { describe, expect, it, vi } from 'vitest';
import { REQUEST_SESSION_MESSAGE, SESSION_MESSAGE, SKIP_WAITING_MESSAGE } from '../../sw/messages';
import { createServiceWorkerClient } from './serviceWorkerClient';

function setup(options: { controlled?: boolean } = {}) {
  const container = new EventTarget() as EventTarget & Record<string, unknown>;
  const controller = options.controlled === false ? null : { postMessage: vi.fn() };
  container.controller = controller;
  const waiting = { postMessage: vi.fn() };
  const registration = Object.assign(new EventTarget(), {
    waiting: waiting,
    installing: null,
  });
  container.register = vi.fn(() => Promise.resolve(registration));
  const reload = vi.fn();
  const client = createServiceWorkerClient({
    container: container as unknown as ServiceWorkerContainer,
    reload,
  });
  return { container, controller, registration, waiting, reload, client };
}

describe('service worker client', () => {
  it('reports an update waiting behind an existing controller without reloading', async () => {
    const { client, reload } = setup();
    await client.register();
    expect(client.updates.getState().updateReady).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not treat the first install as an update', async () => {
    const { client } = setup({ controlled: false });
    await client.register();
    expect(client.updates.getState().updateReady).toBe(false);
  });

  it('does not tell the worker to skip waiting or reload until the user chooses', async () => {
    const { client, waiting, container, reload } = setup();
    await client.register();
    container.dispatchEvent(new Event('controllerchange'));
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('on user choice asks the waiting worker to activate, then reloads once it takes control', async () => {
    const { client, waiting, container, reload } = setup();
    await client.register();
    client.applyUpdate();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: SKIP_WAITING_MESSAGE });
    expect(reload).not.toHaveBeenCalled();
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('dismissing hides the prompt without touching the worker', async () => {
    const { client, waiting } = setup();
    await client.register();
    client.dismissUpdate();
    expect(client.updates.getState().updateReady).toBe(false);
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('announces the session flag on change and when the worker asks', async () => {
    const { client, controller, container } = setup();
    await client.register();
    client.setAuthenticated(true);
    expect(controller?.postMessage).toHaveBeenLastCalledWith({
      type: SESSION_MESSAGE,
      authenticated: true,
    });
    client.setAuthenticated(false);
    container.dispatchEvent(
      Object.assign(new Event('message'), { data: { type: REQUEST_SESSION_MESSAGE } }),
    );
    expect(controller?.postMessage).toHaveBeenLastCalledWith({
      type: SESSION_MESSAGE,
      authenticated: false,
    });
  });
});
