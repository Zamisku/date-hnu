import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('directory')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('directory')
export class DirectoryController {
  constructor(private readonly prisma: PrismaService) {}

  /** 在职通讯录，不含角色和密码 */
  @Get()
  list() {
    return this.prisma.user.findMany({
      where: { status: 'active' },
      orderBy: { username: 'asc' },
      select: {
        id: true,
        username: true,
        email: true,
        studentNo: true,
        phone: true,
        office: true,
        advisor: true,
        researchInterest: true,
        department: { select: { id: true, name: true } },
      },
    });
  }
}
