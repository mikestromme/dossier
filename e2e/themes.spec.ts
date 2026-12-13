import { readFile, writeFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { portraitPng, resetData, setProfileSetting, sql } from "./support";

// Managing themes (E5-7): duplicate, export, delete and import again.
test.beforeAll(resetData);

test("duplicates, exports, deletes and imports a theme", async ({ page }) => {
  await page.goto("/resume");
  const inUse = page.getByText(/^In use:/);
  const original = (await inUse.textContent())!.replace("In use: ", "");

  await page.getByRole("button", { name: `Duplicate ${original}` }).click();
  await expect(inUse).toHaveText(`In use: ${original} copy`);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: `Export ${original} copy` }).click()]);
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(exported).toMatchObject({
    format: "dossier-theme",
    version: 4,
    theme: {
      name: `${original} copy`,
      headerStyle: expect.any(String),
      sidebarStyle: expect.any(String),
      dateStyle: expect.any(String),
      photoShape: expect.any(String),
      photoPosition: expect.any(String),
      // The looks of E35.
      photoSize: expect.any(String),
      highlight: expect.any(String),
      pageStyle: expect.any(String),
      nameStyle: expect.any(String),
      languageStyle: expect.any(String),
      edgeBar: expect.any(Boolean),
      verticalWord: expect.any(Boolean),
      word: expect.any(String),
      glow: expect.any(Boolean),
      quoteMark: expect.any(Boolean),
      scriptHeadline: expect.any(Boolean),
      keepsLayout: expect.any(Boolean),
    },
  });

  await page.getByRole("button", { name: `Delete ${original} copy…` }).click();
  const dialog = page.getByRole("alertdialog", { name: `Delete “${original} copy”?` });
  await expect(dialog).toContainText("No application uses it.");
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical")).toEqual([]);
  await dialog.getByRole("button", { name: "Delete theme" }).click();
  await expect(inUse).toHaveText("In use: Editorial");
  await expect(page.getByRole("button", { name: `${original} copy theme` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editorial theme, in use" })).toBeFocused();

  await page.locator("input[type=file][accept*=json]").setInputFiles({
    name: "theme.dossier-theme.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(inUse).toHaveText(`In use: ${original} copy`);
  await page.reload();
  await expect(page.getByRole("button", { name: `${original} copy theme, in use` })).toBeVisible();
});

// A theme for one application (#226, public issue 10): its resume and cover
// letter change together, in the preview and the PDF.
test("changes an application's theme from its Resume tab", async ({ page }) => {
  const [ledgerly] = await sql<{ id: string }>(`SELECT id FROM "Application" WHERE company = 'Ledgerly' LIMIT 1`);
  const pdf = async () => (await (await page.request.get(`/api/pdf?doc=resume&application=${ledgerly.id}`)).body()).toString("latin1");
  expect(await pdf()).not.toContain("Garamond");

  await page.goto(`/applications/${ledgerly.id}`);
  await page.getByRole("button", { name: "Editorial theme" }).click();
  await page.getByRole("menuitemradio", { name: "Classic" }).click();
  await expect(page.getByRole("button", { name: "Classic theme" })).toBeVisible();
  const name = page.getByRole("article", { name: "Resume" }).getByRole("heading", { level: 1 });
  await expect(name).toHaveCSS("font-family", /Garamond/);

  await page.reload();
  await expect(page.getByRole("button", { name: "Classic theme" })).toBeVisible();
  const documents = await sql(`SELECT kind, "themeId" FROM "Document" WHERE "applicationId" = $1 AND kind <> 'EMAIL' ORDER BY kind`, [ledgerly.id]);
  expect(documents).toEqual([
    { kind: "RESUME", themeId: "classic" },
    { kind: "COVER_LETTER", themeId: "classic" },
  ]);
  expect(await pdf()).toContain("Garamond");
});

// A theme whose look depends on its layout keeps it on a tailored resume (E35-10), unless the
// application says otherwise; the other themes still fold their sidebar into one column.
test("keeps Poster's dark panel on a tailored resume, until Sidebar layout is switched off", async ({ page }, testInfo) => {
  const [ledgerly] = await sql<{ id: string; follows: boolean | null }>(`SELECT id, "followThemeLayout" AS follows FROM "Application" WHERE company = 'Ledgerly' LIMIT 1`);
  expect(ledgerly.follows).toBeNull();
  await page.goto(`/applications/${ledgerly.id}`);
  const resume = page.getByRole("article", { name: "Resume" });
  const theme = page.getByRole("button", { name: /theme$/ }).first();

  await theme.click();
  await page.getByRole("menuitemradio", { name: "Modern" }).click();
  await expect(page.getByRole("button", { name: "Modern theme" })).toBeVisible();
  await expect(resume).not.toHaveClass(/split/);

  await page.getByRole("button", { name: "Modern theme" }).click();
  await page.getByRole("menuitemradio", { name: "Poster" }).click();
  await expect(page.getByRole("button", { name: "Poster theme" })).toBeVisible();
  await expect(resume).toHaveClass(/darkSidebar/);

  await page.getByRole("button", { name: "Poster theme" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Sidebar layout" })).toBeChecked();
  await page.getByRole("menuitemcheckbox", { name: "Sidebar layout" }).click();
  await expect(resume).not.toHaveClass(/darkSidebar/);
  expect(await sql(`SELECT "followThemeLayout" AS follows FROM "Application" WHERE id = $1`, [ledgerly.id])).toEqual([{ follows: false }]);

  // Its cover letter takes the page colour and the large name, on real text (E35-11).
  const letter = await page.request.get(`/api/pdf?doc=letter&application=${ledgerly.id}`);
  expect(letter.ok()).toBe(true);
  await writeFile(testInfo.outputPath("poster-letter.pdf"), await letter.body());
  expect((await letter.body()).toString("latin1")).not.toMatch(/\/Type3\b/);
  await page.getByRole("tab", { name: /Cover letter/ }).click();
  const cover = page.getByRole("article", { name: "Cover letter" });
  await expect(cover).toHaveClass(/bleed/);
  await expect(cover.locator("[class*=senderNameLarge]")).toHaveText("Jane Doe");

  // Back as it was, for the specs after this one.
  await sql(`UPDATE "Application" SET "followThemeLayout" = NULL WHERE id = $1`, [ledgerly.id]);
  await sql(`UPDATE "Document" SET "themeId" = NULL WHERE "applicationId" = $1`, [ledgerly.id]);
});

// Chromium can't embed a variable font in a PDF and draws its glyphs as Type 3
// outlines instead, which other viewers and parsers misread (public issues 64
// and 67): every theme font is a static face, and a synthesised weight would
// bring Type 3 back too, so each built-in theme's PDF is checked for it.
test("prints every built-in theme with real, embedded text, never Type 3 fonts", async ({ page }) => {
  const themes = await sql<{ id: string }>(`SELECT id FROM "Theme" WHERE "builtIn" ORDER BY id`);
  expect(themes.length).toBeGreaterThanOrEqual(12);
  for (const { id } of themes) {
    await setProfileSetting("baseThemeId", id);
    const response = await page.request.get("/api/pdf?doc=base");
    expect(response.ok(), id).toBe(true);
    const pdf = (await response.body()).toString("latin1");
    expect(pdf, `${id}: a Type 3 font`).not.toMatch(/\/Type3\b/);
    expect(pdf, `${id}: no embedded TrueType`).toMatch(/\/CIDFontType2\b/);
  }
  await setProfileSetting("baseThemeId", "editorial");
});

// A theme that paints to the paper's edge (E35-1): Chromium paints nothing in
// the page margins, so it prints without them, with its padding repeated on
// every sheet and a layer fixed to the sheet behind the text.
test("prints a theme with a page colour and an edge bar to the paper's edge, on the same pages", async ({ page }, testInfo) => {
  const pagesOf = (pdf: string) => pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
  const basePdf = async () => (await (await page.request.get("/api/pdf?doc=base")).body()).toString("latin1");
  // The same look twice, to compare: inside its margins, and painting to the edge.
  const look = `'NEWSREADER', 'GEIST', '#2a43d1', 'COMPACT', now()`;
  await sql(`INSERT INTO "Theme" (id, name, "headFont", "bodyFont", accent, density, "updatedAt") VALUES ('e2e-plain', 'Plain twin', ${look})`);
  await sql(
    `INSERT INTO "Theme" (id, name, "headFont", "bodyFont", accent, density, "updatedAt", highlight, "pageStyle", "edgeBar") VALUES ('e2e-bleed', 'Painted', ${look}, '#f6b27a', 'FADE_DOWN', true)`,
  );
  try {
    await setProfileSetting("baseThemeId", "e2e-plain");
    const plain = await basePdf();
    await setProfileSetting("baseThemeId", "e2e-bleed");
    const response = await page.request.get("/api/pdf?doc=base");
    expect(response.ok()).toBe(true);
    const body = await response.body();
    await writeFile(testInfo.outputPath("painted.pdf"), body);
    const painted = body.toString("latin1");
    expect(painted).not.toMatch(/\/Type3\b/);
    // The bar takes 24 units from the lines, so the text may run a little longer, never shorter.
    expect(pagesOf(painted)).toBeGreaterThanOrEqual(pagesOf(plain));
    expect(pagesOf(painted)).toBeLessThanOrEqual(pagesOf(plain) + 1);

    // On screen, the preview has a sheet for every page of the PDF, each with the colour and the bar.
    await page.goto("/resume");
    const sheets = page.locator("[class*=sheet]:not([class*=sheetLayer])");
    await expect(sheets).toHaveCount(pagesOf(painted));
    await expect(sheets.first()).toHaveCSS("background-image", /linear-gradient/);
    await expect(sheets.last()).toHaveClass(/sheetBar/);
    const article = page.getByRole("article", { name: "Resume" });
    await expect(article).toHaveClass(/bleed/);
    await expect(article.locator("[class*=sheetLayer]")).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("preview.png"), fullPage: true });

    // "Fit to one page" tightens it in the same mode, and the PDF agrees with the preview.
    await setProfileSetting("fitBaseResume", "true");
    const fitted = await (await page.request.get("/api/pdf?doc=base")).body();
    await writeFile(testInfo.outputPath("fitted.pdf"), fitted);
    expect(pagesOf(fitted.toString("latin1"))).toBe(1);
    await page.reload();
    await expect(sheets).toHaveCount(1);
  } finally {
    await setProfileSetting("fitBaseResume", null);
    await setProfileSetting("baseThemeId", "editorial");
    await sql(`DELETE FROM "Theme" WHERE id IN ('e2e-plain', 'e2e-bleed')`);
  }
});

// The four themes of 1.16 (E35-9): colour, a large name and a large photo. Each prints with real
// text and its photo, as it is and fitted, and in a left-to-right and a right-to-left language.
test("prints Poster, Halo, Spine and Sorbet with a photo, fitted, in German and in Arabic", async ({ page }, testInfo) => {
  const pagesOf = (pdf: string) => pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
  const print = async (file: string) => {
    const response = await page.request.get("/api/pdf?doc=base");
    expect(response.ok(), file).toBe(true);
    const body = await response.body();
    await writeFile(testInfo.outputPath(`${file}.pdf`), body);
    const pdf = body.toString("latin1");
    expect(pdf, `${file}: a Type 3 font`).not.toMatch(/\/Type3\b/);
    return pdf;
  };
  const photo = `data:image/png;base64,${portraitPng(480, 640).toString("base64")}`;
  for (const [key, value] of [["photo", photo], ["photoOnResumes", "true"]]) {
    await sql(`INSERT INTO "ProfileField" (key, value, "updatedAt") VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, "updatedAt" = now()`, [key, value]);
  }
  try {
    for (const id of ["poster", "halo", "spine", "sorbet"]) {
      await setProfileSetting("baseThemeId", id);
      const plain = await print(id);
      expect(plain, `${id}: the photo`).toContain("/Subtype /Image");
      expect(pagesOf(plain), id).toBeGreaterThanOrEqual(1);

      // A large photo and name take room: fitted, the sample profile may still need a second page, never more than before.
      await setProfileSetting("fitBaseResume", "true");
      expect(pagesOf(await print(`${id}-fitted`)), `${id}, fitted`).toBeLessThanOrEqual(pagesOf(plain));
      await setProfileSetting("fitBaseResume", null);

      for (const language of ["German", "Arabic"]) {
        await setProfileSetting("resumeLanguage", language);
        expect(pagesOf(await print(`${id}-${language.toLowerCase()}`)), `${id} in ${language}`).toBeGreaterThanOrEqual(1);
      }
      await setProfileSetting("resumeLanguage", null);
    }
  } finally {
    await setProfileSetting("fitBaseResume", null);
    await setProfileSetting("resumeLanguage", null);
    await setProfileSetting("baseThemeId", "editorial");
    await sql(`DELETE FROM "ProfileField" WHERE key IN ('photo', 'photoOnResumes')`);
  }
});

/**
 * Each page of a PDF as Chromium writes it: its size in points, the solid
 * colours it fills with, and whether it fills with a gradient. Enough to see
 * what a page paints without a PDF library.
 */
function pdfPages(pdf: Buffer): { width: number; height: number; fills: number[][]; gradient: boolean }[] {
  const text = pdf.toString("latin1");
  const objects = new Map([...text.matchAll(/(\d+) 0 obj\b([\s\S]*?)endobj/g)].map((match) => [Number(match[1]), { body: match[2], at: match.index + match[0].indexOf("obj") + 3 }]));
  const streamOf = (number: number) => {
    let begin = text.indexOf("stream", objects.get(number)!.at) + "stream".length;
    if (text[begin] === "\r") begin++;
    if (text[begin] === "\n") begin++;
    const raw = pdf.subarray(begin, text.indexOf("endstream", begin));
    try {
      return inflateSync(raw).toString("latin1");
    } catch {
      return raw.toString("latin1");
    }
  };
  return [...objects.values()]
    .filter((object) => /\/Type\s*\/Page\b/.test(object.body))
    .map((object) => {
      const [, , width, height] = /\/MediaBox\s*\[([^\]]*)\]/.exec(object.body)![1].trim().split(/\s+/).map(Number);
      const contents = [.../\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/.exec(object.body)![1].matchAll(/(\d+) 0 R/g)].map((match) => Number(match[1]));
      const stream = contents.map(streamOf).join("\n");
      return {
        width: Math.round(width),
        height: Math.round(height),
        fills: [...stream.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg\b/g)].map((match) => [match[1], match[2], match[3]].map(Number)),
        gradient: /\/P\d+ scn\b/.test(stream),
      };
    });
}

/** Whether a page fills with `hex` anywhere, as the PDF writes colours (0 to 1 a channel). */
const fillsWith = (page: { fills: number[][] }, hex: string) => {
  const want = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return page.fills.some((fill) => fill.every((channel, index) => Math.abs(channel - want[index]) < 0.002));
};

// A painted theme on a letter over two pages (E35-11) and on US Letter paper (E35-1): every page has the
// page colour, a gradient here, and the edge bar in the accent, read from what the PDF draws on each page.
test("prints a two-page letter and US Letter paper with the colour and the bar on every page", async ({ page }, testInfo) => {
  const accent = "#2a43d1";
  const look = `'NEWSREADER', 'GEIST', '${accent}', 'COMPACT', now()`;
  await sql(`INSERT INTO "Theme" (id, name, "headFont", "bodyFont", accent, density, "updatedAt") VALUES ('e2e-plain', 'Plain twin', ${look})`);
  await sql(
    `INSERT INTO "Theme" (id, name, "headFont", "bodyFont", accent, density, "updatedAt", highlight, "pageStyle", "edgeBar") VALUES ('e2e-bleed', 'Painted', ${look}, '#f6b27a', 'FADE_DOWN', true)`,
  );
  const [letter] = await sql<{ id: string; units: { id: string }[]; themeId: string | null; applicationId: string }>(
    `SELECT d.id, d.units, d."themeId", d."applicationId" FROM "Document" d JOIN "Application" a ON a.id = d."applicationId" WHERE a.company = 'Ledgerly' AND d.kind = 'COVER_LETTER' LIMIT 1`,
  );
  // The letter four times over: two pages.
  const longer = [0, 1, 2, 3].flatMap((round) => letter.units.map((unit) => ({ ...unit, id: round ? `${unit.id}-${round}` : unit.id })));
  const print = async (path: string, file: string) => {
    const response = await page.request.get(path);
    expect(response.ok(), file).toBe(true);
    const body = await response.body();
    await writeFile(testInfo.outputPath(`${file}.pdf`), body);
    return pdfPages(body);
  };
  const letterPdf = `/api/pdf?doc=letter&application=${letter.applicationId}`;
  try {
    await sql(`UPDATE "Document" SET units = $1, "themeId" = 'e2e-plain' WHERE id = $2`, [JSON.stringify(longer), letter.id]);
    const plain = await print(letterPdf, "plain-letter");
    expect(plain).toHaveLength(2);
    expect(plain.some((sheet) => sheet.gradient || fillsWith(sheet, accent)), "the plain twin paints neither").toBe(false);

    await sql(`UPDATE "Document" SET "themeId" = 'e2e-bleed' WHERE id = $1`, [letter.id]);
    const painted = await print(letterPdf, "painted-letter");
    expect(painted).toHaveLength(2);
    for (const [index, sheet] of painted.entries()) {
      expect(sheet, `page ${index + 1}: A4`).toMatchObject({ width: 595, height: 842 });
      expect(sheet.gradient, `page ${index + 1}: the page colour`).toBe(true);
      expect(fillsWith(sheet, accent), `page ${index + 1}: the bar`).toBe(true);
    }

    // On US Letter, the letter and the resume.
    await sql(`INSERT INTO "Setting" (key, value, "updatedAt") VALUES ('paper', 'LETTER', now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    await setProfileSetting("baseThemeId", "e2e-bleed");
    for (const [path, file] of [[letterPdf, "letter-on-letter"], ["/api/pdf?doc=base", "resume-on-letter"]]) {
      const sheets = await print(path, file);
      expect(sheets.length, file).toBeGreaterThanOrEqual(1);
      for (const [index, sheet] of sheets.entries()) {
        expect(sheet, `${file}, page ${index + 1}: US Letter`).toMatchObject({ width: 612, height: 792 });
        expect(sheet.gradient, `${file}, page ${index + 1}: the page colour`).toBe(true);
        expect(fillsWith(sheet, accent), `${file}, page ${index + 1}: the bar`).toBe(true);
      }
    }
  } finally {
    await sql(`DELETE FROM "Setting" WHERE key = 'paper'`);
    await setProfileSetting("baseThemeId", "editorial");
    await sql(`UPDATE "Document" SET units = $1, "themeId" = $2 WHERE id = $3`, [JSON.stringify(letter.units), letter.themeId, letter.id]);
    await sql(`DELETE FROM "Theme" WHERE id IN ('e2e-plain', 'e2e-bleed')`);
  }
});
