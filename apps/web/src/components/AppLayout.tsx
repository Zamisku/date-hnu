import { useQuery } from '@tanstack/react-query';
import { Badge, Dropdown, Menu, type MenuProps } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { dashboardApi } from '../api/dashboard';
import { clearLoginEntrance, getLoginEntranceMode, type LoginEntranceMode } from '../lib/login-transition';
import { useAppearance } from '../store/appearance';
import { hasPermission, useAuth } from '../store/auth';
import { PasswordDialog, ProfileDialog } from './AccountDialogs';
import { CommandPalette } from './CommandPalette';
import {
  ApprovalIcon,
  AuditIcon,
  ChatIcon,
  CheckCircleIcon,
  ClockFocusIcon,
  ContactsIcon,
  DocIcon,
  DotMatrixMark,
  FolderKanbanIcon,
  KeyIcon,
  LogoutIcon,
  MegaphoneIcon,
  MoonIcon,
  PlusIcon,
  ReportIcon,
  SearchIcon,
  SidebarIcon,
  StarBountyIcon,
  SunIcon,
  UserIcon,
  UsersIcon,
} from './Icons';
import { NotificationBell } from './NotificationBell';
import styles from './AppLayout.module.css';

const PAGE_TITLE: Record<string, string> = {
  '/': '工作台',
  '/messages': '消息',
  '/docs': '文档',
  '/search': '搜索',
  '/personal-tasks': '个人任务',
  '/announcements': '公告',
  '/reports': '汇报',
  '/approvals': '办事',
  '/directory': '通讯录',
  '/bounties': '项目悬赏',
  '/projects': '项目',
  '/admin/users': '用户管理',
  '/admin/audit': '操作日志',
};

function pageTitle(pathname: string) {
  if (pathname.startsWith('/projects/')) return '项目';
  return PAGE_TITLE[pathname] ?? '工作台';
}

function shownCount(count: number) {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function AppLayout() {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const themeMode = useAppearance((s) => s.themeMode);
  const toggleTheme = useAppearance((s) => s.toggleTheme);
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [entranceMode] = useState<LoginEntranceMode>(() => getLoginEntranceMode());
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: dashboardApi.get });
  const counts = dashboard.data;

  useEffect(() => {
    if (entranceMode === 'none') return;
    const timer = window.setTimeout(clearLoginEntrance, 480);
    return () => window.clearTimeout(timer);
  }, [entranceMode]);

  useEffect(() => {
    const previous = document.title;
    document.title = '大数据实验室项目管理平台';
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selected = location.pathname.startsWith('/projects')
    ? '/projects'
    : location.pathname.startsWith('/admin/users')
      ? '/admin/users'
      : location.pathname.startsWith('/admin/audit')
        ? '/admin/audit'
        : location.pathname;

  function entry(key: string, icon: ReactNode, text: string, count = 0) {
    const shown = shownCount(count);
    return {
      key,
      icon: collapsed ? (
        <Badge count={count} size="small" color="var(--ink-3)" offset={[2, 0]}>
          {icon}
        </Badge>
      ) : (
        icon
      ),
      label: shown ? (
        <span className={styles.menuRow}>
          <span>{text}</span>
          <span className={styles.menuCount}>{shown}</span>
        </span>
      ) : (
        text
      ),
    };
  }

  const admin = [
    ...(hasPermission(user, 'user.manage') ? [entry('/admin/users', <UsersIcon />, '用户管理')] : []),
    ...(hasPermission(user, 'audit.view') ? [entry('/admin/audit', <AuditIcon />, '操作日志')] : []),
  ];
  const items: MenuProps['items'] = [
    {
      type: 'group',
      label: '个人',
      children: [
        entry('/', <ClockFocusIcon />, '工作台'),
        entry('/personal-tasks', <CheckCircleIcon />, '个人任务'),
      ],
    },
    {
      type: 'group',
      label: '业务',
      children: [
        entry('/projects', <FolderKanbanIcon />, '项目'),
        entry('/bounties', <StarBountyIcon />, '项目悬赏'),
        entry('/docs', <DocIcon />, '文档'),
      ],
    },
    {
      type: 'group',
      label: '协同',
      children: [
        entry('/messages', <ChatIcon />, '消息', counts?.unreadMessages ?? 0),
        entry('/announcements', <MegaphoneIcon />, '公告', counts?.unreadAnnouncements ?? 0),
        ...(hasPermission(user, 'report.submit')
          ? [entry('/reports', <ReportIcon />, '汇报', counts?.unreadReports ?? 0)]
          : []),
        ...(hasPermission(user, 'approval.submit')
          ? [
              entry(
                '/approvals',
                <ApprovalIcon />,
                '办事',
                hasPermission(user, 'approval.review') ? (counts?.pendingApprovals ?? 0) : 0,
              ),
            ]
          : []),
        entry('/directory', <ContactsIcon />, '通讯录'),
      ],
    },
    ...(admin.length ? [{ type: 'group' as const, label: '管理', children: admin }] : []),
  ];

  const createItems = [
    { key: 'task', label: '新建任务', onClick: () => navigate('/personal-tasks?create=1') },
    ...(hasPermission(user, 'project.create')
      ? [{ key: 'project', label: '新建项目', onClick: () => navigate('/projects?create=1') }]
      : []),
    ...(hasPermission(user, 'report.submit')
      ? [{ key: 'report', label: '写汇报', onClick: () => navigate('/reports?create=1') }]
      : []),
  ];

  const themeLabel = themeMode === 'dark' ? '切换浅色模式' : '切换暗色模式';

  return (
    <div className={styles.shell} data-entrance={entranceMode}>
      <aside className={collapsed ? styles.railCollapsed : styles.rail} aria-label="主导航">
        <div className={styles.railTop}>
          <button type="button" className={styles.brand} onClick={() => navigate('/')}>
            <DotMatrixMark className={styles.brandMarkIcon} />
            {collapsed ? (
              <span className={styles.brandMark}>PM</span>
            ) : (
              <span className={styles.brandName}>
                大数据实验室
                <br />
                项目管理平台
              </span>
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
            onClick={() => setCollapsed((value) => !value)}
          >
            <SidebarIcon />
          </button>
        </div>
        <button
          type="button"
          className={styles.searchBtn}
          aria-label={collapsed ? '搜索' : undefined}
          onClick={() => setPaletteOpen(true)}
        >
          <SearchIcon />
          {collapsed ? null : (
            <>
              <span className={styles.searchLabel}>搜索…</span>
              <kbd className={styles.kbd}>{mac ? '⌘K' : 'Ctrl K'}</kbd>
            </>
          )}
        </button>
        <div className={styles.nav}>
          <Menu
            mode="inline"
            inlineCollapsed={collapsed}
            inlineIndent={12}
            selectedKeys={[selected]}
            items={items}
            style={{ background: 'transparent', borderInlineEnd: 'none' }}
            onClick={({ key }) => navigate(key)}
          />
        </div>
        <div className={styles.railFooter}>
          <button type="button" className="icon-btn" aria-label={themeLabel} onClick={() => toggleTheme()}>
            {themeMode === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
          <Dropdown
            menu={{
              items: [
                { key: 'profile', icon: <UserIcon />, label: '个人资料', onClick: () => setProfileOpen(true) },
                { key: 'password', icon: <KeyIcon />, label: '修改密码', onClick: () => setPasswordOpen(true) },
                {
                  key: 'logout',
                  icon: <LogoutIcon />,
                  label: '退出登录',
                  onClick: () => void logout().then(() => navigate('/login')),
                },
              ],
            }}
          >
            <button type="button" className={styles.accountBtn}>
              <UserIcon />
              {collapsed ? null : <span className={styles.accountName}>{user?.username}</span>}
            </button>
          </Dropdown>
        </div>
      </aside>
      <div className={styles.mainCol}>
        <header className={styles.topbar}>
          <div className={styles.pageTitle}>{pageTitle(location.pathname)}</div>
          <div className={styles.topActions}>
            <Dropdown menu={{ items: createItems }}>
              <button type="button" className={styles.createBtn}>
                <PlusIcon />
                新建
              </button>
            </Dropdown>
            <NotificationBell />
          </div>
        </header>
        <main className={styles.content} tabIndex={-1} data-console-focus="">
          <Outlet />
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
      <PasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </div>
  );
}
