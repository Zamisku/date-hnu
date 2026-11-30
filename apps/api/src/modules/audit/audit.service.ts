import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** 只追加。summary 是一句中文，不存请求体。 */
  write(
    actorId: string | null,
    action: string,
    entityType: string,
    entityId: string,
    summary: string,
  ) {
    return this.prisma.auditLog.create({
      data: { actorId, action, entityType, entityId, summary },
    });
  }

  list(take: number) {
    const limit = Math.min(Math.max(take, 1), 200);
    return this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        summary: true,
        createdAt: true,
        actor: { select: { id: true, username: true } },
      },
    });
  }
}
