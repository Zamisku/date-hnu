import { Module } from '@nestjs/common';
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { MilestonesController } from './milestones.controller';
import { MilestonesService } from './milestones.service';

@Module({
  controllers: [MilestonesController],
  providers: [MilestonesService, ProjectRoleGuard],
})
export class MilestonesModule {}
