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
import { CreatePersonalTaskDto, UpdatePersonalTaskDto } from './dto';
import { PersonalTasksService } from './personal-tasks.service';

@ApiTags('personal-tasks')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('personal-tasks')
export class PersonalTasksController {
  constructor(private readonly tasks: PersonalTasksService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.tasks.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePersonalTaskDto) {
    return this.tasks.create(user.id, dto);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdatePersonalTaskDto,
  ) {
    return this.tasks.update(id, user.id, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.tasks.remove(id, user.id);
  }
}
