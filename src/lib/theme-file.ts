import { z } from "zod";

import {
  DateStyle,
  Density,
  HeaderStyle,
  HeadingStyle,
  LanguageStyle,
  NameStyle,
  PageStyle,
  PhotoPosition,
  PhotoShape,
  PhotoSize,
  SidebarStyle,
  ThemeAlign,
  ThemeFont,
  ThemeLayout,
} from "@/generated/prisma/enums";

import { THEME_STYLE_DEFAULTS, WORD_MAX_LENGTH, type ThemeData } from "./themes";

// A theme as a file to share or keep (E5-7, RES-8), and the rules every saved
// theme's look follows, from the builder or a file.

const THEME_FILE_FORMAT = "dossier-theme";
/**
 * Bump when the file's shape changes; imports refuse versions they don't
 * know. Version 2 added the header, sidebar and date styles, 3 the photo's
 * shape and position (#224), 4 the looks of E35 (the highlight, the page,
 * the name, the photo's size, language levels and the ornaments); older
 * files read with the defaults.
 */
const THEME_FILE_VERSION = 4;

const font = z.enum(ThemeFont, { error: (issue) => `That theme uses a font Dossier doesn't have (${String(issue.input)}).` });

/**
 * The looks added in 1.16 (E35-2), each with what every theme had before as
 * its default, so an older theme file, export or sent application's copy
 * reads without them.
 */
export const themeLooksSchema = {
  photoSize: z.enum(PhotoSize).default(THEME_STYLE_DEFAULTS.photoSize),
  highlight: z
    .string()
    .regex(/^(#[0-9a-f]{6})?$/i, "The highlight has to be a color like #f6b27a.")
    .transform((highlight) => highlight.toLowerCase())
    .default(THEME_STYLE_DEFAULTS.highlight),
  pageStyle: z.enum(PageStyle).default(THEME_STYLE_DEFAULTS.pageStyle),
  nameStyle: z.enum(NameStyle).default(THEME_STYLE_DEFAULTS.nameStyle),
  languageStyle: z.enum(LanguageStyle).default(THEME_STYLE_DEFAULTS.languageStyle),
  edgeBar: z.boolean().default(THEME_STYLE_DEFAULTS.edgeBar),
  verticalWord: z.boolean().default(THEME_STYLE_DEFAULTS.verticalWord),
  word: z
    .string()
    // One line: it's set on its side.
    .transform((word) => word.replace(/\s+/g, " ").trim())
    .pipe(z.string().max(WORD_MAX_LENGTH, `Keep the word under ${WORD_MAX_LENGTH + 1} characters.`))
    .default(THEME_STYLE_DEFAULTS.word),
  glow: z.boolean().default(THEME_STYLE_DEFAULTS.glow),
  quoteMark: z.boolean().default(THEME_STYLE_DEFAULTS.quoteMark),
  scriptHeadline: z.boolean().default(THEME_STYLE_DEFAULTS.scriptHeadline),
  keepsLayout: z.boolean().default(THEME_STYLE_DEFAULTS.keepsLayout),
};

/** A theme's name and look, checked the same way wherever it comes from. */
export const themeFieldsSchema = z.object({
  name: z
    .string()
    .trim()
    .max(60, "Keep the name under 60 characters.")
    .transform((name) => name || "My theme"),
  headFont: font,
  bodyFont: font,
  accent: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, "The accent has to be a color like #1f6f5c.")
    .transform((accent) => accent.toLowerCase()),
  layout: z.enum(ThemeLayout),
  align: z.enum(ThemeAlign),
  headingStyle: z.enum(HeadingStyle),
  density: z.enum(Density),
  headerStyle: z.enum(HeaderStyle),
  sidebarStyle: z.enum(SidebarStyle),
  dateStyle: z.enum(DateStyle),
  photoShape: z.enum(PhotoShape),
  photoPosition: z.enum(PhotoPosition),
  ...themeLooksSchema,
});
export type ThemeFields = z.output<typeof themeFieldsSchema>;

const themeFileSchema = z.object({
  format: z.literal(THEME_FILE_FORMAT),
  version: z.number(),
  // Version 1 files have no header, sidebar or date style, and versions 1 and 2 no photo; before 4, none of E35's looks (themeLooksSchema).
  theme: themeFieldsSchema.extend({
    headerStyle: z.enum(HeaderStyle).default(THEME_STYLE_DEFAULTS.headerStyle),
    sidebarStyle: z.enum(SidebarStyle).default(THEME_STYLE_DEFAULTS.sidebarStyle),
    dateStyle: z.enum(DateStyle).default(THEME_STYLE_DEFAULTS.dateStyle),
    photoShape: z.enum(PhotoShape).default(THEME_STYLE_DEFAULTS.photoShape),
    photoPosition: z.enum(PhotoPosition).default(THEME_STYLE_DEFAULTS.photoPosition),
  }),
});

/** What an exported theme file holds. */
export function themeFile(theme: ThemeData) {
  // Everything but which theme it is here: a file is a look, to become a new theme.
  const look: Partial<ThemeData> = { ...theme };
  delete look.id;
  delete look.builtIn;
  return { format: THEME_FILE_FORMAT, version: THEME_FILE_VERSION, theme: look as Omit<ThemeData, "id" | "builtIn"> };
}

/** "Quiet green.dossier-theme.json": the name, without characters files can't have. */
export function themeFileName(theme: Pick<ThemeData, "name">): string {
  const name = theme.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || "Theme";
  return `${name}.dossier-theme.json`;
}

/** A theme file's contents, checked, or why it can't be used, in plain words. */
export function parseThemeFile(json: unknown): { ok: true; theme: ThemeFields } | { ok: false; error: string } {
  const header = json as { format?: unknown; version?: unknown } | null;
  if (typeof json !== "object" || json === null || header?.format !== THEME_FILE_FORMAT) {
    return { ok: false, error: "That file isn't a Dossier theme." };
  }
  if (typeof header.version !== "number" || header.version > THEME_FILE_VERSION) {
    return { ok: false, error: "That theme comes from a newer version of Dossier. Update this server first." };
  }
  const parsed = themeFileSchema.safeParse(json);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    // The font message is written for people; others only say where the file is broken.
    return { ok: false, error: issue.message.startsWith("That") ? issue.message : `That theme file is damaged (${issue.path.join(".")}).` };
  }
  return { ok: true, theme: parsed.data.theme };
}
