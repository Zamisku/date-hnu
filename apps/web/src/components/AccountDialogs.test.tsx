import { render, screen, waitFor } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { ConfigProvider, message } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import { tokenStore, type PublicUser } from '../api/client';
import { notificationsApi, type EmailPreferences } from '../api/notifications';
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

    it('shows the current username and renames via 改名, refreshing tokens and client user', async () => {
      const user = setupFastUser();
      const renamed = makeUser({ username: '林毅晨' });
      tokenStore.set('acc-1', 'ref-1');
      const spy = vi.spyOn(authApi, 'changeUsername').mockResolvedValueOnce({
        accessToken: 'acc-2',
        refreshToken: 'ref-2',
        user: renamed,
      });

      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);

      const current = screen.getByText('用户名').closest('.ant-form-item')?.querySelector('input');
      expect(current).toBeDisabled();
      expect(current).toHaveValue('alice');

      await user.type(screen.getByLabelText('改名'), '林毅晨');
      await user.click(screen.getByRole('button', { name: /改\s*名/ }));

      await waitFor(() => {
        expect(spy).toHaveBeenCalledWith('林毅晨');
      });
      expect(tokenStore.access).toBe('acc-2');
      expect(tokenStore.refresh).toBe('ref-2');
      expect(useAuth.getState().user?.username).toBe('林毅晨');
      expect(message.success).toHaveBeenCalledWith('用户名已更新');
    });

    it('rejects invalid or unchanged usernames before calling changeUsername', async () => {
      const user = setupFastUser();
      const spy = vi.spyOn(authApi, 'changeUsername');

      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);

      await user.type(screen.getByLabelText('改名'), 'ab');
      await user.click(screen.getByRole('button', { name: /改\s*名/ }));
      expect(
        await screen.findByText('用户名需为 3-32 个字符，可为字母、数字、下划线或中文'),
      ).toBeInTheDocument();
      expect(spy).not.toHaveBeenCalled();

      await user.clear(screen.getByLabelText('改名'));
      await user.type(screen.getByLabelText('改名'), 'alice');
      await user.click(screen.getByRole('button', { name: /改\s*名/ }));
      await waitFor(() => {
        expect(message.error).toHaveBeenCalledWith('新用户名不能与当前用户名相同');
      });
      expect(spy).not.toHaveBeenCalled();
    });

    it('shows an error toast when rename conflicts', async () => {
      const user = setupFastUser();
      vi.spyOn(authApi, 'changeUsername').mockRejectedValueOnce(makeAxiosError('已存在相同的用户名'));

      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);
      await user.type(screen.getByLabelText('改名'), 'bob_dev');
      await user.click(screen.getByRole('button', { name: /改\s*名/ }));

      await waitFor(() => {
        expect(message.error).toHaveBeenCalledWith('已存在相同的用户名');
      });
      expect(useAuth.getState().user?.username).toBe('alice');
    });

    it('loads and updates email notification preferences and hides admin SMTP section without user.manage', async () => {
      const user = setupFastUser();
      const defaultPrefs: EmailPreferences = {
        enabled: true,
        taskAssigned: true,
        approvalPending: true,
        approvalResult: true,
        overdueReminder: true,
        reportReceived: true,
        announcement: true,
      };
      const getPrefsSpy = vi
        .spyOn(notificationsApi, 'getEmailPreferences')
        .mockResolvedValueOnce(defaultPrefs);
      const updatePrefsSpy = vi
        .spyOn(notificationsApi, 'updateEmailPreferences')
        .mockResolvedValueOnce({ ...defaultPrefs, taskAssigned: false })
        .mockResolvedValueOnce({ ...defaultPrefs, taskAssigned: false, enabled: false });
      const getStatusSpy = vi.spyOn(notificationsApi, 'getEmailStatus');

      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);

      await user.click(screen.getByRole('tab', { name: '邮件通知' }));

      const enabledSwitch = await screen.findByRole('switch', { name: '启用邮件通知' });
      const taskSwitch = screen.getByRole('switch', { name: '任务指派与更新' });
      expect(getPrefsSpy).toHaveBeenCalledTimes(1);
      expect(getStatusSpy).not.toHaveBeenCalled();
      expect(screen.queryByText('SMTP 邮件服务（管理员）')).not.toBeInTheDocument();
      expect(enabledSwitch).toBeChecked();
      expect(taskSwitch).toBeChecked();

      await user.click(taskSwitch);
      await waitFor(() => {
        expect(updatePrefsSpy).toHaveBeenCalledWith({ taskAssigned: false });
      });
      expect(taskSwitch).not.toBeChecked();
      expect(message.success).toHaveBeenCalledWith('邮件偏好已更新');

      await user.click(enabledSwitch);
      await waitFor(() => {
        expect(updatePrefsSpy).toHaveBeenCalledWith({ enabled: false });
      });
      expect(enabledSwitch).not.toBeChecked();
      expect(taskSwitch).toBeDisabled();
    });

    it('shows SMTP status and test email result (including skipped reason) for user.manage admins', async () => {
      const user = setupFastUser();
      useAuth.setState({ user: makeUser({ permissions: ['user.manage'] }), ready: true });
      vi.spyOn(notificationsApi, 'getEmailPreferences').mockResolvedValueOnce({
        enabled: true,
        taskAssigned: true,
        approvalPending: true,
        approvalResult: true,
        overdueReminder: true,
        reportReceived: true,
        announcement: true,
      });
      const statusSpy = vi
        .spyOn(notificationsApi, 'getEmailStatus')
        .mockResolvedValueOnce({ configured: false });
      const testSpy = vi
        .spyOn(notificationsApi, 'testEmail')
        .mockResolvedValueOnce({ sent: false, skipped: true, reason: 'SMTP not configured' });

      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);

      await user.click(screen.getByRole('tab', { name: '邮件通知' }));

      expect(await screen.findByText('SMTP 邮件服务（管理员）')).toBeInTheDocument();
      expect(await screen.findByText('未配置')).toBeInTheDocument();
      expect(statusSpy).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole('button', { name: '发送测试邮件' }));
      await waitFor(() => {
        expect(testSpy).toHaveBeenCalledWith('');
      });
      expect(await screen.findByText('已跳过发送：SMTP not configured')).toBeInTheDocument();
    });

    it('shows configured SMTP host/from and sends test email to specified recipient', async () => {
      const user = setupFastUser();
      useAuth.setState({ user: makeUser({ permissions: ['user.manage'] }), ready: true });
      vi.spyOn(notificationsApi, 'getEmailPreferences').mockResolvedValueOnce({
        enabled: true,
        taskAssigned: true,
        approvalPending: true,
        approvalResult: true,
        overdueReminder: true,
        reportReceived: true,
        announcement: true,
      });
      vi.spyOn(notificationsApi, 'getEmailStatus').mockResolvedValueOnce({
        configured: true,
        host: 'smtp.lab.org',
        from: 'noreply@lab.org',
      });
      const testSpy = vi
        .spyOn(notificationsApi, 'testEmail')
        .mockResolvedValueOnce({ sent: true });

      renderWithTheme(<ProfileDialog open onClose={vi.fn()} />);
      await user.click(screen.getByRole('tab', { name: '邮件通知' }));

      expect(await screen.findByText('已配置')).toBeInTheDocument();
      expect(screen.getByText(/smtp\.lab\.org/)).toBeInTheDocument();
      expect(screen.getByText(/noreply@lab\.org/)).toBeInTheDocument();

      await user.type(screen.getByLabelText('测试收件邮箱'), 'admin@lab.org');
      await user.click(screen.getByRole('button', { name: '发送测试邮件' }));

      await waitFor(() => {
        expect(testSpy).toHaveBeenCalledWith('admin@lab.org');
      });
      expect(await screen.findByText('测试邮件已发送')).toBeInTheDocument();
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
      expect(loginSpy).toHaveBeenCalledWith('20240001', 'Abcd1234');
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
