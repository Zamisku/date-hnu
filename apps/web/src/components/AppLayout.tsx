import { CheckSquareOutlined, ContactsOutlined, FileSearchOutlined, FileTextOutlined, FormOutlined, GiftOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined, MessageOutlined, NotificationOutlined, PlusOutlined, ProjectOutlined, ScheduleOutlined, SearchOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Badge, Button, Dropdown, Input, Layout, Menu, type InputRef, type MenuProps } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { dashboardApi } from '../api/dashboard';
import { hasPermission, useAuth } from '../store/auth';
import { PasswordDialog, ProfileDialog } from './AccountDialogs';
import { NotificationBell } from './NotificationBell';
import styles from './AppLayout.module.css';

const { Sider, Header, Content } = Layout;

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

export function AppLayout() {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const searchRef = useRef<InputRef>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: dashboardApi.get });
  const counts = dashboard.data;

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
        searchRef.current?.focus();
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
    const shown = count > 0 ? (count > 99 ? '99+' : String(count)) : '';
    return {
      key,
      icon: collapsed ? (
        <Badge count={count} size="small" color="#8b949e" offset={[2, 0]}>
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
    ...(hasPermission(user, 'user.manage') ? [entry('/admin/users', <TeamOutlined />, '用户管理')] : []),
    ...(hasPermission(user, 'audit.view') ? [entry('/admin/audit', <FileSearchOutlined />, '操作日志')] : []),
  ];
  const items: MenuProps['items'] = [
    {
      type: 'group',
      label: '个人',
      children: [entry('/', <UserOutlined />, '工作台'), entry('/personal-tasks', <CheckSquareOutlined />, '个人任务')],
    },
    {
      type: 'group',
      label: '业务',
      children: [
        entry('/projects', <ProjectOutlined />, '项目'),
        entry('/bounties', <GiftOutlined />, '项目悬赏'),
        entry('/docs', <FileTextOutlined />, '文档'),
      ],
    },
    {
      type: 'group',
      label: '协同',
      children: [
        entry('/messages', <MessageOutlined />, '消息', counts?.unreadMessages ?? 0),
        entry('/announcements', <NotificationOutlined />, '公告', counts?.unreadAnnouncements ?? 0),
        ...(hasPermission(user, 'report.submit')
          ? [entry('/reports', <ScheduleOutlined />, '汇报', counts?.unreadReports ?? 0)]
          : []),
        ...(hasPermission(user, 'approval.submit')
          ? [entry('/approvals', <FormOutlined />, '办事', hasPermission(user, 'approval.review') ? (counts?.pendingApprovals ?? 0) : 0)]
          : []),
        entry('/directory', <ContactsOutlined />, '通讯录'),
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

  return (
    <Layout className="app-shell" style={{ minHeight: '100vh' }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} trigger={null} theme="dark" className={styles.sider}>
        <div className={collapsed ? `${styles.brandRow} ${styles.brandRowCollapsed}` : styles.brandRow}>
          <div className={collapsed ? styles.brandCollapsed : styles.brand}>
            {collapsed ? 'PM' : (
              <>
                大数据实验室
                <br />
                项目管理平台
              </>
            )}
          </div>
          <button
            type="button"
            className={styles.collapse}
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          </button>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[selected]}
          items={items}
          onClick={({ key }) => navigate(key)}
        />
      </Sider>
      <Layout>
        <Header className={styles.header}>
          <div className={styles.pageTitle}>{pageTitle(location.pathname)}</div>
          <Input
            ref={searchRef}
            className={styles.search}
            prefix={<SearchOutlined />}
            suffix={<kbd className={styles.kbd}>{mac ? '⌘K' : 'Ctrl K'}</kbd>}
            placeholder="搜索"
            allowClear
            onPressEnter={(event) => {
              const q = event.currentTarget.value.trim();
              if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
            }}
          />
          <div className={styles.headerActions}>
            <Dropdown menu={{ items: createItems }}>
              <Button type="primary" icon={<PlusOutlined />}>
                新建
              </Button>
            </Dropdown>
            <NotificationBell />
            <Dropdown
              menu={{
                items: [
                  { key: 'profile', label: '个人资料', onClick: () => setProfileOpen(true) },
                  { key: 'password', label: '修改密码', onClick: () => setPasswordOpen(true) },
                  {
                    key: 'logout',
                    icon: <LogoutOutlined />,
                    label: '退出登录',
                    onClick: () => void logout().then(() => navigate('/login')),
                  },
                ],
              }}
            >
              <span className={styles.account}>
                <Avatar icon={<UserOutlined />} className={styles.avatar} />
                {user?.username}
              </span>
            </Dropdown>
          </div>
        </Header>
        <Content className="shell-content" style={{ margin: 24 }}>
          <Outlet />
        </Content>
        <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
        <PasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      </Layout>
    </Layout>
  );
}
