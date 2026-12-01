import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ganttApi, type GanttResponse } from '../api/gantt';
import { shellTheme } from '../theme';
import { GanttChart } from './GanttChart';

function renderGantt(projectId = 'proj-1') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={shellTheme(true)}>
      <QueryClientProvider client={queryClient}>
        <GanttChart projectId={projectId} />
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('GanttChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders project summary, milestones, tasks, subtasks, and overdue badges', async () => {
    const payload: GanttResponse = {
      project: {
        id: 'proj-1',
        name: '量子计算实验平台',
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        status: 'active',
        progress: 60,
      },
      milestones: [
        {
          id: 'ms-1',
          name: '第一阶段联调',
          startDate: '2026-06-02',
          dueDate: '2026-06-15',
          sortOrder: 0,
          progress: 50,
          overdue: true,
          isOverdue: true,
          taskCount: 2,
        },
      ],
      tasks: [
        {
          id: 't-parent',
          projectId: 'proj-1',
          parentId: null,
          milestoneId: 'ms-1',
          title: '搭建核心调度器',
          description: '',
          status: 'doing',
          priority: 'high',
          startDate: '2026-06-03',
          dueDate: '2026-06-12',
          sortOrder: 0,
          createdAt: '2026-06-01T00:00:00.000Z',
          overdue: true,
          isOverdue: true,
          assignee: { id: 'u-1', username: 'alice' },
        },
        {
          id: 't-child',
          projectId: 'proj-1',
          parentId: 't-parent',
          milestoneId: 'ms-1',
          title: '编写单元测试',
          description: '',
          status: 'done',
          priority: 'mid',
          startDate: '2026-06-08',
          dueDate: '2026-06-10',
          sortOrder: 1,
          createdAt: '2026-06-02T00:00:00.000Z',
          overdue: false,
          isOverdue: false,
          assignee: null,
        },
        {
          id: 't-loose',
          projectId: 'proj-1',
          parentId: null,
          milestoneId: null,
          title: '整理实验记录',
          description: '',
          status: 'todo',
          priority: 'low',
          startDate: '2026-06-18',
          dueDate: '2026-06-18',
          sortOrder: 2,
          createdAt: '2026-06-03T00:00:00.000Z',
          overdue: false,
          assignee: { id: 'u-2', username: 'bob' },
        },
      ],
    };

    const getSpy = vi.spyOn(ganttApi, 'get').mockResolvedValueOnce(payload);

    renderGantt('proj-1');

    expect(await screen.findByText('项目总览：量子计算实验平台')).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith('proj-1');
    expect(screen.getByTestId('gantt-project-bar')).toBeInTheDocument();

    const msRow = screen.getByTestId('gantt-milestone-ms-1');
    expect(within(msRow).getByText('第一阶段联调')).toBeInTheDocument();
    expect(within(msRow).getByText('50%')).toBeInTheDocument();
    expect(within(msRow).getByText('逾期')).toBeInTheDocument();
    expect(within(msRow).getByText('2026-06-02 ~ 2026-06-15')).toBeInTheDocument();
    expect(screen.getByTestId('gantt-milestone-bar-ms-1')).toBeInTheDocument();

    const parentRow = screen.getByTestId('gantt-task-t-parent');
    expect(within(parentRow).getByText('搭建核心调度器')).toBeInTheDocument();
    expect(within(parentRow).getByText('alice')).toBeInTheDocument();
    expect(within(parentRow).getByText('进行中')).toBeInTheDocument();
    expect(within(parentRow).getByText('逾期')).toBeInTheDocument();

    const childRow = screen.getByTestId('gantt-task-t-child');
    expect(within(childRow).getByText('编写单元测试')).toBeInTheDocument();
    expect(within(childRow).getByText('未指派')).toBeInTheDocument();
    expect(within(childRow).getByText('已完成')).toBeInTheDocument();

    expect(screen.getByText('未归入里程碑的任务')).toBeInTheDocument();
    const looseRow = screen.getByTestId('gantt-task-t-loose');
    expect(within(looseRow).getByText('整理实验记录')).toBeInTheDocument();
    expect(within(looseRow).getByText('bob')).toBeInTheDocument();
    expect(within(looseRow).getByText('2026-06-18')).toBeInTheDocument();
  });

  it('handles null/unset dates across project, milestones, and tasks without crashing', async () => {
    const payload: GanttResponse = {
      project: {
        id: 'proj-empty-dates',
        name: '无日期项目',
        startDate: null,
        endDate: null,
        status: 'planning',
        progress: 0,
      },
      milestones: [
        {
          id: 'ms-null',
          name: '待排期里程碑',
          startDate: null,
          dueDate: null,
          sortOrder: 0,
          progress: 0,
          overdue: false,
          taskCount: 1,
        },
      ],
      tasks: [
        {
          id: 't-null',
          projectId: 'proj-empty-dates',
          parentId: null,
          milestoneId: 'ms-null',
          title: '待排期任务',
          description: '',
          status: 'todo',
          priority: 'mid',
          startDate: null,
          dueDate: null,
          sortOrder: 0,
          createdAt: '2026-06-01T00:00:00.000Z',
          overdue: false,
          assignee: null,
        },
      ],
    };

    vi.spyOn(ganttApi, 'get').mockResolvedValueOnce(payload);

    renderGantt('proj-empty-dates');

    expect(await screen.findByText('当前项目、里程碑与任务尚未设置起止日期')).toBeInTheDocument();
    expect(screen.getByText('项目总览：无日期项目')).toBeInTheDocument();
    expect(screen.getByText('待排期里程碑')).toBeInTheDocument();
    expect(screen.getByText('待排期任务')).toBeInTheDocument();
    expect(screen.queryByTestId('gantt-project-bar')).not.toBeInTheDocument();
    expect(screen.getAllByText('未设日期').length).toBeGreaterThanOrEqual(3);
  });

  it('handles partial dates (startDate-only, dueDate-only) and empty milestone/task lists', async () => {
    const payload: GanttResponse = {
      project: {
        id: 'proj-partial',
        name: '单端日期项目',
        startDate: '2026-07-01',
        endDate: null,
        status: 'paused',
        progress: 25,
      },
      milestones: [],
      tasks: [
        {
          id: 't-only-due',
          projectId: 'proj-partial',
          parentId: null,
          milestoneId: null,
          title: '仅设截止任务',
          description: '',
          status: 'review',
          priority: 'urgent',
          startDate: null,
          dueDate: '2026-07-10',
          sortOrder: 0,
          createdAt: '2026-07-01T00:00:00.000Z',
          overdue: false,
          assignee: null,
        },
      ],
    };

    vi.spyOn(ganttApi, 'get').mockResolvedValueOnce(payload);

    renderGantt('proj-partial');

    expect(await screen.findByText('项目总览：单端日期项目')).toBeInTheDocument();
    expect(screen.getByTestId('gantt-project-bar')).toBeInTheDocument();
    expect(screen.getByTestId('gantt-task-bar-t-only-due')).toBeInTheDocument();
    expect(screen.getByText('止 2026-07-10')).toBeInTheDocument();
  });

  it('renders empty state when project has no milestones or tasks', async () => {
    const payload: GanttResponse = {
      project: {
        id: 'proj-blank',
        name: '空项目',
        startDate: null,
        endDate: null,
        status: 'planning',
        progress: 0,
      },
      milestones: [],
      tasks: [],
    };

    vi.spyOn(ganttApi, 'get').mockResolvedValueOnce(payload);

    renderGantt('proj-blank');

    expect(await screen.findByText('暂无里程碑或任务')).toBeInTheDocument();
    expect(screen.getByText('项目总览：空项目')).toBeInTheDocument();
  });

  it('renders error alert when gantt API fails', async () => {
    vi.spyOn(ganttApi, 'get').mockRejectedValueOnce(new Error('network error'));

    renderGantt('proj-err');

    expect(await screen.findByText('甘特图加载失败')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeInTheDocument();
  });
});
