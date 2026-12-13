-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Theme" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "headFont" TEXT NOT NULL,
    "bodyFont" TEXT NOT NULL,
    "accent" TEXT NOT NULL,
    "layout" TEXT NOT NULL DEFAULT 'SINGLE',
    "align" TEXT NOT NULL DEFAULT 'LEFT',
    "headingStyle" TEXT NOT NULL DEFAULT 'PLAIN',
    "density" TEXT NOT NULL DEFAULT 'REGULAR',
    "headerStyle" TEXT NOT NULL DEFAULT 'PLAIN',
    "sidebarStyle" TEXT NOT NULL DEFAULT 'PLAIN',
    "dateStyle" TEXT NOT NULL DEFAULT 'INLINE',
    "photoShape" TEXT NOT NULL DEFAULT 'CIRCLE',
    "photoPosition" TEXT NOT NULL DEFAULT 'HEADER_END',
    "photoSize" TEXT NOT NULL DEFAULT 'REGULAR',
    "highlight" TEXT NOT NULL DEFAULT '',
    "pageStyle" TEXT NOT NULL DEFAULT 'WHITE',
    "nameStyle" TEXT NOT NULL DEFAULT 'REGULAR',
    "languageStyle" TEXT NOT NULL DEFAULT 'WORDS',
    "edgeBar" BOOLEAN NOT NULL DEFAULT false,
    "verticalWord" BOOLEAN NOT NULL DEFAULT false,
    "word" TEXT NOT NULL DEFAULT '',
    "glow" BOOLEAN NOT NULL DEFAULT false,
    "quoteMark" BOOLEAN NOT NULL DEFAULT false,
    "scriptHeadline" BOOLEAN NOT NULL DEFAULT false,
    "keepsLayout" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Theme" ("accent", "align", "bodyFont", "builtIn", "createdAt", "dateStyle", "density", "headFont", "headerStyle", "headingStyle", "id", "layout", "name", "photoPosition", "photoShape", "sidebarStyle", "updatedAt") SELECT "accent", "align", "bodyFont", "builtIn", "createdAt", "dateStyle", "density", "headFont", "headerStyle", "headingStyle", "id", "layout", "name", "photoPosition", "photoShape", "sidebarStyle", "updatedAt" FROM "Theme";
DROP TABLE "Theme";
ALTER TABLE "new_Theme" RENAME TO "Theme";

-- The rebuild dropped the trigger, which Prisma doesn't manage: a built-in theme still can't be deleted.
CREATE TRIGGER "Theme_prevent_builtin_delete"
BEFORE DELETE ON "Theme"
WHEN OLD."builtIn"
BEGIN
  SELECT RAISE(ABORT, 'A built-in theme can''t be deleted.');
END;
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
