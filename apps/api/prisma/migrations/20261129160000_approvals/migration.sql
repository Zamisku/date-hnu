-- CreateEnum
CREATE TYPE "ApprovalType" AS ENUM ('leave', 'trip', 'expense', 'purchase', 'seal', 'borrow');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateTable
CREATE TABLE "approvals" (
    "id" TEXT NOT NULL,
    "type" "ApprovalType" NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "start_date" DATE,
    "end_date" DATE,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'pending',
    "applicant_id" TEXT NOT NULL,
    "approver_id" TEXT NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approvals_applicant_id_idx" ON "approvals"("applicant_id");

-- CreateIndex
CREATE INDEX "approvals_approver_id_status_idx" ON "approvals"("approver_id", "status");

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_applicant_id_fkey" FOREIGN KEY ("applicant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_approver_id_fkey" FOREIGN KEY ("approver_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 教师、实验室管理员、超级管理员可以审批
INSERT INTO "permissions" ("id", "code", "name") VALUES
  (gen_random_uuid(), 'approval.review', '审批办事申请')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."code" = 'approval.review'
WHERE r."code" IN ('admin', 'teacher', 'lab_admin')
ON CONFLICT DO NOTHING;
