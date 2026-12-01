import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  AttachmentsService,
  MAX_ATTACHMENT_SIZE,
  type UploadedAttachmentFile,
} from './attachments.service';
import { ListAttachmentsQueryDto, UploadAttachmentDto } from './dto';

@ApiTags('attachments')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_ATTACHMENT_SIZE },
      defParamCharset: 'utf8',
    }),
  )
  upload(
    @CurrentUser() user: AuthUser,
    @Body() dto: UploadAttachmentDto,
    @UploadedFile() file?: UploadedAttachmentFile,
  ) {
    return this.attachments.upload(user.id, dto.entityType, dto.entityId, file);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListAttachmentsQueryDto) {
    return this.attachments.list(user.id, query.entityType, query.entityId);
  }

  @Get(':id/download')
  @Header('X-Content-Type-Options', 'nosniff')
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<StreamableFile> {
    const payload = await this.attachments.prepareDownload(id, user.id);
    return new StreamableFile(payload.stream, {
      type: payload.mimeType,
      disposition: payload.contentDisposition,
      length: payload.size,
    });
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attachments.remove(id, user.id);
  }
}
