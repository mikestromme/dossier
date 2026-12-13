-- AlterTable
ALTER TABLE "Posting" ADD COLUMN     "salaryCurrency" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "salaryMax" INTEGER,
ADD COLUMN     "salaryMin" INTEGER,
ADD COLUMN     "salaryPeriod" TEXT NOT NULL DEFAULT '';
