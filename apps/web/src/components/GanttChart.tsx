import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Progress, Space, Tag, Tooltip, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo } from 'react';
import { errorMessage } from '../api/client';
import { ganttApi, type GanttMilestone, type GanttTask } from '../api/gantt';
import { PROJECT_STATUS_LABEL, type ProjectStatus } from '../api/projects';
import { TASK_STATUS_LABEL, type TaskStatus } from '../api/tasks';

export interface GanttChartProps {
  projectId: string;
}

interface TimelineWindow {
  start: Dayjs;
  end: Dayjs;
  totalDays: number;
  ticks: Array<{ label: string; leftPct: number }>;
  todayPct: number | null;
}

interface BarGeometry {
  leftPct: number;
  widthPct: number;
  singleDate: boolean;
}

interface OrderedTaskRow {
  task: GanttTask;
  depth: number;
}

const BORDER_COLOR = '#30363d';
const PANEL_BG = '#0b0e14';
const HEADER_BG = 'rgba(255,255,255,0.03)';
const MILESTONE_BG = 'rgba(163,113,247,0.08)';
const OVERDUE_ROW_BG = 'rgba(248,81,73,0.08)';
const OVERDUE_COLOR = '#f85149';
const MILESTONE_COLOR = '#a371f7';

const TASK_BAR_COLOR: Record<TaskStatus, string> = {
  todo: '#8b949e',
  doing: '#58a6ff',
  review: '#d29922',
  done: '#2ea043',
  closed: '#6e7681',
};

const TASK_TAG_COLOR: Record<TaskStatus, string | undefined> = {
  todo: undefined,
  doing: 'processing',
  review: 'warning',
  done: 'success',
  closed: 'default',
};

const PROJECT_BAR_COLOR: Record<ProjectStatus, string> = {
  planning: '#58a6ff',
  active: '#388bfd',
  paused: '#d29922',
  done: '#2ea043',
  archived: '#6e7681',
};

function parseDate(iso?: string | null): Dayjs | null {
  if (!iso) return null;
  const d = dayjs(iso);
  return d.isValid() ? d.startOf('day') : null;
}

function isOverdue(item: { overdue?: boolean; isOverdue?: boolean }): boolean {
  return Boolean(item.isOverdue ?? item.overdue);
}

function formatDateRange(startIso?: string | null, endIso?: string | null): string {
  const s = parseDate(startIso);
  const e = parseDate(endIso);
  if (s && e) {
    const startText = s.format('YYYY-MM-DD');
    const endText = e.format('YYYY-MM-DD');
    return startText === endText ? startText : `${startText} ~ ${endText}`;
  }
  if (s) return `起 ${s.format('YYYY-MM-DD')}`;
  if (e) return `止 ${e.format('YYYY-MM-DD')}`;
  return '未设日期';
}

function computeTimeline(dates: Dayjs[]): TimelineWindow | null {
  if (dates.length === 0) return null;

  let minDate = dates[0];
  let maxDate = dates[0];
  for (const d of dates) {
    if (d.isBefore(minDate, 'day')) minDate = d;
    if (d.isAfter(maxDate, 'day')) maxDate = d;
  }

  const start = minDate.subtract(1, 'day');
  const minEnd = minDate.add(6, 'day');
  const candidateEnd = maxDate.add(1, 'day');
  const end = candidateEnd.isAfter(minEnd, 'day') ? candidateEnd : minEnd;
  const totalDays = Math.max(1, end.diff(start, 'day') + 1);

  const multiYear = start.year() !== end.year();
  const labelFmt = multiYear ? 'YYYY-MM-DD' : 'MM-DD';
  const tickCount = Math.min(6, totalDays);
  const ticks: Array<{ label: string; leftPct: number }> = [];
  const seenOffsets = new Set<number>();

  for (let i = 0; i < tickCount; i += 1) {
    const offset = tickCount === 1 ? 0 : Math.round((i * (totalDays - 1)) / (tickCount - 1));
    if (seenOffsets.has(offset)) continue;
    seenOffsets.add(offset);
    ticks.push({
      label: start.add(offset, 'day').format(labelFmt),
      leftPct: (offset / totalDays) * 100,
    });
  }

  const today = dayjs().startOf('day');
  let todayPct: number | null = null;
  if (!today.isBefore(start, 'day') && !today.isAfter(end, 'day')) {
    todayPct = ((today.diff(start, 'day') + 0.5) / totalDays) * 100;
  }

  return { start, end, totalDays, ticks, todayPct };
}

function computeBar(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  timeline: TimelineWindow | null,
): BarGeometry | null {
  if (!timeline) return null;
  const s = parseDate(startIso);
  const e = parseDate(endIso);
  if (!s && !e) return null;

  const singleDate = !s || !e;
  const rawStart = s ?? (e as Dayjs);
  const rawEnd = e ?? (s as Dayjs);
  const barStart = rawStart.isAfter(rawEnd, 'day') ? rawEnd : rawStart;
  const barEnd = rawStart.isAfter(rawEnd, 'day') ? rawStart : rawEnd;

  const startOffset = Math.max(0, barStart.diff(timeline.start, 'day'));
  const spanDays = Math.max(1, barEnd.diff(barStart, 'day') + 1);
  const leftPct = Math.min(98, (startOffset / timeline.totalDays) * 100);
  const rawWidth = (spanDays / timeline.totalDays) * 100;
  const widthPct = Math.min(100 - leftPct, Math.max(rawWidth, singleDate ? 2 : 2.5));

  return { leftPct, widthPct, singleDate };
}

function sortByOrder<T extends { sortOrder: number; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

function buildTaskGroups(milestones: GanttMilestone[], tasks: GanttTask[]) {
  const sortedMilestones = sortByOrder(milestones);
  const milestoneIds = new Set(sortedMilestones.map((m) => m.id));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const childrenByParent = new Map<string, GanttTask[]>();
  const topLevel: GanttTask[] = [];

  for (const task of tasks) {
    if (task.parentId && task.parentId !== task.id && taskById.has(task.parentId)) {
      const list = childrenByParent.get(task.parentId) ?? [];
      list.push(task);
      childrenByParent.set(task.parentId, list);
    } else {
      topLevel.push(task);
    }
  }

  const visited = new Set<string>();
  const expand = (roots: GanttTask[]): OrderedTaskRow[] => {
    const out: OrderedTaskRow[] = [];
    const visit = (task: GanttTask, depth: number) => {
      if (visited.has(task.id)) return;
      visited.add(task.id);
      out.push({ task, depth });
      const children = sortByOrder(childrenByParent.get(task.id) ?? []);
      for (const child of children) {
        visit(child, depth + 1);
      }
    };
    for (const root of sortByOrder(roots)) {
      visit(root, 0);
    }
    return out;
  };

  const tasksByMilestone = new Map<string, OrderedTaskRow[]>();
  for (const ms of sortedMilestones) {
    const roots = topLevel.filter((t) => t.milestoneId === ms.id);
    tasksByMilestone.set(ms.id, expand(roots));
  }

  const unassignedRoots = topLevel.filter((t) => !t.milestoneId || !milestoneIds.has(t.milestoneId));
  const unassignedRows = expand(unassignedRoots);

  // Safeguard against cycles where tasks would never appear in topLevel
  const remaining = tasks.filter((t) => !visited.has(t.id));
  if (remaining.length > 0) {
    unassignedRows.push(...expand(remaining));
  }

  return { sortedMilestones, tasksByMilestone, unassignedRows };
}

function TimelineTrack({
  bar,
  color,
  progress,
  tooltip,
  todayPct,
  height = 18,
  testId,
}: {
  bar: BarGeometry | null;
  color: string;
  progress?: number;
  tooltip: string;
  todayPct: number | null;
  height?: number;
  testId?: string;
}) {
  return (
    <div
      style={{
        position: 'relative',
        height: 36,
        display: 'flex',
        alignItems: 'center',
        paddingInline: 8,
      }}
    >
      {todayPct !== null && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: `${todayPct}%`,
            top: 0,
            bottom: 0,
            width: 1,
            background: 'rgba(248,81,73,0.45)',
            pointerEvents: 'none',
          }}
        />
      )}
      {bar ? (
        <Tooltip title={tooltip}>
          <div
            data-testid={testId}
            style={{
              position: 'absolute',
              left: `${bar.leftPct}%`,
              width: `${bar.widthPct}%`,
              height,
              borderRadius: 4,
              background: progress !== undefined ? 'rgba(255,255,255,0.12)' : color,
              border: `1px ${bar.singleDate ? 'dashed' : 'solid'} ${color}`,
              overflow: 'hidden',
              boxSizing: 'border-box',
            }}
          >
            {progress !== undefined && (
              <div
                style={{
                  width: `${Math.max(0, Math.min(100, progress))}%`,
                  height: '100%',
                  background: color,
                }}
              />
            )}
          </div>
        </Tooltip>
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          未设日期
        </Typography.Text>
      )}
    </div>
  );
}

export function GanttChart({ projectId }: GanttChartProps) {
  const gantt = useQuery({
    queryKey: ['gantt', projectId],
    queryFn: () => ganttApi.get(projectId),
    enabled: Boolean(projectId),
  });

  const computed = useMemo(() => {
    if (!gantt.data) return null;
    const { project, milestones, tasks } = gantt.data;
    const allDates: Dayjs[] = [];
    const pushDate = (iso?: string | null) => {
      const parsed = parseDate(iso);
      if (parsed) allDates.push(parsed);
    };

    pushDate(project.startDate);
    pushDate(project.endDate);
    for (const ms of milestones) {
      pushDate(ms.startDate);
      pushDate(ms.dueDate);
    }
    for (const t of tasks) {
      pushDate(t.startDate);
      pushDate(t.dueDate);
    }

    const timeline = computeTimeline(allDates);
    const groups = buildTaskGroups(milestones, tasks);
    return { timeline, ...groups };
  }, [gantt.data]);

  if (gantt.isLoading) {
    return <Card loading />;
  }

  if (gantt.isError) {
    return (
      <Alert
        type="error"
        showIcon
        title="甘特图加载失败"
        description={errorMessage(gantt.error, '请稍后重试')}
        action={
          <Button size="small" onClick={() => void gantt.refetch()}>
            重试
          </Button>
        }
      />
    );
  }

  if (!gantt.data || !computed) {
    return <Empty description="暂无甘特图数据" />;
  }

  const { project, milestones, tasks } = gantt.data;
  const { timeline, sortedMilestones, tasksByMilestone, unassignedRows } = computed;
  const projectBar = computeBar(project.startDate, project.endDate, timeline);
  const projectDateLabel = formatDateRange(project.startDate, project.endDate);
  const rowGridStyle = {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 340px) minmax(420px, 1fr)',
    alignItems: 'center',
    borderBottom: `1px solid ${BORDER_COLOR}`,
  } as const;

  const renderTaskRow = ({ task, depth }: OrderedTaskRow) => {
    const overdue = isOverdue(task);
    const barColor = overdue ? OVERDUE_COLOR : TASK_BAR_COLOR[task.status];
    const bar = computeBar(task.startDate, task.dueDate, timeline);
    const dateLabel = formatDateRange(task.startDate, task.dueDate);
    const assigneeLabel = task.assignee?.username ?? '未指派';
    const tooltip = `${task.title} · ${TASK_STATUS_LABEL[task.status]} · ${assigneeLabel} · ${dateLabel}`;

    return (
      <div
        key={task.id}
        data-testid={`gantt-task-${task.id}`}
        style={{
          ...rowGridStyle,
          background: overdue ? OVERDUE_ROW_BG : undefined,
        }}
      >
        <div
          style={{
            padding: '8px 12px',
            paddingLeft: 12 + Math.min(depth, 3) * 20,
            borderRight: `1px solid ${BORDER_COLOR}`,
          }}
        >
          <Space size={6} wrap>
            {depth > 0 && (
              <Typography.Text type="secondary" aria-hidden="true">
                └
              </Typography.Text>
            )}
            <Typography.Text style={{ color: overdue ? OVERDUE_COLOR : undefined }}>
              {task.title}
            </Typography.Text>
            <Tag color={TASK_TAG_COLOR[task.status]} style={{ marginInlineEnd: 0 }}>
              {TASK_STATUS_LABEL[task.status]}
            </Tag>
            {overdue && (
              <Tag color="error" style={{ marginInlineEnd: 0 }}>
                逾期
              </Tag>
            )}
          </Space>
          <div style={{ marginTop: 2 }}>
            <Space size={8} wrap>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {assigneeLabel}
              </Typography.Text>
              <Typography.Text type={overdue ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>
                {dateLabel}
              </Typography.Text>
            </Space>
          </div>
        </div>
        <TimelineTrack
          bar={bar}
          color={barColor}
          tooltip={tooltip}
          todayPct={timeline?.todayPct ?? null}
          height={16}
          testId={`gantt-task-bar-${task.id}`}
        />
      </div>
    );
  };

  return (
    <Card size="small" style={{ background: PANEL_BG, borderColor: BORDER_COLOR }}>
      <Space
        style={{ width: '100%', justifyContent: 'space-between', marginBottom: 12 }}
        wrap
        size={[12, 8]}
      >
        <Space wrap size={8}>
          <Typography.Text strong>{project.name}</Typography.Text>
          <Tag>{PROJECT_STATUS_LABEL[project.status]}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {projectDateLabel}
          </Typography.Text>
          <div style={{ width: 140 }}>
            <Progress percent={project.progress} size="small" />
          </div>
        </Space>
        <Space size={8} wrap>
          <LegendDot color={MILESTONE_COLOR} label="里程碑" />
          <LegendDot color={TASK_BAR_COLOR.doing} label="进行中" />
          <LegendDot color={TASK_BAR_COLOR.done} label="已完成" />
          <LegendDot color={OVERDUE_COLOR} label="逾期" />
        </Space>
      </Space>

      {!timeline && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title="当前项目、里程碑与任务尚未设置起止日期"
          description="请为项目、里程碑或任务设置开始日期或截止日期后查看时间轴进度条。"
        />
      )}

      <div style={{ overflowX: 'auto', border: `1px solid ${BORDER_COLOR}`, borderRadius: 6 }}>
        <div style={{ minWidth: 680 }}>
          {/* Header Row */}
          <div style={{ ...rowGridStyle, background: HEADER_BG }}>
            <div style={{ padding: '8px 12px', borderRight: `1px solid ${BORDER_COLOR}` }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                项目 / 里程碑 / 任务
              </Typography.Text>
            </div>
            <div style={{ position: 'relative', height: 32, paddingInline: 8 }}>
              {timeline ? (
                timeline.ticks.map((tick) => (
                  <Typography.Text
                    key={tick.label}
                    type="secondary"
                    style={{
                      position: 'absolute',
                      left: `${tick.leftPct}%`,
                      top: 6,
                      fontSize: 11,
                      whiteSpace: 'nowrap',
                      transform: tick.leftPct > 85 ? 'translateX(-100%)' : undefined,
                    }}
                  >
                    {tick.label}
                  </Typography.Text>
                ))
              ) : (
                <Typography.Text type="secondary" style={{ lineHeight: '32px', fontSize: 12 }}>
                  时间轴（未设日期）
                </Typography.Text>
              )}
            </div>
          </div>

          {/* Project Summary Row */}
          <div
            data-testid="gantt-project-row"
            style={{ ...rowGridStyle, background: 'rgba(56,139,253,0.06)' }}
          >
            <div style={{ padding: '10px 12px', borderRight: `1px solid ${BORDER_COLOR}` }}>
              <Space size={6} wrap>
                <Typography.Text strong>项目总览：{project.name}</Typography.Text>
                <Tag style={{ marginInlineEnd: 0 }}>{project.progress}%</Tag>
              </Space>
              <div style={{ marginTop: 2 }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {projectDateLabel}
                </Typography.Text>
              </div>
            </div>
            <TimelineTrack
              bar={projectBar}
              color={PROJECT_BAR_COLOR[project.status]}
              progress={project.progress}
              tooltip={`${project.name} · 进度 ${project.progress}% · ${projectDateLabel}`}
              todayPct={timeline?.todayPct ?? null}
              height={20}
              testId="gantt-project-bar"
            />
          </div>

          {milestones.length === 0 && tasks.length === 0 ? (
            <Empty description="暂无里程碑或任务" style={{ padding: '24px 0' }} />
          ) : (
            <>
              {sortedMilestones.map((ms) => {
                const msOverdue = isOverdue(ms);
                const msBar = computeBar(ms.startDate, ms.dueDate, timeline);
                const msDateLabel = formatDateRange(ms.startDate, ms.dueDate);
                const msRows = tasksByMilestone.get(ms.id) ?? [];

                return (
                  <div key={ms.id}>
                    <div
                      data-testid={`gantt-milestone-${ms.id}`}
                      style={{
                        ...rowGridStyle,
                        background: msOverdue ? OVERDUE_ROW_BG : MILESTONE_BG,
                      }}
                    >
                      <div style={{ padding: '8px 12px', borderRight: `1px solid ${BORDER_COLOR}` }}>
                        <Space size={6} wrap>
                          <Typography.Text strong style={{ color: msOverdue ? OVERDUE_COLOR : undefined }}>
                            {ms.name}
                          </Typography.Text>
                          <Tag style={{ marginInlineEnd: 0 }}>{ms.progress}%</Tag>
                          {msOverdue && (
                            <Tag color="error" style={{ marginInlineEnd: 0 }}>
                              逾期
                            </Tag>
                          )}
                        </Space>
                        <div style={{ marginTop: 2 }}>
                          <Space size={8} wrap>
                            <Typography.Text type={msOverdue ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>
                              {msDateLabel}
                            </Typography.Text>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {ms.taskCount} 个任务
                            </Typography.Text>
                          </Space>
                        </div>
                      </div>
                      <TimelineTrack
                        bar={msBar}
                        color={msOverdue ? OVERDUE_COLOR : MILESTONE_COLOR}
                        progress={ms.progress}
                        tooltip={`里程碑：${ms.name} · 进度 ${ms.progress}% · ${msDateLabel}`}
                        todayPct={timeline?.todayPct ?? null}
                        height={18}
                        testId={`gantt-milestone-bar-${ms.id}`}
                      />
                    </div>
                    {msRows.map(renderTaskRow)}
                  </div>
                );
              })}

              {unassignedRows.length > 0 && (
                <div>
                  <div
                    style={{
                      padding: '6px 12px',
                      background: HEADER_BG,
                      borderBottom: `1px solid ${BORDER_COLOR}`,
                    }}
                  >
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      未归入里程碑的任务
                    </Typography.Text>
                  </div>
                  {unassignedRows.map(renderTaskRow)}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <Space size={4}>
      <span
        aria-hidden="true"
        style={{
          display: 'inline-block',
          width: 10,
          height: 10,
          borderRadius: 2,
          background: color,
        }}
      />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
    </Space>
  );
}
