import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserStatus } from '@prisma/client';
import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateIf,
  MaxLength,
  MinLength,
} from 'class-validator';

/** 3–32 Unicode characters: Latin letters, digits, underscore, or CJK (Han). */
export const USERNAME_RULE = /^[\p{Script=Han}A-Za-z0-9_]{3,32}$/u;
export const USERNAME_MSG =
  '用户名需为 3-32 个字符，可为字母、数字、下划线或中文';
export const USERNAME_MENTION = /@([\p{Script=Han}A-Za-z0-9_]{3,32})/gu;
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
export const PASSWORD_MSG = '密码至少 8 位，且同时包含字母和数字';

export class CreateUserDto {
  @ApiProperty({ example: 'zhangsan' })
  @IsString()
  @Matches(USERNAME_RULE, { message: USERNAME_MSG })
  username!: string;

  @ApiProperty({ example: 'zhangsan@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'Passw0rd' })
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG })
  password!: string;

  @ApiPropertyOptional({ description: '角色 code 列表', example: ['member'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  roleCodes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  office?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  advisor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  researchInterest?: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  /** null 表示移出部门 */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  departmentId?: string | null;
}

export class ResetPasswordDto {
  @ApiProperty()
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG })
  password!: string;
}

export class SetRolesDto {
  @ApiProperty({ description: '角色 code 列表，整体替换', example: ['pm'] })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  @MinLength(1, { each: true })
  roleCodes!: string[];
}
