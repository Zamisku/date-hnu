import type { TaskStatus } from '../api/tasks';

/**
 * Mirrors the API task state machine. ownerOnly edges can only be performed by the project owner.
 */
export const TASK_TRANSITIONS: Record<TaskStatus, { to: TaskStatus; ownerOnly: boolean }[]> = {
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

export function canTransitionTask(from: TaskStatus, to: string, isOwner: boolean): boolean {
  const edge = TASK_TRANSITIONS[from].find((item) => item.to === to);
  if (!edge) return false;
  return isOwner || !edge.ownerOnly;
}

/** Review cards only move through owner-only edges, so members cannot drag them. */
export function canDragTaskCard(status: TaskStatus, canEdit: boolean, isOwner: boolean): boolean {
  if (!canEdit) return false;
  if (status === 'review' && !isOwner) return false;
  return true;
}
