import { SetMetadata } from '@nestjs/common';
import { ProjectRole } from '@prisma/client';

export const PROJECT_ROLES_KEY = 'projectRoles';

export interface ProjectRoleMeta {
  /** 允许的项目级角色 */
  roles: ProjectRole[];
  /** 持有 project.view_all 的系统角色是否放行（只用于读接口） */
  viewAllBypass: boolean;
}

/** 标记接口所需的项目级角色，从路由参数 :projectId 判断 */
export const ProjectRoles = (roles: ProjectRole[], viewAllBypass = false) =>
  SetMetadata(PROJECT_ROLES_KEY, {
    roles,
    viewAllBypass,
  } satisfies ProjectRoleMeta);
