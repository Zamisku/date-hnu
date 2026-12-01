import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TaskPriority, TaskStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { describeTransition } from './task-status';
import { TasksService } from './tasks.service';

interface TaskRow {
  id: string;
  projectId: string;
  parentId: string | null;
  milestoneId: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  startDate: Date | null;
  dueDate: Date | null;
  sortOrder: number;
  createdAt: Date;
  assigneeId?: string | null;
  assignee: { id: string; username: string } | null;
}

function makeTaskRow(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 't-1',
    projectId: 'p-1',
    parentId: null,
    milestoneId: null,
    title: '完成后端测试',
    description: '补充单元测试',
    status: 'todo',
    priority: 'mid',
    startDate: null,
    dueDate: new Date('2099-01-01T00:00:00.000Z'),
    sortOrder: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    assigneeId: 'u-assignee',
    assignee: { id: 'u-assignee', username: 'bob' },
    ...overrides,
  };
}

describe('TasksService', () => {
  let service: TasksService;
  let taskFindManyMock: jest.Mock<Promise<TaskRow[]>, [unknown]>;
  let taskFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let taskCreateMock: jest.Mock<Promise<TaskRow>, [unknown]>;
  let taskUpdateMock: jest.Mock<Promise<TaskRow>, [unknown]>;
  let memberFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberFindManyMock: jest.Mock<Promise<{ userId: string }[]>, [unknown]>;
  let milestoneFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notifyMock: jest.Mock<Promise<void>, [unknown[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    taskFindManyMock = jest.fn<Promise<TaskRow[]>, [unknown]>();
    taskFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    taskCreateMock = jest.fn<Promise<TaskRow>, [unknown]>();
    taskUpdateMock = jest.fn<Promise<TaskRow>, [unknown]>();
    memberFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    memberFindManyMock = jest.fn<Promise<{ userId: string }[]>, [unknown]>();
    milestoneFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    projectFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    notifyMock = jest.fn<Promise<void>, [unknown[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        TasksService,
        {
          provide: PrismaService,
          useValue: {
            task: {
              findMany: taskFindManyMock,
              findUnique: taskFindUniqueMock,
              create: taskCreateMock,
              update: taskUpdateMock,
            },
            projectMember: {
              findUnique: memberFindUniqueMock,
              findMany: memberFindManyMock,
            },
            milestone: { findUnique: milestoneFindUniqueMock },
            project: { findUnique: projectFindUniqueMock },
          },
        },
        {
          provide: NotificationsService,
          useValue: { notify: notifyMock },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(TasksService);
  });

  describe('list', () => {
    it('queries project tasks ordered by sortOrder/createdAt and calculates overdue status', async () => {
      const past = new Date('2020-01-01T00:00:00.000Z');
      const future = new Date('2099-01-01T00:00:00.000Z');
      taskFindManyMock.mockResolvedValue([
        makeTaskRow({ id: 't-1', status: 'doing', dueDate: past }),
        makeTaskRow({ id: 't-2', status: 'done', dueDate: past }),
        makeTaskRow({ id: 't-3', status: 'closed', dueDate: past }),
        makeTaskRow({ id: 't-4', status: 'todo', dueDate: future }),
        makeTaskRow({ id: 't-5', status: 'todo', dueDate: null }),
      ]);

      const res = await service.list('p-1');

      expect(taskFindManyMock).toHaveBeenCalledWith({
        where: { projectId: 'p-1' },
        select: expect.any(Object) as unknown,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      expect(res.map((t) => [t.id, t.overdue])).toEqual([
        ['t-1', true],
        ['t-2', false],
        ['t-3', false],
        ['t-4', false],
        ['t-5', false],
      ]);
    });
  });

  describe('create', () => {
    it('creates minimal task without optional relations, skips notification, and writes audit log', async () => {
      const created = makeTaskRow({
        description: '',
        assignee: null,
        assigneeId: null,
      });
      taskCreateMock.mockResolvedValue(created);
      projectFindUniqueMock.mockResolvedValue({ name: '研发平台' });
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.create('p-1', { title: '完成后端测试' }, 'u-1');

      expect(memberFindUniqueMock).not.toHaveBeenCalled();
      expect(taskFindUniqueMock).not.toHaveBeenCalled();
      expect(milestoneFindUniqueMock).not.toHaveBeenCalled();
      expect(taskCreateMock).toHaveBeenCalledWith({
        data: {
          projectId: 'p-1',
          title: '完成后端测试',
          description: '',
          priority: undefined,
          startDate: undefined,
          dueDate: undefined,
          assigneeId: undefined,
          parentId: undefined,
          milestoneId: undefined,
        },
        select: expect.any(Object) as unknown,
      });
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'task.create',
        'task',
        't-1',
        '在项目「研发平台」创建了任务「完成后端测试」',
      );
      expect(res.overdue).toBe(false);
    });

    it('validates assignee/parent/milestone, notifies non-self assignee, and handles missing project name fallback', async () => {
      memberFindUniqueMock.mockResolvedValue({ userId: 'u-assignee' });
      taskFindUniqueMock.mockResolvedValue({
        projectId: 'p-1',
        parentId: null,
      });
      milestoneFindUniqueMock.mockResolvedValue({ projectId: 'p-1' });
      taskCreateMock.mockResolvedValue(
        makeTaskRow({ parentId: 't-parent', milestoneId: 'm-1' }),
      );
      projectFindUniqueMock
        .mockResolvedValueOnce({ name: '研发平台' })
        .mockResolvedValueOnce(null);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await service.create(
        'p-1',
        {
          title: '完成后端测试',
          description: '详情',
          priority: 'high',
          assigneeId: 'u-assignee',
          parentId: 't-parent',
          milestoneId: 'm-1',
        },
        'u-operator',
      );

      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-assignee',
          type: 'task.assigned',
          title: '你被指派了任务：完成后端测试',
          body: '研发平台',
          link: '/projects/p-1?task=t-1',
          targetKey: 't-1',
        },
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-operator',
        'task.create',
        'task',
        't-1',
        '在项目「」创建了任务「完成后端测试」',
      );
    });

    it('does not notify when task is self-assigned', async () => {
      memberFindUniqueMock.mockResolvedValue({ userId: 'u-1' });
      taskCreateMock.mockResolvedValue(
        makeTaskRow({ assignee: { id: 'u-1', username: 'alice' } }),
      );
      projectFindUniqueMock.mockResolvedValue({ name: '研发平台' });
      auditWriteMock.mockResolvedValue(undefined);

      await service.create(
        'p-1',
        { title: '自指派', assigneeId: 'u-1' },
        'u-1',
      );

      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).toHaveBeenCalledTimes(1);
    });

    it('rejects non-member assignee, invalid/cross-project/nested parent, and invalid/cross-project milestone', async () => {
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.create('p-1', { title: 'A', assigneeId: 'outsider' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('指派人不是该项目的成员'));

      taskFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.create('p-1', { title: 'A', parentId: 'missing' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('父任务不存在或不属于该项目'));

      taskFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-other',
        parentId: null,
      });
      await expect(
        service.create('p-1', { title: 'A', parentId: 't-other' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('父任务不存在或不属于该项目'));

      taskFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        parentId: 't-root',
      });
      await expect(
        service.create('p-1', { title: 'A', parentId: 't-sub' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('子任务不能再嵌套'));

      milestoneFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.create('p-1', { title: 'A', milestoneId: 'missing' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('里程碑不存在或不属于该项目'));

      milestoneFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-other' });
      await expect(
        service.create('p-1', { title: 'A', milestoneId: 'm-other' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('里程碑不存在或不属于该项目'));
      expect(taskCreateMock).not.toHaveBeenCalled();
    });

    it('accepts startDate including same-day startDate === dueDate and rejects dueDate < startDate on create', async () => {
      await expect(
        service.create(
          'p-1',
          {
            title: 'bad-range',
            startDate: new Date('2026-06-10T00:00:00.000Z'),
            dueDate: new Date('2026-06-09T00:00:00.000Z'),
          },
          'u-1',
        ),
      ).rejects.toThrow(new BadRequestException('截止日期不能早于开始日期'));
      expect(taskCreateMock).not.toHaveBeenCalled();

      const sameDay = new Date('2026-06-10T00:00:00.000Z');
      taskCreateMock.mockResolvedValueOnce(
        makeTaskRow({
          title: 'same-day',
          startDate: sameDay,
          dueDate: sameDay,
          assignee: null,
          assigneeId: null,
        }),
      );
      projectFindUniqueMock.mockResolvedValueOnce({ name: '研发平台' });
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.create(
        'p-1',
        { title: 'same-day', startDate: sameDay, dueDate: sameDay },
        'u-1',
      );
      expect(taskCreateMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          startDate: sameDay,
          dueDate: sameDay,
        }) as unknown,
        select: expect.any(Object) as unknown,
      });
      expect(res.startDate).toEqual(sameDay);
      expect(res.dueDate).toEqual(sameDay);
    });
  });

  describe('update', () => {
    it('throws NotFoundException when task is missing', async () => {
      taskFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.update('missing', { title: 'New' }, 'u-1'),
      ).rejects.toThrow(new NotFoundException('任务不存在'));
    });

    it('updates fields, notifies only when assigneeId changes to another user, and never writes audit log', async () => {
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ assigneeId: 'u-old' }),
      );
      memberFindUniqueMock.mockResolvedValue({ userId: 'u-new' });
      taskUpdateMock.mockResolvedValueOnce(
        makeTaskRow({
          title: '新标题',
          assignee: { id: 'u-new', username: 'carol' },
        }),
      );
      projectFindUniqueMock.mockResolvedValue({ name: '研发平台' });
      notifyMock.mockResolvedValue(undefined);

      const res = await service.update(
        't-1',
        { title: '新标题', assigneeId: 'u-new' },
        'u-operator',
      );
      expect(res.title).toBe('新标题');
      expect(notifyMock).toHaveBeenCalledTimes(1);
      expect(auditWriteMock).not.toHaveBeenCalled();

      // Re-sending same assigneeId does not notify
      taskUpdateMock.mockResolvedValueOnce(
        makeTaskRow({ assignee: { id: 'u-old', username: 'bob' } }),
      );
      await service.update('t-1', { assigneeId: 'u-old' }, 'u-operator');
      expect(notifyMock).toHaveBeenCalledTimes(1);

      // Unassigning (null) and clearing milestoneId (null) skip validation and notification
      memberFindUniqueMock.mockClear();
      milestoneFindUniqueMock.mockClear();
      taskUpdateMock.mockResolvedValueOnce(
        makeTaskRow({ assignee: null, milestoneId: null }),
      );
      await service.update(
        't-1',
        { assigneeId: null, milestoneId: null },
        'u-operator',
      );
      expect(memberFindUniqueMock).not.toHaveBeenCalled();
      expect(milestoneFindUniqueMock).not.toHaveBeenCalled();
      expect(notifyMock).toHaveBeenCalledTimes(1);
    });

    it('validates member without notifying on self-reassignment and validates non-null milestoneId', async () => {
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ projectId: 'p-1', assigneeId: 'u-old' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ userId: 'u-operator' });
      taskUpdateMock.mockResolvedValueOnce(
        makeTaskRow({
          assigneeId: 'u-operator',
          assignee: { id: 'u-operator', username: 'alice' },
        }),
      );

      const selfAssigned = await service.update(
        't-1',
        { assigneeId: 'u-operator' },
        'u-operator',
      );
      expect(memberFindUniqueMock).toHaveBeenCalledWith({
        where: {
          projectId_userId: { projectId: 'p-1', userId: 'u-operator' },
        },
        select: { userId: true },
      });
      expect(selfAssigned.assignee?.id).toBe('u-operator');
      expect(notifyMock).not.toHaveBeenCalled();

      milestoneFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-1' });
      taskUpdateMock.mockResolvedValueOnce(makeTaskRow({ milestoneId: 'm-1' }));

      const withMilestone = await service.update(
        't-1',
        { milestoneId: 'm-1' },
        'u-operator',
      );
      expect(milestoneFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'm-1' },
        select: { projectId: true },
      });
      expect(taskUpdateMock).toHaveBeenLastCalledWith({
        where: { id: 't-1' },
        data: { milestoneId: 'm-1' },
        select: expect.any(Object) as unknown,
      });
      expect(withMilestone.milestoneId).toBe('m-1');
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('rejects invalid assigneeId or milestoneId on update', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskRow());
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.update('t-1', { assigneeId: 'bad-user' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('指派人不是该项目的成员'));

      milestoneFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-other' });
      await expect(
        service.update('t-1', { milestoneId: 'bad-ms' }, 'u-1'),
      ).rejects.toThrow(new BadRequestException('里程碑不存在或不属于该项目'));
    });

    it('validates effective startDate/dueDate range on update, allowing same-day and clearing with null', async () => {
      const existingStart = new Date('2026-06-10T00:00:00.000Z');
      const existingDue = new Date('2026-06-15T00:00:00.000Z');
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ startDate: existingStart, dueDate: existingDue }),
      );

      // dueDate < existing startDate
      await expect(
        service.update(
          't-1',
          { dueDate: new Date('2026-06-01T00:00:00.000Z') },
          'u-1',
        ),
      ).rejects.toThrow(new BadRequestException('截止日期不能早于开始日期'));

      // startDate > existing dueDate
      await expect(
        service.update(
          't-1',
          { startDate: new Date('2026-06-20T00:00:00.000Z') },
          'u-1',
        ),
      ).rejects.toThrow(new BadRequestException('截止日期不能早于开始日期'));
      expect(taskUpdateMock).not.toHaveBeenCalled();

      // Same-day update allowed
      taskUpdateMock.mockResolvedValueOnce(
        makeTaskRow({ startDate: existingDue, dueDate: existingDue }),
      );
      const sameDayRes = await service.update(
        't-1',
        { startDate: existingDue },
        'u-1',
      );
      expect(sameDayRes.startDate).toEqual(existingDue);

      // Clearing startDate to null is allowed
      taskUpdateMock.mockResolvedValueOnce(
        makeTaskRow({ startDate: null, dueDate: existingDue }),
      );
      const cleared = await service.update('t-1', { startDate: null }, 'u-1');
      expect(cleared.startDate).toBeNull();
    });
  });

  describe('transition and describeTransition', () => {
    it('throws NotFoundException when task is missing', async () => {
      taskFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.transition('missing', 'doing', 'u-1'),
      ).rejects.toThrow(new NotFoundException('任务不存在'));
    });

    it('rejects all invalid state transitions with Chinese error messages', async () => {
      expect(() => describeTransition('todo', 'done')).toThrow(
        new BadRequestException('「待办」只能流转到：进行中、已关闭'),
      );
      expect(() => describeTransition('todo', 'review')).toThrow(
        BadRequestException,
      );
      expect(() => describeTransition('todo', 'todo')).toThrow(
        BadRequestException,
      );
      expect(() => describeTransition('doing', 'done')).toThrow(
        new BadRequestException('「进行中」只能流转到：待验收、待办、已关闭'),
      );
      expect(() => describeTransition('review', 'todo')).toThrow(
        new BadRequestException('「待验收」只能流转到：已完成、进行中'),
      );
      expect(() => describeTransition('review', 'closed')).toThrow(
        BadRequestException,
      );
      expect(() => describeTransition('done', 'todo')).toThrow(
        new BadRequestException('「已完成」的任务不能再变更状态'),
      );
      expect(() => describeTransition('closed', 'doing')).toThrow(
        new BadRequestException('「已关闭」的任务不能再变更状态'),
      );

      taskFindUniqueMock.mockResolvedValue(makeTaskRow({ status: 'done' }));
      await expect(service.transition('t-1', 'doing', 'u-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(taskUpdateMock).not.toHaveBeenCalled();
    });

    it('enforces ownerOnly vs assignee/owner authorization on transitions', async () => {
      // Non-ownerOnly edge: doing -> review rejected for non-assignee member & non-member
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ status: 'doing', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'member' });
      await expect(
        service.transition('t-1', 'review', 'u-other-member'),
      ).rejects.toThrow(
        new ForbiddenException('只有负责人或任务指派人可以变更状态'),
      );

      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.transition('t-1', 'review', 'u-outsider'),
      ).rejects.toThrow(
        new ForbiddenException('只有负责人或任务指派人可以变更状态'),
      );

      // ownerOnly edge: review -> done rejected for assignee who is member
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ status: 'review', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'member' });
      await expect(
        service.transition('t-1', 'done', 'u-assignee'),
      ).rejects.toThrow(new ForbiddenException('只有项目负责人可以执行该操作'));
      expect(taskUpdateMock).not.toHaveBeenCalled();
    });

    it('allows assignee on non-ownerOnly edges and sends task.review to other owners', async () => {
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ status: 'doing', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValue({ projectRole: 'member' });
      taskUpdateMock.mockResolvedValue(makeTaskRow({ status: 'review' }));
      memberFindManyMock.mockResolvedValue([
        { userId: 'u-owner-1' },
        { userId: 'u-owner-2' },
        { userId: 'u-assignee' },
      ]);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.transition('t-1', 'review', 'u-assignee');

      expect(res.status).toBe('review');
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-owner-1',
          type: 'task.review',
          title: '任务待验收：完成后端测试',
          link: '/projects/p-1?task=t-1',
          targetKey: 't-1',
        },
        {
          userId: 'u-owner-2',
          type: 'task.review',
          title: '任务待验收：完成后端测试',
          link: '/projects/p-1?task=t-1',
          targetKey: 't-1',
        },
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-assignee',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「进行中」改为「待验收」',
      );
    });

    it('calls notify([]) on doing -> review when operator is the sole project owner', async () => {
      taskFindUniqueMock.mockResolvedValue(
        makeTaskRow({ status: 'doing', assigneeId: 'u-owner' }),
      );
      memberFindUniqueMock.mockResolvedValue({ projectRole: 'owner' });
      taskUpdateMock.mockResolvedValue(makeTaskRow({ status: 'review' }));
      memberFindManyMock.mockResolvedValue([{ userId: 'u-owner' }]);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await service.transition('t-1', 'review', 'u-owner');

      expect(notifyMock).toHaveBeenCalledWith([]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-owner',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「进行中」改为「待验收」',
      );
    });

    it('sends task.rejected and task.accepted to assignee and skips notify for self or unassigned or todo/closed transitions', async () => {
      // review -> doing (rejected) notifies assignee
      taskFindUniqueMock.mockResolvedValueOnce(
        makeTaskRow({ status: 'review', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'owner' });
      taskUpdateMock.mockResolvedValueOnce(makeTaskRow({ status: 'doing' }));
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await service.transition('t-1', 'doing', 'u-owner');
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-assignee',
          type: 'task.rejected',
          title: '任务被退回：完成后端测试',
          link: '/projects/p-1?task=t-1',
          targetKey: 't-1',
        },
      ]);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-owner',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「待验收」改为「进行中」',
      );

      // review -> done (accepted) notifies assignee
      taskFindUniqueMock.mockResolvedValueOnce(
        makeTaskRow({ status: 'review', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'owner' });
      taskUpdateMock.mockResolvedValueOnce(makeTaskRow({ status: 'done' }));
      await service.transition('t-1', 'done', 'u-owner');
      expect(notifyMock).toHaveBeenLastCalledWith([
        {
          userId: 'u-assignee',
          type: 'task.accepted',
          title: '任务已通过验收：完成后端测试',
          link: '/projects/p-1?task=t-1',
          targetKey: 't-1',
        },
      ]);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-owner',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「待验收」改为「已完成」',
      );

      // review -> done when operator is also assignee skips notify
      taskFindUniqueMock.mockResolvedValueOnce(
        makeTaskRow({ status: 'review', assigneeId: 'u-owner' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'owner' });
      taskUpdateMock.mockResolvedValueOnce(makeTaskRow({ status: 'done' }));
      await service.transition('t-1', 'done', 'u-owner');
      expect(notifyMock).toHaveBeenCalledTimes(2);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-owner',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「待验收」改为「已完成」',
      );

      // todo -> closed skips notify
      taskFindUniqueMock.mockResolvedValueOnce(
        makeTaskRow({ status: 'todo', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'owner' });
      taskUpdateMock.mockResolvedValueOnce(makeTaskRow({ status: 'closed' }));
      await service.transition('t-1', 'closed', 'u-owner');
      expect(notifyMock).toHaveBeenCalledTimes(2);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-owner',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「待办」改为「已关闭」',
      );

      // todo -> doing skips notify
      taskFindUniqueMock.mockResolvedValueOnce(
        makeTaskRow({ status: 'todo', assigneeId: 'u-assignee' }),
      );
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'owner' });
      taskUpdateMock.mockResolvedValueOnce(makeTaskRow({ status: 'doing' }));
      await service.transition('t-1', 'doing', 'u-owner');
      expect(notifyMock).toHaveBeenCalledTimes(2);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-owner',
        'task.transition',
        'task',
        't-1',
        '将任务「完成后端测试」从「待办」改为「进行中」',
      );
      expect(auditWriteMock).toHaveBeenCalledTimes(5);
    });
  });
});
