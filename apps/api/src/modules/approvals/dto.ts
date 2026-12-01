import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApprovalStepMode, ApprovalType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDate,
  IsEnum,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const ADD_SIGN_POSITIONS = ['before', 'after', 'parallel'] as const;
export type AddSignPosition = (typeof ADD_SIGN_POSITIONS)[number];

export class CreateApprovalStepDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    enum: ApprovalStepMode,
    default: ApprovalStepMode.single,
  })
  @IsOptional()
  @IsEnum(ApprovalStepMode)
  mode?: ApprovalStepMode;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  approverIds!: string[];
}

export class CreateApprovalDto {
  @ApiProperty({ enum: ApprovalType })
  @IsEnum(ApprovalType)
  type!: ApprovalType;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startDate?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endDate?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  approverId?: string;

  @ApiPropertyOptional({ type: [CreateApprovalStepDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CreateApprovalStepDto)
  steps?: CreateApprovalStepDto[];
}

export class ApproveDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RejectDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  comment!: string;
}

export class AddSignDto {
  @ApiProperty({ enum: ADD_SIGN_POSITIONS })
  @IsIn(ADD_SIGN_POSITIONS)
  position!: AddSignPosition;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  approverIds!: string[];

  @ApiPropertyOptional({ enum: ApprovalStepMode })
  @IsOptional()
  @IsEnum(ApprovalStepMode)
  mode?: ApprovalStepMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class DelegateDto {
  @ApiProperty()
  @IsUUID()
  targetUserId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
