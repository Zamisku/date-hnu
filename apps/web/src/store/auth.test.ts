import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import { tokenStore, type AuthResult, type PublicUser } from '../api/client';
import { hasPermission, useAuth } from './auth';

vi.mock('../api/auth', () => ({
  authApi: {
    login: vi.fn(),
    register: vi.fn(),
    me: vi.fn(),
    changePassword: vi.fn(),
    changeUsername: vi.fn(),
    logout: vi.fn(),
  },
}));

function makeUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'user-1',
    username: 'alice',
    email: 'alice@example.com',
    studentNo: '20240001',
    phone: '13800138000',
    office: 'A101',
    advisor: 'Prof. Zhang',
    researchInterest: 'Distributed Systems',
    department: { id: 'dept-1', name: '大数据实验室' },
    status: 'active',
    roles: [{ code: 'member', name: '成员' }],
    permissions: ['project.view', 'task.create'],
    ...overrides,
  };
}

describe('useAuth store & hasPermission', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuth.setState({ user: null, ready: false });
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    useAuth.setState({ user: null, ready: false });
    vi.restoreAllMocks();
  });

  it('starts with null user and ready=false', () => {
    const state = useAuth.getState();
    expect(state.user).toBeNull();
    expect(state.ready).toBe(false);
  });

  it('persists tokens to localStorage and sets user on login success', async () => {
    const user = makeUser();
    const authResult: AuthResult = {
      accessToken: 'access-123',
      refreshToken: 'refresh-456',
      user,
    };
    vi.mocked(authApi.login).mockResolvedValueOnce(authResult);

    await useAuth.getState().login('20240001', 'Secret123');

    expect(authApi.login).toHaveBeenCalledWith('20240001', 'Secret123');
    expect(localStorage.getItem('pm.accessToken')).toBe('access-123');
    expect(localStorage.getItem('pm.refreshToken')).toBe('refresh-456');
    expect(tokenStore.access).toBe('access-123');
    expect(tokenStore.refresh).toBe('refresh-456');
    expect(useAuth.getState().user).toEqual(user);
    expect(useAuth.getState().ready).toBe(false);
  });

  it('propagates error and leaves tokens and user unset on login failure', async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(new Error('invalid credentials'));

    await expect(useAuth.getState().login('20240001', 'wrong')).rejects.toThrow('invalid credentials');
    expect(tokenStore.access).toBeNull();
    expect(tokenStore.refresh).toBeNull();
    expect(useAuth.getState().user).toBeNull();
  });

  it('persists tokens and sets user on register success', async () => {
    const user = makeUser({ id: 'user-2', username: 'bob' });
    vi.mocked(authApi.register).mockResolvedValueOnce({
      accessToken: 'reg-access',
      refreshToken: 'reg-refresh',
      user,
    });

    await useAuth.getState().register('bob', 'bob@example.com', '20240002', 'Pass1234');

    expect(authApi.register).toHaveBeenCalledWith('bob', 'bob@example.com', '20240002', 'Pass1234');
    expect(localStorage.getItem('pm.accessToken')).toBe('reg-access');
    expect(localStorage.getItem('pm.refreshToken')).toBe('reg-refresh');
    expect(useAuth.getState().user).toEqual(user);
  });

  it('leaves tokens and user unset when register fails', async () => {
    vi.mocked(authApi.register).mockRejectedValueOnce(new Error('duplicate username'));

    await expect(
      useAuth.getState().register('bob', 'bob@example.com', '20240002', 'Pass1234'),
    ).rejects.toThrow('duplicate username');
    expect(tokenStore.access).toBeNull();
    expect(tokenStore.refresh).toBeNull();
    expect(useAuth.getState().user).toBeNull();
  });

  it('clears tokens, clears user, and calls authApi.logout when refresh token exists', async () => {
    tokenStore.set('access-1', 'refresh-1');
    useAuth.setState({ user: makeUser(), ready: true });
    vi.mocked(authApi.logout).mockResolvedValueOnce({} as never);

    await useAuth.getState().logout();

    expect(tokenStore.access).toBeNull();
    expect(tokenStore.refresh).toBeNull();
    expect(localStorage.getItem('pm.accessToken')).toBeNull();
    expect(localStorage.getItem('pm.refreshToken')).toBeNull();
    expect(useAuth.getState().user).toBeNull();
    expect(authApi.logout).toHaveBeenCalledWith('refresh-1');
  });

  it('skips authApi.logout when no refresh token is stored', async () => {
    useAuth.setState({ user: makeUser(), ready: true });

    await useAuth.getState().logout();

    expect(useAuth.getState().user).toBeNull();
    expect(authApi.logout).not.toHaveBeenCalled();
  });

  it('swallows authApi.logout errors and still completes logout cleanly', async () => {
    tokenStore.set('access-2', 'refresh-2');
    useAuth.setState({ user: makeUser(), ready: true });
    vi.mocked(authApi.logout).mockRejectedValueOnce(new Error('network down'));

    await expect(useAuth.getState().logout()).resolves.toBeUndefined();
    expect(tokenStore.access).toBeNull();
    expect(tokenStore.refresh).toBeNull();
    expect(useAuth.getState().user).toBeNull();
  });

  it('sets ready=true without calling authApi.me when no access token exists', async () => {
    await useAuth.getState().loadMe();

    expect(authApi.me).not.toHaveBeenCalled();
    expect(useAuth.getState().user).toBeNull();
    expect(useAuth.getState().ready).toBe(true);
  });

  it('loads user profile and sets ready=true when access token is valid', async () => {
    const user = makeUser();
    tokenStore.set('valid-access', 'valid-refresh');
    vi.mocked(authApi.me).mockResolvedValueOnce(user);

    await useAuth.getState().loadMe();

    expect(authApi.me).toHaveBeenCalledTimes(1);
    expect(useAuth.getState().user).toEqual(user);
    expect(useAuth.getState().ready).toBe(true);
  });

  it('clears tokens and sets user=null, ready=true when authApi.me rejects', async () => {
    tokenStore.set('expired-access', 'expired-refresh');
    useAuth.setState({ user: makeUser(), ready: false });
    vi.mocked(authApi.me).mockRejectedValueOnce(new Error('401 unauthorized'));

    await useAuth.getState().loadMe();

    expect(tokenStore.access).toBeNull();
    expect(tokenStore.refresh).toBeNull();
    expect(useAuth.getState().user).toBeNull();
    expect(useAuth.getState().ready).toBe(true);
  });

  it('evaluates hasPermission accurately for null, missing, and present permissions', () => {
    expect(hasPermission(null, 'project.view')).toBe(false);

    const user = makeUser({ permissions: ['report.submit', 'user.manage'] });
    expect(hasPermission(user, 'report.submit')).toBe(true);
    expect(hasPermission(user, 'user.manage')).toBe(true);
    expect(hasPermission(user, 'audit.view')).toBe(false);
  });
});
