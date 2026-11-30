import {
  Body,
  Controller,
  Delete,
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
import { CreateMilestoneDto, UpdateMilestoneDto } from './dto';
import { MilestonesService } from './milestones.service';

@ApiTags('milestones')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), ProjectRoleGuard)
@Controller()
export class MilestonesController {
  constructor(private readonly milestones: MilestonesService) {}

  @Get('projects/:projectId/milestones')
  @ProjectRoles(['owner', 'member', 'viewer'], true)
  list(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.milestones.list(projectId);
  }

  @Post('projects/:projectId/milestones')
  @ProjectRoles(['owner'])
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateMilestoneDto,
  ) {
    return this.milestones.create(projectId, user.id, dto);
  }

  /** :id 是里程碑而不是项目，角色在 service 里按所属项目校验 */
  @Patch('milestones/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.milestones.update(id, user.id, dto);
  }

  @Delete('milestones/:id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.milestones.remove(id, user.id);
  }
}
