import { render, screen, waitFor } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { ConfigProvider, message } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import { tokenStore, type PublicUser } from '../api/client';
import { usersApi } from '../api/users';
import { useAuth } from '../store/auth';
import { shellTheme } from '../theme';
import { PasswordDialog, ProfileDialog } from './AccountDialogs';

function makeUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u1',
    username: 'alice',
    email: 'alice@lab.org',
    studentNo: '20240001',
    phone: '13800001111',
    office: 'B202',
    advisor: 'Prof. Li',
    researchInterest: 'Graph Neural Networks',
    department: { id: 'd1', name: '数据智能组' },
    status: 'active',
    roles: [{ code: 'member', name: '成员' }],
    permissions: [],
    ...overrides,
  };
}

function makeAxiosError(msg: string): AxiosError {
  return new AxiosError(msg, '400', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: { message: msg },
  });
}

function makeMessageReturn(): ReturnType<typeof message.success> {
  const close = () => undefined;
  const promise = Promise.resolve(true);
  return Object.assign(close, {
    then: promise.then.bind(promise),
  });
}

const TEST_THEME = shellTheme(true);
const setupFastUser = () =>
  userEvent.setup({ delay: null, pointerEventsCheck: PointerEventsCheckLevel.Never });

function renderWithTheme(ui: React.ReactNode) {
  return render(
    <ConfigProvider locale={zhCN} theme={TEST_THEME}>
      {ui}
    </ConfigProvider>,
  );
}

describe('AccountDialogs', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuth.setState({ user: makeUser(), ready: true });
    vi.clearAllMocks();
    vi.spyOn(message, 'success').mockImplementation(() => makeMessageReturn());
    vi.spyOn(message, 'error').mockImplementation(() => makeMessageReturn());
  });

  afterEach(() => {
    localStorage.clear();
    useAuth.setState({ user: null, ready: false });
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  describe('ProfileDialog', () => {
    it('does not render modal content when open=false', () => {
      renderWithTheme(<ProfileDialog open={false} onClose={vi.fn()} />);
      expect(screen.queryByText('个人资料')).not.toBeInTheDocument();
    });

    it('renders disabled email/department and prefilled editable profile fields', () => {
      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);

      expect(screen.getByText('个人资料')).toBeInTheDocument();
      const emailInput = screen.getByText('邮箱').closest('.ant-form-item')?.querySelector('input');
      const deptInput = screen.getByText('部门').closest('.ant-form-item')?.querySelector('input');
      expect(emailInput).toBeDisabled();
      expect(emailInput).toHaveValue('alice@lab.org');
      expect(deptInput).toBeDisabled();
      expect(deptInput).toHaveValue('数据智能组');

      expect(screen.getByLabelText('电话')).toHaveValue('13800001111');
      expect(screen.getByLabelText('办公室')).toHaveValue('B202');
      expect(screen.getByLabelText('导师')).toHaveValue('Prof. Li');
      expect(screen.getByLabelText('研究方向')).toHaveValue('Graph Neural Networks');
    });

    it('shows 未分配 when user has no department', () => {
      useAuth.setState({ user: makeUser({ department: null }), ready: true });
      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);

      const deptInput = screen.getByText('部门').closest('.ant-form-item')?.querySelector('input');
      expect(deptInput).toBeDisabled();
      expect(deptInput).toHaveValue('未分配');
    });

    it('submits updated profile, reloads user via loadMe, shows success toast, and closes', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      const updatedUser = makeUser({ phone: '13911112222', office: 'C303' });
      tokenStore.set('acc-1', 'ref-1');

      const updateSpy = vi.spyOn(usersApi, 'updateMe').mockResolvedValueOnce(updatedUser);
      const meSpy = vi.spyOn(authApi, 'me').mockResolvedValueOnce(updatedUser);

      renderWithTheme(<ProfileDialog open onClose={onClose} />);

      const phoneInput = screen.getByLabelText('电话');
      await user.clear(phoneInput);
      await user.type(phoneInput, '13911112222');

      const officeInput = screen.getByLabelText('办公室');
      await user.clear(officeInput);
      await user.type(officeInput, 'C303');

      await user.click(screen.getByText(/保\s*存/).closest('button')!);

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          phone: '13911112222',
          office: 'C303',
          advisor: 'Prof. Li',
          researchInterest: 'Graph Neural Networks',
        });
      });
      expect(meSpy).toHaveBeenCalledTimes(1);
      expect(useAuth.getState().user).toEqual(updatedUser);
      expect(message.success).toHaveBeenCalledWith('已保存');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('shows error toast and stays open when updateMe fails', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      vi.spyOn(usersApi, 'updateMe').mockRejectedValueOnce(makeAxiosError('电话格式无效'));
      const meSpy = vi.spyOn(authApi, 'me');

      renderWithTheme(<ProfileDialog open onClose={onClose} />);
      await user.click(screen.getByText(/保\s*存/).closest('button')!);

      await waitFor(() => {
        expect(message.error).toHaveBeenCalledWith('电话格式无效');
      });
      expect(meSpy).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('calls onClose when cancelled', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      renderWithTheme(<ProfileDialog open onClose={onClose} />);

      await user.click(document.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('PasswordDialog', () => {
    it('requires oldPassword and newPassword when submitted empty', async () => {
      const user = setupFastUser();
      const changeSpy = vi.spyOn(authApi, 'changePassword');

      renderWithTheme(<PasswordDialog open onClose={vi.fn()} />);

      // Empty submit
      await user.click(screen.getByText(/保\s*存/).closest('button')!);
      expect(await screen.findByText('至少 8 位，且同时包含字母和数字')).toBeInTheDocument();
      expect(changeSpy).not.toHaveBeenCalled();

      // Valid newPassword while oldPassword remains empty
      await user.type(screen.getByLabelText('新密码'), 'Abcd1234');
      await user.click(screen.getByText(/保\s*存/).closest('button')!);
      await waitFor(() => {
        const oldPasswordItem = screen.getByLabelText('原密码').closest('.ant-form-item');
        expect(oldPasswordItem?.querySelector('.ant-form-item-explain-error')).toBeInTheDocument();
      });
      expect(changeSpy).not.toHaveBeenCalled();
    });

    it.each([
      ['letters-only', 'abcdefgh'],
      ['digits-only', '12345678'],
      ['7-char boundary', 'Abc1234'],
    ])('rejects weak newPassword (%s: %s) before calling changePassword', async (_label, weak) => {
      const user = setupFastUser();
      const changeSpy = vi.spyOn(authApi, 'changePassword');

      renderWithTheme(<PasswordDialog open onClose={vi.fn()} />);

      await user.type(screen.getByLabelText('原密码'), 'OldPass123');
      await user.type(screen.getByLabelText('新密码'), weak);
      await user.click(screen.getByText(/保\s*存/).closest('button')!);

      expect(await screen.findByText('至少 8 位，且同时包含字母和数字')).toBeInTheDocument();
      expect(changeSpy).not.toHaveBeenCalled();
    });

    it('submits valid password change, re-authenticates user, shows toast, and closes', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      const currentUser = makeUser();
      const changeSpy = vi.spyOn(authApi, 'changePassword').mockResolvedValueOnce({} as never);
      const loginSpy = vi.spyOn(authApi, 'login').mockResolvedValueOnce({
        accessToken: 'new-acc',
        refreshToken: 'new-ref',
        user: currentUser,
      });

      renderWithTheme(<PasswordDialog open onClose={onClose} />);

      await user.type(screen.getByLabelText('原密码'), 'OldPass123');
      await user.type(screen.getByLabelText('新密码'), 'Abcd1234');
      await user.click(screen.getByText(/保\s*存/).closest('button')!);

      await waitFor(() => {
        expect(changeSpy).toHaveBeenCalledWith('OldPass123', 'Abcd1234');
      });
      expect(loginSpy).toHaveBeenCalledWith('alice', 'Abcd1234');
      expect(tokenStore.access).toBe('new-acc');
      expect(message.success).toHaveBeenCalledWith('密码已更新');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('skips re-login guard when user is null', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      useAuth.setState({ user: null, ready: true });
      const changeSpy = vi.spyOn(authApi, 'changePassword').mockResolvedValueOnce({} as never);
      const loginSpy = vi.spyOn(authApi, 'login');

      renderWithTheme(<PasswordDialog open onClose={onClose} />);

      await user.type(screen.getByLabelText('原密码'), 'OldPass123');
      await user.type(screen.getByLabelText('新密码'), 'NewPass456');
      await user.click(screen.getByText(/保\s*存/).closest('button')!);

      await waitFor(() => {
        expect(changeSpy).toHaveBeenCalledWith('OldPass123', 'NewPass456');
      });
      expect(loginSpy).not.toHaveBeenCalled();
      expect(message.success).toHaveBeenCalledWith('密码已更新');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('shows error toast and keeps modal open when changePassword rejects', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      vi.spyOn(authApi, 'changePassword').mockRejectedValueOnce(makeAxiosError('原密码错误'));
      const loginSpy = vi.spyOn(authApi, 'login');

      renderWithTheme(<PasswordDialog open onClose={onClose} />);

      await user.type(screen.getByLabelText('原密码'), 'WrongPass1');
      await user.type(screen.getByLabelText('新密码'), 'NewPass456');
      await user.click(screen.getByText(/保\s*存/).closest('button')!);

      await waitFor(() => {
        expect(message.error).toHaveBeenCalledWith('原密码错误');
      });
      expect(loginSpy).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('calls onClose when cancelled', async () => {
      const user = setupFastUser();
      const onClose = vi.fn();
      renderWithTheme(<PasswordDialog open onClose={onClose} />);

      await user.click(document.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
