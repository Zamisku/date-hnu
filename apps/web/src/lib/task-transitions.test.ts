import { describe, expect, it } from 'vitest';
import { canDragTaskCard, canTransitionTask } from './task-transitions';

describe('task transitions', () => {
  it('allows member moves that are not owner-only and rejects every other edge', () => {
    expect(canTransitionTask('todo', 'doing', false)).toBe(true);
    expect(canTransitionTask('doing', 'review', false)).toBe(true);
    expect(canTransitionTask('doing', 'todo', false)).toBe(true);

    expect(canTransitionTask('review', 'done', false)).toBe(false);
    expect(canTransitionTask('review', 'doing', false)).toBe(false);
    expect(canTransitionTask('todo', 'closed', false)).toBe(false);
    expect(canTransitionTask('doing', 'closed', false)).toBe(false);
    expect(canTransitionTask('todo', 'done', false)).toBe(false);
    expect(canTransitionTask('todo', 'review', false)).toBe(false);
    expect(canTransitionTask('doing', 'done', false)).toBe(false);
    expect(canTransitionTask('done', 'todo', false)).toBe(false);
    expect(canTransitionTask('review', 'todo', false)).toBe(false);
  });

  it('allows the project owner to accept or return a review task and to close work', () => {
    expect(canTransitionTask('review', 'done', true)).toBe(true);
    expect(canTransitionTask('review', 'doing', true)).toBe(true);
    expect(canTransitionTask('todo', 'closed', true)).toBe(true);
    expect(canTransitionTask('doing', 'closed', true)).toBe(true);
    expect(canTransitionTask('review', 'todo', true)).toBe(false);
    expect(canTransitionTask('done', 'review', true)).toBe(false);
  });

  it('disables dragging a review card unless the user is an owner who can edit', () => {
    expect(canDragTaskCard('review', true, false)).toBe(false);
    expect(canDragTaskCard('review', true, true)).toBe(true);
    expect(canDragTaskCard('review', false, true)).toBe(false);
    expect(canDragTaskCard('doing', true, false)).toBe(true);
    expect(canDragTaskCard('todo', false, false)).toBe(false);
  });
});
