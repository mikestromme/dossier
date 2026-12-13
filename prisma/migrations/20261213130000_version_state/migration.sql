-- AlterEnum
ALTER TYPE "VersionCause" ADD VALUE 'BY_HAND';

-- AlterTable
ALTER TABLE "DocumentVersion" ADD COLUMN     "state" JSONB;
