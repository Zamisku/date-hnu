import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Divider, Drawer, Form, Input, Mentions, Select, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { commentsApi } from '../api/comments';
import { errorMessage } from '../api/client';
import { milestonesApi } from '../api/milestones';
import type { ProjectMemberView } from '../api/projects';
import {
  BOARD_COLUMNS,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  tasksApi,
  type TaskPriority,
  type TaskStatus,
  type TaskView,
} from '../api/tasks';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { PlusIcon } from '../components/Icons';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import { StatusRing } from '../components/StatusRing';
import { canDragTaskCard, canTransitionTask, TASK_TRANSITIONS } from '../lib/task-transitions';
import styles from './TaskBoard.module.css';

interface Props {
  projectId: string;
  members: ProjectMemberView[];
  canEdit: boolean;
  isOwner: boolean;
  openTaskId?: string | null;
  defaultView?: 'list' | 'board';
}

const LIST_GROUPS: TaskStatus[] = ['todo', 'doing', 'review', 'done', 'closed'];

const PRIMARY_NEXT: Partial<Record<TaskStatus, TaskStatus>> = {
  todo: 'doing',
  doing: 'review',
  review: 'done',
};

function priorityTone(priority: TaskPriority): StatusPillTone {
  if (priority === 'urgent') return 'danger';
  if (priority === 'high') return 'warn';
  if (priority === 'mid') return 'info';
  return 'neutral';
}

function formatTaskWhen(task: TaskView): string | null {
  if (task.startDate && task.dueDate) {
    return `${dayjs(task.startDate).format('MM-DD')} ~ ${dayjs(task.dueDate).format('MM-DD')}`;
  }
  if (task.startDate) return `起 ${dayjs(task.startDate).format('MM-DD')}`;
  if (task.dueDate) return dayjs(task.dueDate).format('MM-DD');
  return null;
}

function primaryNext(status: TaskStatus, isOwner: boolean): TaskStatus | null {
  const next = PRIMARY_NEXT[status];
  if (!next || !canTransitionTask(status, next, isOwner)) return null;
  return next;
}

export function TaskBoard({ projectId, members, canEdit, isOwner, openTaskId, defaultView = 'board' }: Props) {
  const queryClient = useQueryClient();
  const tasks = useQuery({ queryKey: ['tasks', projectId], queryFn: () => tasksApi.list(projectId) });
  const milestones = useQuery({ queryKey: ['milestones', projectId], queryFn: () => milestonesApi.list(projectId) });
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<'list' | 'board'>(defaultView);
  const [activeId, setActiveId] = useState<string | null>(openTaskId ?? null);
  useEffect(() => {
    if (openTaskId) setActiveId(openTaskId);
  }, [openTaskId]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    void queryClient.invalidateQueries({ queryKey: ['milestones', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['gantt', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const moveMut = useMutation({
    mutationFn: (v: { id: string; status: TaskStatus }) => tasksApi.transition(v.id, v.status),
    onSuccess: () => invalidate(),
    onError: (e) => message.error(errorMessage(e)),
  });

  function onDragEnd(e: DragEndEvent) {
    const taskId = String(e.active.id);
    const overId = e.over?.id;
    const task = tasks.data?.find((t) => t.id === taskId);
    if (!task || overId == null) return;
    const to = String(overId);
    if (task.status === to) return;
    if (!canTransitionTask(task.status, to, isOwner)) return;
    moveMut.mutate({ id: taskId, status: to as TaskStatus });
  }

  const all = tasks.data ?? [];
  const milestoneName = new Map((milestones.data ?? []).map((m) => [m.id, m.name]));
  const topLevel = all.filter((t) => !t.parentId);
  const closed = topLevel.filter((t) => t.status === 'closed');
  const active = all.find((t) => t.id === activeId) ?? null;

  return (
    <>
      <div className={styles.toolbar}>
        <div className="seg-wrap" role="group" aria-label="任务视图">
          <button
            type="button"
            className={`seg-btn${view === 'list' ? ' active' : ''}`}
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            列表
          </button>
          <button
            type="button"
            className={`seg-btn${view === 'board' ? ' active' : ''}`}
            aria-pressed={view === 'board'}
            onClick={() => setView('board')}
          >
            看板
          </button>
        </div>
        {canEdit && (
          <button type="button" className={styles.primary} onClick={() => setCreating(true)}>
            <PlusIcon />
            新建任务
          </button>
        )}
      </div>

      {view === 'list' ? (
        <GroupedList
          tasks={topLevel}
          milestoneName={milestoneName}
          canEdit={canEdit}
          isOwner={isOwner}
          onOpen={(t) => setActiveId(t.id)}
          onMove={(id, status) => moveMut.mutate({ id, status })}
        />
      ) : (
        <>
          <DndContext sensors={sensors} onDragEnd={onDragEnd}>
            <div className={styles.board}>
              {BOARD_COLUMNS.map((status) => (
                <Column
                  key={status}
                  status={status}
                  tasks={topLevel.filter((t) => t.status === status)}
                  milestoneName={milestoneName}
                  draggable={canEdit}
                  isOwner={isOwner}
                  onOpen={(t) => setActiveId(t.id)}
                />
              ))}
            </div>
          </DndContext>
          {closed.length > 0 && (
            <details className={styles.closed}>
              <summary>
                已关闭（<span className="mono tabular-nums">{closed.length}</span>）
              </summary>
              <div className={styles.closedList}>
                {closed.map((t) => (
                  <button key={t.id} type="button" className={styles.closedItem} onClick={() => setActiveId(t.id)}>
                    {t.title}
                  </button>
                ))}
              </div>
            </details>
          )}
        </>
      )}

      <Drawer title="新建任务" open={creating} onClose={() => setCreating(false)} destroyOnHidden size={420}>
        <TaskForm
          members={members}
          milestones={milestones.data ?? []}
          onSubmit={async (v) => {
            await tasksApi.create(projectId, v);
            message.success('任务已创建');
            setCreating(false);
            invalidate();
          }}
        />
      </Drawer>

      <TaskDrawer
        task={active}
        all={all}
        members={members}
        milestones={milestones.data ?? []}
        canEdit={canEdit}
        isOwner={isOwner}
        projectId={projectId}
        onClose={() => setActiveId(null)}
        onChanged={invalidate}
      />
    </>
  );
}

function GroupedList({
  tasks,
  milestoneName,
  canEdit,
  isOwner,
  onOpen,
  onMove,
}: {
  tasks: TaskView[];
  milestoneName: Map<string, string>;
  canEdit: boolean;
  isOwner: boolean;
  onOpen: (t: TaskView) => void;
  onMove: (id: string, status: TaskStatus) => void;
}) {
  const groups = LIST_GROUPS.map((status) => ({ status, tasks: tasks.filter((t) => t.status === status) })).filter(
    (group) => group.tasks.length > 0,
  );
  if (groups.length === 0) return <p className={styles.empty}>还没有任务</p>;

  return (
    <div className={styles.groups}>
      {groups.map((group) => (
        <section key={group.status}>
          <div className={styles.groupHead}>
            <span>{TASK_STATUS_LABEL[group.status]}</span>
            <span className="mono tabular-nums">{group.tasks.length}</span>
          </div>
          {group.tasks.map((task) => {
            const when = formatTaskWhen(task);
            const next = primaryNext(task.status, isOwner);
            const transitions = TASK_TRANSITIONS[task.status].filter((edge) =>
              canTransitionTask(task.status, edge.to, isOwner),
            );
            return (
              <div key={task.id} className="calm-row">
                <StatusRing
                  status={task.status}
                  overdue={task.overdue}
                  disabled={!canEdit || !next}
                  title={next ? `改为${TASK_STATUS_LABEL[next]}` : TASK_STATUS_LABEL[task.status]}
                  onClick={
                    canEdit && next
                      ? (event) => {
                          event.stopPropagation();
                          onMove(task.id, next);
                        }
                      : undefined
                  }
                />
                <button type="button" className={styles.taskMain} onClick={() => onOpen(task)}>
                  <span className={styles.taskTitle}>{task.title}</span>
                  <span className={styles.inlineMeta}>
                    <StatusPill tone={priorityTone(task.priority)}>{TASK_PRIORITY_LABEL[task.priority]}</StatusPill>
                    {task.status === 'review' && (
                      <StatusPill tone="warn" dot>
                        {TASK_STATUS_LABEL.review}
                      </StatusPill>
                    )}
                    {task.overdue && <StatusPill tone="danger">逾期</StatusPill>}
                    {task.assignee && <span>{task.assignee.username}</span>}
                    {task.milestoneId && milestoneName.get(task.milestoneId) && (
                      <StatusPill>{milestoneName.get(task.milestoneId)}</StatusPill>
                    )}
                  </span>
                </button>
                {canEdit ? (
                  <div className="row-right">
                    <div className="row-meta-rest">
                      {when && (
                        <span className={`mono tabular-nums ${styles.due} ${task.overdue ? styles.dueDanger : ''}`}>
                          {when}
                        </span>
                      )}
                    </div>
                    <div className="row-actions-hover">
                      {transitions.map((edge) => (
                        <button
                          key={edge.to}
                          type="button"
                          className={styles.linkBtn}
                          onClick={() => onMove(task.id, edge.to)}
                        >
                          {TASK_STATUS_LABEL[edge.to]}
                        </button>
                      ))}
                      <button type="button" className={styles.linkBtn} onClick={() => onOpen(task)}>
                        编辑
                      </button>
                    </div>
                  </div>
                ) : (
                  when && (
                    <span className={`mono tabular-nums ${styles.due} ${task.overdue ? styles.dueDanger : ''}`}>
                      {when}
                    </span>
                  )
                )}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function Column({
  status,
  tasks,
  milestoneName,
  draggable,
  isOwner,
  onOpen,
}: {
  status: TaskStatus;
  tasks: TaskView[];
  milestoneName: Map<string, string>;
  draggable: boolean;
  isOwner: boolean;
  onOpen: (t: TaskView) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <div ref={setNodeRef} className={isOver ? `${styles.column} ${styles.columnOver}` : styles.column}>
      <div className={styles.columnHead}>
        {status === 'review' ? (
          <StatusPill tone="warn" dot>
            {TASK_STATUS_LABEL[status]}
          </StatusPill>
        ) : (
          <span>{TASK_STATUS_LABEL[status]}</span>
        )}
        <span className="mono tabular-nums">{tasks.length}</span>
      </div>
      {tasks.map((t) => (
        <TaskCard
          key={t.id}
          task={t}
          milestoneName={t.milestoneId ? milestoneName.get(t.milestoneId) : undefined}
          draggable={canDragTaskCard(t.status, draggable, isOwner)}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

function TaskCard({
  task,
  milestoneName,
  draggable,
  onOpen,
}: {
  task: TaskView;
  milestoneName?: string;
  draggable: boolean;
  onOpen: (t: TaskView) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled: !draggable });
  const when = formatTaskWhen(task);
  return (
    <div
      ref={setNodeRef}
      className={task.overdue ? `${styles.card} ${styles.cardOverdue}` : styles.card}
      style={{ opacity: isDragging ? 0.4 : 1, cursor: draggable ? 'grab' : 'pointer' }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(task)}
    >
      <div className={styles.cardTitle}>{task.title}</div>
      <div className={styles.cardMeta}>
        <StatusPill tone={priorityTone(task.priority)}>{TASK_PRIORITY_LABEL[task.priority]}</StatusPill>
        {task.status === 'review' && (
          <StatusPill tone="warn" dot>
            {TASK_STATUS_LABEL.review}
          </StatusPill>
        )}
        {task.overdue && <StatusPill tone="danger">逾期</StatusPill>}
        {task.assignee && <span>{task.assignee.username}</span>}
        {milestoneName && <span>{milestoneName}</span>}
        {when && <span className={`mono tabular-nums ${task.overdue ? styles.dueDanger : ''}`}>{when}</span>}
      </div>
    </div>
  );
}

interface TaskFormValues {
  title: string;
  description?: string;
  priority?: TaskPriority;
  startDate?: dayjs.Dayjs;
  dueDate?: dayjs.Dayjs;
  assigneeId?: string;
  milestoneId?: string;
}

type TaskSubmit = {
  title: string;
  description?: string;
  priority?: TaskPriority;
  startDate?: string | null;
  dueDate?: string | null;
  assigneeId?: string | null;
  milestoneId?: string | null;
};

function TaskForm(props: {
  members: ProjectMemberView[];
  milestones: { id: string; name: string }[];
  initial?: TaskView;
  onSubmit: (v: TaskSubmit) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Form<TaskFormValues>
      layout="vertical"
      initialValues={
        props.initial
          ? {
              title: props.initial.title,
              description: props.initial.description,
              priority: props.initial.priority,
              assigneeId: props.initial.assignee?.id,
              milestoneId: props.initial.milestoneId ?? undefined,
              startDate: props.initial.startDate ? dayjs(props.initial.startDate) : undefined,
              dueDate: props.initial.dueDate ? dayjs(props.initial.dueDate) : undefined,
            }
          : { priority: 'mid' }
      }
      onFinish={async (v) => {
        setPending(true);
        try {
          await props.onSubmit({
            title: v.title,
            description: v.description,
            priority: v.priority,
            startDate: v.startDate ? v.startDate.format('YYYY-MM-DD') : props.initial?.startDate ? null : undefined,
            dueDate: v.dueDate ? v.dueDate.format('YYYY-MM-DD') : props.initial?.dueDate ? null : undefined,
            assigneeId: v.assigneeId ?? null,
            milestoneId: v.milestoneId ?? null,
          });
        } catch (e) {
          message.error(errorMessage(e));
        } finally {
          setPending(false);
        }
      }}
    >
      <Form.Item name="title" label="标题" rules={[{ required: true, max: 200 }]}>
        <Input />
      </Form.Item>
      <Form.Item name="description" label="描述">
        <Input.TextArea rows={3} maxLength={5000} />
      </Form.Item>
      <Form.Item name="priority" label="优先级">
        <Select options={(Object.keys(TASK_PRIORITY_LABEL) as TaskPriority[]).map((k) => ({ value: k, label: TASK_PRIORITY_LABEL[k] }))} />
      </Form.Item>
      <Form.Item name="assigneeId" label="指派人">
        <Select allowClear placeholder="未指派" options={props.members.map((m) => ({ value: m.id, label: m.username }))} />
      </Form.Item>
      <Form.Item name="milestoneId" label="里程碑">
        <Select allowClear placeholder="不归入里程碑" options={props.milestones.map((m) => ({ value: m.id, label: m.name }))} />
      </Form.Item>
      <Form.Item name="startDate" label="开始日期">
        <DatePicker style={{ width: '100%' }} />
      </Form.Item>
      <Form.Item
        name="dueDate"
        label="截止日期"
        dependencies={['startDate']}
        rules={[
          ({ getFieldValue }) => ({
            validator(_, value?: dayjs.Dayjs) {
              const start = getFieldValue('startDate') as dayjs.Dayjs | undefined;
              if (!start || !value || !value.isBefore(start, 'day')) {
                return Promise.resolve();
              }
              return Promise.reject(new Error('截止日期不能早于开始日期'));
            },
          }),
        ]}
      >
        <DatePicker style={{ width: '100%' }} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={pending} block>
        保存
      </Button>
    </Form>
  );
}

function TaskDrawer(props: {
  task: TaskView | null;
  all: TaskView[];
  members: ProjectMemberView[];
  milestones: { id: string; name: string }[];
  canEdit: boolean;
  isOwner: boolean;
  projectId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { task } = props;
  const subtasks = props.all.filter((t) => t.parentId === task?.id);
  const [adding, setAdding] = useState(false);

  return (
    <Drawer title={task?.title} open={!!task} onClose={props.onClose} size={460} destroyOnHidden>
      {task && props.canEdit && (
        <TaskForm
          key={task.id}
          members={props.members}
          milestones={props.milestones}
          initial={task}
          onSubmit={async (v) => {
            await tasksApi.update(task.id, v);
            message.success('已保存');
            props.onChanged();
          }}
        />
      )}
      {task && !props.canEdit && (
        <p>
          {task.overdue && <StatusPill tone="danger">逾期</StatusPill>} {task.description || '无描述'}
        </p>
      )}

      {task && !task.parentId && (
        <>
          <h3>子任务</h3>
          {subtasks.map((s) => (
            <div key={s.id} className={styles.subtask}>
              <StatusPill>{TASK_STATUS_LABEL[s.status]}</StatusPill>{' '}
              {s.overdue && <StatusPill tone="danger">逾期</StatusPill>} {s.title}
            </div>
          ))}
          {props.canEdit && !adding && (
            <Button size="small" icon={<PlusIcon />} onClick={() => setAdding(true)}>
              添加子任务
            </Button>
          )}
          {adding && (
            <Form
              layout="inline"
              style={{ marginTop: 8 }}
              onFinish={async (v: { title: string; milestoneId?: string }) => {
                try {
                  await tasksApi.create(props.projectId, {
                    title: v.title,
                    parentId: task.id,
                    milestoneId: v.milestoneId ?? null,
                  });
                  setAdding(false);
                  props.onChanged();
                } catch (e) {
                  message.error(errorMessage(e));
                }
              }}
            >
              <Form.Item name="title" rules={[{ required: true }]}>
                <Input placeholder="子任务标题" />
              </Form.Item>
              <Form.Item name="milestoneId">
                <Select
                  allowClear
                  placeholder="里程碑"
                  style={{ width: 120 }}
                  options={props.milestones.map((m) => ({ value: m.id, label: m.name }))}
                />
              </Form.Item>
              <Button htmlType="submit" type="primary" size="small">
                添加
              </Button>
            </Form>
          )}
        </>
      )}

      {task && (
        <>
          <Divider style={{ margin: '16px 0' }} />
          <AttachmentPanel
            entityType="task"
            entityId={task.id}
            canUpload={props.canEdit}
            canDelete={props.isOwner ? () => true : undefined}
          />
        </>
      )}

      {task && <TaskComments taskId={task.id} members={props.members} canEdit={props.canEdit} />}
    </Drawer>
  );
}

function TaskComments(props: { taskId: string; members: ProjectMemberView[]; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const comments = useQuery({
    queryKey: ['comments', props.taskId],
    queryFn: () => commentsApi.list(props.taskId),
  });
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);

  return (
    <div className={styles.comments}>
      <h3>评论</h3>
      {(comments.data ?? []).length === 0 && <span className={styles.due}>还没有评论</span>}
      {(comments.data ?? []).map((c) => (
        <div key={c.id} className={styles.comment}>
          <div className={styles.inlineMeta}>
            <strong>{c.author.username}</strong>
            <span className="mono tabular-nums">{dayjs(c.createdAt).format('MM-DD HH:mm')}</span>
          </div>
          <div className={styles.commentBody}>{c.content}</div>
        </div>
      ))}
      {props.canEdit && (
        <div style={{ marginTop: 12 }}>
          <Mentions
            rows={3}
            value={text}
            onChange={setText}
            placeholder="输入评论，用 @ 提及项目成员"
            options={props.members.map((m) => ({ value: m.username, label: m.username }))}
          />
          <Button
            type="primary"
            style={{ marginTop: 8 }}
            loading={pending}
            disabled={!text.trim()}
            onClick={() => {
              setPending(true);
              void commentsApi
                .create(props.taskId, text.trim())
                .then(() => {
                  setText('');
                  void queryClient.invalidateQueries({ queryKey: ['comments', props.taskId] });
                  void queryClient.invalidateQueries({ queryKey: ['notifications'] });
                })
                .catch((e: unknown) => message.error(errorMessage(e)))
                .finally(() => setPending(false));
            }}
          >
            发表
          </Button>
        </div>
      )}
    </div>
  );
}
