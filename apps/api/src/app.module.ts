import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BountiesModule } from './modules/bounties/bounties.module';
import { CommentsModule } from './modules/comments/comments.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { DirectoryModule } from './modules/directory/directory.module';
import { EmailModule } from './modules/email/email.module';
import { LocalDocsModule } from './modules/local-docs/local-docs.module';
import { MilestonesModule } from './modules/milestones/milestones.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PersonalTasksModule } from './modules/personal-tasks/personal-tasks.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { RealtimeCoreModule } from './modules/realtime/realtime-core.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { ReportsModule } from './modules/reports/reports.module';
import { RolesModule } from './modules/roles/roles.module';
import { SearchModule } from './modules/search/search.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    PrismaModule,
    EmailModule,
    RealtimeCoreModule,
    NotificationsModule,
    AuditModule,
    AuthModule,
    UsersModule,
    RolesModule,
    ProjectsModule,
    PersonalTasksModule,
    ReportsModule,
    SearchModule,
    TasksModule,
    BountiesModule,
    MilestonesModule,
    CommentsModule,
    ConversationsModule,
    RealtimeModule,
    DashboardModule,
    AnnouncementsModule,
    ApprovalsModule,
    DepartmentsModule,
    DirectoryModule,
    LocalDocsModule,
    AttachmentsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
