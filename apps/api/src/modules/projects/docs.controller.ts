import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { userCanViewAll } from '../../common/view-all';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('docs')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('docs')
export class DocsController {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前用户能看到、并且关联了 GitHub 仓库的项目。正文不存在本站。 */
  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const viewAll = await userCanViewAll(this.prisma, user.id);
    return this.prisma.project.findMany({
      where: {
        githubRepo: { not: '' },
        ...(viewAll ? {} : { members: { some: { userId: user.id } } }),
      },
      select: { id: true, name: true, githubRepo: true },
      orderBy: { name: 'asc' },
    });
  }
}
