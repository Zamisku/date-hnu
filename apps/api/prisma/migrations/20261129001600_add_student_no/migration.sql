-- AlterTable
ALTER TABLE "users" ADD COLUMN "student_no" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_student_no_key" ON "users"("student_no");
