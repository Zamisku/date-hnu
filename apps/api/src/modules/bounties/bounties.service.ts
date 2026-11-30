import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BountyStatus, Prisma, ProjectRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

const bountySelect = {
  id: true,
  title: true,
  description: true,
  deadline: true,
  status: true,
  projectId: true,
  claimedAt: true,
  createdAt: true,
  poster: { select: { id: true, username: true } },
  claimedBy: { select: { id: true, username: true } },
} satisfies Prisma.BountySelect;

@Injectable()
export class BountiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.bounty.findMany({
      select: bountySelect,
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(
    posterId: string,
    input: { title: string; description?: string; deadline?: Date },
  ) {
    const bounty = await this.prisma.bounty.create({
      data: {
        title: input.title,
        description: input.description ?? '',
        deadline: input.deadline,
        posterId,
      },
      select: bountySelect,
    });
    await this.audit.write(
      posterId,
      'bounty.create',
      'bounty',
      bounty.id,
      `发布了悬赏「${bounty.title}」`,
    );
    return bounty;
  }

  /**
   * 认领即生成项目：认领人成为负责人，发布人成为观察者。
   * 用 updateMany 带状态条件保证同一悬赏只会被认领一次。
   */
  async claim(bountyId: string, userId: string) {
    const bounty = await this.prisma.bounty.findUnique({
      where: { id: bountyId },
    });
    if (!bounty) throw new NotFoundException('悬赏不存在');
    if (bounty.status !== 'open')
      throw new BadRequestException('该悬赏已被认领或已关闭');
    if (bounty.posterId === userId)
      throw new BadRequestException('不能认领自己发布的悬赏');

    const members: { userId: string; projectRole: ProjectRole }[] = [
      { userId, projectRole: 'owner' },
    ];
    if (bounty.posterId !== userId) {
      members.push({ userId: bounty.posterId, projectRole: 'viewer' });
    }

    const claimed = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          name: bounty.title,
          description: bounty.description,
          endDate: bounty.deadline,
          ownerId: userId,
          members: { create: members },
        },
      });
      const updated = await tx.bounty.updateMany({
        where: { id: bountyId, status: 'open' },
        data: {
          status: 'claimed',
          claimedById: userId,
          claimedAt: new Date(),
          projectId: project.id,
        },
      });
      if (updated.count === 0) {
        throw new BadRequestException('该悬赏刚被他人认领');
      }
      return project;
    });

    await this.notifications.notify([
      {
        userId: bounty.posterId,
        type: 'bounty.claimed',
        title: `悬赏已被认领：${bounty.title}`,
        link: `/projects/${claimed.id}`,
        targetKey: bounty.id,
      },
    ]);
    await this.audit.write(
      userId,
      'bounty.claim',
      'bounty',
      bountyId,
      `认领了悬赏「${bounty.title}」，并创建了项目`,
    );
    return { projectId: claimed.id };
  }

  async close(bountyId: string, operatorId: string) {
    const bounty = await this.prisma.bounty.findUnique({
      where: { id: bountyId },
    });
    if (!bounty) throw new NotFoundException('悬赏不存在');
    if (bounty.posterId !== operatorId)
      throw new ForbiddenException('只有发布人可以关闭悬赏');
    if (bounty.status !== 'open')
      throw new BadRequestException('只有招募中的悬赏可以关闭');
    return this.prisma.bounty.update({
      where: { id: bountyId },
      data: { status: 'closed' satisfies BountyStatus },
      select: bountySelect,
    });
  }
}
