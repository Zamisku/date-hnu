import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCommentDto {
  @ApiProperty({ description: '纯文本，可用 @用户名 提及项目成员' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;
}
