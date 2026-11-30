-- 实验室成员及以上可以发起办事；普通用户不行。审批仍只给教师、实验室管理员和超级管理员。
INSERT INTO "permissions" ("id", "code", "name") VALUES
  (gen_random_uuid(), 'approval.submit', '发起办事申请')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."code" = 'approval.submit'
WHERE r."code" IN ('admin', 'teacher', 'lab_admin', 'lab_member')
ON CONFLICT DO NOTHING;
