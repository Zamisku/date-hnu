import type { QueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { dashboardApi } from '../api/dashboard';
import { projectsApi } from '../api/projects';

export type LoginEntranceMode = 'none' | 'vt' | 'fallback';

const TRANSITION_ATTR = 'data-login-transition';
const ENTRANCE_TTL_MS = 1200;

interface ViewTransitionLike {
  finished: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
};

let pendingEntrance: { mode: Exclude<LoginEntranceMode, 'none'>; expiresAt: number } | null = null;

export function getLoginEntranceMode(): LoginEntranceMode {
  if (!pendingEntrance) return 'none';
  if (Date.now() > pendingEntrance.expiresAt) {
    pendingEntrance = null;
    return 'none';
  }
  return pendingEntrance.mode;
}

export function clearLoginEntrance() {
  pendingEntrance = null;
}

function markLoginEntrance(mode: Exclude<LoginEntranceMode, 'none'>) {
  pendingEntrance = { mode, expiresAt: Date.now() + ENTRANCE_TTL_MS };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 将程序焦点移交至控制台新显现的主标题或主区域，确保键盘与读屏上下文连贯。 */
export function focusConsoleTarget() {
  if (typeof document === 'undefined') return;
  const target =
    document.querySelector<HTMLElement>('[data-console-heading]') ??
    document.querySelector<HTMLElement>('[data-console-focus]');
  target?.focus({ preventScroll: true });
}

/** 登录成功后立即并行预取控制台首屏数据，把网络耗时藏进过渡动画中。 */
export function prefetchConsoleData(queryClient: QueryClient | undefined) {
  if (!queryClient) return;
  void queryClient
    .prefetchQuery({ queryKey: ['dashboard'], queryFn: dashboardApi.get })
    .catch(() => undefined);
  void queryClient
    .prefetchQuery({ queryKey: ['projects'], queryFn: projectsApi.list })
    .catch(() => undefined);
}

/**
 * 执行「登录页 → 控制台」建筑收折过渡：
 * - 支持 View Transitions API 且未开启减少动态时，通过共享 view-transition-name 完成
 *   58% 左舞台 → 232px 侧栏收折与 DotMatrixMark 品牌点阵归位；
 * - 动画结束后自动清理临时 data-login-transition 属性并路由无障碍焦点；
 * - 不支持的浏览器平滑降级为立即跳转 + 轻量入场动效；开启 reduced-motion 时零动画直达。
 */
export function runLoginTransition(commitNavigation: () => void) {
  if (typeof document === 'undefined') {
    commitNavigation();
    return;
  }

  const root = document.documentElement;
  if (prefersReducedMotion()) {
    clearLoginEntrance();
    commitNavigation();
    queueMicrotask(focusConsoleTarget);
    return;
  }

  const startVT = (document as DocumentWithViewTransition).startViewTransition;
  if (typeof startVT !== 'function') {
    markLoginEntrance('fallback');
    commitNavigation();
    queueMicrotask(focusConsoleTarget);
    return;
  }

  root.setAttribute(TRANSITION_ATTR, 'entering');
  markLoginEntrance('vt');

  try {
    const transition = startVT.call(document, () => {
      flushSync(() => {
        commitNavigation();
      });
    });
    void transition.finished
      .catch(() => undefined)
      .finally(() => {
        root.removeAttribute(TRANSITION_ATTR);
        focusConsoleTarget();
      });
  } catch {
    root.removeAttribute(TRANSITION_ATTR);
    markLoginEntrance('fallback');
    commitNavigation();
    queueMicrotask(focusConsoleTarget);
  }
}
