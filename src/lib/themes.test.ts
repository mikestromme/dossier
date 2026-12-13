import { describe, expect, it } from "vitest";

import {
  ACCENTS,
  BUILT_IN_THEMES,
  contrastRatio,
  darkestPage,
  followsLayout,
  DENSITIES,
  FIT_LEVELS,
  hasSidebar,
  largeNameSize,
  MUTED_ON_COLOUR,
  overWhite,
  PANEL_LIGHT,
  photoSize,
  printCss,
  readableOnWhite,
  resolveTheme,
  squeeze,
  unitsToMm,
  withoutSidebar,
} from "./themes";

const theme = (id: string) => BUILT_IN_THEMES.find((entry) => entry.id === id)!;

describe("resolveTheme", () => {
  it("sizes the name by the heading font", () => {
    expect(resolveTheme(theme("editorial")).name).toEqual({ size: 30, weight: 500 });
    expect(resolveTheme(theme("modern")).name).toEqual({ size: 25, weight: 600 });
  });

  it("left-aligns the header of sidebar layouts", () => {
    const classic = theme("classic");
    expect(resolveTheme(classic).centered).toBe(true);
    expect(resolveTheme({ ...classic, layout: "SPLIT" })).toMatchObject({ split: true, centered: false });
  });

  it("lets a layout override the theme's", () => {
    expect(resolveTheme(theme("modern"), "SINGLE").split).toBe(false);
    expect(resolveTheme(theme("editorial"), "SPLIT").split).toBe(true);
  });

  it("resolves the newer structures: sidebar side and tint, side headings, banner and timeline", () => {
    expect(resolveTheme(theme("studio"))).toMatchObject({ split: true, sidebarEnd: true, tintedSidebar: true, sideHeadings: false });
    expect(resolveTheme(theme("folio"))).toMatchObject({ split: false, sideHeadings: true });
    expect(resolveTheme(theme("atlas"))).toMatchObject({ banner: true, timeline: true, centered: true });
    expect(resolveTheme(theme("console")).heading.marker).toBe("band");
    expect(resolveTheme(theme("signal")).heading.marker).toBe("bar");
    // A tint only shows on a sidebar.
    expect(resolveTheme(theme("studio"), "SINGLE")).toMatchObject({ split: false, sidebarEnd: false, tintedSidebar: false });
  });

  it("resolves the looks of E35: two columns, the dark panel, the page and the ornaments", () => {
    const plain = resolveTheme(theme("modern"));
    expect(plain).toMatchObject({ columns: false, darkSidebar: false, highlight: null, page: "WHITE", bleed: false, sidebar: { width: 150, gap: 28 } });
    expect(plain.ornaments).toEqual({ edgeBar: false, verticalWord: false, word: "", glow: false, quoteMark: false, scriptHeadline: false });
    expect(plain.photo.large).toBe(false);

    const loud = resolveTheme({ ...theme("modern"), layout: "COLUMNS", sidebarStyle: "DARK", highlight: "#F6B27A", pageStyle: "FADE_DOWN", glow: true, photoSize: "LARGE", nameStyle: "LARGE_CAPS", word: "  Hello,  " });
    expect(loud).toMatchObject({ split: true, columns: true, darkSidebar: true, tintedSidebar: false, highlight: "#f6b27a", page: "FADE_DOWN", bleed: true });
    expect(loud.sidebar.width).toBeGreaterThan(200);
    expect(loud.ornaments).toMatchObject({ glow: true, word: "Hello," });
    expect(loud.nameStyle).toMatchObject({ large: true, uppercase: true });
    expect(loud.photo.large).toBe(true);
    // Folded into one column, as a tailored resume is by default: no panel, the page stays.
    expect(resolveTheme({ ...theme("modern"), layout: "COLUMNS", sidebarStyle: "DARK" }, "SINGLE")).toMatchObject({ split: false, columns: false, darkSidebar: false });
  });

  it("draws a page colour and a glow only with a highlight, and paints to the edge for a page colour or an edge bar", () => {
    expect(resolveTheme({ ...theme("editorial"), pageStyle: "TINT", glow: true })).toMatchObject({ page: "WHITE", bleed: false, ornaments: { glow: false } });
    expect(resolveTheme({ ...theme("editorial"), pageStyle: "TINT", highlight: "not a colour" })).toMatchObject({ page: "WHITE", highlight: null });
    expect(resolveTheme({ ...theme("editorial"), highlight: "#f7f4ea", pageStyle: "TINT" })).toMatchObject({ page: "TINT", bleed: true });
    expect(resolveTheme({ ...theme("editorial"), edgeBar: true })).toMatchObject({ page: "WHITE", bleed: true });
    // A word in the margin and a glow from the corner paint outside the text's area too (E35-4).
    expect(resolveTheme({ ...theme("editorial"), verticalWord: true }).bleed).toBe(true);
    expect(resolveTheme({ ...theme("editorial"), glow: true, highlight: "#ffe04a" }).bleed).toBe(true);
    expect(resolveTheme({ ...theme("editorial"), quoteMark: true, scriptHeadline: true }).bleed).toBe(false);
  });

  it("sizes a large photo by where it sits, and a large name by its longest word (E35-3)", () => {
    expect(photoSize("CIRCLE", "header", false, 150)).toEqual({ width: 80, height: 80 });
    expect(photoSize("ARCH", "sidebar", false, 150)).toEqual({ width: 96, height: 128 });
    // Large: a fixed size in the header, the sidebar's width in the sidebar; tall shapes keep 3:4.
    expect(photoSize("ROUNDED_PORTRAIT", "header", true, 150)).toEqual({ width: 168, height: 224 });
    expect(photoSize("DISC", "header", true, 150)).toEqual({ width: 150, height: 150 });
    expect(photoSize("ARCH", "sidebar", true, 216)).toEqual({ width: 216, height: 288 });
    expect(photoSize("SQUARE", "sidebar", true, 150)).toEqual({ width: 150, height: 150 });

    expect(largeNameSize("Jane Doe", 360, false)).toBe(78);
    expect(largeNameSize("Jane Doe", 360, true)).toBe(78);
    // A long word brings the size down, so it never leaves its column; capitals are wider.
    expect(largeNameSize("Alexandra Papadopoulou", 360, false)).toBe(52);
    expect(largeNameSize("Alexandra Papadopoulou", 360, true)).toBe(45);
    expect(largeNameSize("Maximiliane Wolfeschlegelsteinhausen", 300, true)).toBe(34);
    expect(largeNameSize("", 360, false)).toBe(78);
  });

  it("puts white on dark accents and ink on light ones", () => {
    expect(resolveTheme(theme("signal")).onAccent).toBe("#ffffff");
    expect(resolveTheme({ ...theme("signal"), accent: "#f2c94c" }).onAccent).toBe("#1d1c1a");
  });

  it("puts the script fallbacks and a Greek face in the style of the font before the theme's fonts", () => {
    expect(resolveTheme(theme("technical"))).toMatchObject({
      headFamily: "var(--script-fonts), var(--typeface-greek-sans), var(--typeface-plex-mono)",
      bodyFamily: "var(--script-fonts), var(--typeface-greek-sans), var(--typeface-plex-sans)",
    });
    expect(resolveTheme(theme("editorial")).headFamily).toBe(
      "var(--script-fonts), var(--typeface-greek-serif), var(--typeface-newsreader)",
    );
  });
});

describe("layouts and colours", () => {
  it("folds only sidebars into a single column", () => {
    expect(withoutSidebar("SPLIT")).toBe("SINGLE");
    expect(withoutSidebar("SPLIT_END")).toBe("SINGLE");
    expect(withoutSidebar("SIDE_HEADINGS")).toBe("SIDE_HEADINGS");
    expect(hasSidebar("SIDE_HEADINGS")).toBe(false);
    // Two columns is a sidebar layout too (E35).
    expect(hasSidebar("COLUMNS")).toBe(true);
    expect(withoutSidebar("COLUMNS")).toBe("SINGLE");
  });

  it("offers swatches that read as text on white, and tells light colours apart", () => {
    for (const accent of ACCENTS) expect(readableOnWhite(accent.value), accent.name).toBe(true);
    for (const theme of BUILT_IN_THEMES) expect(readableOnWhite(theme.accent), theme.name).toBe(true);
    expect(readableOnWhite("#f2c94c")).toBe(false);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21);
  });

  it("names every built-in uniquely, with its own id", () => {
    expect(new Set(BUILT_IN_THEMES.map((theme) => theme.id)).size).toBe(BUILT_IN_THEMES.length);
    expect(new Set(BUILT_IN_THEMES.map((theme) => theme.name)).size).toBe(BUILT_IN_THEMES.length);
  });
});

describe("followsLayout (E35-10)", () => {
  it("keeps the layout of a theme whose look depends on it, unless the application chose", () => {
    expect(followsLayout(null, theme("poster"))).toBe(true);
    expect(followsLayout(null, theme("modern"))).toBe(false);
    expect(followsLayout(null, undefined)).toBe(false);
    // What was chosen for the application wins, either way.
    expect(followsLayout(false, theme("poster"))).toBe(false);
    expect(followsLayout(true, theme("modern"))).toBe(true);
  });

  it("is asked for by the four themes of 1.16 only", () => {
    expect(BUILT_IN_THEMES.filter((entry) => entry.keepsLayout).map((entry) => entry.id)).toEqual(["poster", "halo", "spine", "sorbet"]);
  });
});

describe("text on a coloured page (E35-7)", () => {
  const INK = "#1d1c1a";
  const TEXT = "#2b2a27";
  const PAGES = ["TINT", "FADE_DOWN", "FADE_ACROSS"] as const;
  // Light, mid and dark highlights, black and white among them.
  const HIGHLIGHTS = ["#f6b27a", "#ffe04a", "#f5b3cf", "#2a43d1", "#7b2337", "#1f6f6b", "#000000", "#ffffff"];

  it("never lets a page get too dark to read on, whatever the highlight", () => {
    for (const highlight of HIGHLIGHTS) {
      for (const page of PAGES) {
        const darkest = darkestPage(page, highlight);
        expect(contrastRatio(MUTED_ON_COLOUR, darkest), `${highlight} ${page} muted`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(TEXT, darkest), `${highlight} ${page} text`).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it("leaves a light highlight's tint as strong as the theme asks, and weakens a dark one's", () => {
    expect(darkestPage("FADE_DOWN", "#f6b27a")).toBe(overWhite("#f6b27a", 0.45));
    expect(darkestPage("TINT", "#ffe04a")).toBe(overWhite("#ffe04a", 0.18));
    // Cobalt at 45% would be too dark: the page takes less of it.
    expect(darkestPage("FADE_DOWN", "#2a43d1")).not.toBe(overWhite("#2a43d1", 0.45));
    expect(darkestPage("WHITE", "#2a43d1")).toBe("#ffffff");
    expect(darkestPage("TINT", null)).toBe("#ffffff");
  });

  it("darkens the muted grey only on a coloured page", () => {
    expect(resolveTheme(theme("editorial")).muted).toBeNull();
    expect(resolveTheme({ ...theme("editorial"), highlight: "#f6b27a" }).muted).toBeNull();
    expect(resolveTheme({ ...theme("editorial"), highlight: "#f6b27a", pageStyle: "TINT" }).muted).toBe(MUTED_ON_COLOUR);
  });

  it("keeps the name readable on a glow, and a dark panel's titles readable on the panel", () => {
    for (const highlight of HIGHLIGHTS) {
      const resolved = resolveTheme({ ...theme("modern"), highlight, glow: true, sidebarStyle: "DARK" });
      expect(contrastRatio(INK, resolved.glowColor!), `${highlight} glow`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(resolved.panelAccent, INK), `${highlight} panel`).toBeGreaterThanOrEqual(4.5);
    }
    expect(resolveTheme({ ...theme("modern"), highlight: "#f6b27a", sidebarStyle: "DARK" }).panelAccent).toBe("#f6b27a");
    expect(resolveTheme({ ...theme("modern"), highlight: "#2a43d1", sidebarStyle: "DARK" }).panelAccent).toBe(PANEL_LIGHT);
    expect(resolveTheme({ ...theme("modern"), sidebarStyle: "DARK" }).panelAccent).toBe(PANEL_LIGHT);
    // A light highlight glows as it is.
    expect(resolveTheme({ ...theme("modern"), highlight: "#ffe04a", glow: true }).glowColor).toBe("#ffe04a");
  });

  it("gives every built-in theme readable ink, text, muted grey and accent on its own page", () => {
    for (const entry of BUILT_IN_THEMES) {
      const resolved = resolveTheme(entry);
      const page = darkestPage(resolved.page, resolved.highlight);
      for (const [what, colour] of Object.entries({ ink: INK, text: TEXT, muted: resolved.muted ?? "#69655d", accent: entry.accent })) {
        expect(contrastRatio(colour, page), `${entry.name}: ${what} on ${page}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("printCss", () => {
  it("prints on the configured paper with the theme's padding as page margins", () => {
    // Regular: 50 × 54 units; a unit is 210 / 640 mm on A4.
    expect(printCss(theme("editorial"), "A4")).toMatch(
      /^@page \{ size: 210mm 297mm; margin: 16.406mm 17.719mm; \}\n:root \{ --u: 0.328125mm; \}\n/,
    );
    expect(printCss(theme("technical"), "LETTER")).toMatch(/^@page \{ size: 215.9mm 279.4mm; margin: 12.819mm 14.168mm; \}/);
  });

  it("prints a theme that paints to the paper's edge without page margins (E35-1)", () => {
    const fading = { ...theme("editorial"), highlight: "#f6b27a", pageStyle: "FADE_DOWN" as const };
    expect(printCss(fading, "A4")).toMatch(/^@page \{ size: 210mm 297mm; margin: 0; \}\n:root \{ --u: 0.328125mm; \}\n/);
    expect(printCss({ ...theme("editorial"), edgeBar: true }, "LETTER")).toMatch(/^@page \{ size: 215.9mm 279.4mm; margin: 0; \}/);
    // A highlight alone paints nothing on the page, so the margins stay.
    expect(printCss({ ...theme("editorial"), highlight: "#f6b27a" }, "A4")).toContain("margin: 16.406mm 17.719mm;");
  });

  it("colours the sheet from the highlight, and leaves room for an edge bar", () => {
    expect(overWhite("#000000", 0.5)).toBe("#808080");
    expect(overWhite("#f6b27a", 0)).toBe("#ffffff");
    expect(overWhite("#f6b27a", 1)).toBe("#f6b27a");
    const editorial = theme("editorial");
    expect(resolveTheme(editorial)).toMatchObject({ sheetBackground: null, paddingStart: 54 });
    expect(resolveTheme({ ...editorial, highlight: "#f6b27a", pageStyle: "TINT" }).sheetBackground).toBe(overWhite("#f6b27a", 0.18));
    expect(resolveTheme({ ...editorial, highlight: "#f6b27a", pageStyle: "FADE_DOWN" }).sheetBackground).toBe(
      `linear-gradient(180deg, #ffffff 0%, ${overWhite("#f6b27a", 0.2)} 46%, ${overWhite("#f6b27a", 0.45)} 100%)`,
    );
    expect(resolveTheme({ ...editorial, highlight: "#f6b27a", pageStyle: "FADE_ACROSS" }).sheetBackground).toMatch(/^linear-gradient\(100deg, #ffffff 0%/);
    expect(resolveTheme({ ...editorial, edgeBar: true })).toMatchObject({ sheetBackground: null, paddingStart: 78 });
    // Squeezed to fit one page, the bar keeps its room.
    expect(resolveTheme({ ...editorial, edgeBar: true }, undefined, 2).paddingStart).toBe(78);
  });

  it("converts page units to millimetres", () => {
    expect(unitsToMm(640, "A4")).toBe(210);
    expect(unitsToMm(640, "LETTER")).toBe(215.9);
  });
});

describe("squeeze (public issue 69)", () => {
  it("tightens the spacing first, then the line height, then the type, never under the floors", () => {
    const regular = DENSITIES.REGULAR;
    expect(squeeze(regular, 0)).toBe(regular);
    const levels = Array.from({ length: FIT_LEVELS }, (_, index) => squeeze(regular, index + 1));
    expect(levels[0]).toMatchObject({ paddingY: 35, gap: 12, itemGap: 7, lineHeight: regular.lineHeight, fontSize: regular.fontSize });
    expect(levels[1].lineHeight).toBeLessThan(regular.lineHeight);
    expect(levels[1].fontSize).toBe(regular.fontSize);
    expect(levels[2].fontSize).toBeLessThan(regular.fontSize);
    for (let index = 1; index < levels.length; index++) {
      for (const key of ["paddingY", "gap", "itemGap", "lineHeight", "fontSize"] as const) expect(levels[index][key]).toBeLessThanOrEqual(levels[index - 1][key]);
    }
    const tightest = squeeze(DENSITIES.COMPACT, FIT_LEVELS);
    expect(tightest.fontSize).toBeGreaterThanOrEqual(9.25);
    expect(tightest.lineHeight).toBeGreaterThanOrEqual(1.35);
    expect(tightest.paddingY).toBeGreaterThanOrEqual(28);
    expect(squeeze(regular, FIT_LEVELS + 5)).toEqual(squeeze(regular, FIT_LEVELS));
  });

  it("reaches the resolved theme and the print margins", () => {
    const editorial = theme("editorial");
    expect(resolveTheme(editorial, undefined, 2).density.gap).toBeLessThan(resolveTheme(editorial).density.gap);
    expect(printCss(editorial, "A4", 1)).toContain(`margin: ${unitsToMm(35, "A4")}mm`);
    expect(printCss(editorial, "A4")).toContain(`margin: ${unitsToMm(50, "A4")}mm`);
  });
});
