import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import { ApprovalsService } from './approvals.service';
import {
  AddSignDto,
  ApproveDto,
  CreateApprovalDto,
  DelegateDto,
  RejectDto,
} from './dto';

@ApiTags('approvals')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Permissions('approval.submit')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get('approvers')
  approvers(@CurrentUser() user: AuthUser) {
    return this.approvals.approvers(user.id);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('scope') scope = 'mine') {
    return this.approvals.list(user.id, scope);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.approvals.get(id, user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateApprovalDto) {
    return this.approvals.create(user.id, dto);
  }

  @Post(':id/approve')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto?: ApproveDto,
  ) {
    return this.approvals.approve(id, user.id, dto?.comment);
  }

  @Post(':id/reject')
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: RejectDto,
  ) {
    return this.approvals.reject(id, user.id, dto.comment);
  }

  @Post(':id/add-sign')
  addSign(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: AddSignDto,
  ) {
    return this.approvals.addSign(id, user.id, dto);
  }

  @Post(':id/delegate')
  delegate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: DelegateDto,
  ) {
    return this.approvals.delegate(id, user.id, dto);
  }

  @Post(':id/cancel')
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.approvals.cancel(id, user.id);
  }
}
