-- CreateEnum
CREATE TYPE "ConversationType" AS ENUM ('direct', 'group');

-- CreateEnum
CREATE TYPE "ConversationMemberRole" AS ENUM ('owner', 'member');

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "name" TEXT,
ADD COLUMN     "owner_id" TEXT,
ADD COLUMN     "type" "ConversationType" NOT NULL DEFAULT 'direct',
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "user_low_id" DROP NOT NULL,
ALTER COLUMN "user_high_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "conversation_members" (
    "conversation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "ConversationMemberRole" NOT NULL DEFAULT 'member',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_read_at" TIMESTAMP(3),

    CONSTRAINT "conversation_members_pkey" PRIMARY KEY ("conversation_id","user_id")
);

-- CreateIndex
CREATE INDEX "conversation_members_user_id_idx" ON "conversation_members"("user_id");

-- CreateIndex
CREATE INDEX "conversations_owner_id_idx" ON "conversations"("owner_id");

-- CreateIndex
CREATE INDEX "conversations_type_idx" ON "conversations"("type");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill updated_at and conversation_members for existing direct conversations
UPDATE "conversations" SET "updated_at" = COALESCE("last_message_at", "created_at");

INSERT INTO "conversation_members" ("conversation_id", "user_id", "role", "joined_at", "last_read_at")
SELECT c."id", c."user_low_id", 'member'::"ConversationMemberRole", c."created_at",
       (SELECT MAX(m."created_at") FROM "messages" m WHERE m."conversation_id" = c."id" AND m."sender_id" <> c."user_low_id" AND m."read_at" IS NOT NULL)
FROM "conversations" c
WHERE c."user_low_id" IS NOT NULL
ON CONFLICT ("conversation_id", "user_id") DO NOTHING;

INSERT INTO "conversation_members" ("conversation_id", "user_id", "role", "joined_at", "last_read_at")
SELECT c."id", c."user_high_id", 'member'::"ConversationMemberRole", c."created_at",
       (SELECT MAX(m."created_at") FROM "messages" m WHERE m."conversation_id" = c."id" AND m."sender_id" <> c."user_high_id" AND m."read_at" IS NOT NULL)
FROM "conversations" c
WHERE c."user_high_id" IS NOT NULL
ON CONFLICT ("conversation_id", "user_id") DO NOTHING;
