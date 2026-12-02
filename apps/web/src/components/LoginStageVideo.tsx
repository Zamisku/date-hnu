import { useEffect, useRef, useState } from 'react';
import type { ThemeMode } from '../store/appearance';
import { usePrefersReducedMotion } from '../theme';
import styles from '../pages/LoginPage.module.css';

/** 视频进入最后收束段时提前淡入主标题，让标题在定格前柔和浮现。 */
const REVEAL_LEAD_SECONDS = 1.15;

function stageMediaPaths(themeMode: ThemeMode) {
  return themeMode === 'dark'
    ? {
        video: '/login-evolution-dark.mp4',
        poster: '/login-evolution-dark-end.png',
      }
    : {
        video: '/login-evolution-light.mp4',
        poster: '/login-evolution-light-end.png',
      };
}

type StagePlaybackMode = 'playing' | 'ended' | 'poster';

interface LoginStageVideoProps {
  themeMode: ThemeMode;
  onRevealTitle: () => void;
}

/**
 * 登录页左侧舞台视频背景：
 * - 单次播放不循环，播完自然定格在收束后的建筑点阵末帧；
 * - 跟随浅色 / 哑光暗色主题切换：播放中途切主题续播当前进度，播完后切主题直接切到对应末帧静态图不重播；
 * - 遵循 prefers-reduced-motion，并在跳过、加载失败或自动播放受限时优雅切换至末帧并立即展示标题。
 */
export function LoginStageVideo({ themeMode, onRevealTitle }: LoginStageVideoProps) {
  const reducedMotion = usePrefersReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);
  const revealedRef = useRef(false);
  const resumeTimeRef = useRef<number | null>(null);
  const prevThemeRef = useRef<ThemeMode>(themeMode);

  const [playbackMode, setPlaybackMode] = useState<StagePlaybackMode>(() =>
    reducedMotion ? 'poster' : 'playing',
  );
  const [endedTheme, setEndedTheme] = useState<ThemeMode | null>(null);

  const showPoster =
    playbackMode === 'poster' || (playbackMode === 'ended' && endedTheme !== null && endedTheme !== themeMode);
  const media = stageMediaPaths(themeMode);

  function revealOnce() {
    if (revealedRef.current) return;
    revealedRef.current = true;
    onRevealTitle();
  }

  function showPosterAndReveal() {
    resumeTimeRef.current = null;
    revealOnce();
    setPlaybackMode('poster');
  }

  function handleEnded() {
    resumeTimeRef.current = null;
    revealOnce();
    setEndedTheme(themeMode);
    setPlaybackMode('ended');
  }

  // 系统开启减少动态效果时直接停留在静态末帧并显示标题
  useEffect(() => {
    if (!reducedMotion) return;
    showPosterAndReveal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  // 首次挂载启动播放；若浏览器策略拒绝自动播放则直接降级至末帧 + 标题
  useEffect(() => {
    if (playbackMode !== 'playing') return;
    const el = videoRef.current;
    if (!el) return;
    let cancelled = false;
    const playResult = el.play();
    if (playResult && typeof playResult.catch === 'function') {
      playResult.catch(() => {
        if (!cancelled) showPosterAndReveal();
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 播放中途切换主题时无缝续播当前进度；播完后直接切换至静态末帧不重播
  useEffect(() => {
    if (prevThemeRef.current === themeMode) return;
    prevThemeRef.current = themeMode;

    if (playbackMode === 'ended') {
      setPlaybackMode('poster');
      return;
    }
    if (playbackMode !== 'playing') return;

    const el = videoRef.current;
    if (!el) return;
    resumeTimeRef.current = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    el.load();
  }, [themeMode, playbackMode]);

  function handleLoadedMetadata() {
    const el = videoRef.current;
    if (!el || playbackMode !== 'playing') return;
    if (resumeTimeRef.current !== null) {
      const target = resumeTimeRef.current;
      resumeTimeRef.current = null;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        if (target >= el.duration - 0.1) {
          handleEnded();
          return;
        }
        el.currentTime = target;
      }
      const res = el.play();
      if (res && typeof res.catch === 'function') {
        res.catch(() => showPosterAndReveal());
      }
    }
  }

  function handleTimeUpdate() {
    const el = videoRef.current;
    if (!el || playbackMode !== 'playing') return;
    if (
      Number.isFinite(el.duration) &&
      el.duration > 0 &&
      el.currentTime >= el.duration - REVEAL_LEAD_SECONDS
    ) {
      revealOnce();
    }
  }

  if (showPoster) {
    return (
      <div className={styles.stageMediaWrap} aria-hidden="true">
        <img
          src={media.poster}
          alt=""
          data-testid="login-stage-poster"
          className={styles.stageMedia}
        />
      </div>
    );
  }

  return (
    <>
      <div className={styles.stageMediaWrap} aria-hidden="true">
        <video
          ref={videoRef}
          data-testid="login-stage-video"
          className={styles.stageMedia}
          src={media.video}
          autoPlay
          muted
          playsInline
          preload="auto"
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
          onError={showPosterAndReveal}
        />
      </div>
      {playbackMode === 'playing' ? (
        <button
          type="button"
          className={styles.skipBtn}
          aria-label="跳过开场动画"
          onClick={showPosterAndReveal}
        >
          跳过
        </button>
      ) : null}
    </>
  );
}
