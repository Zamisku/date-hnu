import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsOptional } from 'class-validator';

export class UpdateEmailPreferencesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  taskAssigned?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  approvalPending?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  approvalResult?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  overdueReminder?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  reportReceived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  announcement?: boolean;
}

export class SendTestEmailDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  to?: string;
}
