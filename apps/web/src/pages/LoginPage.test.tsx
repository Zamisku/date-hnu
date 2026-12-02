import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import type { PublicUser } from '../api/client';
import { useAppearance } from '../store/appearance';
import { useAuth } from '../store/auth';
import { LoginPage } from './LoginPage';

vi.mock('../api/auth', () => ({
  authApi: {
    login: vi.fn(),
    register: vi.fn(),
    me: vi.fn(),
    changePassword: vi.fn(),
    logout: vi.fn(),
  },
}));

vi.mock('../components/LoginStageVideo', () => ({
  LoginStageVideo: ({ onRevealTitle }: { onRevealTitle: () => void }) => (
    <div data-testid="login-stage-video-mock">
      <button type="button" data-testid="trigger-reveal" onClick={onRevealTitle}>
        reveal
      </button>
    </div>
  ),
}));

function makeUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u1',
    username: 'alice',
    email: 'alice@example.com',
    studentNo: '20240001',
    phone: '',
    office: '',
    advisor: '',
    researchInterest: '',
    department: null,
    status: 'active',
    roles: [],
    permissions: [],
    ...overrides,
  };
}

function makeAxiosError(message: string): AxiosError {
  return new AxiosError(message, '400', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: { message },
  });
}

const setupFastUser = () =>
  userEvent.setup({ delay: null, pointerEventsCheck: PointerEventsCheckLevel.Never });

function renderLoginPage() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<div data-testid="home-route">home</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  let prevTitle: string;
  let prevBg: string;
  let prevColorScheme: string;

  beforeEach(() => {
    prevTitle = document.title;
    prevBg = document.documentElement.style.background;
    prevColorScheme = document.documentElement.style.colorScheme;
    localStorage.clear();
    useAuth.setState({ user: null, ready: true });
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.title = prevTitle;
    document.documentElement.style.background = prevBg;
    document.documentElement.style.colorScheme = prevColorScheme;
    localStorage.clear();
    useAuth.setState({ user: null, ready: false });
    vi.restoreAllMocks();
  });

  it('hides form while ready=false, keeps title hidden until video reveal, and mounts stage video', () => {
    useAuth.setState({ user: null, ready: false });
    renderLoginPage();

    const heading = screen.getByRole('heading', { name: '大数据实验室项目管理平台' });
    expect(heading).toBeInTheDocument();
    expect(heading).toHaveAttribute('data-revealed', 'false');
    expect(screen.getByTestId('login-stage-video-mock')).toBeInTheDocument();
    expect(screen.queryByLabelText('学号')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '登录' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('trigger-reveal'));
    expect(heading).toHaveAttribute('data-revealed', 'true');
  });

  it('redirects immediately to / when user is already authenticated', async () => {
    useAuth.setState({ user: makeUser(), ready: true });
    renderLoginPage();

    expect(await screen.findByTestId('home-route')).toBeInTheDocument();
  });

  it('sets document.title and html styles on mount and restores them on unmount', () => {
    useAppearance.setState({ themeMode: 'light' });
    document.title = 'Initial Title';
    document.documentElement.style.background = 'rgb(10, 10, 10)';
    document.documentElement.style.colorScheme = 'dark';
    document.documentElement.dataset.theme = 'dark';

    const { unmount } = renderLoginPage();
    expect(document.title).toBe('大数据实验室项目管理平台');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');

    unmount();
    expect(document.title).toBe('Initial Title');
    expect(document.documentElement.style.background).toBe('rgb(10, 10, 10)');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('auto-focuses 学号 input on login and username input on register, and toggles password visibility independently', async () => {
    const user = userEvent.setup();
    renderLoginPage();

    expect(screen.getByLabelText('学号')).toHaveFocus();

    const passwordInput = screen.getByLabelText('密码');
    expect(passwordInput).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: '显示密码' }));
    expect(passwordInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: '隐藏密码' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByLabelText('用户名')).toHaveFocus();

    const confirmInput = screen.getByLabelText('确认密码');
    expect(confirmInput).toHaveAttribute('type', 'password');
    const showButtons = screen.getAllByRole('button', { name: '显示密码' });
    expect(showButtons).toHaveLength(1); // password is still shown, confirm is hidden
    await user.click(showButtons[0]);
    expect(confirmInput).toHaveAttribute('type', 'text');
  });

  it('validates login fields before calling authApi.login', async () => {
    const user = userEvent.setup();
    renderLoginPage();

    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请输入学号');
    expect(authApi.login).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('学号'), '   ');
    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请输入学号');

    await user.clear(screen.getByLabelText('学号'));
    await user.type(screen.getByLabelText('学号'), '20240001');
    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请输入密码');
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('locks submit button while login is pending and navigates to / on success', async () => {
    const user = userEvent.setup();
    let resolveLogin!: (value: { accessToken: string; refreshToken: string; user: PublicUser }) => void;
    vi.mocked(authApi.login).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogin = resolve;
        }),
    );

    renderLoginPage();

    await user.type(screen.getByLabelText('学号'), '20240001');
    await user.type(screen.getByLabelText('密码'), 'Pass1234');
    const submitBtn = screen.getByRole('button', { name: '登录' });
    await user.click(submitBtn);

    expect(submitBtn).toBeDisabled();
    fireEvent.submit(submitBtn.closest('form')!);
    expect(authApi.login).toHaveBeenCalledTimes(1);
    expect(authApi.login).toHaveBeenCalledWith('20240001', 'Pass1234');

    resolveLogin({
      accessToken: 'tok-a',
      refreshToken: 'tok-r',
      user: makeUser(),
    });

    expect(await screen.findByTestId('home-route')).toBeInTheDocument();
  });

  it('displays AxiosError message and fallback message on login failure', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.login)
      .mockRejectedValueOnce(makeAxiosError('学号或密码错误'))
      .mockRejectedValueOnce(new Error('network error'));

    renderLoginPage();

    await user.type(screen.getByLabelText('学号'), '20240001');
    await user.type(screen.getByLabelText('密码'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('学号或密码错误');
    expect(screen.getByRole('button', { name: '登录' })).not.toBeDisabled();

    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('登录失败');
  });

  it('clears prior errors when switching between login and register modes', async () => {
    const user = userEvent.setup();
    renderLoginPage();

    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请输入学号');

    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('heading', { name: '注册' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('');
    expect(screen.getByLabelText('邮箱')).toBeInTheDocument();
    expect(screen.getByLabelText('学号')).toBeInTheDocument();
    expect(screen.getByLabelText('确认密码')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent('用户名需为 3-32 个字符，可为字母、数字、下划线或中文');

    await user.click(screen.getByRole('button', { name: '登录' }));
    expect(screen.getByRole('heading', { name: '登录' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('');
  });

  it('enforces all 5 register validation branches before calling authApi.register', async () => {
    const user = setupFastUser();
    renderLoginPage();

    await user.click(screen.getByRole('button', { name: '注册' }));

    // 1. Invalid username
    await user.type(screen.getByLabelText('用户名'), 'ab');
    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent('用户名需为 3-32 个字符，可为字母、数字、下划线或中文');

    // 2. Invalid email
    await user.clear(screen.getByLabelText('用户名'));
    await user.type(screen.getByLabelText('用户名'), 'valid_user');
    await user.type(screen.getByLabelText('邮箱'), 'invalid-email');
    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请输入有效的邮箱');

    // 3. Invalid studentNo
    await user.clear(screen.getByLabelText('邮箱'));
    await user.type(screen.getByLabelText('邮箱'), 'valid@example.com');
    await user.type(screen.getByLabelText('学号'), '24-1');
    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent('学号需为 4-32 位字母或数字');

    // 4. Weak password (letters-only, digits-only, 7-char off-by-one)
    await user.clear(screen.getByLabelText('学号'));
    await user.type(screen.getByLabelText('学号'), '20240099');
    const passwordInput = screen.getByLabelText('密码');
    for (const weak of ['onlyletters', '12345678', 'Abc1234']) {
      await user.clear(passwordInput);
      await user.type(passwordInput, weak);
      await user.click(screen.getByRole('button', { name: '注册' }));
      expect(screen.getByRole('alert')).toHaveTextContent('密码至少 8 位，且同时包含字母和数字');
    }

    // 5. Confirm password mismatch (with exact 8-char valid password)
    await user.clear(passwordInput);
    await user.type(passwordInput, 'Abcd1234');
    await user.type(screen.getByLabelText('确认密码'), 'Abcd9999');
    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent('两次输入的密码不一致');

    expect(authApi.register).not.toHaveBeenCalled();
  });

  it('accepts Chinese usernames of 3–32 characters such as 林毅晨 and rejects over-length names', async () => {
    const user = setupFastUser();
    renderLoginPage();

    await user.click(screen.getByRole('button', { name: '注册' }));
    await user.type(screen.getByLabelText('用户名'), '林毅晨');
    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent('请输入有效的邮箱');

    await user.clear(screen.getByLabelText('用户名'));
    await user.type(screen.getByLabelText('用户名'), '林'.repeat(33));
    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      '用户名需为 3-32 个字符，可为字母、数字、下划线或中文',
    );
    expect(authApi.register).not.toHaveBeenCalled();
  });

  it('submits valid registration and maps friendlyError messages on conflicts', async () => {
    const user = setupFastUser();
    vi.mocked(authApi.register)
      .mockRejectedValueOnce(makeAxiosError('已存在相同的 username'))
      .mockRejectedValueOnce(makeAxiosError('已存在相同的 email'))
      .mockRejectedValueOnce(makeAxiosError('已存在相同的 student_no'))
      .mockRejectedValueOnce(makeAxiosError('已存在相同的 studentNo'))
      .mockRejectedValueOnce(new Error('unexpected failure'))
      .mockResolvedValueOnce({
        accessToken: 'reg-a',
        refreshToken: 'reg-r',
        user: makeUser({ username: 'new_member' }),
      });

    renderLoginPage();

    await user.click(screen.getByRole('button', { name: '注册' }));
    await user.type(screen.getByLabelText('用户名'), 'new_member');
    await user.type(screen.getByLabelText('邮箱'), 'new@example.com');
    await user.type(screen.getByLabelText('学号'), '20248888');
    await user.type(screen.getByLabelText('密码'), 'Abcd1234');
    await user.type(screen.getByLabelText('确认密码'), 'Abcd1234');

    const submit = () => user.click(screen.getByRole('button', { name: '注册' }));

    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('已存在相同的用户名');

    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('已存在相同的邮箱');

    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('已存在相同的学号');

    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('已存在相同的学号');

    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('注册失败');

    await submit();
    await waitFor(() => {
      expect(screen.getByTestId('home-route')).toBeInTheDocument();
    });
    expect(authApi.register).toHaveBeenLastCalledWith(
      'new_member',
      'new@example.com',
      '20248888',
      'Abcd1234',
    );
  });

  it('runs View Transition on manual login instead of prematurely redirecting in useEffect', async () => {
    const user = setupFastUser();
    const startVT = vi.fn((cb: () => void) => {
      expect(document.documentElement.getAttribute('data-login-transition')).toBe('entering');
      cb();
      return { finished: Promise.resolve() };
    });
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: startVT,
    });
    vi.mocked(authApi.login).mockResolvedValueOnce({
      accessToken: 'tok-vt',
      refreshToken: 'ref-vt',
      user: makeUser(),
    });

    try {
      renderLoginPage();
      await user.type(screen.getByLabelText('学号'), '20240001');
      await user.type(screen.getByLabelText('密码'), 'Pass1234');
      await user.click(screen.getByRole('button', { name: '登录' }));

      expect(await screen.findByTestId('home-route')).toBeInTheDocument();
      expect(startVT).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(document.documentElement.hasAttribute('data-login-transition')).toBe(false);
      });
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
    }
  });
});
