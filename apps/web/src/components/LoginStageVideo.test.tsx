import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginStageVideo } from './LoginStageVideo';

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

describe('LoginStageVideo', () => {
  const playMock = vi.fn();
  const loadMock = vi.fn();

  beforeEach(() => {
    mockReducedMotion(false);
    playMock.mockReset().mockResolvedValue(undefined);
    loadMock.mockReset();
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      value: playMock,
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'load', {
      configurable: true,
      value: loadMock,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('plays once without looping, reveals title near end, and freezes on ended without replaying on theme switch', () => {
    const onReveal = vi.fn();
    const { rerender } = render(<LoginStageVideo themeMode="light" onRevealTitle={onReveal} />);

    const video = screen.getByTestId('login-stage-video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toBe('/login-evolution-light.mp4');
    expect(video.loop).toBe(false);
    expect(video.muted).toBe(true);
    expect(screen.getByRole('button', { name: '跳过开场动画' })).toBeInTheDocument();
    expect(onReveal).not.toHaveBeenCalled();

    Object.defineProperty(video, 'duration', { configurable: true, value: 26.94 });
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 25.9, writable: true });
    fireEvent.timeUpdate(video);
    expect(onReveal).toHaveBeenCalledTimes(1);

    fireEvent.ended(video);
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '跳过开场动画' })).not.toBeInTheDocument();

    // 播完后切换暗色主题：直接切换静态暗色末帧图，不重新加载或重播视频
    rerender(<LoginStageVideo themeMode="dark" onRevealTitle={onReveal} />);
    expect(screen.queryByTestId('login-stage-video')).not.toBeInTheDocument();
    const poster = screen.getByTestId('login-stage-poster') as HTMLImageElement;
    expect(poster.getAttribute('src')).toBe('/login-evolution-dark-end.png');
    expect(loadMock).not.toHaveBeenCalled();
  });

  it('resumes playback timestamp when theme changes mid-video', () => {
    const onReveal = vi.fn();
    const { rerender } = render(<LoginStageVideo themeMode="light" onRevealTitle={onReveal} />);
    const video = screen.getByTestId('login-stage-video') as HTMLVideoElement;

    Object.defineProperty(video, 'duration', { configurable: true, value: 26.94 });
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 8.5, writable: true });

    rerender(<LoginStageVideo themeMode="dark" onRevealTitle={onReveal} />);
    expect(video.getAttribute('src')).toBe('/login-evolution-dark.mp4');
    expect(loadMock).toHaveBeenCalledTimes(1);

    video.currentTime = 0;
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(8.5);
    expect(playMock).toHaveBeenCalledTimes(2);
  });

  it('skips directly to static settled frame and reveals title when skip button is clicked', async () => {
    const user = userEvent.setup();
    const onReveal = vi.fn();
    render(<LoginStageVideo themeMode="light" onRevealTitle={onReveal} />);

    await user.click(screen.getByRole('button', { name: '跳过开场动画' }));
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('login-stage-video')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-stage-poster')).toHaveAttribute('src', '/login-evolution-light-end.png');
  });

  it('renders static end poster and reveals title immediately when prefers-reduced-motion is enabled', () => {
    mockReducedMotion(true);
    const onReveal = vi.fn();
    render(<LoginStageVideo themeMode="dark" onRevealTitle={onReveal} />);

    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('login-stage-video')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-stage-poster')).toHaveAttribute('src', '/login-evolution-dark-end.png');
  });

  it('falls back to static poster and reveals title if autoplay is rejected or video errors', async () => {
    playMock.mockRejectedValueOnce(new Error('Autoplay blocked'));
    const onReveal = vi.fn();
    render(<LoginStageVideo themeMode="light" onRevealTitle={onReveal} />);

    await waitFor(() => {
      expect(screen.getByTestId('login-stage-poster')).toBeInTheDocument();
    });
    expect(onReveal).toHaveBeenCalledTimes(1);
  });
});
