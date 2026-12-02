import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import { tokenStore, type PublicUser } from '../api/client';
import { dashboardApi, type DashboardView } from '../api/dashboard';
import { notificationsApi } from '../api/notifications';
import { searchApi, type SearchResult } from '../api/search';
import { useAppearance } from '../store/appearance';
import { useAuth } from '../store/auth';
import { shellTheme } from '../theme';
import { AppLayout } from './AppLayout';

function makeUser(permissions: string[] = []): PublicUser {
  return {
    id: 'u1',
    username: 'zhangsan',
    email: 'zhangsan@lab.org',
    studentNo: '20240008',
    phone: '13800008888',
    office: 'D404',
    advisor: 'Prof. Wang',
    researchInterest: 'Stream Processing',
    department: { id: 'd1', name: '系统组' },
    status: 'active',
    roles: [{ code: 'member', name: '成员' }],
    permissions,
  };
}

function makeDashboard(overrides: Partial<DashboardView> = {}): DashboardView {
  return {
    myOpenTasks: 0,
    myOverdueTasks: 0,
    awaitingMyAcceptance: 0,
    unreadAnnouncements: 0,
    pendingApprovals: 0,
    personalOpenTasks: 0,
    unreadMessages: 0,
    unreadReports: 0,
    ...overrides,
  };
}

const EMPTY_SEARCH: SearchResult = {
  users: [],
  projects: [],
  tasks: [],
  announcements: [],
  approvals: [],
  reports: [],
  personalTasks: [],
  messages: [],
  documents: [],
};

function resetTheme() {
  useAppearance.setState({ themeMode: 'light' });
  document.documentElement.dataset.theme = 'light';
  document.documentElement.style.colorScheme = 'light';
}

function OutletProbe() {
  const location = useLocation();
  return <div data-testid="outlet-probe">{location.pathname + location.search}</div>;
}

const TEST_THEME = shellTheme(true);
const setupFastUser = () =>
  userEvent.setup({ delay: null, pointerEventsCheck: PointerEventsCheckLevel.Never });

function renderLayout(initialPath = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={TEST_THEME}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/login" element={<div data-testid="login-page">login</div>} />
            <Route element={<AppLayout />}>
              <Route path="*" element={<OutletProbe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('AppLayout', () => {
  let prevTitle: string;
  let origPlatformDesc: PropertyDescriptor | undefined;

  beforeEach(() => {
    prevTitle = document.title;
    origPlatformDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
    localStorage.clear();
    resetTheme();
    Element.prototype.scrollIntoView = () => {};
    useAuth.setState({ user: makeUser(), ready: true });
    vi.clearAllMocks();
    vi.spyOn(dashboardApi, 'get').mockResolvedValue(makeDashboard());
    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(0);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([]);
    vi.spyOn(searchApi, 'query').mockResolvedValue(EMPTY_SEARCH);
  });

  afterEach(() => {
    document.title = prevTitle;
    if (origPlatformDesc) {
      Object.defineProperty(Navigator.prototype, 'platform', origPlatformDesc);
    }
    localStorage.clear();
    resetTheme();
    useAuth.setState({ user: null, ready: false });
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('sets document.title on mount, restores on unmount, and renders brand and outlet', () => {
    document.title = 'Previous Page';
    const { unmount } = renderLayout('/');

    expect(document.title).toBe('大数据实验室项目管理平台');
    expect(screen.getByText(/大数据实验室/)).toBeInTheDocument();
    expect(screen.getByText(/项目管理平台/)).toBeInTheDocument();
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/$/);

    unmount();
    expect(document.title).toBe('Previous Page');
  });

  it.each([
    ['/', '工作台'],
    ['/messages', '消息'],
    ['/docs', '文档'],
    ['/search', '搜索'],
    ['/personal-tasks', '个人任务'],
    ['/announcements', '公告'],
    ['/reports', '汇报'],
    ['/approvals', '办事'],
    ['/directory', '通讯录'],
    ['/bounties', '项目悬赏'],
    ['/projects', '项目'],
    ['/projects/proj-77', '项目'],
    ['/admin/users', '用户管理'],
    ['/admin/audit', '操作日志'],
    ['/unknown-subpath', '工作台'],
  ])('maps route %s to header page title %s', (path, expectedTitle) => {
    renderLayout(path);
    expect(document.querySelector('header')).toHaveTextContent(expectedTitle);
  });

  it('hides report, approval, and admin navigation items for user without permissions', () => {
    useAuth.setState({ user: makeUser([]), ready: true });
    renderLayout('/');

    expect(screen.getByText('个人')).toBeInTheDocument();
    expect(screen.getByText('业务')).toBeInTheDocument();
    expect(screen.getByText('协同')).toBeInTheDocument();
    expect(screen.queryByText('管理')).not.toBeInTheDocument();
    expect(screen.queryByText('汇报')).not.toBeInTheDocument();
    expect(screen.queryByText('办事')).not.toBeInTheDocument();
    expect(screen.queryByText('用户管理')).not.toBeInTheDocument();
    expect(screen.queryByText('操作日志')).not.toBeInTheDocument();
  });

  it('shows 汇报 and hides 办事 when only report.submit is granted', () => {
    useAuth.setState({ user: makeUser(['report.submit']), ready: true });
    renderLayout('/');

    expect(screen.getByText('汇报')).toBeInTheDocument();
    expect(screen.queryByText('办事')).not.toBeInTheDocument();
    expect(screen.queryByText('管理')).not.toBeInTheDocument();
  });

  it('shows 办事 and hides 汇报 when only approval.submit is granted', () => {
    useAuth.setState({ user: makeUser(['approval.submit']), ready: true });
    renderLayout('/');

    expect(screen.getByText('办事')).toBeInTheDocument();
    expect(screen.queryByText('汇报')).not.toBeInTheDocument();
    expect(screen.queryByText('管理')).not.toBeInTheDocument();
  });

  it('hides pendingApprovals count when approval.review is absent after dashboard loads', async () => {
    vi.spyOn(dashboardApi, 'get').mockResolvedValue(
      makeDashboard({ pendingApprovals: 6, unreadReports: 2 }),
    );
    useAuth.setState({ user: makeUser(['report.submit', 'approval.submit']), ready: true });
    renderLayout('/');

    expect(screen.getByText('汇报')).toBeInTheDocument();
    expect(screen.getByText('办事')).toBeInTheDocument();
    expect(await screen.findByText('2')).toBeInTheDocument();
    expect(screen.queryByText('6')).not.toBeInTheDocument();
    expect(screen.queryByText('管理')).not.toBeInTheDocument();
  });

  it('shows 管理 and 用户管理 while hiding 操作日志 when only user.manage is granted', () => {
    useAuth.setState({ user: makeUser(['user.manage']), ready: true });
    renderLayout('/');

    expect(screen.getByText('管理')).toBeInTheDocument();
    expect(screen.getByText('用户管理')).toBeInTheDocument();
    expect(screen.queryByText('操作日志')).not.toBeInTheDocument();
  });

  it('shows 管理 and 操作日志 while hiding 用户管理 when only audit.view is granted', () => {
    useAuth.setState({ user: makeUser(['audit.view']), ready: true });
    renderLayout('/');

    expect(screen.getByText('管理')).toBeInTheDocument();
    expect(screen.getByText('操作日志')).toBeInTheDocument();
    expect(screen.queryByText('用户管理')).not.toBeInTheDocument();
  });

  it('displays unread counts and caps values above 99 at 99+', async () => {
    vi.spyOn(dashboardApi, 'get').mockResolvedValue(
      makeDashboard({
        unreadMessages: 3,
        unreadAnnouncements: 100,
        unreadReports: 99,
        pendingApprovals: 105,
      }),
    );
    useAuth.setState({
      user: makeUser(['report.submit', 'approval.submit', 'approval.review']),
      ready: true,
    });

    renderLayout('/');

    expect(await screen.findByText('3')).toBeInTheDocument();
    expect(screen.getByText('99')).toBeInTheDocument();
    expect(screen.getAllByText('99+')).toHaveLength(2);
  });

  it('toggles sidebar collapse, switches brand to PM, and shows collapsed badges', async () => {
    const user = setupFastUser();
    vi.spyOn(dashboardApi, 'get').mockResolvedValue(makeDashboard({ unreadMessages: 5 }));
    renderLayout('/');

    expect(await screen.findByText('5')).toBeInTheDocument();
    await user.click(screen.getByLabelText('收起侧栏'));

    expect(screen.getByText('PM')).toBeInTheDocument();
    expect(screen.getByLabelText('展开侧栏')).toBeInTheDocument();
    expect(document.querySelector('.ant-menu .ant-badge-count')).toBeInTheDocument();

    await user.click(screen.getByLabelText('展开侧栏'));
    expect(screen.getByText(/大数据实验室/)).toBeInTheDocument();
  });

  it('navigates when clicking a sidebar menu item', async () => {
    const user = setupFastUser();
    renderLayout('/');

    await user.click(screen.getByText('项目悬赏'));
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/bounties$/);
  });

  it('shows Mac shortcut hint on Mac platform', () => {
    Object.defineProperty(Navigator.prototype, 'platform', {
      configurable: true,
      get: () => 'MacIntel',
    });

    renderLayout('/');
    expect(screen.getByText('⌘K')).toBeInTheDocument();
  });

  it('shows Ctrl K hint on non-Mac platform, opens the command palette on Cmd/Ctrl+K, cleans up listener, and submits non-empty query', async () => {
    const user = setupFastUser();
    Object.defineProperty(Navigator.prototype, 'platform', {
      configurable: true,
      get: () => 'Linux x86_64',
    });

    const { unmount } = renderLayout('/');
    expect(screen.getByText('Ctrl K')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument();

    const ctrlEvent = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true });
    window.dispatchEvent(ctrlEvent);
    expect(ctrlEvent.defaultPrevented).toBe(true);

    const searchInput = await screen.findByPlaceholderText('搜索页面、项目、任务、人员或切换外观…');
    await waitFor(() => expect(searchInput).toHaveFocus());

    // Whitespace-only query does not jump to /search
    await user.type(searchInput, '   {Enter}');
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/$/);

    const metaEvent = new KeyboardEvent('keydown', { key: 'K', metaKey: true, cancelable: true });
    window.dispatchEvent(metaEvent);
    expect(metaEvent.defaultPrevented).toBe(true);
    const reopened = await screen.findByPlaceholderText('搜索页面、项目、任务、人员或切换外观…');
    await waitFor(() => expect(reopened).toHaveFocus());

    // Trimmed non-empty query navigates to /search?q=... from the palette
    await user.type(reopened, '  alpha beta  ');
    fireEvent.keyDown(reopened, { key: 'Enter', code: 'Enter', charCode: 13 });
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/search\?q=alpha%20beta$/);

    // Listener removed on unmount
    unmount();
    const afterUnmount = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true });
    window.dispatchEvent(afterUnmount);
    expect(afterUnmount.defaultPrevented).toBe(false);
  });

  it('shows only 新建任务 in quick-create menu without permissions and navigates on click', async () => {
    const user = setupFastUser();
    useAuth.setState({ user: makeUser([]), ready: true });
    renderLayout('/');

    await user.hover(screen.getByText(/新\s*建/).closest('button')!);
    expect(await screen.findByText('新建任务')).toBeInTheDocument();
    expect(screen.queryByText('新建项目')).not.toBeInTheDocument();
    expect(screen.queryByText('写汇报')).not.toBeInTheDocument();
    await user.click(screen.getByText('新建任务'));
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/personal-tasks\?create=1$/);
  });

  it('shows 新建项目 and hides 写汇报 in quick-create menu when only project.create is granted', async () => {
    const user = setupFastUser();
    useAuth.setState({ user: makeUser(['project.create']), ready: true });
    renderLayout('/');

    await user.hover(screen.getByText(/新\s*建/).closest('button')!);
    expect(await screen.findByText('新建项目')).toBeInTheDocument();
    expect(screen.queryByText('写汇报')).not.toBeInTheDocument();
    await user.click(screen.getByText('新建项目'));
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/projects\?create=1$/);
  });

  it('shows 写汇报 and hides 新建项目 in quick-create menu when only report.submit is granted', async () => {
    const user = setupFastUser();
    useAuth.setState({ user: makeUser(['report.submit']), ready: true });
    renderLayout('/');

    await user.hover(screen.getByText(/新\s*建/).closest('button')!);
    expect(await screen.findByText('写汇报')).toBeInTheDocument();
    expect(screen.queryByText('新建项目')).not.toBeInTheDocument();
    await user.click(screen.getByText('写汇报'));
    expect(screen.getByTestId('outlet-probe')).toHaveTextContent(/^\/reports\?create=1$/);
  });

  it('opens ProfileDialog from hover-triggered account menu', async () => {
    const user = setupFastUser();
    renderLayout('/');

    await user.hover(screen.getByText('zhangsan'));
    await user.click(await screen.findByText('个人资料'));
    const emailInput = (await screen.findByText('邮箱')).closest('.ant-form-item')?.querySelector('input');
    expect(emailInput).toHaveValue('zhangsan@lab.org');

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeInTheDocument();
    await user.click(dialog!.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!);
    await waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument();
    });
  });

  it('opens PasswordDialog from hover-triggered account menu', async () => {
    const user = setupFastUser();
    renderLayout('/');

    await user.hover(screen.getByText('zhangsan'));
    await user.click(await screen.findByText('修改密码'));
    expect(await screen.findByLabelText('原密码')).toBeInTheDocument();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeInTheDocument();
    await user.click(dialog!.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!);
    await waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument();
    });
  });

  it('logs out and navigates to /login from hover-triggered account menu', async () => {
    const user = setupFastUser();
    tokenStore.set('acc-tok', 'ref-tok');
    const logoutSpy = vi.spyOn(authApi, 'logout').mockResolvedValueOnce({} as never);

    renderLayout('/');

    await user.hover(screen.getByText('zhangsan'));
    await user.click(await screen.findByText('退出登录'));

    await waitFor(() => {
      expect(screen.getByTestId('login-page')).toBeInTheDocument();
    });
    expect(logoutSpy).toHaveBeenCalledWith('ref-tok');
    expect(useAuth.getState().user).toBeNull();
  });

  it('toggles light and dark theme from the rail footer', async () => {
    const user = setupFastUser();
    renderLayout('/');

    await user.click(screen.getByRole('button', { name: '切换暗色模式' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(useAppearance.getState().themeMode).toBe('dark');

    await user.click(screen.getByRole('button', { name: '切换浅色模式' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(useAppearance.getState().themeMode).toBe('light');
  });
});
