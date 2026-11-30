import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicUser } from './api/client';
import { AppRouter } from './router';
import { useAuth } from './store/auth';

vi.mock('./components/AppLayout', () => ({
  AppLayout: () => (
    <div data-testid="app-layout">
      <Outlet />
    </div>
  ),
}));

vi.mock('./pages/LoginPage', () => ({
  LoginPage: () => <div data-testid="page-login" />,
}));
vi.mock('./pages/WorkbenchPage', () => ({
  WorkbenchPage: () => <div data-testid="page-workbench" />,
}));
vi.mock('./pages/MessagesPage', () => ({
  MessagesPage: () => <div data-testid="page-messages" />,
}));
vi.mock('./pages/DocsPage', () => ({
  DocsPage: () => <div data-testid="page-docs" />,
}));
vi.mock('./pages/SearchPage', () => ({
  SearchPage: () => <div data-testid="page-search" />,
}));
vi.mock('./pages/PersonalTasksPage', () => ({
  PersonalTasksPage: () => <div data-testid="page-personal-tasks" />,
}));
vi.mock('./pages/AnnouncementsPage', () => ({
  AnnouncementsPage: () => <div data-testid="page-announcements" />,
}));
vi.mock('./pages/ReportsPage', () => ({
  ReportsPage: () => <div data-testid="page-reports" />,
}));
vi.mock('./pages/ApprovalsPage', () => ({
  ApprovalsPage: () => <div data-testid="page-approvals" />,
}));
vi.mock('./pages/DirectoryPage', () => ({
  DirectoryPage: () => <div data-testid="page-directory" />,
}));
vi.mock('./pages/BountiesPage', () => ({
  BountiesPage: () => <div data-testid="page-bounties" />,
}));
vi.mock('./pages/ProjectsPage', () => ({
  ProjectsPage: () => <div data-testid="page-projects" />,
}));
vi.mock('./pages/ProjectDetailPage', () => ({
  ProjectDetailPage: function MockProjectDetailPage() {
    const { id } = useParams();
    return <div data-testid="page-project-detail">{id}</div>;
  },
}));
vi.mock('./pages/UsersPage', () => ({
  UsersPage: () => <div data-testid="page-users" />,
}));
vi.mock('./pages/AuditPage', () => ({
  AuditPage: () => <div data-testid="page-audit" />,
}));

function makeUser(permissions: string[] = []): PublicUser {
  return {
    id: 'u1',
    username: 'tester',
    email: 'tester@example.com',
    studentNo: '20240010',
    phone: '',
    office: '',
    advisor: '',
    researchInterest: '',
    department: null,
    status: 'active',
    roles: [],
    permissions,
  };
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

describe('AppRouter', () => {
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

  it('renders loading spinner while auth is not ready on guarded routes', () => {
    const { container } = renderAt('/');

    expect(container.querySelector('.ant-spin')).toBeInTheDocument();
    expect(screen.queryByTestId('app-layout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('page-login')).not.toBeInTheDocument();
  });

  it('allows /login even when auth is not ready or user is null', () => {
    renderAt('/login');
    expect(screen.getByTestId('page-login')).toBeInTheDocument();
  });

  it.each(['/', '/projects', '/admin/users', '/reports'])(
    'redirects unauthenticated user on %s to /login',
    (path) => {
      useAuth.setState({ user: null, ready: true });
      renderAt(path);

      expect(screen.getByTestId('page-login')).toBeInTheDocument();
      expect(screen.queryByTestId('app-layout')).not.toBeInTheDocument();
    },
  );

  it.each([
    ['/', 'page-workbench'],
    ['/messages', 'page-messages'],
    ['/docs', 'page-docs'],
    ['/search', 'page-search'],
    ['/personal-tasks', 'page-personal-tasks'],
    ['/announcements', 'page-announcements'],
    ['/directory', 'page-directory'],
    ['/bounties', 'page-bounties'],
    ['/projects', 'page-projects'],
  ])('renders authenticated route %s inside AppLayout', (path, testId) => {
    useAuth.setState({ user: makeUser(), ready: true });
    renderAt(path);

    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.getByTestId(testId)).toBeInTheDocument();
  });

  it('passes :id route parameter to ProjectDetailPage', () => {
    useAuth.setState({ user: makeUser(), ready: true });
    renderAt('/projects/proj-99');

    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.getByTestId('page-project-detail')).toHaveTextContent(/^proj-99$/);
  });

  it.each([
    ['/reports', 'report.submit', 'page-reports'],
    ['/approvals', 'approval.submit', 'page-approvals'],
    ['/admin/users', 'user.manage', 'page-users'],
    ['/admin/audit', 'audit.view', 'page-audit'],
  ])(
    'redirects %s to / when permission %s is missing, and renders when present',
    (path, permission, testId) => {
      useAuth.setState({ user: makeUser([]), ready: true });
      const first = renderAt(path);
      expect(screen.getByTestId('page-workbench')).toBeInTheDocument();
      expect(screen.queryByTestId(testId)).not.toBeInTheDocument();
      first.unmount();

      useAuth.setState({ user: makeUser([permission]), ready: true });
      renderAt(path);
      expect(screen.getByTestId(testId)).toBeInTheDocument();
    },
  );

  it('redirects unknown wildcard paths to / when authenticated and to /login when unauthenticated', () => {
    useAuth.setState({ user: makeUser(), ready: true });
    const authed = renderAt('/does/not/exist');
    expect(screen.getByTestId('page-workbench')).toBeInTheDocument();
    authed.unmount();

    useAuth.setState({ user: null, ready: true });
    renderAt('/does/not/exist');
    expect(screen.getByTestId('page-login')).toBeInTheDocument();
  });
});
