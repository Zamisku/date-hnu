import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../decorators/current-user.decorator';
import {
  PROJECT_ROLES_KEY,
  ProjectRoleMeta,
} from '../decorators/project-roles.decorator';

@Injectable()
export class ProjectRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const meta = this.reflector.getAllAndOverride<ProjectRoleMeta>(
      PROJECT_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!meta) return true;

    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();
    const userId = req.user?.id;
    const raw = req.params.projectId ?? req.params.id;
    const projectId = Array.isArray(raw) ? raw[0] : raw;
    if (!userId || !projectId) throw new ForbiddenException('无权访问该项目');

    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { projectRole: true },
    });
    if (member && meta.roles.includes(member.projectRole)) return true;

    if (meta.viewAllBypass && (await this.canViewAll(userId))) return true;

    throw new ForbiddenException('无权访问该项目');
  }

  private async canViewAll(userId: string) {
    const links = await this.prisma.userRole.findMany({
      where: { userId },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });
    return links.some((l) =>
      l.role.permissions.some((p) => p.permission.code === 'project.view_all'),
    );
  }
}
