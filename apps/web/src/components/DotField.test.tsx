import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DotField } from './DotField';

interface MockCanvasContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  setTransform: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  arc: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
}

interface MockMediaQueryList extends MediaQueryList {
  setMatches: (value: boolean) => void;
  listenerCount: () => number;
}

function createMockContext(): MockCanvasContext {
  return {
    fillStyle: '',
    globalAlpha: 1,
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  };
}

function createMockMediaQuery(initialMatches: boolean): MockMediaQueryList {
  let currentMatches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mq: MockMediaQueryList = {
    get matches() {
      return currentMatches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof cb === 'function') {
        listeners.add(cb as (event: MediaQueryListEvent) => void);
      }
    }),
    removeEventListener: vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof cb === 'function') {
        listeners.delete(cb as (event: MediaQueryListEvent) => void);
      }
    }),
    dispatchEvent: vi.fn(() => true),
    setMatches(value: boolean) {
      currentMatches = value;
      const evt = { matches: value, media: mq.media } as MediaQueryListEvent;
      for (const listener of listeners) listener(evt);
    },
    listenerCount() {
      return listeners.size;
    },
  };
  return mq;
}

describe('DotField', () => {
  let origResizeObserver: typeof ResizeObserver;
  let origInnerWidth: PropertyDescriptor | undefined;
  let origInnerHeight: PropertyDescriptor | undefined;
  let origDpr: PropertyDescriptor | undefined;
  let origHidden: PropertyDescriptor | undefined;

  let mockCtx: MockCanvasContext;
  let mockMq: MockMediaQueryList;
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let resizeCallbacks: ResizeObserverCallback[];
  let observerDisconnect: ReturnType<typeof vi.fn>;

  function setViewport(width: number, height: number, dpr: number) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, writable: true, value: dpr });
  }

  function setDocumentHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  }

  beforeEach(() => {
    origResizeObserver = globalThis.ResizeObserver;
    origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    origInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    origDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    origHidden = Object.getOwnPropertyDescriptor(document, 'hidden');

    mockCtx = createMockContext();
    mockMq = createMockMediaQuery(false);
    rafQueue = new Map();
    nextRafId = 1;
    resizeCallbacks = [];
    observerDisconnect = vi.fn();

    setViewport(800, 600, 1);
    setDocumentHidden(false);

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => mockCtx as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(window, 'matchMedia').mockImplementation(() => mockMq);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      rafQueue.delete(id);
    });

    class MockResizeObserver implements ResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = observerDisconnect;
    }
    globalThis.ResizeObserver = MockResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = origResizeObserver;
    if (origInnerWidth) Object.defineProperty(window, 'innerWidth', origInnerWidth);
    if (origInnerHeight) Object.defineProperty(window, 'innerHeight', origInnerHeight);
    if (origDpr) Object.defineProperty(window, 'devicePixelRatio', origDpr);
    if (origHidden) {
      Object.defineProperty(document, 'hidden', origHidden);
    } else {
      delete (document as { hidden?: boolean }).hidden;
    }
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('exits early without errors when canvas 2d context is null', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);

    const { container } = render(<DotField />);
    const canvas = container.querySelector('canvas');

    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(window.matchMedia).not.toHaveBeenCalled();
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it('clamps DPR to 2, resizes canvas, performs initial draw, and starts RAF loop', () => {
    setViewport(320, 240, 3);

    const { container } = render(<DotField />);
    const canvas = container.querySelector('canvas');

    expect(canvas?.width).toBe(640);
    expect(canvas?.height).toBe(480);
    expect(mockCtx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(mockCtx.fillRect).toHaveBeenCalledWith(0, 0, 320, 240);
    expect(mockCtx.beginPath).toHaveBeenCalled();
    expect(mockCtx.arc).toHaveBeenCalled();
    expect(mockCtx.fill).toHaveBeenCalled();
    expect(mockCtx.globalAlpha).toBe(1);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
  });

  it('steps animation frames and reschedules RAF while active', () => {
    render(<DotField />);
    expect(rafQueue.size).toBe(1);
    const initialFillRectCalls = mockCtx.fillRect.mock.calls.length;

    const firstId = Array.from(rafQueue.keys())[0];
    const firstCb = rafQueue.get(firstId)!;
    rafQueue.delete(firstId);
    firstCb(16);

    expect(mockCtx.fillRect.mock.calls.length).toBe(initialFillRectCalls + 1);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);

    const secondId = Array.from(rafQueue.keys())[0];
    const secondCb = rafQueue.get(secondId)!;
    rafQueue.delete(secondId);
    secondCb(32);

    expect(mockCtx.fillRect.mock.calls.length).toBe(initialFillRectCalls + 2);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(3);
  });

  it('draws a static frame without scheduling RAF when prefers-reduced-motion is enabled', () => {
    mockMq = createMockMediaQuery(true);
    render(<DotField />);

    expect(mockCtx.fillRect).toHaveBeenCalledTimes(1);
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it('responds to dynamic prefers-reduced-motion change events', () => {
    render(<DotField />);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    const drawCountBefore = mockCtx.fillRect.mock.calls.length;

    mockMq.setMatches(true);
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(mockCtx.fillRect.mock.calls.length).toBe(drawCountBefore + 1);
    expect(rafQueue.size).toBe(0);

    mockMq.setMatches(false);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    expect(rafQueue.size).toBe(1);
  });

  it('handles pointermove and pointerleave in reduced-motion mode', () => {
    mockMq = createMockMediaQuery(true);
    render(<DotField />);
    const initialDraws = mockCtx.fillRect.mock.calls.length;
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    fireEvent(
      window,
      new MouseEvent('pointermove', { clientX: 120, clientY: 140 }),
    );
    expect(mockCtx.fillRect.mock.calls.length).toBe(initialDraws + 1);
    // In reduced motion, glow becomes 1 on pointermove, starting RAF until pointerleave clears it
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    fireEvent(window, new Event('pointerleave'));
    expect(mockCtx.fillRect.mock.calls.length).toBe(initialDraws + 2);

    // Next RAF frame sees glow === 0 in reduced mode and stops rescheduling
    const rafId = Array.from(rafQueue.keys())[0];
    const cb = rafQueue.get(rafId)!;
    rafQueue.delete(rafId);
    cb(50);
    expect(rafQueue.size).toBe(0);
  });

  it('pauses RAF on document hidden and resumes on visible when not reduced', () => {
    render(<DotField />);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    setDocumentHidden(true);
    fireEvent(document, new Event('visibilitychange'));
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(rafQueue.size).toBe(0);

    setDocumentHidden(false);
    fireEvent(document, new Event('visibilitychange'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    expect(rafQueue.size).toBe(1);
  });

  it('deduplicates ResizeObserver callbacks with identical viewport and redraws on change', () => {
    const { container } = render(<DotField />);
    const canvas = container.querySelector('canvas');
    expect(resizeCallbacks).toHaveLength(1);
    const initialDraws = mockCtx.fillRect.mock.calls.length;

    // Unchanged viewport signature -> skipped
    resizeCallbacks[0]([], {} as ResizeObserver);
    expect(mockCtx.fillRect.mock.calls.length).toBe(initialDraws);

    // Changed viewport -> redraws and updates canvas dimensions
    setViewport(1024, 768, 2);
    resizeCallbacks[0]([], {} as ResizeObserver);
    expect(mockCtx.fillRect.mock.calls.length).toBe(initialDraws + 1);
    expect(canvas?.width).toBe(2048);
    expect(canvas?.height).toBe(1536);
  });

  it('cleans up RAF, ResizeObserver, and all event listeners on unmount', () => {
    const removeWinSpy = vi.spyOn(window, 'removeEventListener');
    const removeDocSpy = vi.spyOn(document, 'removeEventListener');

    const { unmount } = render(<DotField />);
    expect(mockMq.listenerCount()).toBe(1);

    unmount();

    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(observerDisconnect).toHaveBeenCalledTimes(1);
    expect(removeWinSpy).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(removeWinSpy).toHaveBeenCalledWith('pointerleave', expect.any(Function));
    expect(mockMq.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(mockMq.listenerCount()).toBe(0);
    expect(removeDocSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});
