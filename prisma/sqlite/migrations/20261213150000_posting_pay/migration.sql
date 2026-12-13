-- AlterTable
ALTER TABLE "Posting" ADD COLUMN "salaryMax" INTEGER;
ALTER TABLE "Posting" ADD COLUMN "salaryMin" INTEGER;
ALTER TABLE "Posting" ADD COLUMN "salaryCurrency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Posting" ADD COLUMN "salaryPeriod" TEXT NOT NULL DEFAULT '';
