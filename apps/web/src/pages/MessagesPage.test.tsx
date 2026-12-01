import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicUser } from '../api/client';
import { conversationsApi } from '../api/conversations';
import { getSocket } from '../lib/socket';
import { useAuth } from '../store/auth';
import { shellTheme } from '../theme';
import { MessagesPage } from './MessagesPage';

vi.mock('../lib/socket', () => ({
  getSocket: vi.fn(() => null),
}));

const TEST_USER: PublicUser = {
  id: 'u-1',
  username: 'alice',
  email: 'alice@lab.test',
  studentNo: '20260001',
  phone: '',
  office: '',
  advisor: '',
  researchInterest: '',
  department: null,
  status: 'active',
  roles: [{ code: 'lab_member', name: '实验室成员' }],
  permissions: ['project.view'],
};

type Handler = (...args: unknown[]) => void;

function createSocket() {
  const listeners = new Map<string, Set<Handler>>();
  const socket = {
    connected: true,
    on: vi.fn((event: string, handler: Handler) => {
      const set = listeners.get(event) ?? new Set<Handler>();
      set.add(handler);
      listeners.set(event, set);
      return socket;
    }),
    off: vi.fn((event: string, handler: Handler) => {
      listeners.get(event)?.delete(handler);
      return socket;
    }),
    emit: vi.fn(),
    listeners,
  };
  return socket;
}

function renderMessages() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={shellTheme(true)}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/messages?id=c1']}>
          <MessagesPage />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('MessagesPage socket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.setState({ user: TEST_USER, ready: true });
    vi.spyOn(conversationsApi, 'list').mockResolvedValue([]);
    vi.spyOn(conversationsApi, 'messages').mockResolvedValue([]);
  });

  afterEach(() => {
    useAuth.setState({ user: null, ready: false });
    vi.restoreAllMocks();
  });

  it('joins the open conversation immediately and again on socket connect', async () => {
    const socket = createSocket();
    vi.mocked(getSocket).mockReturnValue(socket as never);

    renderMessages();

    await waitFor(() => {
      expect(socket.emit).toHaveBeenCalledWith('conversation:join', { conversationId: 'c1' });
    });
    expect(socket.on).toHaveBeenCalledWith('connect', expect.any(Function));
    expect(socket.on).toHaveBeenCalledWith('message:new', expect.any(Function));
    expect(socket.on).toHaveBeenCalledWith('conversation:updated', expect.any(Function));

    socket.emit.mockClear();
    act(() => {
      for (const handler of socket.listeners.get('connect') ?? []) handler();
    });
    expect(socket.emit).toHaveBeenCalledWith('conversation:join', { conversationId: 'c1' });
  });
});
