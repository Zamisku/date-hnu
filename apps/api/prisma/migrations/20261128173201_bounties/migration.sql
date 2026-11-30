-- CreateEnum
CREATE TYPE "BountyStatus" AS ENUM ('open', 'claimed', 'closed');

-- CreateTable
CREATE TABLE "bounties" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "reward" TEXT NOT NULL DEFAULT '',
    "deadline" DATE,
    "status" "BountyStatus" NOT NULL DEFAULT 'open',
    "poster_id" TEXT NOT NULL,
    "project_id" TEXT,
    "claimed_by_id" TEXT,
    "claimed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bounties_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bounties_project_id_key" ON "bounties"("project_id");

-- CreateIndex
CREATE INDEX "bounties_poster_id_idx" ON "bounties"("poster_id");

-- CreateIndex
CREATE INDEX "bounties_status_idx" ON "bounties"("status");

-- AddForeignKey
ALTER TABLE "bounties" ADD CONSTRAINT "bounties_poster_id_fkey" FOREIGN KEY ("poster_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bounties" ADD CONSTRAINT "bounties_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bounties" ADD CONSTRAINT "bounties_claimed_by_id_fkey" FOREIGN KEY ("claimed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
