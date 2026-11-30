import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

const PERMISSIONS = [
  { code: 'user.manage', name: '用户管理' },
  { code: 'role.manage', name: '角色分配' },
  { code: 'project.create', name: '创建项目' },
  { code: 'project.view_all', name: '查看全部项目' },
  { code: 'audit.view', name: '查看操作日志' },
  { code: 'announcement.publish', name: '发布公告' },
  { code: 'approval.review', name: '审批办事申请' },
  { code: 'approval.submit', name: '发起办事申请' },
  { code: 'report.submit', name: '提交汇报' },
];

// 五级系统角色。旧的 pm / member 已在迁移中删除。
const ROLES: { code: string; name: string; permissions: string[] }[] = [
  { code: 'admin', name: '超级管理员', permissions: ['user.manage', 'role.manage', 'project.create', 'project.view_all', 'audit.view', 'announcement.publish', 'approval.review', 'approval.submit', 'report.submit'] },
  { code: 'teacher', name: '教师', permissions: ['project.create', 'project.view_all', 'announcement.publish', 'approval.review', 'approval.submit', 'report.submit'] },
  { code: 'lab_admin', name: '实验室管理员', permissions: ['user.manage', 'role.manage', 'project.create', 'project.view_all', 'announcement.publish', 'approval.review', 'approval.submit', 'report.submit'] },
  { code: 'lab_member', name: '实验室成员', permissions: ['project.create', 'approval.submit', 'report.submit'] },
  { code: 'user', name: '普通用户', permissions: ['project.create'] },
];

const OBSOLETE_ROLE_CODES = ['pm', 'member'];

async function main() {
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { name: p.name },
      create: p,
    });
  }

  // 残留的旧角色用户改挂普通用户后删除旧角色
  const fallback = await prisma.role.findUnique({ where: { code: 'user' } });
  const obsolete = await prisma.role.findMany({ where: { code: { in: OBSOLETE_ROLE_CODES } } });
  if (fallback && obsolete.length > 0) {
    const oldIds = obsolete.map((r) => r.id);
    const holders = await prisma.userRole.findMany({ where: { roleId: { in: oldIds } } });
    for (const h of holders) {
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: h.userId, roleId: fallback.id } },
        update: {},
        create: { userId: h.userId, roleId: fallback.id },
      });
    }
    await prisma.role.deleteMany({ where: { id: { in: oldIds } } });
  }

  for (const r of ROLES) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name },
      create: { code: r.code, name: r.name },
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    if (r.permissions.length > 0) {
      const perms = await prisma.permission.findMany({
        where: { code: { in: r.permissions } },
      });
      await prisma.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
      });
    }
  }

  const department = await prisma.department.upsert({
    where: { name: '默认部门' },
    update: {},
    create: { name: '默认部门' },
  });

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: 'admin' } });
  const passwordHash = await argon2.hash('Admin@123456');
  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      email: 'admin@example.com',
      passwordHash,
      departmentId: department.id,
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
    update: {},
    create: { userId: admin.id, roleId: adminRole.id },
  });

  console.log('种子数据完成：管理员账号 admin / Admin@123456');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
