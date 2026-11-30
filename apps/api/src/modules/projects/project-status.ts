import { BadRequestException } from '@nestjs/common';
import { ProjectStatus } from '@prisma/client';

/** 项目生命周期，见框架文档 5.1 */
const TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  planning: ['active', 'archived'],
  active: ['paused', 'done'],
  paused: ['active'],
  done: ['archived'],
  archived: [],
};

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planning: '筹备中',
  active: '进行中',
  paused: '暂停',
  done: '已完成',
  archived: '已归档',
};

export function assertProjectTransition(
  from: ProjectStatus,
  to: ProjectStatus,
) {
  if (!TRANSITIONS[from].includes(to)) {
    const allowed = TRANSITIONS[from].map((s) => PROJECT_STATUS_LABEL[s]);
    throw new BadRequestException(
      allowed.length > 0
        ? `「${PROJECT_STATUS_LABEL[from]}」只能流转到：${allowed.join('、')}`
        : `「${PROJECT_STATUS_LABEL[from]}」的项目不能再变更状态`,
    );
  }
}
