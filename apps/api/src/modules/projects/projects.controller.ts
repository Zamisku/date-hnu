import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { ProjectRoles } from '../../common/decorators/project-roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AddMemberDto,
  ChangeProjectStatusDto,
  CreateProjectDto,
  UpdateMemberDto,
  UpdateProjectDto,
} from './dto';
import { GithubReadmeService } from './github-readme.service';
import { ProjectsService } from './projects.service';

@ApiTags('projects')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), PermissionsGuard, ProjectRoleGuard)
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly readme: GithubReadmeService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return this.projects.list(user.id, await this.canViewAll(user.id));
  }

  @Post()
  @Permissions('project.create')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateProjectDto) {
    return this.projects.create(user.id, dto);
  }

  @Get(':id/readme')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  readmeOf(@Param('id', ParseUUIDPipe) id: string) {
    return this.readme.forProject(id);
  }

  @Get(':id/docs')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  docs(@Param('id', ParseUUIDPipe) id: string) {
    return this.readme.listDocs(id);
  }

  @Get(':id/docs/file')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  docFile(@Param('id', ParseUUIDPipe) id: string, @Query('path') path = '') {
    return this.readme.readDoc(id, path);
  }

  @Get(':id/gantt')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  gantt(@Param('id', ParseUUIDPipe) id: string) {
    return this.projects.gantt(id);
  }

  @Get(':id')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.get(id, user.id);
  }

  @Patch(':id')
  @ProjectRoles(['owner'])
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projects.update(id, dto);
  }

  @Post(':id/status')
  @ProjectRoles(['owner'])
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangeProjectStatusDto,
  ) {
    return this.projects.changeStatus(id, dto.status, user.id);
  }

  @Post(':id/members')
  @ProjectRoles(['owner'])
  addMember(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: AddMemberDto,
  ) {
    return this.projects.addMember(id, dto.userId, dto.projectRole, user.id);
  }

  @Patch(':id/members/:userId')
  @ProjectRoles(['owner'])
  updateMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.projects.updateMember(id, userId, dto.projectRole, user.id);
  }

  @Delete(':id/members/:userId')
  @ProjectRoles(['owner'])
  removeMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.projects.removeMember(id, userId, user.id);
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
