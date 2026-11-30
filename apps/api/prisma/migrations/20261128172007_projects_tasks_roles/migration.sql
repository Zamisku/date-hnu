-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('planning', 'active', 'paused', 'done', 'archived');

-- CreateEnum
CREATE TYPE "ProjectRole" AS ENUM ('owner', 'member', 'viewer');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('todo', 'doing', 'review', 'done', 'closed');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('low', 'mid', 'high', 'urgent');

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "ProjectStatus" NOT NULL DEFAULT 'planning',
    "start_date" DATE,
    "end_date" DATE,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "owner_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_members" (
    "project_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "project_role" "ProjectRole" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_members_pkey" PRIMARY KEY ("project_id","user_id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "assignee_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "TaskStatus" NOT NULL DEFAULT 'todo',
    "priority" "TaskPriority" NOT NULL DEFAULT 'mid',
    "due_date" DATE,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_owner_id_idx" ON "projects"("owner_id");

-- CreateIndex
CREATE INDEX "project_members_user_id_idx" ON "project_members"("user_id");

-- CreateIndex
CREATE INDEX "tasks_project_id_idx" ON "tasks"("project_id");

-- CreateIndex
CREATE INDEX "tasks_assignee_id_idx" ON "tasks"("assignee_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 角色体系替换为五级：admin / teacher / lab_admin / lab_member / user
INSERT INTO "permissions" ("id", "code", "name") VALUES
  (gen_random_uuid(), 'project.view_all', '查看全部项目')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "roles" ("id", "code", "name") VALUES
  (gen_random_uuid(), 'teacher', '教师'),
  (gen_random_uuid(), 'lab_admin', '实验室管理员'),
  (gen_random_uuid(), 'lab_member', '实验室成员'),
  (gen_random_uuid(), 'user', '普通用户')
ON CONFLICT ("code") DO NOTHING;

-- 旧角色 pm / member 的用户改挂到普通用户，再删除旧角色
INSERT INTO "user_roles" ("user_id", "role_id")
SELECT ur."user_id", (SELECT "id" FROM "roles" WHERE "code" = 'user')
FROM "user_roles" ur
JOIN "roles" r ON r."id" = ur."role_id"
WHERE r."code" IN ('pm', 'member')
ON CONFLICT DO NOTHING;

DELETE FROM "user_roles" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "code" IN ('pm', 'member'));
DELETE FROM "roles" WHERE "code" IN ('pm', 'member');

-- 按权限表重写角色与权限的对应关系
DELETE FROM "role_permissions";
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('admin', 'user.manage'),
  ('admin', 'role.manage'),
  ('admin', 'project.create'),
  ('admin', 'project.view_all'),
  ('teacher', 'project.create'),
  ('teacher', 'project.view_all'),
  ('lab_admin', 'user.manage'),
  ('lab_admin', 'role.manage'),
  ('lab_admin', 'project.create'),
  ('lab_admin', 'project.view_all'),
  ('lab_member', 'project.create')
) AS m("role_code", "perm_code")
JOIN "roles" r ON r."code" = m."role_code"
JOIN "permissions" p ON p."code" = m."perm_code";
