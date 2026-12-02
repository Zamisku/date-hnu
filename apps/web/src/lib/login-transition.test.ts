import type { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLoginEntrance,
  focusConsoleTarget,
  getLoginEntranceMode,
  prefetchConsoleData,
  runLoginTransition,
} from './login-transition';

function mockReducedMotion(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function setStartViewTransition(fn: unknown) {
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: fn,
  });
}

describe('login-transition', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'startViewTransition');

  beforeEach(() => {
    clearLoginEntrance();
    document.documentElement.removeAttribute('data-login-transition');
    document.body.innerHTML = '';
    mockReducedMotion(false);
    setStartViewTransition(undefined);
  });

  afterEach(() => {
    clearLoginEntrance();
    document.documentElement.removeAttribute('data-login-transition');
    if (originalDescriptor) {
      Object.defineProperty(document, 'startViewTransition', originalDescriptor);
    } else {
      Reflect.deleteProperty(document, 'startViewTransition');
    }
    vi.restoreAllMocks();
  });

  it('uses View Transitions API when available, cleans up attribute, and routes focus on finish', async () => {
    let finishTransition!: () => void;
    const finished = new Promise<void>((resolve) => {
      finishTransition = resolve;
    });
    const startVT = vi.fn((cb: () => void) => {
      expect(document.documentElement.getAttribute('data-login-transition')).toBe('entering');
      cb();
      return { finished };
    });
    setStartViewTransition(startVT);

    const heading = document.createElement('h1');
    heading.tabIndex = -1;
    heading.setAttribute('data-console-heading', '');
    document.body.appendChild(heading);

    const commit = vi.fn();
    runLoginTransition(commit);

    expect(startVT).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(getLoginEntranceMode()).toBe('vt');
    expect(document.documentElement.getAttribute('data-login-transition')).toBe('entering');

    finishTransition();
    await finished;
    await Promise.resolve();

    expect(document.documentElement.hasAttribute('data-login-transition')).toBe(false);
    expect(document.activeElement).toBe(heading);
  });

  it('falls back cleanly when startViewTransition is unavailable', async () => {
    const main = document.createElement('main');
    main.tabIndex = -1;
    main.setAttribute('data-console-focus', '');
    document.body.appendChild(main);

    const commit = vi.fn();
    runLoginTransition(commit);

    expect(commit).toHaveBeenCalledTimes(1);
    expect(getLoginEntranceMode()).toBe('fallback');
    expect(document.documentElement.hasAttribute('data-login-transition')).toBe(false);

    await Promise.resolve();
    expect(document.activeElement).toBe(main);
  });

  it('skips all entrance animations when prefers-reduced-motion is enabled', () => {
    mockReducedMotion(true);
    const startVT = vi.fn();
    setStartViewTransition(startVT);

    const commit = vi.fn();
    runLoginTransition(commit);

    expect(startVT).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(getLoginEntranceMode()).toBe('none');
  });

  it('prefetches dashboard and projects queries without throwing on missing client or errors', async () => {
    expect(() => prefetchConsoleData(undefined)).not.toThrow();

    const prefetchQuery = vi.fn().mockRejectedValue(new Error('offline'));
    const fakeClient = { prefetchQuery } as unknown as QueryClient;
    prefetchConsoleData(fakeClient);

    expect(prefetchQuery).toHaveBeenCalledTimes(2);
    expect(prefetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['dashboard'] }));
    expect(prefetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['projects'] }));
  });

  it('prioritizes console heading over fallback container when focusing', () => {
    const main = document.createElement('main');
    main.tabIndex = -1;
    main.setAttribute('data-console-focus', '');
    const h1 = document.createElement('h1');
    h1.tabIndex = -1;
    h1.setAttribute('data-console-heading', '');
    main.appendChild(h1);
    document.body.appendChild(main);

    focusConsoleTarget();
    expect(document.activeElement).toBe(h1);
  });
});
