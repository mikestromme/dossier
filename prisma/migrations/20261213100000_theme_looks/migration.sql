-- CreateEnum
CREATE TYPE "PhotoSize" AS ENUM ('REGULAR', 'LARGE');

-- CreateEnum
CREATE TYPE "PageStyle" AS ENUM ('WHITE', 'TINT', 'FADE_DOWN', 'FADE_ACROSS');

-- CreateEnum
CREATE TYPE "NameStyle" AS ENUM ('REGULAR', 'LARGE', 'LARGE_CAPS');

-- CreateEnum
CREATE TYPE "LanguageStyle" AS ENUM ('WORDS', 'DOTS', 'LINE', 'TABLE');

-- AlterEnum
ALTER TYPE "ThemeLayout" ADD VALUE 'COLUMNS';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "HeadingStyle" ADD VALUE 'WIDE';
ALTER TYPE "HeadingStyle" ADD VALUE 'BOLD_RULE';

-- AlterEnum
ALTER TYPE "SidebarStyle" ADD VALUE 'DARK';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PhotoShape" ADD VALUE 'ROUNDED_PORTRAIT';
ALTER TYPE "PhotoShape" ADD VALUE 'ARCH';
ALTER TYPE "PhotoShape" ADD VALUE 'DISC';

-- AlterTable
ALTER TABLE "Theme" ADD COLUMN     "edgeBar" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "glow" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "highlight" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "keepsLayout" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "languageStyle" "LanguageStyle" NOT NULL DEFAULT 'WORDS',
ADD COLUMN     "nameStyle" "NameStyle" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "pageStyle" "PageStyle" NOT NULL DEFAULT 'WHITE',
ADD COLUMN     "photoSize" "PhotoSize" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "quoteMark" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "scriptHeadline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "verticalWord" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "word" TEXT NOT NULL DEFAULT '';
