import {
  DateStyle,
  Density,
  HeaderStyle,
  HeadingStyle,
  LanguageStyle,
  NameStyle,
  PageStyle,
  PaperSize,
  PhotoPosition,
  PhotoShape,
  PhotoSize,
  SidebarStyle,
  ThemeAlign,
  ThemeFont,
  ThemeLayout,
} from "@/generated/prisma/enums";

// Resume themes (RES-2…RES-4) and the page geometry every document shares.
// The numbers come from the prototype (`H`, `D` and `FONTS` in
// design/Dossier.dc.html) and are in page units: a page is 640 units wide, and
// the `--u` custom property says how big a unit is where the page is shown.

/** A theme as documents and the theme panels use it; a Theme row fits. */
export type ThemeData = {
  id: string;
  name: string;
  builtIn: boolean;
  headFont: ThemeFont;
  bodyFont: ThemeFont;
  /** "#rrggbb" */
  accent: string;
  layout: ThemeLayout;
  align: ThemeAlign;
  headingStyle: HeadingStyle;
  density: Density;
  headerStyle: HeaderStyle;
  sidebarStyle: SidebarStyle;
  dateStyle: DateStyle;
  /** The profile photo's shape and place (#224). */
  photoShape: PhotoShape;
  photoPosition: PhotoPosition;
  photoSize: PhotoSize;
  /** "#rrggbb", or "" for none: the second colour, for shapes only, never for text (E35). */
  highlight: string;
  pageStyle: PageStyle;
  nameStyle: NameStyle;
  languageStyle: LanguageStyle;
  /** Ornaments (E35): shapes behind the text, and the two words a theme can add. */
  edgeBar: boolean;
  verticalWord: boolean;
  /** The vertical word as typed; "" for the document's own label, in its language. */
  word: string;
  glow: boolean;
  quoteMark: boolean;
  /** The headline in handwriting above the name. */
  scriptHeadline: boolean;
  /** The look depends on the layout, so a tailored resume keeps it (E35-10). */
  keepsLayout: boolean;
};

/** The longest word a theme's vertical ornament takes. */
export const WORD_MAX_LENGTH = 24;

/** What a theme that doesn't say otherwise has: the look of the first six built-ins, and none of E35's. */
export const THEME_STYLE_DEFAULTS = {
  headerStyle: HeaderStyle.PLAIN,
  sidebarStyle: SidebarStyle.PLAIN,
  dateStyle: DateStyle.INLINE,
  photoShape: PhotoShape.CIRCLE,
  photoPosition: PhotoPosition.HEADER_END,
  photoSize: PhotoSize.REGULAR,
  highlight: "",
  pageStyle: PageStyle.WHITE,
  nameStyle: NameStyle.REGULAR,
  languageStyle: LanguageStyle.WORDS,
  edgeBar: false,
  verticalWord: false,
  word: "",
  glow: false,
  quoteMark: false,
  scriptHeadline: false,
  keepsLayout: false,
} satisfies Partial<ThemeData>;
type StyleField = keyof typeof THEME_STYLE_DEFAULTS;

/** The built-in themes, in the order the theme picker shows them (RES-2). */
export const BUILT_IN_THEMES: ThemeData[] = (
  [
    { id: "editorial", name: "Editorial", headFont: "NEWSREADER", bodyFont: "GEIST", accent: "#7a3b2e", layout: "SINGLE", align: "LEFT", headingStyle: "PLAIN", density: "REGULAR" },
    { id: "classic", name: "Classic", headFont: "GARAMOND", bodyFont: "GARAMOND", accent: "#1d1c1a", layout: "SINGLE", align: "CENTER", headingStyle: "RULE", density: "REGULAR", photoPosition: "ABOVE_NAME" },
    { id: "modern", name: "Modern", headFont: "GEIST", bodyFont: "GEIST", accent: "#2f5d8a", layout: "SPLIT", align: "LEFT", headingStyle: "CAPS", density: "REGULAR", photoShape: "ROUNDED", photoPosition: "SIDEBAR" },
    { id: "minimal", name: "Minimal", headFont: "PLEX_SANS", bodyFont: "PLEX_SANS", accent: "#6f6a62", layout: "SINGLE", align: "LEFT", headingStyle: "CAPS", density: "AIRY", photoShape: "SQUARE" },
    { id: "technical", name: "Technical", headFont: "PLEX_MONO", bodyFont: "PLEX_SANS", accent: "#2d6a4f", layout: "SPLIT", align: "LEFT", headingStyle: "RULE", density: "COMPACT", photoShape: "SQUARE", photoPosition: "SIDEBAR" },
    { id: "ledger", name: "Ledger", headFont: "NEWSREADER", bodyFont: "PLEX_SANS", accent: "#1d1c1a", layout: "SPLIT", align: "LEFT", headingStyle: "RULE", density: "COMPACT", photoShape: "PORTRAIT" },
    { id: "signal", name: "Signal", headFont: "MANROPE", bodyFont: "MANROPE", accent: "#1f3a5f", layout: "SINGLE", align: "LEFT", headingStyle: "BAR", density: "REGULAR", headerStyle: "BANNER", photoPosition: "HEADER_START" },
    { id: "studio", name: "Studio", headFont: "SPACE_GROTESK", bodyFont: "INTER", accent: "#1f6f6b", layout: "SPLIT_END", align: "LEFT", headingStyle: "CAPS", density: "REGULAR", sidebarStyle: "TINTED", photoPosition: "SIDEBAR" },
    { id: "chronicle", name: "Chronicle", headFont: "FRAUNCES", bodyFont: "SOURCE_SERIF", accent: "#7b2337", layout: "SINGLE", align: "LEFT", headingStyle: "RULE", density: "REGULAR", dateStyle: "TIMELINE", photoShape: "PORTRAIT" },
    { id: "folio", name: "Folio", headFont: "PLAYFAIR", bodyFont: "LORA", accent: "#1d1c1a", layout: "SIDE_HEADINGS", align: "LEFT", headingStyle: "PLAIN", density: "AIRY", photoShape: "ROUNDED", photoPosition: "HEADER_START" },
    { id: "console", name: "Console", headFont: "JETBRAINS_MONO", bodyFont: "WORK_SANS", accent: "#4a5563", layout: "SPLIT", align: "LEFT", headingStyle: "BAND", density: "COMPACT", sidebarStyle: "TINTED", photoShape: "SQUARE", photoPosition: "SIDEBAR" },
    { id: "atlas", name: "Atlas", headFont: "LIBRE_CASLON", bodyFont: "INTER", accent: "#a14a1f", layout: "SINGLE", align: "CENTER", headingStyle: "CAPS", density: "REGULAR", headerStyle: "BANNER", dateStyle: "TIMELINE", photoPosition: "ABOVE_NAME" },
    // The four of 1.16 (E35-9): colour, a large name and a large photo. Each keeps its layout on a tailored resume.
    { id: "poster", name: "Poster", headFont: "INTER", bodyFont: "MANROPE", accent: "#1d1c1a", layout: "SPLIT", align: "LEFT", headingStyle: "RULE", density: "REGULAR", sidebarStyle: "DARK", photoShape: "ROUNDED_PORTRAIT", photoPosition: "HEADER_START", photoSize: "LARGE", highlight: "#f7a96b", pageStyle: "FADE_DOWN", nameStyle: "LARGE", languageStyle: "DOTS", verticalWord: true, quoteMark: true, keepsLayout: true },
    { id: "halo", name: "Halo", headFont: "INTER", bodyFont: "MANROPE", accent: "#1d1c1a", layout: "SPLIT", align: "LEFT", headingStyle: "BOLD_RULE", density: "REGULAR", photoShape: "ARCH", photoPosition: "HEADER_END", photoSize: "LARGE", highlight: "#ffe04a", pageStyle: "TINT", nameStyle: "LARGE_CAPS", languageStyle: "TABLE", glow: true, scriptHeadline: true, keepsLayout: true },
    { id: "spine", name: "Spine", headFont: "JOST", bodyFont: "MANROPE", accent: "#2a43d1", layout: "COLUMNS", align: "LEFT", headingStyle: "WIDE", density: "REGULAR", photoShape: "PORTRAIT", photoPosition: "HEADER_START", photoSize: "LARGE", nameStyle: "LARGE_CAPS", languageStyle: "LINE", edgeBar: true, verticalWord: true, keepsLayout: true },
    { id: "sorbet", name: "Sorbet", headFont: "ARCHIVO_WIDE", bodyFont: "LORA", accent: "#a8326b", layout: "COLUMNS", align: "LEFT", headingStyle: "WIDE", density: "REGULAR", photoShape: "DISC", photoPosition: "HEADER_START", photoSize: "LARGE", highlight: "#f5b3cf", pageStyle: "FADE_ACROSS", nameStyle: "LARGE_CAPS", languageStyle: "DOTS", keepsLayout: true },
  ] satisfies (Omit<ThemeData, "builtIn" | StyleField> & Partial<Pick<ThemeData, StyleField>>)[]
).map((theme) => ({ ...THEME_STYLE_DEFAULTS, ...theme, builtIn: true }));

/** The page is this many units wide, whatever the paper. */
export const PAGE_WIDTH = 640;

/** Paper sizes (SET-6), with their height in page units. */
export const PAPER_SIZES: Record<
  PaperSize,
  { label: string; widthMm: number; heightMm: number; pageHeight: number }
> = {
  [PaperSize.A4]: { label: "A4", widthMm: 210, heightMm: 297, pageHeight: 905 },
  [PaperSize.LETTER]: { label: "US Letter", widthMm: 215.9, heightMm: 279.4, pageHeight: 828 },
};

/**
 * The fonts a theme can use, in the order the theme builder lists them. The
 * families are the bundled fonts' --typeface-* variables (src/fonts).
 */
export const THEME_FONTS: Record<ThemeFont, { label: string; family: string; serif: boolean }> = {
  [ThemeFont.NEWSREADER]: { label: "Newsreader", family: "var(--typeface-newsreader)", serif: true },
  [ThemeFont.GARAMOND]: { label: "Garamond", family: "var(--typeface-eb-garamond)", serif: true },
  [ThemeFont.SOURCE_SERIF]: { label: "Source Serif", family: "var(--typeface-source-serif)", serif: true },
  [ThemeFont.LORA]: { label: "Lora", family: "var(--typeface-lora)", serif: true },
  [ThemeFont.LIBRE_CASLON]: { label: "Caslon", family: "var(--typeface-libre-caslon)", serif: true },
  [ThemeFont.PLAYFAIR]: { label: "Playfair", family: "var(--typeface-playfair)", serif: true },
  [ThemeFont.FRAUNCES]: { label: "Fraunces", family: "var(--typeface-fraunces)", serif: true },
  [ThemeFont.GEIST]: { label: "Geist", family: "var(--typeface-geist)", serif: false },
  [ThemeFont.PLEX_SANS]: { label: "Plex Sans", family: "var(--typeface-plex-sans)", serif: false },
  [ThemeFont.INTER]: { label: "Inter", family: "var(--typeface-inter)", serif: false },
  [ThemeFont.MANROPE]: { label: "Manrope", family: "var(--typeface-manrope)", serif: false },
  [ThemeFont.WORK_SANS]: { label: "Work Sans", family: "var(--typeface-work-sans)", serif: false },
  [ThemeFont.SPACE_GROTESK]: { label: "Space Grotesk", family: "var(--typeface-space-grotesk)", serif: false },
  [ThemeFont.JOST]: { label: "Jost", family: "var(--typeface-jost)", serif: false },
  [ThemeFont.ARCHIVO_WIDE]: { label: "Archivo Wide", family: "var(--typeface-archivo-wide)", serif: false },
  [ThemeFont.PLEX_MONO]: { label: "Plex Mono", family: "var(--typeface-plex-mono)", serif: false },
  [ThemeFont.JETBRAINS_MONO]: { label: "JetBrains Mono", family: "var(--typeface-jetbrains-mono)", serif: false },
};

/**
 * The theme builder's accent colours (RES-3), with names for people who
 * can't see them. Each reads as text on white (4.5:1 or more); any other
 * colour can be picked too.
 */
export const ACCENTS = [
  { value: "#1d1c1a", name: "Ink" },
  { value: "#4a5563", name: "Slate" },
  { value: "#1f3a5f", name: "Navy" },
  { value: "#2f5d8a", name: "Blue" },
  { value: "#1f6f6b", name: "Teal" },
  { value: "#2d6a4f", name: "Green" },
  { value: "#9a6b1f", name: "Ochre" },
  { value: "#a14a1f", name: "Rust" },
  { value: "#7a3b2e", name: "Brick" },
  { value: "#7b2337", name: "Burgundy" },
  { value: "#a3405f", name: "Rose" },
  { value: "#6b4f8a", name: "Plum" },
] as const;

/**
 * The theme builder's highlight colours (E35-8), with names for people who
 * can't see them: light and bright, for a page, a disc or a glow. Any other
 * colour can be picked too; a dark one only tints a page lightly (E35-7).
 */
export const HIGHLIGHTS = [
  { value: "#f7a96b", name: "Apricot" },
  { value: "#ffe04a", name: "Lemon" },
  { value: "#f5b3cf", name: "Pink" },
  { value: "#f2c9a5", name: "Sand" },
  { value: "#b9dccb", name: "Mint" },
  { value: "#b3d0f2", name: "Sky" },
  { value: "#cfc0f0", name: "Lilac" },
  { value: "#e9e4d8", name: "Cream" },
] as const;

/** A highlight's name: a swatch's, or else its hex value. */
export function highlightName(highlight: string): string {
  const value = highlight.toLowerCase();
  return HIGHLIGHTS.find((entry) => entry.value === value)?.name ?? value;
}

/** Whether a theme draws something that only exists in a highlight: a page colour, a glow, or the disc behind a photo. */
export const needsHighlight = (theme: Pick<ThemeData, "pageStyle" | "glow" | "photoShape">): boolean =>
  theme.pageStyle !== PageStyle.WHITE || theme.glow || theme.photoShape === PhotoShape.DISC;

/** Whether a colour reads as small text on a theme's page where it's darkest (4.5:1): white, or its colour. */
export const readableOnPage = (color: string, theme: Pick<ThemeData, "pageStyle" | "highlight">): boolean =>
  contrastRatio(color, darkestPage(theme.pageStyle, /^#[0-9a-f]{6}$/i.test(theme.highlight) ? theme.highlight : null)) >= 4.5;

/** Whether a page takes less of a highlight than its style asks for, because the highlight is dark (E35-7). */
export const pageHeldBack = (theme: Pick<ThemeData, "pageStyle" | "highlight">): boolean =>
  theme.pageStyle !== PageStyle.WHITE &&
  /^#[0-9a-f]{6}$/i.test(theme.highlight) &&
  darkestPage(theme.pageStyle, theme.highlight) !== overWhite(theme.highlight, theme.pageStyle === PageStyle.TINT ? PAGE_TINT.flat : PAGE_TINT.end);

/** The document ink, for text on light accents. */
const INK = "#1d1c1a";
/** A dark panel's own text colour, and its titles' without a highlight that reads there. */
export const PANEL_LIGHT = "#f1ede6";

/** Relative luminance of a "#rrggbb" colour (WCAG 2). */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two "#rrggbb" colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Whether an accent is dark enough for small text on white (4.5:1). */
export const readableOnWhite = (accent: string) => contrastRatio(accent, "#ffffff") >= 4.5;

/** A colour's name: an accent swatch's, Minimal's grey, or else its hex value. */
export function accentName(accent: string): string {
  const value = accent.toLowerCase();
  if (value === "#6f6a62") return "Stone";
  return ACCENTS.find((entry) => entry.value === value)?.name ?? value;
}

/**
 * Section titles: underlined, small caps or plain, small caps after an
 * accent bar or on a pale band of the accent, wide capitals, or bold
 * capitals over a heavier rule (document.module.css draws the markers).
 */
export const HEADING_STYLES: Record<
  HeadingStyle,
  {
    label: string;
    size: number;
    weight: number;
    uppercase: boolean;
    tracking: string;
    rule: boolean;
    padding: number;
    marker?: "bar" | "band" | "bold";
  }
> = {
  [HeadingStyle.RULE]: { label: "Underlined", size: 12, weight: 600, uppercase: false, tracking: "0", rule: true, padding: 3 },
  [HeadingStyle.CAPS]: { label: "Small caps", size: 9.5, weight: 600, uppercase: true, tracking: ".14em", rule: false, padding: 0 },
  [HeadingStyle.PLAIN]: { label: "Plain", size: 15, weight: 500, uppercase: false, tracking: "-.005em", rule: false, padding: 0 },
  [HeadingStyle.BAR]: { label: "Accent bar", size: 9.5, weight: 700, uppercase: true, tracking: ".14em", rule: false, padding: 0, marker: "bar" },
  [HeadingStyle.BAND]: { label: "Tinted band", size: 9.5, weight: 600, uppercase: true, tracking: ".14em", rule: false, padding: 0, marker: "band" },
  [HeadingStyle.WIDE]: { label: "Wide capitals", size: 11.5, weight: 700, uppercase: true, tracking: ".18em", rule: false, padding: 0 },
  [HeadingStyle.BOLD_RULE]: { label: "Bold underlined", size: 11, weight: 700, uppercase: true, tracking: ".03em", rule: true, padding: 3, marker: "bold" },
};

/** Spacing: page padding, gaps between sections and items, body text size and line height. */
export const DENSITIES: Record<
  Density,
  { label: string; paddingY: number; paddingX: number; gap: number; fontSize: number; lineHeight: number; itemGap: number }
> = {
  [Density.COMPACT]: { label: "Compact", paddingY: 38, paddingX: 42, gap: 14, fontSize: 9.5, lineHeight: 1.42, itemGap: 7 },
  [Density.REGULAR]: { label: "Regular", paddingY: 50, paddingX: 54, gap: 20, fontSize: 10.5, lineHeight: 1.5, itemGap: 10 },
  [Density.AIRY]: { label: "Airy", paddingY: 62, paddingX: 64, gap: 26, fontSize: 10.5, lineHeight: 1.65, itemGap: 13 },
};

export type DensityMetrics = (typeof DENSITIES)[Density];

/** How many steps "Fit to one page" can take (public issue 69). */
export const FIT_LEVELS = 4;

/**
 * The density tightened by `level` steps, for a base resume that has to fit
 * one page (public issue 69): first the page padding and the gaps, then the
 * line height, then the type, never under 9.25 units, so it stays readable.
 * Level 0 is the theme as it is.
 */
export function squeeze(density: DensityMetrics, level: number): DensityMetrics {
  if (level <= 0) return density;
  const step = [
    { paddingY: 0.7, gap: 0.6, itemGap: 0.65, lineHeight: 1, fontSize: 1 },
    { paddingY: 0.65, gap: 0.55, itemGap: 0.6, lineHeight: 0.93, fontSize: 1 },
    { paddingY: 0.6, gap: 0.5, itemGap: 0.55, lineHeight: 0.92, fontSize: 0.95 },
    { paddingY: 0.55, gap: 0.45, itemGap: 0.5, lineHeight: 0.9, fontSize: 0.88 },
  ][Math.min(level, FIT_LEVELS) - 1];
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    ...density,
    paddingY: Math.max(28, Math.round(density.paddingY * step.paddingY)),
    gap: Math.max(8, Math.round(density.gap * step.gap)),
    itemGap: Math.max(4, Math.round(density.itemGap * step.itemGap)),
    lineHeight: Math.max(1.35, round(density.lineHeight * step.lineHeight)),
    fontSize: Math.max(9.25, round(density.fontSize * step.fontSize)),
  };
}

export const LAYOUTS: Record<ThemeLayout, { label: string }> = {
  [ThemeLayout.SINGLE]: { label: "Single column" },
  [ThemeLayout.SIDE_HEADINGS]: { label: "Side headings" },
  [ThemeLayout.SPLIT]: { label: "Sidebar left" },
  [ThemeLayout.SPLIT_END]: { label: "Sidebar right" },
  [ThemeLayout.COLUMNS]: { label: "Two columns" },
};

/**
 * Whether a tailored resume keeps its theme's layout (E35-10): what was
 * chosen for the application, or else what the theme asks for. Only a theme
 * whose look depends on its layout asks; the others fold into one column.
 */
export const followsLayout = (choice: boolean | null, theme: Pick<ThemeData, "keepsLayout"> | undefined): boolean => choice ?? theme?.keepsLayout ?? false;

/** Whether a layout has a sidebar; in Two columns it's a column nearly as wide as the main one. */
export const hasSidebar = (layout: ThemeLayout) => layout === ThemeLayout.SPLIT || layout === ThemeLayout.SPLIT_END || layout === ThemeLayout.COLUMNS;

/**
 * The layout with its sidebar folded into the single column: a tailored
 * resume's, unless it follows the theme's layout (APP-4). Other layouts stay.
 */
export const withoutSidebar = (layout: ThemeLayout) => (hasSidebar(layout) ? ThemeLayout.SINGLE : layout);

export const ALIGNMENTS: Record<ThemeAlign, { label: string }> = {
  [ThemeAlign.LEFT]: { label: "Left" },
  [ThemeAlign.CENTER]: { label: "Centered" },
};

export const HEADER_STYLES: Record<HeaderStyle, { label: string }> = {
  [HeaderStyle.PLAIN]: { label: "Plain" },
  [HeaderStyle.BANNER]: { label: "Banner" },
};

export const SIDEBAR_STYLES: Record<SidebarStyle, { label: string }> = {
  [SidebarStyle.PLAIN]: { label: "Plain" },
  [SidebarStyle.TINTED]: { label: "Tinted" },
  [SidebarStyle.DARK]: { label: "Dark panel" },
};

export const DATE_STYLES: Record<DateStyle, { label: string }> = {
  [DateStyle.INLINE]: { label: "Beside the title" },
  [DateStyle.TIMELINE]: { label: "Timeline" },
};

/**
 * Photo shapes (#224), with their size in page units in the header and in the
 * sidebar. The photo is cropped 3:4; the square shapes show its middle.
 */
export const PHOTO_SHAPES: Record<PhotoShape, { label: string; header: { width: number; height: number }; sidebar: { width: number; height: number } }> = {
  [PhotoShape.CIRCLE]: { label: "Circle", header: { width: 80, height: 80 }, sidebar: { width: 104, height: 104 } },
  [PhotoShape.ROUNDED]: { label: "Rounded square", header: { width: 80, height: 80 }, sidebar: { width: 104, height: 104 } },
  [PhotoShape.SQUARE]: { label: "Square", header: { width: 80, height: 80 }, sidebar: { width: 104, height: 104 } },
  [PhotoShape.PORTRAIT]: { label: "Portrait", header: { width: 72, height: 96 }, sidebar: { width: 96, height: 128 } },
  [PhotoShape.ROUNDED_PORTRAIT]: { label: "Rounded portrait", header: { width: 72, height: 96 }, sidebar: { width: 96, height: 128 } },
  [PhotoShape.ARCH]: { label: "Arch", header: { width: 72, height: 96 }, sidebar: { width: 96, height: 128 } },
  [PhotoShape.DISC]: { label: "Circle on a disc", header: { width: 80, height: 80 }, sidebar: { width: 104, height: 104 } },
};

/** Photo sizes (E35): each shape's own size, or about twice that. */
export const PHOTO_SIZES: Record<PhotoSize, { label: string }> = {
  [PhotoSize.REGULAR]: { label: "Regular" },
  [PhotoSize.LARGE]: { label: "Large" },
};

/** The shapes that are taller than wide: they show the whole 3:4 crop. */
const TALL_SHAPES: ReadonlySet<PhotoShape> = new Set([PhotoShape.PORTRAIT, PhotoShape.ROUNDED_PORTRAIT, PhotoShape.ARCH]);

/**
 * The photo's size in page units. A large photo is as wide as the sidebar
 * it sits in, and a fixed size in the header: 168 × 224 for the tall shapes,
 * 150 square for the others.
 */
export function photoSize(shape: PhotoShape, place: "header" | "sidebar", large: boolean, sidebarWidth: number): { width: number; height: number } {
  if (!large) return PHOTO_SHAPES[shape][place];
  const tall = TALL_SHAPES.has(shape);
  const width = place === "sidebar" ? sidebarWidth : tall ? 168 : 150;
  return { width, height: tall ? Math.round((width * 4) / 3) : width };
}

/**
 * A large name's size in page units (E35): as big as its longest word lets
 * it be in `width` units, between 34 and 78. A heavy sans is about 0.62 em a
 * letter in capitals and 0.56 in lower case, a serif a little less.
 */
export function largeNameSize(name: string, width: number, uppercase: boolean): number {
  const longest = Math.max(1, ...name.split(/\s+/).map((word) => [...word].length));
  return Math.round(Math.max(34, Math.min(78, width / (longest * (uppercase ? 0.66 : 0.58)))));
}

export const PAGE_STYLES: Record<PageStyle, { label: string }> = {
  [PageStyle.WHITE]: { label: "White" },
  [PageStyle.TINT]: { label: "Tint" },
  [PageStyle.FADE_DOWN]: { label: "Fading down" },
  [PageStyle.FADE_ACROSS]: { label: "Fading across" },
};

/** The name's size and weight in each style; a large name gets a word per line. */
export const NAME_STYLES: Record<NameStyle, { label: string; large: boolean; uppercase: boolean }> = {
  [NameStyle.REGULAR]: { label: "Regular", large: false, uppercase: false },
  [NameStyle.LARGE]: { label: "Large", large: true, uppercase: false },
  [NameStyle.LARGE_CAPS]: { label: "Large capitals", large: true, uppercase: true },
};

export const LANGUAGE_STYLES: Record<LanguageStyle, { label: string }> = {
  [LanguageStyle.WORDS]: { label: "In words" },
  [LanguageStyle.DOTS]: { label: "Dots" },
  [LanguageStyle.LINE]: { label: "A line" },
  [LanguageStyle.TABLE]: { label: "A small table" },
};

export const PHOTO_POSITIONS: Record<PhotoPosition, { label: string }> = {
  [PhotoPosition.HEADER_END]: { label: "End of the header" },
  [PhotoPosition.HEADER_START]: { label: "Start of the header" },
  [PhotoPosition.ABOVE_NAME]: { label: "Above the name" },
  [PhotoPosition.SIDEBAR]: { label: "Top of the sidebar" },
};

/**
 * How strongly the highlight colours a page (E35), as its share over white:
 * a flat tint, and the middle and far end of a fade. E35-7 keeps the
 * highlight light enough for text to stay readable at the far end.
 */
const PAGE_TINT = { flat: 0.18, middle: 0.2, end: 0.45 };

/**
 * The edge bar (E35): its width, how far it stays from the top and bottom of
 * every sheet, and the room the text leaves for it at the start of the line.
 */
export const EDGE_BAR = { width: 26, inset: 36, room: 24 };

/** "#rrggbb" for `share` of a colour over white, e.g. a page tint. */
export function overWhite(hex: string, share: number): string {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16);
    return Math.round(255 + (value - 255) * share)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/**
 * Text stays readable on a coloured page (E35-7). A page is never darker
 * than PAGE_FLOOR (relative luminance), whatever the highlight: a dark
 * highlight tints it less. On that floor the muted grey of dates and notes,
 * MUTED_ON_COLOUR, still has 4.5:1; on white pages it stays the lighter
 * grey themes always had.
 */
const PAGE_FLOOR = 0.55;
export const MUTED_ON_COLOUR = "#524e47";
/** What a glow may be at its centre, where the name sits on it. */
const GLOW_FLOOR = 0.45;

/** `hex` over white, as much of `share` as keeps it at `floor` luminance or lighter. */
function lightEnough(hex: string, share: number, floor: number): string {
  if (luminance(overWhite(hex, share)) >= floor) return overWhite(hex, share);
  let [low, high] = [0, share];
  // Luminance isn't linear in the share, so home in on it.
  for (let step = 0; step < 12; step += 1) {
    const middle = (low + high) / 2;
    if (luminance(overWhite(hex, middle)) >= floor) low = middle;
    else high = middle;
  }
  return overWhite(hex, low);
}

/** The page's colour where it's darkest, "#rrggbb": the far end of a fade, or the tint; white without one. */
export function darkestPage(page: PageStyle, highlight: string | null): string {
  if (!highlight || page === PageStyle.WHITE) return "#ffffff";
  return lightEnough(highlight, page === PageStyle.TINT ? PAGE_TINT.flat : PAGE_TINT.end, PAGE_FLOOR);
}

/** The sheet's background for a page style, as CSS; null for a white page. */
function sheetBackground(page: PageStyle, highlight: string | null): string | null {
  if (!highlight || page === PageStyle.WHITE) return null;
  if (page === PageStyle.TINT) return darkestPage(page, highlight);
  const direction = page === PageStyle.FADE_DOWN ? "180deg" : "100deg";
  return `linear-gradient(${direction}, #ffffff 0%, ${lightEnough(highlight, PAGE_TINT.middle, PAGE_FLOOR)} 46%, ${darkestPage(page, highlight)} 100%)`;
}

/** The sidebar layout's column width and the gap next to it. */
const SIDEBAR = { width: 150, gap: 28 };
/** The same for Two columns (E35), where the sidebar is a column of its own weight. */
const SIDEBAR_WIDE = { width: 216, gap: 34 };

/**
 * A theme font as documents use it. The script fonts come first (each only
 * covers its own script, set in document.module.css), then Greek in a matching
 * style, then the theme font, so every script prints with a bundled font.
 */
function documentFamily(font: ThemeFont): string {
  const { family, serif } = THEME_FONTS[font];
  return `var(--script-fonts), ${serif ? "var(--typeface-greek-serif)" : "var(--typeface-greek-sans)"}, ${family}`;
}

/**
 * A theme's settings resolved for rendering. `layout` overrides the theme's
 * own, e.g. a tailored resume in a single column (E5-1 decision); `fit` is
 * how far the density is squeezed to fit one page (public issue 69).
 */
export function resolveTheme(theme: ThemeData, layout: ThemeLayout = theme.layout, fit = 0) {
  const split = hasSidebar(layout);
  const columns = layout === ThemeLayout.COLUMNS;
  const serifHeading = THEME_FONTS[theme.headFont].serif;
  // The second colour draws the page, the disc, the glow and the quote mark; without one, none of them.
  const highlight = /^#[0-9a-f]{6}$/i.test(theme.highlight) ? theme.highlight.toLowerCase() : null;
  const page = highlight ? theme.pageStyle : PageStyle.WHITE;
  const density = squeeze(DENSITIES[theme.density], fit);
  return {
    /** A sidebar layout, the sidebar on either side. */
    split,
    /** Two columns: the sidebar is nearly as wide as the main column. */
    columns,
    sidebar: columns ? SIDEBAR_WIDE : SIDEBAR,
    sidebarEnd: layout === ThemeLayout.SPLIT_END,
    tintedSidebar: split && theme.sidebarStyle === SidebarStyle.TINTED,
    darkSidebar: split && theme.sidebarStyle === SidebarStyle.DARK,
    highlight,
    /** The page's colour: white without a highlight. */
    page,
    /**
     * Whether the theme paints outside the text's own area: a page colour,
     * an edge bar, a vertical word in the margin or a glow from the corner.
     * Such a document prints without page margins, with its padding repeated
     * on every page (printCss, E35-1).
     */
    bleed: page !== PageStyle.WHITE || theme.edgeBar || theme.verticalWord || (theme.glow && highlight !== null),
    /** The sheet's background as CSS, drawn on every page; null for white. */
    sheetBackground: sheetBackground(page, highlight),
    /** The grey of dates and notes: darker on a coloured page, so it stays readable (E35-7). */
    muted: page === PageStyle.WHITE ? null : MUTED_ON_COLOUR,
    /** The glow's colour at its centre: the highlight, lightened when the name wouldn't read on it. */
    glowColor: highlight ? lightEnough(highlight, 1, GLOW_FLOOR) : null,
    /** A dark panel's titles: the highlight when it reads on the panel, or else a light tone. */
    panelAccent: highlight && contrastRatio(highlight, INK) >= 4.5 ? highlight : PANEL_LIGHT,
    /** The page padding at the start of the line: wider next to an edge bar. */
    paddingStart: density.paddingX + (theme.edgeBar ? EDGE_BAR.room : 0),
    nameStyle: NAME_STYLES[theme.nameStyle],
    languageStyle: theme.languageStyle,
    ornaments: {
      edgeBar: theme.edgeBar,
      verticalWord: theme.verticalWord,
      /** As typed; "" for the document's own label. */
      word: theme.word.trim().slice(0, WORD_MAX_LENGTH),
      glow: theme.glow && highlight !== null,
      quoteMark: theme.quoteMark,
      scriptHeadline: theme.scriptHeadline,
    },
    sideHeadings: layout === ThemeLayout.SIDE_HEADINGS,
    // Sidebar layouts always align the header left.
    centered: !split && theme.align === ThemeAlign.CENTER,
    banner: theme.headerStyle === HeaderStyle.BANNER,
    timeline: theme.dateStyle === DateStyle.TIMELINE,
    photo: {
      shape: theme.photoShape,
      // Only a sidebar layout has a sidebar to put it in.
      position: !split && theme.photoPosition === PhotoPosition.SIDEBAR ? PhotoPosition.HEADER_END : theme.photoPosition,
      large: theme.photoSize === PhotoSize.LARGE,
    },
    headFamily: documentFamily(theme.headFont),
    bodyFamily: documentFamily(theme.bodyFont),
    accent: theme.accent,
    /** Text on the accent, e.g. in a banner: white, or ink when that reads better. */
    onAccent: contrastRatio(theme.accent, "#ffffff") >= contrastRatio(theme.accent, INK) ? "#ffffff" : INK,
    heading: HEADING_STYLES[theme.headingStyle],
    density,
    name: serifHeading ? { size: 30, weight: 500 } : { size: 25, weight: 600 },
  };
}
export type ResolvedTheme = ReturnType<typeof resolveTheme>;

/** Millimetres for a length in page units on the given paper. */
export function unitsToMm(units: number, paper: PaperSize): number {
  return Math.round(((units * PAPER_SIZES[paper].widthMm) / PAGE_WIDTH) * 1000) / 1000;
}

/**
 * CSS for printing a document: the paper size, the theme's page padding as
 * page margins (so every page gets it, not just the first and last), and the
 * unit size for that paper. A theme that paints to the paper's edge has no
 * page margins. Rendered by the print route (E5-5).
 */
export function printCss(theme: ThemeData, paper: PaperSize, fit = 0): string {
  const { widthMm, heightMm } = PAPER_SIZES[paper];
  const { paddingY, paddingX } = squeeze(DENSITIES[theme.density], fit);
  // Chromium paints nothing in the page margins, so a theme that paints to
  // the paper's edge prints without them: the page repeats its padding on
  // every sheet instead (document.module.css, "Bleed"; E35-1).
  const margin = resolveTheme(theme).bleed ? "0" : `${unitsToMm(paddingY, paper)}mm ${unitsToMm(paddingX, paper)}mm`;
  return [
    `@page { size: ${widthMm}mm ${heightMm}mm; margin: ${margin}; }`,
    `:root { --u: ${widthMm / PAGE_WIDTH}mm; }`,
    // White edge to edge, and the dev server's badge stays off the paper.
    "html, body { background: #fff; }",
    "@media print { nextjs-portal { display: none; } }",
  ].join("\n");
}
