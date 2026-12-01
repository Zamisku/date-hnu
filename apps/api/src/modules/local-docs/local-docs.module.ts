import { Module } from '@nestjs/common';
import { LocalDocsController } from './local-docs.controller';
import { LocalDocsService } from './local-docs.service';

@Module({
  controllers: [LocalDocsController],
  providers: [LocalDocsService],
  exports: [LocalDocsService],
})
export class LocalDocsModule {}
