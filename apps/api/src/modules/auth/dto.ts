import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Matches, MinLength } from 'class-validator';
import {
  PASSWORD_MSG,
  PASSWORD_RULE,
  USERNAME_MSG,
  USERNAME_RULE,
} from '../users/dto';

export class LoginDto {
  @ApiProperty({
    example: '20210001',
    description:
      '学号。无学号的账号（如种子管理员）可用用户名（例如 admin）登录。',
  })
  @IsString()
  @MinLength(1, { message: '请输入学号' })
  studentNo!: string;

  @ApiProperty({ example: 'Admin@123456' })
  @IsString()
  @MinLength(1)
  password!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  oldPassword!: string;

  @ApiProperty()
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG })
  newPassword!: string;
}

export class RegisterDto {
  @ApiProperty({ example: 'zhangsan' })
  @IsString()
  @Matches(USERNAME_RULE, { message: USERNAME_MSG })
  username!: string;

  @ApiProperty({ example: 'zhangsan@example.com' })
  @IsEmail({}, { message: '请输入有效的邮箱' })
  email!: string;

  @ApiProperty({ example: '20210001' })
  @IsString()
  @Matches(/^[A-Za-z0-9]{4,32}$/, { message: '学号需为 4-32 位字母或数字' })
  studentNo!: string;

  @ApiProperty({ example: 'Passw0rd' })
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG })
  password!: string;
}

export class RefreshDto {
  @ApiProperty()
  @IsString()
  refreshToken!: string;
}

export class ChangeUsernameDto {
  @ApiProperty({ example: '林毅晨' })
  @IsString()
  @Matches(USERNAME_RULE, { message: USERNAME_MSG })
  username!: string;
}

