import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo } from 'react';
import { errorMessage } from '../api/client';
import { ganttApi, type GanttMilestone, type GanttTask } from '../api/gantt';
import { PROJECT_STATUS_LABEL, type ProjectStatus } from '../api/projects';
import { TASK_STATUS_LABEL, type TaskStatus } from '../api/tasks';
import { StatusPill, type StatusPillTone } from './StatusPill';
import styles from './GanttChart.module.css';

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

const TASK_BAR_COLOR: Record<TaskStatus, string> = {
  todo: 'var(--ink-3)',
  doing: 'var(--sig-info)',
  review: 'var(--sig-warn)',
  done: 'var(--sig-ok)',
  closed: 'var(--ink-3)',
};

const PROJECT_BAR_COLOR: Record<ProjectStatus, string> = {
  planning: 'var(--sig-info)',
  active: 'var(--sig-info)',
  paused: 'var(--sig-warn)',
  done: 'var(--sig-ok)',
  archived: 'var(--ink-3)',
};

function taskTone(status: TaskStatus): StatusPillTone {
  if (status === 'doing') return 'info';
  if (status === 'review') return 'warn';
  if (status === 'done') return 'ok';
  return 'neutral';
}

function projectTone(status: ProjectStatus): StatusPillTone {
  if (status === 'active' || status === 'done') return 'ok';
  if (status === 'paused') return 'warn';
  if (status === 'planning') return 'info';
  return 'neutral';
}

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
    <div className={styles.track}>
      {todayPct !== null && <div aria-hidden="true" className={styles.today} style={{ left: `${todayPct}%` }} />}
      {bar ? (
        <Tooltip title={tooltip}>
          <div
            data-testid={testId}
            className={bar.singleDate ? `${styles.bar} ${styles.barSingle}` : styles.bar}
            style={{
              left: `${bar.leftPct}%`,
              width: `${bar.widthPct}%`,
              height,
              borderColor: color,
              background: progress !== undefined ? 'var(--bg-tinted)' : color,
            }}
          >
            {progress !== undefined && (
              <div
                className={styles.barFill}
                style={{ width: `${Math.max(0, Math.min(100, progress))}%`, background: color }}
              />
            )}
          </div>
        </Tooltip>
      ) : (
        <span className={styles.unset}>未设日期</span>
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
    return <div className={styles.loading}>加载中</div>;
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

  const renderTaskRow = ({ task, depth }: OrderedTaskRow) => {
    const overdue = isOverdue(task);
    const barColor = overdue ? 'var(--sig-danger)' : TASK_BAR_COLOR[task.status];
    const bar = computeBar(task.startDate, task.dueDate, timeline);
    const dateLabel = formatDateRange(task.startDate, task.dueDate);
    const assigneeLabel = task.assignee?.username ?? '未指派';
    const tooltip = `${task.title} · ${TASK_STATUS_LABEL[task.status]} · ${assigneeLabel} · ${dateLabel}`;

    return (
      <div
        key={task.id}
        data-testid={`gantt-task-${task.id}`}
        className={overdue ? `${styles.row} ${styles.rowDanger}` : styles.row}
      >
        <div className={styles.rail} style={{ paddingLeft: 12 + Math.min(depth, 3) * 20 }}>
          <div className={styles.railLine}>
            {depth > 0 && (
              <span className={styles.muted} aria-hidden="true">
                └
              </span>
            )}
            <span className={overdue ? styles.dangerText : undefined}>{task.title}</span>
            <StatusPill tone={taskTone(task.status)}>{TASK_STATUS_LABEL[task.status]}</StatusPill>
            {overdue && <StatusPill tone="danger">逾期</StatusPill>}
          </div>
          <div className={styles.railSub}>
            <span className={styles.muted}>{assigneeLabel}</span>
            <span className={`mono tabular-nums ${overdue ? styles.dangerText : styles.muted}`}>{dateLabel}</span>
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
    <div className={styles.chart}>
      <div className={styles.summary}>
        <div className={styles.summaryMain}>
          <span className={styles.projectName}>{project.name}</span>
          <StatusPill tone={projectTone(project.status)}>{PROJECT_STATUS_LABEL[project.status]}</StatusPill>
          <span className={`mono tabular-nums ${styles.muted}`}>{projectDateLabel}</span>
          <div className={styles.meter} aria-hidden="true">
            <div
              className={styles.barFill}
              style={{
                width: `${Math.max(0, Math.min(100, project.progress))}%`,
                background: 'var(--ink-1)',
              }}
            />
          </div>
        </div>
        <div className={styles.legend}>
          <LegendDot className={styles.swatchMilestone} label="里程碑" />
          <LegendDot className={styles.swatchDoing} label="进行中" />
          <LegendDot className={styles.swatchDone} label="已完成" />
          <LegendDot className={styles.swatchOverdue} label="逾期" />
        </div>
      </div>

      {!timeline && (
        <div className={styles.note}>
          <Alert
            type="info"
            showIcon
            title="当前项目、里程碑与任务尚未设置起止日期"
            description="请为项目、里程碑或任务设置开始日期或截止日期后查看时间轴进度条。"
          />
        </div>
      )}

      <div className={styles.scroll}>
        <div className={styles.canvas}>
          <div className={`${styles.row} ${styles.rowHead}`}>
            <div className={styles.rail}>
              <span className={styles.muted}>项目 / 里程碑 / 任务</span>
            </div>
            <div className={styles.track}>
              {timeline ? (
                timeline.ticks.map((tick) => (
                  <span
                    key={tick.label}
                    className={`mono tabular-nums ${styles.tick}`}
                    style={{
                      left: `${tick.leftPct}%`,
                      transform: tick.leftPct > 85 ? 'translateX(-100%)' : undefined,
                    }}
                  >
                    {tick.label}
                  </span>
                ))
              ) : (
                <span className={styles.unset}>时间轴（未设日期）</span>
              )}
            </div>
          </div>

          <div data-testid="gantt-project-row" className={`${styles.row} ${styles.rowInfo}`}>
            <div className={styles.rail}>
              <div className={styles.railLine}>
                <span className={styles.railTitle}>项目总览：{project.name}</span>
                <span className="mono tabular-nums">{project.progress}%</span>
              </div>
              <div className={styles.railSub}>
                <span className={`mono tabular-nums ${styles.muted}`}>{projectDateLabel}</span>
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
                      className={msOverdue ? `${styles.row} ${styles.rowDanger}` : `${styles.row} ${styles.rowMilestone}`}
                    >
                      <div className={styles.rail}>
                        <div className={styles.railLine}>
                          <span className={msOverdue ? styles.dangerText : styles.railTitle}>{ms.name}</span>
                          <span className="mono tabular-nums">{ms.progress}%</span>
                          {msOverdue && <StatusPill tone="danger">逾期</StatusPill>}
                        </div>
                        <div className={styles.railSub}>
                          <span className={`mono tabular-nums ${msOverdue ? styles.dangerText : styles.muted}`}>
                            {msDateLabel}
                          </span>
                          <span className={styles.muted}>{ms.taskCount} 个任务</span>
                        </div>
                      </div>
                      <TimelineTrack
                        bar={msBar}
                        color={msOverdue ? 'var(--sig-danger)' : 'var(--sig-milestone)'}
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
                  <div className={styles.sectionLabel}>未归入里程碑的任务</div>
                  {unassignedRows.map(renderTaskRow)}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className={styles.legendItem}>
      <span aria-hidden="true" className={`${styles.swatch} ${className}`} />
      {label}
    </span>
  );
}
