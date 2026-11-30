-- 普通用户也可创建项目
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."code" = 'project.create'
WHERE r."code" = 'user'
ON CONFLICT DO NOTHING;
