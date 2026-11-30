import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('roles')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('roles')
export class RolesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list() {
    return this.prisma.role
      .findMany({
        orderBy: { code: 'asc' },
        select: {
          code: true,
          name: true,
          permissions: {
            select: { permission: { select: { code: true, name: true } } },
          },
        },
      })
      .then((roles) =>
        roles.map((r) => ({
          code: r.code,
          name: r.name,
          permissions: r.permissions.map((p) => p.permission),
        })),
      );
  }
}
