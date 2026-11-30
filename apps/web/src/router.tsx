import { Spin } from 'antd';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { AnnouncementsPage } from './pages/AnnouncementsPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AuditPage } from './pages/AuditPage';
import { BountiesPage } from './pages/BountiesPage';
import { DirectoryPage } from './pages/DirectoryPage';
import { DocsPage } from './pages/DocsPage';
import { MessagesPage } from './pages/MessagesPage';
import { PersonalTasksPage } from './pages/PersonalTasksPage';
import { ReportsPage } from './pages/ReportsPage';
import { SearchPage } from './pages/SearchPage';
import { LoginPage } from './pages/LoginPage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { UsersPage } from './pages/UsersPage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { hasPermission, useAuth } from './store/auth';

function Guard({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuth();
  if (!ready) return <Spin style={{ display: 'block', margin: '120px auto' }} />;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function PermissionRoute({ code, children }: { code: string; children: React.ReactNode }) {
  const user = useAuth((s) => s.user);
  if (!hasPermission(user, code)) return <Navigate to="/" replace />;
  return children;
}

export function AppRouter() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <Guard>
            <AppLayout />
          </Guard>
        }
      >
        <Route path="/" element={<WorkbenchPage />} />
        <Route path="/messages" element={<MessagesPage />} />
        <Route path="/docs" element={<DocsPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/personal-tasks" element={<PersonalTasksPage />} />
        <Route path="/announcements" element={<AnnouncementsPage />} />
        <Route
          path="/reports"
          element={
            <PermissionRoute code="report.submit">
              <ReportsPage />
            </PermissionRoute>
          }
        />
        <Route
          path="/approvals"
          element={
            <PermissionRoute code="approval.submit">
              <ApprovalsPage />
            </PermissionRoute>
          }
        />
        <Route path="/directory" element={<DirectoryPage />} />
        <Route path="/bounties" element={<BountiesPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:id" element={<ProjectDetailPage />} />
        <Route
          path="/admin/users"
          element={
            <PermissionRoute code="user.manage">
              <UsersPage />
            </PermissionRoute>
          }
        />
        <Route
          path="/admin/audit"
          element={
            <PermissionRoute code="audit.view">
              <AuditPage />
            </PermissionRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
