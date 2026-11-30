/**
 * 进度与逾期。读取时现算，不回写 Project.progress / Task.progress。
 *
 * 没有里程碑：已完成 / 未关闭任务。
 * 有里程碑：各里程碑进度的算术平均。未归入里程碑的任务不计入。
 * 空里程碑进度为 0。closed 不参与，子任务只计入自己所属的里程碑。
 */

export function ratioPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((done / total) * 100);
}

export function milestonePercent(tasks: { status: string }[]): number {
  const open = tasks.filter((t) => t.status !== 'closed');
  return ratioPercent(
    open.filter((t) => t.status === 'done').length,
    open.length,
  );
}

export function projectPercent(
  milestones: { id: string }[],
  tasks: { status: string; milestoneId: string | null }[],
): number {
  if (milestones.length === 0) return milestonePercent(tasks);
  const percents = milestones.map((m) =>
    milestonePercent(tasks.filter((t) => t.milestoneId === m.id)),
  );
  return Math.round(percents.reduce((sum, n) => sum + n, 0) / percents.length);
}

/** @db.Date 以 UTC 零点表示日历日；「今天」用服务器本地日期。 */
export function calendarDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function todayStamp(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export function isPastDate(
  due: Date | null | undefined,
  now = new Date(),
): boolean {
  if (!due) return false;
  return calendarDate(due) < todayStamp(now);
}

export function isTaskOverdue(
  task: { dueDate: Date | null; status: string },
  now = new Date(),
): boolean {
  return (
    task.status !== 'done' &&
    task.status !== 'closed' &&
    isPastDate(task.dueDate, now)
  );
}

export function isMilestoneOverdue(
  milestone: { dueDate: Date | null },
  progress: number,
  now = new Date(),
): boolean {
  return progress < 100 && isPastDate(milestone.dueDate, now);
}

export function isProjectOverdue(
  project: { endDate: Date | null; status: string },
  now = new Date(),
): boolean {
  return (
    (project.status === 'active' || project.status === 'paused') &&
    isPastDate(project.endDate, now)
  );
}
