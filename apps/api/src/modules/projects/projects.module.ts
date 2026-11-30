import { Module } from '@nestjs/common';
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { DocsController } from './docs.controller';
import { GithubReadmeService } from './github-readme.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  controllers: [ProjectsController, DocsController],
  providers: [ProjectsService, GithubReadmeService, ProjectRoleGuard],
  exports: [ProjectsService],
})
export class ProjectsModule {}
