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
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import {
  CreateUserDto,
  ResetPasswordDto,
  SetRolesDto,
  UpdateProfileDto,
  UpdateUserDto,
} from './dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Permissions('user.manage')
  list() {
    return this.users.list();
  }

  /** 项目负责人选人用，不返回角色 */
  @Get('picker')
  picker(@Query('q') q?: string) {
    return this.users.picker(q ?? '');
  }

  @Patch('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(user.id, dto);
  }

  @Post()
  @Permissions('user.manage')
  create(@Body() dto: CreateUserDto) {
    return this.users.create(dto);
  }

  @Patch(':id')
  @Permissions('user.manage')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() operator: AuthUser,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.update(id, operator.id, dto);
  }

  @Delete(':id')
  @Permissions('user.manage')
  disable(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() operator: AuthUser,
  ) {
    return this.users.disable(id, operator.id);
  }

  @Post(':id/reset-password')
  @Permissions('user.manage')
  resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.users.resetPassword(id, dto.password);
  }

  @Patch(':id/roles')
  @Permissions('role.manage')
  setRoles(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() operator: AuthUser,
    @Body() dto: SetRolesDto,
  ) {
    return this.users.setRoles(id, operator.id, dto.roleCodes);
  }
}
