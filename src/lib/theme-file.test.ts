import { describe, expect, it } from "vitest";

import { parseThemeFile, themeFile, themeFileName } from "./theme-file";
import { BUILT_IN_THEMES } from "./themes";

const editorial = BUILT_IN_THEMES[0];

/** What a file from before version 4 reads with: every theme's look before E35. */
const LOOKS = {
  photoSize: "REGULAR",
  highlight: "",
  pageStyle: "WHITE",
  nameStyle: "REGULAR",
  languageStyle: "WORDS",
  edgeBar: false,
  verticalWord: false,
  word: "",
  glow: false,
  quoteMark: false,
  scriptHeadline: false,
  keepsLayout: false,
};

describe("theme files (E5-7)", () => {
  it("exports the look without ids, and reads it back", () => {
    const file = themeFile({ ...editorial, name: "Quiet green", accent: "#1F6F5C" });
    expect(file).toEqual({
      format: "dossier-theme",
      version: 4,
      theme: expect.not.objectContaining({ id: expect.anything() }),
    });
    const read = parseThemeFile(JSON.parse(JSON.stringify(file)));
    expect(read).toEqual({ ok: true, theme: { ...file.theme, accent: "#1f6f5c" } });
  });

  it("keeps the header, sidebar and date styles", () => {
    const atlas = BUILT_IN_THEMES.find((theme) => theme.id === "atlas")!;
    expect(parseThemeFile(themeFile({ ...atlas, sidebarStyle: "TINTED" }))).toMatchObject({
      ok: true,
      theme: { headFont: "LIBRE_CASLON", headerStyle: "BANNER", sidebarStyle: "TINTED", dateStyle: "TIMELINE" },
    });
  });

  it("reads version 1 files, which have no header, sidebar or date style, with the defaults", () => {
    const { name, headFont, bodyFont, accent, layout, align, headingStyle, density } = editorial;
    const look = { name, headFont, bodyFont, accent, layout, align, headingStyle, density };
    expect(parseThemeFile({ format: "dossier-theme", version: 1, theme: look })).toEqual({
      ok: true,
      theme: { ...look, headerStyle: "PLAIN", sidebarStyle: "PLAIN", dateStyle: "INLINE", photoShape: "CIRCLE", photoPosition: "HEADER_END", ...LOOKS },
    });
  });

  it("keeps the photo's shape and position, and reads version 2 files without them with the defaults (#224)", () => {
    const modern = BUILT_IN_THEMES.find((theme) => theme.id === "modern")!;
    expect(parseThemeFile(themeFile({ ...modern, photoShape: "PORTRAIT" }))).toMatchObject({
      ok: true,
      theme: { photoShape: "PORTRAIT", photoPosition: "SIDEBAR" },
    });
    const { photoShape, photoPosition, ...look } = themeFile(modern).theme;
    expect([photoShape, photoPosition]).toEqual(["ROUNDED", "SIDEBAR"]);
    expect(parseThemeFile({ format: "dossier-theme", version: 2, theme: look })).toEqual({
      ok: true,
      theme: { ...look, photoShape: "CIRCLE", photoPosition: "HEADER_END" },
    });
  });

  it("keeps the looks of E35, and reads version 3 files without them with the defaults", () => {
    const poster = {
      ...editorial,
      layout: "COLUMNS" as const,
      sidebarStyle: "DARK" as const,
      headingStyle: "BOLD_RULE" as const,
      photoShape: "ARCH" as const,
      photoSize: "LARGE" as const,
      highlight: "#F6B27A",
      pageStyle: "FADE_DOWN" as const,
      nameStyle: "LARGE_CAPS" as const,
      languageStyle: "DOTS" as const,
      edgeBar: true,
      verticalWord: true,
      word: "  Hello,\n ",
      glow: true,
      quoteMark: true,
      scriptHeadline: true,
      keepsLayout: true,
    };
    const file = themeFile(poster);
    expect(parseThemeFile(JSON.parse(JSON.stringify(file)))).toEqual({
      ok: true,
      // The colour in lower case, and the word on one line.
      theme: { ...file.theme, highlight: "#f6b27a", word: "Hello," },
    });

    const before = Object.fromEntries(Object.entries(themeFile(editorial).theme).filter(([key]) => !(key in LOOKS)));
    expect(parseThemeFile({ format: "dossier-theme", version: 3, theme: before })).toEqual({ ok: true, theme: { ...before, ...LOOKS } });
  });

  it("refuses a highlight that isn't a color and a word that's too long", () => {
    const file = themeFile(editorial);
    expect(parseThemeFile({ ...file, theme: { ...file.theme, highlight: "peach" } })).toEqual({ ok: false, error: "That theme file is damaged (theme.highlight)." });
    expect(parseThemeFile({ ...file, theme: { ...file.theme, word: "x".repeat(25) } })).toEqual({ ok: false, error: "That theme file is damaged (theme.word)." });
    expect(parseThemeFile({ ...file, theme: { ...file.theme, word: "x".repeat(24) } })).toMatchObject({ ok: true });
  });

  it("refuses other files, newer versions, unknown fonts and bad colors, in plain words", () => {
    const file = themeFile(editorial);
    expect(parseThemeFile({ hello: "world" })).toEqual({ ok: false, error: "That file isn't a Dossier theme." });
    expect(parseThemeFile(null)).toEqual({ ok: false, error: "That file isn't a Dossier theme." });
    expect(parseThemeFile({ ...file, version: 5 })).toEqual({ ok: false, error: "That theme comes from a newer version of Dossier. Update this server first." });
    expect(parseThemeFile({ ...file, theme: { ...file.theme, headFont: "COMIC_SANS" } })).toEqual({
      ok: false,
      error: "That theme uses a font Dossier doesn't have (COMIC_SANS).",
    });
    expect(parseThemeFile({ ...file, theme: { ...file.theme, accent: "green" } })).toEqual({ ok: false, error: "That theme file is damaged (theme.accent)." });
  });

  it("names the file after the theme, safely", () => {
    expect(themeFileName({ name: "Quiet green" })).toBe("Quiet green.dossier-theme.json");
    expect(themeFileName({ name: 'A/B: "best"' })).toBe("A B best.dossier-theme.json");
    expect(themeFileName({ name: "   " })).toBe("Theme.dossier-theme.json");
  });
});
