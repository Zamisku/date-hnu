import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProjectRole, ProjectStatus, TaskStatus } from '@prisma/client';
import { isProjectOverdue, projectPercent } from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PROJECT_STATUS_LABEL,
  assertProjectTransition,
} from './project-status';

const memberSelect = {
  projectRole: true,
  user: { select: { id: true, username: true, email: true, studentNo: true } },
} satisfies Prisma.ProjectMemberSelect;

const ROLE_LABEL: Record<ProjectRole, string> = {
  owner: '负责人',
  member: '成员',
  viewer: '观察者',
};

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string, viewAll: boolean) {
    const projects = await this.prisma.project.findMany({
      where: viewAll ? {} : { members: { some: { userId } } },
      orderBy: { createdAt: 'desc' },
      include: {
        members: { select: memberSelect },
        milestones: { select: { id: true } },
        tasks: { select: { status: true, milestoneId: true } },
      },
    });
    await this.notifications.ensureForProjects(projects.map((p) => p.id));
    return projects.map((p) => this.toListItem(p, userId));
  }

  async get(projectId: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        members: { select: memberSelect, orderBy: { createdAt: 'asc' } },
        milestones: { select: { id: true } },
        tasks: { select: { status: true, milestoneId: true } },
      },
    });
    if (!project) throw new NotFoundException('项目不存在');
    await this.notifications.ensureForProjects([projectId]);
    return {
      ...this.base(project),
      myRole:
        project.members.find((m) => m.user.id === userId)?.projectRole ?? null,
      progress: projectPercent(project.milestones, project.tasks),
      overdue: isProjectOverdue(project),
      members: project.members.map((m) => ({
        ...m.user,
        projectRole: m.projectRole,
      })),
    };
  }

  async create(userId: string, input: { name: string; description?: string }) {
    const project = await this.prisma.project.create({
      data: {
        name: input.name,
        description: input.description ?? '',
        ownerId: userId,
        members: { create: { userId, projectRole: 'owner' } },
      },
    });
    await this.audit.write(
      userId,
      'project.create',
      'project',
      project.id,
      `创建了项目「${project.name}」`,
    );
    return this.base(project);
  }

  async update(
    projectId: string,
    patch: {
      name?: string;
      description?: string;
      startDate?: Date;
      endDate?: Date | null;
      githubRepo?: string;
    },
  ) {
    await this.ensureExists(projectId);
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: patch,
    });
    return this.base(updated);
  }

  async changeStatus(
    projectId: string,
    status: ProjectStatus,
    actorId: string,
  ) {
    const project = await this.ensureExists(projectId);
    assertProjectTransition(project.status, status);
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { status },
    });
    await this.audit.write(
      actorId,
      'project.status',
      'project',
      projectId,
      `将项目「${project.name}」从「${PROJECT_STATUS_LABEL[project.status]}」改为「${PROJECT_STATUS_LABEL[status]}」`,
    );
    return this.base(updated);
  }

  async addMember(
    projectId: string,
    userId: string,
    projectRole: ProjectRole,
    actorId: string,
  ) {
    const project = await this.ensureExists(projectId);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, status: true, username: true },
    });
    if (!user || user.status !== 'active')
      throw new NotFoundException('用户不存在或已停用');
    try {
      const member = await this.prisma.projectMember.create({
        data: { projectId, userId, projectRole },
        select: memberSelect,
      });
      await this.audit.write(
        actorId,
        'member.add',
        'project',
        projectId,
        `将 ${user.username} 加入项目「${project.name}」，角色为${ROLE_LABEL[projectRole]}`,
      );
      return member;
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new BadRequestException('该用户已是项目成员');
      }
      throw e;
    }
  }

  async updateMember(
    projectId: string,
    userId: string,
    projectRole: ProjectRole,
    actorId: string,
  ) {
    const project = await this.ensureExists(projectId);
    const member = await this.ensureMember(projectId, userId);
    if (member.projectRole === 'owner' && projectRole !== 'owner') {
      await this.assertNotLastOwner(projectId);
    }
    const updated = await this.prisma.projectMember.update({
      where: { projectId_userId: { projectId, userId } },
      data: { projectRole },
      select: memberSelect,
    });
    await this.audit.write(
      actorId,
      'member.update',
      'project',
      projectId,
      `将项目「${project.name}」中 ${updated.user.username} 的角色改为${ROLE_LABEL[projectRole]}`,
    );
    return updated;
  }

  async removeMember(projectId: string, userId: string, actorId: string) {
    const project = await this.ensureExists(projectId);
    const member = await this.ensureMember(projectId, userId);
    if (member.projectRole === 'owner')
      await this.assertNotLastOwner(projectId);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true },
    });
    await this.prisma.projectMember.delete({
      where: { projectId_userId: { projectId, userId } },
    });
    await this.audit.write(
      actorId,
      'member.remove',
      'project',
      projectId,
      `将 ${user?.username ?? '用户'} 移出项目「${project.name}」`,
    );
    return { ok: true };
  }

  private async assertNotLastOwner(projectId: string) {
    const owners = await this.prisma.projectMember.count({
      where: { projectId, projectRole: 'owner' },
    });
    if (owners <= 1) throw new BadRequestException('项目至少要保留一名负责人');
  }

  private async ensureMember(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });
    if (!member) throw new NotFoundException('该用户不是项目成员');
    return member;
  }

  private async ensureExists(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) throw new NotFoundException('项目不存在');
    return project;
  }

  private base(p: {
    id: string;
    name: string;
    description: string;
    githubRepo: string;
    status: ProjectStatus;
    startDate: Date | null;
    endDate: Date | null;
    ownerId: string;
    createdAt: Date;
  }) {
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      githubRepo: p.githubRepo,
      status: p.status,
      startDate: p.startDate,
      endDate: p.endDate,
      ownerId: p.ownerId,
      createdAt: p.createdAt,
    };
  }

  private toListItem(
    p: {
      id: string;
      name: string;
      status: ProjectStatus;
      endDate: Date | null;
      members: { projectRole: ProjectRole; user: { id: string } }[];
      milestones: { id: string }[];
      tasks: { status: TaskStatus; milestoneId: string | null }[];
    },
    userId: string,
  ) {
    return {
      id: p.id,
      name: p.name,
      status: p.status,
      endDate: p.endDate,
      memberCount: p.members.length,
      myRole: p.members.find((m) => m.user.id === userId)?.projectRole ?? null,
      progress: projectPercent(p.milestones, p.tasks),
      overdue: isProjectOverdue(p),
    };
  }
}
