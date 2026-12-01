import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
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
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { SendTestEmailDto, UpdateEmailPreferencesDto } from './dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('take', new DefaultValuePipe(20), ParseIntPipe) take: number,
  ) {
    return this.notifications.list(user.id, take);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Get('email-preferences')
  getEmailPreferences(@CurrentUser() user: AuthUser) {
    return this.notifications.getEmailPreferences(user.id);
  }

  @Patch('email-preferences')
  updateEmailPreferences(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateEmailPreferencesDto,
  ) {
    return this.notifications.updateEmailPreferences(user.id, dto);
  }

  @Get('email-status')
  @Permissions('user.manage')
  getEmailStatus() {
    return this.notifications.getEmailStatus();
  }

  @Post('email-test')
  @Permissions('user.manage')
  sendTestEmail(@CurrentUser() user: AuthUser, @Body() dto: SendTestEmailDto) {
    return this.notifications.sendTestEmail(user.id, dto?.to);
  }

  @Post('read-all')
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post(':id/read')
  markRead(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notifications.markRead(user.id, id);
  }
}
