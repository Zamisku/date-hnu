import {
  calendarDate,
  isMilestoneOverdue,
  isPastDate,
  isProjectOverdue,
  isTaskOverdue,
  milestonePercent,
  projectPercent,
  ratioPercent,
  todayStamp,
} from './progress';

describe('progress utilities', () => {
  describe('ratioPercent', () => {
    it('returns 0 when total <= 0', () => {
      expect(ratioPercent(0, 0)).toBe(0);
      expect(ratioPercent(3, -1)).toBe(0);
    });

    it('rounds percentage to nearest integer', () => {
      expect(ratioPercent(0, 4)).toBe(0);
      expect(ratioPercent(1, 3)).toBe(33);
      expect(ratioPercent(2, 3)).toBe(67);
      expect(ratioPercent(4, 4)).toBe(100);
    });
  });

  describe('milestonePercent', () => {
    it('returns 0 for empty or all-closed tasks', () => {
      expect(milestonePercent([])).toBe(0);
      expect(
        milestonePercent([{ status: 'closed' }, { status: 'closed' }]),
      ).toBe(0);
    });

    it('excludes closed tasks from denominator', () => {
      expect(
        milestonePercent([
          { status: 'done' },
          { status: 'closed' },
          { status: 'todo' },
        ]),
      ).toBe(50);
      expect(milestonePercent([{ status: 'done' }, { status: 'closed' }])).toBe(
        100,
      );
    });
  });

  describe('projectPercent', () => {
    it('falls back to task ratio when project has no milestones', () => {
      expect(projectPercent([], [])).toBe(0);
      expect(
        projectPercent(
          [],
          [
            { status: 'done', milestoneId: null },
            { status: 'in_progress', milestoneId: null },
            { status: 'closed', milestoneId: null },
          ],
        ),
      ).toBe(50);
    });

    it('averages milestone percentages and ignores unassigned tasks', () => {
      const milestones = [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }];
      const tasks = [
        { status: 'done', milestoneId: 'm1' },
        { status: 'done', milestoneId: 'm2' },
        { status: 'todo', milestoneId: 'm2' },
        // m3 is empty -> contributes 0%
        { status: 'done', milestoneId: null },
        { status: 'done', milestoneId: 'unknown' },
      ];
      // (100 + 50 + 0) / 3 = 50
      expect(projectPercent(milestones, tasks)).toBe(50);

      // (100 + 100 + 0) / 3 = 66.67 -> 67
      expect(
        projectPercent(milestones, [
          { status: 'done', milestoneId: 'm1' },
          { status: 'done', milestoneId: 'm2' },
        ]),
      ).toBe(67);
    });
  });

  describe('calendarDate, todayStamp, and isPastDate', () => {
    it('formats UTC calendar date and zero-padded local todayStamp', () => {
      expect(calendarDate(new Date('2026-06-05T00:00:00.000Z'))).toBe(
        '2026-06-05',
      );
      expect(todayStamp(new Date(2026, 0, 9, 12, 0, 0))).toBe('2026-01-09');
    });

    it('compares date against explicit now correctly', () => {
      const now = new Date(2026, 5, 15, 12, 0, 0); // 2026-06-15 local
      expect(isPastDate(null, now)).toBe(false);
      expect(isPastDate(undefined, now)).toBe(false);
      expect(isPastDate(new Date('2026-06-14T00:00:00.000Z'), now)).toBe(true);
      expect(isPastDate(new Date('2026-06-15T00:00:00.000Z'), now)).toBe(false);
      expect(isPastDate(new Date('2026-06-16T00:00:00.000Z'), now)).toBe(false);
    });
  });

  describe('overdue predicates', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0);
    const yesterday = new Date('2026-06-14T00:00:00.000Z');
    const today = new Date('2026-06-15T00:00:00.000Z');

    it('isTaskOverdue flags open tasks with past dueDate only', () => {
      expect(isTaskOverdue({ dueDate: yesterday, status: 'todo' }, now)).toBe(
        true,
      );
      expect(
        isTaskOverdue({ dueDate: yesterday, status: 'in_progress' }, now),
      ).toBe(true);
      expect(isTaskOverdue({ dueDate: yesterday, status: 'done' }, now)).toBe(
        false,
      );
      expect(isTaskOverdue({ dueDate: yesterday, status: 'closed' }, now)).toBe(
        false,
      );
      expect(isTaskOverdue({ dueDate: today, status: 'todo' }, now)).toBe(
        false,
      );
      expect(isTaskOverdue({ dueDate: null, status: 'todo' }, now)).toBe(false);
    });

    it('isMilestoneOverdue flags incomplete milestones with past dueDate', () => {
      expect(isMilestoneOverdue({ dueDate: yesterday }, 99, now)).toBe(true);
      expect(isMilestoneOverdue({ dueDate: yesterday }, 100, now)).toBe(false);
      expect(isMilestoneOverdue({ dueDate: today }, 0, now)).toBe(false);
      expect(isMilestoneOverdue({ dueDate: null }, 0, now)).toBe(false);
    });

    it('isProjectOverdue flags active/paused projects with past endDate', () => {
      expect(
        isProjectOverdue({ endDate: yesterday, status: 'active' }, now),
      ).toBe(true);
      expect(
        isProjectOverdue({ endDate: yesterday, status: 'paused' }, now),
      ).toBe(true);
      expect(
        isProjectOverdue({ endDate: yesterday, status: 'planning' }, now),
      ).toBe(false);
      expect(
        isProjectOverdue({ endDate: yesterday, status: 'done' }, now),
      ).toBe(false);
      expect(
        isProjectOverdue({ endDate: yesterday, status: 'archived' }, now),
      ).toBe(false);
      expect(isProjectOverdue({ endDate: today, status: 'active' }, now)).toBe(
        false,
      );
      expect(isProjectOverdue({ endDate: null, status: 'active' }, now)).toBe(
        false,
      );
    });
  });
});
