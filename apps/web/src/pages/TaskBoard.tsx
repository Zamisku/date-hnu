import { PlusOutlined } from '@ant-design/icons';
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
import { Button, Card, Collapse, DatePicker, Divider, Drawer, Form, Input, Mentions, Select, Space, Tag, Typography, message } from 'antd';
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
import { canDragTaskCard, canTransitionTask } from '../lib/task-transitions';

interface Props {
  projectId: string;
  members: ProjectMemberView[];
  canEdit: boolean;
  isOwner: boolean;
  openTaskId?: string | null;
}

export function TaskBoard({ projectId, members, canEdit, isOwner, openTaskId }: Props) {
  const queryClient = useQueryClient();
  const tasks = useQuery({ queryKey: ['tasks', projectId], queryFn: () => tasksApi.list(projectId) });
  const milestones = useQuery({ queryKey: ['milestones', projectId], queryFn: () => milestonesApi.list(projectId) });
  const [creating, setCreating] = useState(false);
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
      {canEdit && (
        <Button icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => setCreating(true)}>
          新建任务
        </Button>
      )}
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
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
        <Collapse
          style={{ marginTop: 12 }}
          items={[{ key: 'closed', label: `已关闭（${closed.length}）`, children: closed.map((t) => t.title).join('、') }]}
        />
      )}

      <Drawer title="新建任务" open={creating} onClose={() => setCreating(false)} destroyOnHidden width={420}>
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
    <div ref={setNodeRef} className={isOver ? 'board-column board-column-over' : 'board-column'}>
      <Typography.Text style={{ color: '#8b949e' }}>
        {TASK_STATUS_LABEL[status]}（{tasks.length}）
      </Typography.Text>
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
  return (
    <Card
      ref={setNodeRef}
      size="small"
      style={{
        marginTop: 8,
        opacity: isDragging ? 0.4 : 1,
        cursor: draggable ? 'grab' : 'pointer',
        borderColor: task.overdue ? '#f85149' : undefined,
        background: task.overdue ? 'rgba(248,81,73,0.12)' : undefined,
      }}
      onClick={() => onOpen(task)}
      {...attributes}
      {...listeners}
    >
      <Space direction="vertical" size={4}>
        <span>{task.title}</span>
        <Space size={4} wrap>
          <Tag color={task.priority === 'urgent' ? 'error' : undefined}>{TASK_PRIORITY_LABEL[task.priority]}</Tag>
          {task.overdue && <Tag color="error">逾期</Tag>}
          {task.assignee && <Typography.Text type="secondary">{task.assignee.username}</Typography.Text>}
          {milestoneName && <Typography.Text type="secondary">{milestoneName}</Typography.Text>}
          {(task.startDate || task.dueDate) && (
            <Typography.Text type={task.overdue ? 'danger' : 'secondary'}>
              {task.startDate && task.dueDate
                ? `${dayjs(task.startDate).format('MM-DD')} ~ ${dayjs(task.dueDate).format('MM-DD')}`
                : task.startDate
                  ? `起 ${dayjs(task.startDate).format('MM-DD')}`
                  : dayjs(task.dueDate).format('MM-DD')}
            </Typography.Text>
          )}
        </Space>
      </Space>
    </Card>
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
    <Drawer title={task?.title} open={!!task} onClose={props.onClose} width={460} destroyOnHidden>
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
        <Typography.Paragraph>
          {task.overdue && <Tag color="error">逾期</Tag>}
          {task.description || '无描述'}
        </Typography.Paragraph>
      )}

      {task && !task.parentId && (
        <>
          <Typography.Title level={5}>子任务</Typography.Title>
          {subtasks.map((s) => (
            <div key={s.id} style={{ marginBottom: 6 }}>
              <Tag>{TASK_STATUS_LABEL[s.status]}</Tag>
              {s.overdue && <Tag color="error">逾期</Tag>}
              {s.title}
            </div>
          ))}
          {props.canEdit && !adding && (
            <Button size="small" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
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
    <div style={{ marginTop: 24 }}>
      <Typography.Title level={5}>评论</Typography.Title>
      {(comments.data ?? []).length === 0 && (
        <Typography.Text type="secondary">还没有评论</Typography.Text>
      )}
      {(comments.data ?? []).map((c) => (
        <div key={c.id} style={{ marginTop: 12 }}>
          <Space>
            <Typography.Text strong>{c.author.username}</Typography.Text>
            <Typography.Text type="secondary">{dayjs(c.createdAt).format('MM-DD HH:mm')}</Typography.Text>
          </Space>
          <div style={{ whiteSpace: 'pre-wrap' }}>{c.content}</div>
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
