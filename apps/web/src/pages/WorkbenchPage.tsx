import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, Checkbox, Col, Empty, List, Progress, Row, Space, Statistic, Table, Tabs, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { announcementsApi } from '../api/announcements';
import { bountiesApi } from '../api/bounties';
import { errorMessage } from '../api/client';
import { dashboardApi, type TaskBucket } from '../api/dashboard';
import { personalTasksApi } from '../api/personalTasks';
import { PROJECT_ROLE_LABEL, PROJECT_STATUS_LABEL, projectsApi, type ProjectStatus } from '../api/projects';
import { reportsApi } from '../api/reports';
import { hasPermission, useAuth } from '../store/auth';

const danger = '#f85149';
type ProjectFilter = 'all' | 'active' | 'planning' | 'archived';
type FeedTab = 'announcements' | 'reports' | 'bounties';

export function WorkbenchPage() {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const projects = useQuery({ queryKey: ['projects'], queryFn: projectsApi.list });
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: dashboardApi.get });
  const announcements = useQuery({ queryKey: ['announcements'], queryFn: announcementsApi.list });
  const bounties = useQuery({ queryKey: ['bounties'], queryFn: bountiesApi.list });
  const personal = useQuery({ queryKey: ['personal-tasks'], queryFn: personalTasksApi.list });
  const canReport = hasPermission(user, 'report.submit');
  const canReview = hasPermission(user, 'approval.review');
  const reports = useQuery({
    queryKey: ['reports', 'inbox'],
    queryFn: () => reportsApi.list('inbox'),
    enabled: canReport,
  });
  const [bucket, setBucket] = useState<TaskBucket | null>(null);
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all');
  const [feed, setFeed] = useState<FeedTab>('announcements');
  const bucketTasks = useQuery({
    queryKey: ['dashboard-tasks', bucket],
    queryFn: () => dashboardApi.tasks(bucket ?? 'open'),
    enabled: bucket !== null,
  });
  const doneMut = useMutation({
    mutationFn: (id: string) => personalTasksApi.update(id, { status: 'done' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['personal-tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const mine = (projects.data ?? []).filter((project) => project.myRole);
  const dash = dashboard.data;
  const viewAll = hasPermission(user, 'project.view_all');
  const activeCount = viewAll ? (dash?.activeProjects ?? 0) : mine.filter((project) => project.status === 'active').length;
  const overdueProjects = viewAll ? (dash?.overdueProjects ?? 0) : mine.filter((project) => project.overdue).length;
  const handleCount = (dash?.awaitingMyAcceptance ?? 0) + (canReview ? (dash?.pendingApprovals ?? 0) : 0);
  const unreadCount = (dash?.unreadMessages ?? 0) + (dash?.unreadAnnouncements ?? 0) + (canReport ? (dash?.unreadReports ?? 0) : 0);
  const filtered = mine.filter((project) => projectFilter === 'all' || project.status === projectFilter);
  const openPersonal = (personal.data ?? []).filter((task) => task.status !== 'done').slice(0, 8);
  const feedAnnouncements = (announcements.data ?? []).filter((item) => item.unread).slice(0, 6);
  const feedReports = (reports.data ?? []).slice(0, 6);
  const feedBounties = (bounties.data ?? []).filter((item) => item.status === 'open').slice(0, 6);

  function toggleBucket(next: TaskBucket) {
    setBucket((current) => (current === next ? null : next));
  }

  return (
    <>
      <Typography.Title level={4} style={{ marginBottom: 4 }}>
        欢迎回来，{user?.username}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        {dayjs().format('M月D日')} · 参与 {mine.length} 个项目
      </Typography.Paragraph>
      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        <Col xs={24} sm={12} lg={6}>
          <Card hoverable style={bucket === 'open' || bucket === 'overdue' ? { borderColor: 'rgba(255,255,255,0.45)' } : undefined} onClick={() => toggleBucket('open')}>
            <Statistic title="待办与逾期" value={dash?.myOpenTasks ?? 0} />
            <Typography.Text
              type="secondary"
              style={(dash?.myOverdueTasks ?? 0) > 0 ? { color: danger } : undefined}
              onClick={(event) => {
                event.stopPropagation();
                toggleBucket('overdue');
              }}
            >
              逾期 {dash?.myOverdueTasks ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card hoverable style={bucket === 'acceptance' ? { borderColor: 'rgba(255,255,255,0.45)' } : undefined} onClick={() => toggleBucket('acceptance')}>
            <Statistic title="待我处理" value={handleCount} />
            <Typography.Text type="secondary">
              验收 {dash?.awaitingMyAcceptance ?? 0}
              {canReview ? ` · 审批 ${dash?.pendingApprovals ?? 0}` : ''}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card hoverable onClick={() => navigate('/projects')}>
            <Statistic title="进行中项目" value={activeCount} />
            <Typography.Text type="secondary" style={overdueProjects > 0 ? { color: danger } : undefined}>
              逾期 {overdueProjects}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card
            hoverable
            onClick={() => {
              if ((dash?.unreadMessages ?? 0) > 0) navigate('/messages');
              else if ((dash?.unreadAnnouncements ?? 0) > 0) navigate('/announcements');
              else if (canReport) navigate('/reports?tab=inbox');
            }}
          >
            <Statistic title="未读提醒" value={unreadCount} />
            <Typography.Text type="secondary">
              消息 {dash?.unreadMessages ?? 0} · 公告 {dash?.unreadAnnouncements ?? 0}
              {canReport ? ` · 汇报 ${dash?.unreadReports ?? 0}` : ''}
            </Typography.Text>
          </Card>
        </Col>
      </Row>
      {bucket && (
        <Table
          style={{ marginBottom: 24 }}
          rowKey="id"
          size="small"
          loading={bucketTasks.isLoading}
          dataSource={bucketTasks.data}
          pagination={false}
          locale={{ emptyText: '没有待办' }}
          onRow={(row) => ({ onClick: () => navigate(`/projects/${row.project.id}?task=${row.id}`), style: { cursor: 'pointer' } })}
          columns={[
            { title: '任务', dataIndex: 'title' },
            { title: '项目', render: (_, row) => row.project.name },
            {
              title: '截止',
              render: (_, row) =>
                row.dueDate ? (
                  <Typography.Text type={row.overdue ? 'danger' : undefined}>{dayjs(row.dueDate).format('YYYY-MM-DD')}</Typography.Text>
                ) : (
                  '—'
                ),
            },
          ]}
        />
      )}
      {canReview && (dash?.pendingApprovals ?? 0) > 0 && bucket === 'acceptance' && (
        <Typography.Paragraph>
          <Typography.Link onClick={() => navigate('/approvals?tab=inbox')}>
            另有 {dash?.pendingApprovals} 条待审批
          </Typography.Link>
        </Typography.Paragraph>
      )}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={16}>
          <Card
            title="我参与的项目"
            tabList={[
              { key: 'all', label: '全部' },
              { key: 'active', label: '进行中' },
              { key: 'planning', label: '筹备中' },
              { key: 'archived', label: '已归档' },
            ]}
            activeTabKey={projectFilter}
            onTabChange={(key) => setProjectFilter(key as ProjectFilter)}
          >
            {filtered.length === 0 ? (
              <Empty description="这个范围里没有项目" />
            ) : (
              <Row gutter={[12, 12]}>
                {filtered.map((project) => (
                  <Col key={project.id} xs={24} md={12}>
                    <Card size="small" hoverable onClick={() => navigate(`/projects/${project.id}`)}>
                      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                        <Typography.Text strong>{project.name}</Typography.Text>
                        <Tag>{PROJECT_STATUS_LABEL[project.status as ProjectStatus]}</Tag>
                      </Space>
                      <Progress percent={project.progress} size="small" status={project.overdue ? 'exception' : 'normal'} style={{ marginTop: 8 }} />
                      <Space style={{ marginTop: 8 }}>
                        {project.overdue && <Tag color="error">逾期</Tag>}
                        {project.myRole && <Tag>{PROJECT_ROLE_LABEL[project.myRole]}</Tag>}
                      </Space>
                    </Card>
                  </Col>
                ))}
              </Row>
            )}
          </Card>
          <Card title="个人任务" extra={<Typography.Link onClick={() => navigate('/personal-tasks')}>全部</Typography.Link>} style={{ marginTop: 16 }}>
            {openPersonal.length === 0 ? (
              <Empty description="没有未完成的个人任务" />
            ) : (
              openPersonal.map((task) => (
                <div key={task.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <Checkbox disabled={doneMut.isPending} onChange={() => doneMut.mutate(task.id)} />
                  <Typography.Text type={task.overdue ? 'danger' : undefined}>{task.title}</Typography.Text>
                  {task.dueDate && (
                    <Typography.Text type="secondary">{dayjs(task.dueDate).format('MM-DD')}</Typography.Text>
                  )}
                </div>
              ))
            )}
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card>
            <Tabs
              activeKey={feed}
              onChange={(key) => setFeed(key as FeedTab)}
              items={[
                {
                  key: 'announcements',
                  label: '未读公告',
                  children: (
                    <List
                      size="small"
                      dataSource={feedAnnouncements}
                      locale={{ emptyText: '没有未读公告' }}
                      renderItem={(item) => (
                        <List.Item style={{ cursor: 'pointer' }} onClick={() => navigate('/announcements')}>
                          <List.Item.Meta title={item.title} description={dayjs(item.createdAt).format('MM-DD')} />
                        </List.Item>
                      )}
                    />
                  ),
                },
                ...(canReport
                  ? [{
                      key: 'reports',
                      label: '最新汇报',
                      children: (
                        <List
                          size="small"
                          dataSource={feedReports}
                          locale={{ emptyText: '还没有收到汇报' }}
                          renderItem={(item) => (
                            <List.Item style={{ cursor: 'pointer' }} onClick={() => navigate(`/reports?tab=inbox&id=${item.id}`)}>
                              <List.Item.Meta title={item.title} description={`${item.author.username} · ${dayjs(item.createdAt).format('MM-DD')}`} />
                            </List.Item>
                          )}
                        />
                      ),
                    }]
                  : []),
                {
                  key: 'bounties',
                  label: '招募中悬赏',
                  children: (
                    <List
                      size="small"
                      dataSource={feedBounties}
                      locale={{ emptyText: '没有招募中的悬赏' }}
                      renderItem={(item) => (
                        <List.Item style={{ cursor: 'pointer' }} onClick={() => navigate('/bounties')}>
                          <List.Item.Meta title={item.title} description={item.poster.username} />
                        </List.Item>
                      )}
                    />
                  ),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}
