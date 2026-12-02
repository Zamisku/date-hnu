import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { message } from 'antd';
import dayjs from 'dayjs';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { announcementsApi } from '../api/announcements';
import { bountiesApi } from '../api/bounties';
import { errorMessage } from '../api/client';
import { dashboardApi, type DashboardTask, type TaskBucket } from '../api/dashboard';
import { personalTasksApi, type PersonalTaskStatus, type PersonalTaskView } from '../api/personalTasks';
import { PROJECT_ROLE_LABEL, PROJECT_STATUS_LABEL, projectsApi, type ProjectStatus } from '../api/projects';
import { reportsApi } from '../api/reports';
import { TASK_STATUS_LABEL, tasksApi, type TaskStatus } from '../api/tasks';
import { ArrowUpIcon } from '../components/Icons';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import { StatusRing, type TaskRingStatus } from '../components/StatusRing';
import { getLoginEntranceMode, type LoginEntranceMode } from '../lib/login-transition';
import { canTransitionTask } from '../lib/task-transitions';
import { hasPermission, useAuth } from '../store/auth';
import styles from './WorkbenchPage.module.css';

type StreamFilter = 'all' | 'todo' | 'doing' | 'review' | 'overdue';
type ProjectFilter = 'all' | 'active' | 'planning' | 'archived';
type FeedTab = 'announcements' | 'reports' | 'bounties';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const FORWARD: Partial<Record<TaskStatus, TaskStatus>> = {
  todo: 'doing',
  doing: 'review',
  review: 'done',
};

function greetingFor(hour: number) {
  if (hour < 12) return '早上好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function todayLabel() {
  const now = dayjs();
  return `${now.format('M月D日')} 周${WEEKDAYS[now.day()]}`;
}

function isTaskStatus(status: string): status is TaskStatus {
  return status === 'todo' || status === 'doing' || status === 'review' || status === 'done' || status === 'closed';
}

function ringStatus(status: string): TaskRingStatus {
  return isTaskStatus(status) ? status : 'todo';
}

function taskTone(status: string): StatusPillTone {
  if (status === 'doing') return 'info';
  if (status === 'review') return 'warn';
  if (status === 'done') return 'ok';
  return 'neutral';
}

function projectTone(status: ProjectStatus): StatusPillTone {
  if (status === 'active') return 'ok';
  if (status === 'paused') return 'warn';
  if (status === 'done') return 'info';
  return 'neutral';
}

function bucketFor(filter: StreamFilter): TaskBucket {
  if (filter === 'review') return 'acceptance';
  if (filter === 'overdue') return 'overdue';
  return 'open';
}

function cyclePersonal(status: PersonalTaskStatus): PersonalTaskStatus {
  if (status === 'todo') return 'doing';
  if (status === 'doing') return 'done';
  return 'todo';
}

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
  const canCreateProject = hasPermission(user, 'project.create');
  const canApproval = hasPermission(user, 'approval.submit');
  const reports = useQuery({
    queryKey: ['reports', 'inbox'],
    queryFn: () => reportsApi.list('inbox'),
    enabled: canReport,
  });
  const [filter, setFilter] = useState<StreamFilter>('all');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all');
  const [feed, setFeed] = useState<FeedTab>('announcements');
  const [draft, setDraft] = useState('');
  const [entranceMode] = useState<LoginEntranceMode>(() => getLoginEntranceMode());
  const bucket = bucketFor(filter);
  const bucketTasks = useQuery({
    queryKey: ['dashboard-tasks', bucket],
    queryFn: () => dashboardApi.tasks(bucket),
  });

  const invalidateWork = () => {
    void queryClient.invalidateQueries({ queryKey: ['personal-tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-tasks'] });
  };
  const fail = (error: unknown) => message.error(errorMessage(error));
  const createMut = useMutation({
    mutationFn: (title: string) => personalTasksApi.create({ title }),
    onMutate: async (title) => {
      await queryClient.cancelQueries({ queryKey: ['personal-tasks'] });
      const previous = queryClient.getQueryData<PersonalTaskView[]>(['personal-tasks']);
      const optimistic: PersonalTaskView = {
        id: `optimistic-${Date.now()}`,
        title,
        description: '',
        status: 'todo',
        dueDate: null,
        overdue: false,
        createdAt: new Date().toISOString(),
      };
      queryClient.setQueryData<PersonalTaskView[]>(['personal-tasks'], (current) => [optimistic, ...(current ?? [])]);
      return { previous };
    },
    onSuccess: () => {
      setDraft('');
      message.success('已添加');
    },
    onError: (error, _title, context) => {
      if (context?.previous) queryClient.setQueryData(['personal-tasks'], context.previous);
      fail(error);
    },
    onSettled: () => invalidateWork(),
  });
  const personalMut = useMutation({
    mutationFn: (value: { id: string; status: PersonalTaskStatus }) => personalTasksApi.update(value.id, { status: value.status }),
    onSuccess: () => invalidateWork(),
    onError: fail,
  });
  const transitionMut = useMutation({
    mutationFn: (value: { id: string; status: TaskStatus }) => tasksApi.transition(value.id, value.status),
    onSuccess: () => invalidateWork(),
    onError: fail,
  });

  const mine = (projects.data ?? []).filter((project) => project.myRole);
  const dash = dashboard.data;
  const viewAll = hasPermission(user, 'project.view_all');
  const activeCount = viewAll ? (dash?.activeProjects ?? 0) : mine.filter((project) => project.status === 'active').length;
  const overdueProjects = viewAll ? (dash?.overdueProjects ?? 0) : mine.filter((project) => project.overdue).length;
  const unreadCount = (dash?.unreadMessages ?? 0) + (dash?.unreadAnnouncements ?? 0) + (canReport ? (dash?.unreadReports ?? 0) : 0);
  const filtered = mine.filter((project) => projectFilter === 'all' || project.status === projectFilter);
  const personalFiltered = (personal.data ?? []).filter((task) => {
    if (filter === 'todo') return task.status === 'todo';
    if (filter === 'doing') return task.status === 'doing';
    if (filter === 'overdue') return task.overdue && task.status !== 'done';
    if (filter === 'review') return false;
    return task.status !== 'done';
  });
  const personalShown = filter === 'all' ? personalFiltered.slice(0, 8) : personalFiltered;
  const personalMore = filter === 'all' ? Math.max(0, personalFiltered.length - personalShown.length) : 0;
  const projectShown = (bucketTasks.data ?? []).filter((task) => {
    if (filter === 'todo') return task.status === 'todo';
    if (filter === 'doing') return task.status === 'doing';
    return true;
  });
  const feedAnnouncements = (announcements.data ?? []).filter((item) => item.unread).slice(0, 6);
  const feedReports = (reports.data ?? []).slice(0, 6);
  const feedBounties = (bounties.data ?? []).filter((item) => item.status === 'open').slice(0, 6);
  const streamLoading = personal.isLoading || bucketTasks.isLoading;
  const streamEmpty = !streamLoading && personalShown.length === 0 && projectShown.length === 0;
  const overdueCount = dash?.myOverdueTasks ?? 0;
  const now = dayjs();

  function toggleFilter(next: Exclude<StreamFilter, 'all'>) {
    setFilter((current) => (current === next ? 'all' : next));
  }

  function openUnread() {
    if ((dash?.unreadMessages ?? 0) > 0) navigate('/messages');
    else if ((dash?.unreadAnnouncements ?? 0) > 0) navigate('/announcements');
    else if (canReport) navigate('/reports?tab=inbox');
  }

  function openTask(task: DashboardTask) {
    navigate(`/projects/${task.project.id}?task=${task.id}`);
  }

  function advanceTask(task: DashboardTask) {
    const role = mine.find((project) => project.id === task.project.id)?.myRole;
    const next = isTaskStatus(task.status) ? FORWARD[task.status] : undefined;
    if (next && isTaskStatus(task.status) && canTransitionTask(task.status, next, role === 'owner')) {
      transitionMut.mutate({ id: task.id, status: next });
      return;
    }
    openTask(task);
  }

  function onCreate(event: FormEvent) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || createMut.isPending) return;
    createMut.mutate(title);
  }

  return (
    <div className={styles.canvas} data-entrance={entranceMode}>
      <h1 className={styles.greet} tabIndex={-1} data-console-heading="">
        {greetingFor(now.hour())}，{user?.username}
      </h1>
      <p className={styles.date}>
        {todayLabel()} · 参与 {mine.length} 个项目
      </p>

      <div className={styles.metrics} role="group" aria-label="今日摘要">
        <button
          type="button"
          className={filter === 'all' ? `${styles.metric} ${styles.metricOn}` : styles.metric}
          aria-pressed={filter === 'all'}
          onClick={() => setFilter('all')}
        >
          进行中 <span className={`${styles.num} tabular-nums`}>{dash?.myOpenTasks ?? 0}</span>
        </button>
        <button
          type="button"
          className={filter === 'review' ? `${styles.metric} ${styles.metricOn}` : styles.metric}
          aria-pressed={filter === 'review'}
          onClick={() => toggleFilter('review')}
        >
          待评审 <span className={`${styles.num} tabular-nums`}>{dash?.awaitingMyAcceptance ?? 0}</span>
        </button>
        <button
          type="button"
          className={overdueCount > 0 ? `${styles.metric} ${styles.danger}` : styles.metric}
          aria-pressed={filter === 'overdue'}
          onClick={() => toggleFilter('overdue')}
        >
          逾期 <span className={overdueCount > 0 ? `${styles.num} ${styles.numDanger} tabular-nums` : `${styles.num} tabular-nums`}>{overdueCount}</span>
        </button>
        {canReview ? (
          <button type="button" className={styles.metric} onClick={() => navigate('/approvals?tab=inbox')}>
            待审批 <span className={`${styles.num} tabular-nums`}>{dash?.pendingApprovals ?? 0}</span>
          </button>
        ) : null}
      </div>
      <div className={styles.detail}>
        <button type="button" className={styles.detailBtn} onClick={() => navigate('/projects')}>
          在研 <span className={`${styles.num} tabular-nums`}>{activeCount}</span>
        </button>
        <span className={overdueProjects > 0 ? styles.danger : undefined}>
          项目逾期 <span className="tabular-nums">{overdueProjects}</span>
        </span>
        <button type="button" className={styles.detailBtn} onClick={openUnread}>
          未读 <span className={`${styles.num} tabular-nums`}>{unreadCount}</span>
        </button>
        <button type="button" className={styles.detailBtn} onClick={() => navigate('/messages')}>
          消息 <span className="tabular-nums">{dash?.unreadMessages ?? 0}</span>
        </button>
        <button type="button" className={styles.detailBtn} onClick={() => navigate('/announcements')}>
          公告 <span className="tabular-nums">{dash?.unreadAnnouncements ?? 0}</span>
        </button>
        {canReport ? (
          <button type="button" className={styles.detailBtn} onClick={() => navigate('/reports?tab=inbox')}>
            汇报 <span className="tabular-nums">{dash?.unreadReports ?? 0}</span>
          </button>
        ) : null}
      </div>

      <form className={`omni-shell ${styles.omni}`} onSubmit={onCreate}>
        <input
          className={styles.omniInput}
          value={draft}
          placeholder="记下要做的事，回车添加"
          aria-label="快速添加个人任务"
          maxLength={100}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className={styles.send} aria-label="添加个人任务" disabled={createMut.isPending || draft.trim().length === 0}>
          <ArrowUpIcon />
        </button>
      </form>

      <div className={styles.chips}>
        <div className="seg-wrap" role="group" aria-label="任务筛选">
          {(
            [
              ['all', '全部'],
              ['todo', '待办'],
              ['doing', '进行中'],
              ['review', '待评审'],
              ['overdue', '逾期'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={filter === key ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={styles.jumps}>
          {canCreateProject ? (
            <button type="button" className={styles.jump} onClick={() => navigate('/projects?create=1')}>
              新建项目
            </button>
          ) : null}
          {canApproval ? (
            <button type="button" className={styles.jump} onClick={() => navigate('/approvals')}>
              发起审批
            </button>
          ) : null}
          {canReport ? (
            <button type="button" className={styles.jump} onClick={() => navigate('/reports?create=1')}>
              写周报
            </button>
          ) : null}
        </div>
      </div>

      <div className={styles.stream}>
        {streamEmpty ? <p className={styles.empty}>{filter === 'all' ? '没有未完成的个人任务' : '没有待办'}</p> : null}
        {personalShown.map((task) => (
          <div key={task.id} className="calm-row">
            <div className={styles.rowMain}>
              <StatusRing
                status={task.status}
                overdue={task.overdue}
                disabled={personalMut.isPending}
                ariaLabel={`${task.title}，${task.status === 'done' ? '已完成' : '推进状态'}`}
                onClick={() => personalMut.mutate({ id: task.id, status: cyclePersonal(task.status) })}
              />
              <div className={styles.rowCopy}>
                <button
                  type="button"
                  className={task.overdue ? `${styles.titleBtn} ${styles.overdueTitle}` : styles.titleBtn}
                  onClick={() => navigate('/personal-tasks')}
                >
                  {task.title}
                </button>
              </div>
            </div>
            <div className="row-right">
              <div className="row-meta-rest">
                <StatusPill tone="neutral">个人</StatusPill>
                {task.dueDate ? <span className="mono">{dayjs(task.dueDate).format('MM-DD')}</span> : null}
                <StatusPill tone={task.overdue ? 'danger' : taskTone(task.status)} dot>
                  {task.overdue ? '逾期' : task.status === 'todo' ? '待办' : task.status === 'doing' ? '进行中' : '已完成'}
                </StatusPill>
              </div>
              <div className="row-actions-hover">
                {task.status !== 'done' ? (
                  <button type="button" className={styles.textBtn} onClick={() => personalMut.mutate({ id: task.id, status: 'done' })}>
                    完成
                  </button>
                ) : null}
                <button type="button" className={styles.textBtn} onClick={() => navigate('/personal-tasks')}>
                  打开
                </button>
              </div>
            </div>
          </div>
        ))}
        {personalMore > 0 ? (
          <p className={styles.more}>
            还有 {personalMore} 条个人任务 ·{' '}
            <button type="button" className={styles.linkBtn} onClick={() => navigate('/personal-tasks')}>
              全部
            </button>
          </p>
        ) : null}
        {projectShown.map((task) => (
          <div key={task.id} className="calm-row">
            <div className={styles.rowMain}>
              <StatusRing
                status={ringStatus(task.status)}
                overdue={task.overdue}
                disabled={transitionMut.isPending}
                ariaLabel={`${task.title}，${isTaskStatus(task.status) ? TASK_STATUS_LABEL[task.status] : '打开'}`}
                onClick={() => advanceTask(task)}
              />
              <div className={styles.rowCopy}>
                <button
                  type="button"
                  className={task.overdue ? `${styles.titleBtn} ${styles.overdueTitle}` : styles.titleBtn}
                  onClick={() => openTask(task)}
                >
                  {task.title}
                </button>
                <div className={styles.sub}>{task.project.name}</div>
              </div>
            </div>
            <div className="row-right">
              <div className="row-meta-rest">
                <StatusPill>{task.project.name}</StatusPill>
                {task.dueDate ? (
                  <span className={task.overdue ? `mono ${styles.danger}` : 'mono'}>{dayjs(task.dueDate).format('MM-DD')}</span>
                ) : null}
                <StatusPill tone={task.overdue ? 'danger' : taskTone(task.status)} dot>
                  {task.overdue ? '逾期' : isTaskStatus(task.status) ? TASK_STATUS_LABEL[task.status] : task.status}
                </StatusPill>
              </div>
              <div className="row-actions-hover">
                <button type="button" className={styles.textBtn} onClick={() => openTask(task)}>
                  打开
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {canReview && (dash?.pendingApprovals ?? 0) > 0 && filter === 'review' ? (
        <p className={styles.approvalLink}>
          <button type="button" className={styles.linkBtn} onClick={() => navigate('/approvals?tab=inbox')}>
            另有 {dash?.pendingApprovals} 条待审批
          </button>
        </p>
      ) : null}

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>我参与的项目</h2>
          <div className="seg-wrap" role="group" aria-label="项目筛选">
            {(
              [
                ['all', '全部'],
                ['active', '进行中'],
                ['planning', '筹备中'],
                ['archived', '已归档'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={projectFilter === key ? 'seg-btn active' : 'seg-btn'}
                aria-pressed={projectFilter === key}
                onClick={() => setProjectFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {projects.isLoading ? null : filtered.length === 0 ? (
          <p className={styles.empty}>这个范围里没有项目</p>
        ) : (
          filtered.map((project) => (
            <button
              key={project.id}
              type="button"
              className={`calm-row ${styles.blockBtn}`}
              onClick={() => navigate(`/projects/${project.id}`)}
            >
              <div className={styles.projectCopy}>
                <div className={styles.projectName}>{project.name}</div>
                <div className={styles.track} aria-hidden="true">
                  <div
                    className={project.overdue ? `${styles.bar} ${styles.barOverdue}` : styles.bar}
                    style={{ width: `${Math.max(0, Math.min(100, project.progress))}%` }}
                  />
                </div>
              </div>
              <div className="row-right">
                <div className="row-meta-rest">
                  {project.overdue ? <StatusPill tone="danger" dot>逾期</StatusPill> : null}
                  <StatusPill tone={projectTone(project.status)} dot>
                    {PROJECT_STATUS_LABEL[project.status]}
                  </StatusPill>
                  {project.myRole ? <StatusPill>{PROJECT_ROLE_LABEL[project.myRole]}</StatusPill> : null}
                  <span className="mono">{project.progress}%</span>
                </div>
              </div>
            </button>
          ))
        )}
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>动态</h2>
        </div>
        <div className={styles.tabs} role="tablist" aria-label="动态">
          <button type="button" role="tab" className="u-tab" aria-selected={feed === 'announcements'} onClick={() => setFeed('announcements')}>
            未读公告
          </button>
          {canReport ? (
            <button type="button" role="tab" className="u-tab" aria-selected={feed === 'reports'} onClick={() => setFeed('reports')}>
              最新汇报
            </button>
          ) : null}
          <button type="button" role="tab" className="u-tab" aria-selected={feed === 'bounties'} onClick={() => setFeed('bounties')}>
            招募中悬赏
          </button>
        </div>
        {feed === 'announcements' ? (
          feedAnnouncements.length === 0 ? (
            <p className={styles.empty}>没有未读公告</p>
          ) : (
            feedAnnouncements.map((item) => (
              <button key={item.id} type="button" className={`calm-row ${styles.blockBtn}`} onClick={() => navigate('/announcements')}>
                <span className={styles.feedTitle}>{item.title}</span>
                <span className={`mono ${styles.feedMeta}`}>{dayjs(item.createdAt).format('MM-DD')}</span>
              </button>
            ))
          )
        ) : null}
        {feed === 'reports' && canReport ? (
          feedReports.length === 0 ? (
            <p className={styles.empty}>还没有收到汇报</p>
          ) : (
            feedReports.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`calm-row ${styles.blockBtn}`}
                onClick={() => navigate(`/reports?tab=inbox&id=${item.id}`)}
              >
                <span className={styles.feedTitle}>{item.title}</span>
                <span className={styles.feedMeta}>
                  {item.author.username} · <span className="mono">{dayjs(item.createdAt).format('MM-DD')}</span>
                </span>
              </button>
            ))
          )
        ) : null}
        {feed === 'bounties' ? (
          feedBounties.length === 0 ? (
            <p className={styles.empty}>没有招募中的悬赏</p>
          ) : (
            feedBounties.map((item) => (
              <button key={item.id} type="button" className={`calm-row ${styles.blockBtn}`} onClick={() => navigate('/bounties')}>
                <span className={styles.feedTitle}>{item.title}</span>
                <span className={styles.feedMeta}>{item.poster.username}</span>
              </button>
            ))
          )
        ) : null}
      </section>
    </div>
  );
}
