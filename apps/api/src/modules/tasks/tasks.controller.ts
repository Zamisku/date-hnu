import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { ProjectRoles } from '../../common/decorators/project-roles.decorator';
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateTaskDto, TransitionTaskDto, UpdateTaskDto } from './dto';
import { TasksService } from './tasks.service';

@ApiTags('tasks')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), ProjectRoleGuard)
@Controller()
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('projects/:projectId/tasks')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  list(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.tasks.list(projectId);
  }

  @Post('projects/:projectId/tasks')
  @ProjectRoles(['owner', 'member'])
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasks.create(projectId, dto, user.id);
  }

  @Patch('tasks/:id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateTaskDto,
  ) {
    await this.assertCanEdit(id, user.id);
    return this.tasks.update(id, dto, user.id);
  }

  @Post('tasks/:id/transition')
  async transition(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: TransitionTaskDto,
  ) {
    return this.tasks.transition(id, dto.status, user.id);
  }

  /** 任务路由没有 :projectId，这里按任务反查项目并校验角色 */
  private async assertCanEdit(taskId: string, userId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });
    if (!task) return;
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: task.projectId, userId } },
      select: { projectRole: true },
    });
    if (!member || member.projectRole === 'viewer') {
      throw new ForbiddenException('只有项目负责人或成员可以编辑任务');
    }
  }
}
