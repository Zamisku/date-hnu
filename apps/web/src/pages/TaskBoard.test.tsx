import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider, message } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsApi } from '../api/attachments';
import { commentsApi } from '../api/comments';
import { milestonesApi } from '../api/milestones';
import { tasksApi, type TaskView } from '../api/tasks';
import { shellTheme } from '../theme';
import { TaskBoard } from './TaskBoard';

function makeTask(overrides: Partial<TaskView> = {}): TaskView {
  return {
    id: 't-review',
    projectId: 'p1',
    parentId: null,
    milestoneId: null,
    title: '验收任务',
    description: '说明',
    status: 'review',
    priority: 'mid',
    startDate: '2026-06-01',
    dueDate: '2026-06-20',
    sortOrder: 0,
    createdAt: '2026-06-01T00:00:00.000Z',
    overdue: false,
    assignee: null,
    ...overrides,
  };
}

function renderBoard(props: { isOwner: boolean; canEdit?: boolean; tasks: TaskView[] }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  vi.spyOn(tasksApi, 'list').mockResolvedValue(props.tasks);
  return render(
    <ConfigProvider locale={zhCN} theme={shellTheme(true)}>
      <QueryClientProvider client={queryClient}>
        <TaskBoard projectId="p1" members={[]} canEdit={props.canEdit ?? true} isOwner={props.isOwner} />
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('TaskBoard', () => {
  beforeEach(() => {
    vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    vi.spyOn(milestonesApi, 'list').mockResolvedValue([]);
    vi.spyOn(commentsApi, 'list').mockResolvedValue([]);
    vi.spyOn(attachmentsApi, 'list').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lets members drag ordinary cards but not review cards', async () => {
    renderBoard({
      isOwner: false,
      tasks: [makeTask(), makeTask({ id: 't-doing', title: '进行任务', status: 'doing', dueDate: null })],
    });

    expect(await screen.findByRole('button', { name: /验收任务/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /进行任务/ })).toHaveAttribute('aria-disabled', 'false');
  });

  it('lets the project owner drag a review card', async () => {
    renderBoard({ isOwner: true, tasks: [makeTask()] });
    expect(await screen.findByRole('button', { name: /验收任务/ })).toHaveAttribute('aria-disabled', 'false');
  });

  it('sends dueDate null when an existing due date is cleared', async () => {
    const task = makeTask({ id: 't-edit', title: '排期任务', status: 'todo' });
    const updateSpy = vi.spyOn(tasksApi, 'update').mockResolvedValue(task);
    renderBoard({ isOwner: true, tasks: [task] });

    fireEvent.click(await screen.findByRole('button', { name: /排期任务/ }));
    const dueInput = await screen.findByLabelText('截止日期');
    const picker = dueInput.closest('.ant-picker');
    expect(picker).toBeTruthy();
    fireEvent.click(within(picker as HTMLElement).getByRole('button', { name: '清除' }));
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        't-edit',
        expect.objectContaining({
          startDate: '2026-06-01',
          dueDate: null,
        }),
      );
    });
  });
});
