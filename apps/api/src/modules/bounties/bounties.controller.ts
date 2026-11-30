import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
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
import { BountiesService } from './bounties.service';
import { CreateBountyDto } from './dto';

@ApiTags('bounties')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Controller('bounties')
export class BountiesController {
  constructor(private readonly bounties: BountiesService) {}

  @Get()
  list() {
    return this.bounties.list();
  }

  /** 教师、超级管理员、实验室管理员持有 project.view_all，可发布 */
  @Post()
  @Permissions('project.view_all')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBountyDto) {
    return this.bounties.create(user.id, dto);
  }

  @Post(':id/claim')
  claim(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bounties.claim(id, user.id);
  }

  @Post(':id/close')
  close(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bounties.close(id, user.id);
  }
}
