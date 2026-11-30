import { BadRequestException } from '@nestjs/common';
import { TaskStatus } from '@prisma/client';

/**
 * 任务状态机，见框架文档 5.2。
 * ownerOnly 的流转只有项目负责人能执行（验收、退回、取消）。
 */
export const TASK_TRANSITIONS: Record<
  TaskStatus,
  { to: TaskStatus; ownerOnly: boolean }[]
> = {
  todo: [
    { to: 'doing', ownerOnly: false },
    { to: 'closed', ownerOnly: true },
  ],
  doing: [
    { to: 'review', ownerOnly: false },
    { to: 'todo', ownerOnly: false },
    { to: 'closed', ownerOnly: true },
  ],
  review: [
    { to: 'done', ownerOnly: true },
    { to: 'doing', ownerOnly: true },
  ],
  done: [],
  closed: [],
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '待办',
  doing: '进行中',
  review: '待验收',
  done: '已完成',
  closed: '已关闭',
};

export function describeTransition(from: TaskStatus, to: TaskStatus) {
  const edge = TASK_TRANSITIONS[from].find((t) => t.to === to);
  if (!edge) {
    const allowed = TASK_TRANSITIONS[from].map((t) => TASK_STATUS_LABEL[t.to]);
    throw new BadRequestException(
      allowed.length > 0
        ? `「${TASK_STATUS_LABEL[from]}」只能流转到：${allowed.join('、')}`
        : `「${TASK_STATUS_LABEL[from]}」的任务不能再变更状态`,
    );
  }
  return edge;
}
