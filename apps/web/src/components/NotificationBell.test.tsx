import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationsApi, type NotificationView } from '../api/notifications';
import { getSocket } from '../lib/socket';
import { shellTheme } from '../theme';
import { NotificationBell } from './NotificationBell';

vi.mock('../lib/socket', () => ({
  getSocket: vi.fn(() => null),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function makeNotification(overrides: Partial<NotificationView> = {}): NotificationView {
  return {
    id: 'n1',
    type: 'task',
    title: '新任务指派',
    body: '请查看任务详情',
    link: '/projects/p1',
    readAt: null,
    createdAt: '2026-05-12T14:35:00.000Z',
    ...overrides,
  };
}

function renderBell(initialPath = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
  return {
    queryClient,
    ...render(
      <ConfigProvider locale={zhCN} theme={shellTheme(true)}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[initialPath]}>
            <NotificationBell />
            <Routes>
              <Route path="*" element={<LocationProbe />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </ConfigProvider>,
    ),
  };
}

describe('NotificationBell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSocket).mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('displays unread count badge when unread > 0', async () => {
    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValueOnce(4);
    vi.spyOn(notificationsApi, 'list').mockResolvedValueOnce([]);

    renderBell();
    expect(await screen.findByText('4')).toBeInTheDocument();
  });

  it('hides unread count badge when unread is 0', async () => {
    const user = userEvent.setup();
    const readItem = makeNotification({
      id: 'n-settled',
      title: '已读结算通知',
      readAt: '2026-06-01T09:00:00Z',
    });
    const unreadSpy = vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValueOnce(0);
    vi.spyOn(notificationsApi, 'list').mockResolvedValueOnce([readItem]);

    const { container } = renderBell();
    await user.click(screen.getByRole('img', { name: 'bell' }));
    expect(await screen.findByText('已读结算通知')).toBeInTheDocument();
    expect(unreadSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.ant-badge-count')).not.toBeInTheDocument();
  });

  it('opens popover with empty state and disabled mark-all-read button when unread is 0', async () => {
    const user = userEvent.setup();
    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(0);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([]);

    renderBell();
    await user.click(screen.getByRole('img', { name: 'bell' }));

    expect(await screen.findByText('通知')).toBeInTheDocument();
    expect(screen.getByText('没有通知')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部已读' })).toBeDisabled();
  });

  it('renders notifications with formatted timestamp and read/unread opacity', async () => {
    const user = userEvent.setup();
    const unreadItem = makeNotification({
      id: 'n-unread',
      title: '未读审批通知',
      readAt: null,
      createdAt: '2026-06-01T08:05:00',
    });
    const readItem = makeNotification({
      id: 'n-read',
      title: '已读公告通知',
      readAt: '2026-06-01T09:00:00',
      createdAt: '2026-06-01T07:20:00',
    });

    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(1);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([unreadItem, readItem]);

    renderBell();
    await user.click(screen.getByRole('img', { name: 'bell' }));

    const unreadTitle = await screen.findByText('未读审批通知');
    const readTitle = screen.getByText('已读公告通知');
    expect(screen.getByText('06-01 08:05')).toBeInTheDocument();
    expect(screen.getByText('06-01 07:20')).toBeInTheDocument();

    expect(unreadTitle.parentElement).toHaveStyle({ opacity: '1' });
    expect(readTitle.parentElement).toHaveStyle({ opacity: '0.55' });
  });

  it('marks unread notification as read, invalidates queries, and navigates to link', async () => {
    const user = userEvent.setup();
    const item = makeNotification({ id: 'n-10', title: '项目更新', link: '/projects/p42', readAt: null });

    const unreadSpy = vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(1);
    const listSpy = vi.spyOn(notificationsApi, 'list').mockResolvedValue([item]);
    const markReadSpy = vi.spyOn(notificationsApi, 'markRead').mockResolvedValueOnce({} as never);

    const { queryClient } = renderBell('/home');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('img', { name: 'bell' }));
    await user.click(await screen.findByText('项目更新'));

    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith('n-10');
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['notifications'] });
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/projects\/p42$/);
    });
    await waitFor(() => {
      expect(unreadSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('does not call markRead for already-read notification and does not navigate when link is empty', async () => {
    const user = userEvent.setup();
    const item = makeNotification({
      id: 'n-read-2',
      title: '系统提示',
      link: '',
      readAt: '2026-06-01T10:00:00Z',
    });

    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(0);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([item]);
    const markReadSpy = vi.spyOn(notificationsApi, 'markRead');

    const { queryClient } = renderBell('/initial');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('img', { name: 'bell' }));
    await user.click(await screen.findByText('系统提示'));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['notifications'] });
    });
    expect(markReadSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/initial$/);
  });

  it('still refreshes queries and navigates even if markRead fails', async () => {
    const user = userEvent.setup();
    const item = makeNotification({ id: 'n-err', title: '容错通知', link: '/docs', readAt: null });

    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(1);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([item]);
    vi.spyOn(notificationsApi, 'markRead').mockRejectedValueOnce(new Error('network error'));

    const { queryClient } = renderBell('/');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('img', { name: 'bell' }));
    await user.click(await screen.findByText('容错通知'));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/docs$/);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['notifications'] });
  });

  it('calls markAllRead and invalidates queries when 全部已读 is clicked', async () => {
    const user = userEvent.setup();
    const item = makeNotification({ id: 'n-20', title: '待办提醒', readAt: null });

    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([item]);
    const markAllSpy = vi.spyOn(notificationsApi, 'markAllRead').mockResolvedValueOnce({} as never);

    const { queryClient } = renderBell();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('img', { name: 'bell' }));
    const markAllBtn = await screen.findByRole('button', { name: '全部已读' });
    expect(markAllBtn).not.toBeDisabled();

    await user.click(markAllBtn);

    await waitFor(() => {
      expect(markAllSpy).toHaveBeenCalledTimes(1);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['notifications'] });
    await waitFor(() => {
      expect(markAllBtn).toBeDisabled();
    });
  });

  it('invalidates notifications and dashboard queries on Socket.IO notification:new and cleans up on unmount', async () => {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const mockSocket = {
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      }),
      off: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners.get(event)?.delete(fn);
      }),
    };
    vi.mocked(getSocket).mockReturnValue(mockSocket as never);

    const unreadSpy = vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const listSpy = vi.spyOn(notificationsApi, 'list').mockResolvedValue([]);

    const { queryClient, unmount } = renderBell();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await waitFor(() => {
      expect(unreadSpy).toHaveBeenCalledTimes(1);
      expect(listSpy).toHaveBeenCalledTimes(1);
    });
    expect(mockSocket.on).toHaveBeenCalledWith('notification:new', expect.any(Function));

    act(() => {
      for (const fn of listeners.get('notification:new') ?? []) {
        fn(makeNotification({ id: 'n-live', title: '实时推送' }));
      }
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['notifications'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['dashboard'] });
    });
    expect(await screen.findByText('1')).toBeInTheDocument();

    unmount();
    expect(mockSocket.off).toHaveBeenCalledWith('notification:new', expect.any(Function));
  });
});
