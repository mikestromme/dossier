import { expect, test, type Page } from "@playwright/test";

import { lastPrompt, resetData, sql } from "./support";

// Settings → Prompts (E39-3): the guidance for a prompt is the user's to
// change, the next thing written uses it, and Restore default goes back.
let url = "";
test.beforeAll(async () => {
  await resetData();
  const [ledgerly] = await sql<{ id: string }>(`SELECT id FROM "Application" WHERE company = 'Ledgerly' LIMIT 1`);
  url = `/applications/${ledgerly.id}`;
});

const OWN_LETTER = "3–4 paragraphs, about 200–300 words together.";

/** One prompt on the screen, by its name: closed ones hold their text too, so the name is looked for in the summary only. */
const promptNamed = (page: Page, name: string) => page.locator("details").filter({ has: page.locator("summary").getByText(name, { exact: true }) });

test("changes how the cover letter and the formal tone are written, and the next letter is written that way", async ({ page }) => {
  await page.goto("/settings?section=prompts");
  await expect(page.getByRole("heading", { name: "Prompts", level: 2 })).toBeVisible();
  const prompts = page.getByRole("region", { name: "What it writes" });
  await expect(prompts.locator("details")).toHaveCount(10);
  await expect(page.getByRole("region", { name: /^Shared/ }).locator("details")).toHaveCount(8);

  // The letter: its guidance in a box, the fixed part under it, locked.
  const letter = promptNamed(page, "The cover letter");
  await letter.locator("summary").click();
  const box = letter.getByRole("textbox", { name: "How to write it" });
  await expect(box).toHaveValue(new RegExp(`^- ${OWN_LETTER}`));
  await expect(letter.getByRole("group", { name: "The fixed part of The cover letter" })).toContainText("Never");
  await expect(letter.getByRole("button", { name: "Restore default" })).toBeDisabled();
  await box.fill("Two short paragraphs, under 120 words. Open with the product itself.");
  await letter.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. The cover letter is written your way from now on.")).toBeVisible();
  await expect(letter.locator("summary")).toContainText("Changed");

  // A shared piece: what the formal tone means, wherever it's used.
  const formal = promptNamed(page, "The Formal tone");
  await formal.locator("summary").click();
  await formal.getByRole("textbox", { name: "What it says" }).fill("Plain and respectful, with no flourishes at all.");
  await formal.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. The Formal tone is written your way from now on.")).toBeVisible();

  // The overview says how many are changed.
  await page.goto("/settings");
  await expect(page.getByRole("region", { name: "Writing" }).getByRole("link", { name: /^Prompts/ })).toContainText("2 prompts changed");

  // The letter, written again in the formal tone, is asked for with both.
  await page.goto(`${url}?tab=letter`);
  await page.getByRole("button", { name: /tone$/ }).click();
  await page.getByRole("menuitemradio", { name: /^Formal/ }).click();
  await expect(page.getByRole("button", { name: "Formal tone" })).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByText(/^Writing the letter again/)).toBeHidden({ timeout: 30_000 });
  const prompt = await lastPrompt();
  expect(prompt).toContain("How to write it:\nTwo short paragraphs, under 120 words. Open with the product itself.");
  expect(prompt).toContain("Plain and respectful, with no flourishes at all.");
  expect(prompt).not.toContain(OWN_LETTER);
  // The fixed part is there as ever.
  expect(prompt).toContain("Never use em-dashes");

  // The history says so on that version, and on no other (E39-4).
  await page.getByRole("button", { name: /^History · v\d+$/ }).first().click();
  const changes = page.getByRole("list", { name: "Changes" }).getByRole("listitem");
  await expect(changes.first()).toContainText("Rewrote the letter, in English and a formal tone");
  await expect(changes.first()).toContainText("Written with your own guidance");
  await expect(page.getByText("Written with your own guidance")).toHaveCount(1);
  const versions = await sql<{ writtenWith: string | null }>(
    `SELECT v."writtenWith" FROM "DocumentVersion" v JOIN "Document" d ON d.id = v."documentId" WHERE d."applicationId" = $1 AND d.kind = 'COVER_LETTER' ORDER BY v."createdAt" DESC LIMIT 1`,
    [url.split("/").at(-1)],
  );
  expect(versions[0].writtenWith).toMatch(/^write-cover-letter@\d+\+own$/);
});

test("restores Dossier's own text after asking, and the next letter is written with it again", async ({ page }) => {
  await page.goto("/settings?section=prompts");
  const letter = promptNamed(page, "The cover letter");
  await expect(letter.locator("summary")).toContainText("Changed");
  await letter.locator("summary").click();
  await expect(letter.getByRole("textbox", { name: "How to write it" })).toHaveValue("Two short paragraphs, under 120 words. Open with the product itself.");

  await letter.getByRole("button", { name: "Restore default" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Restore Dossier’s own text?" });
  await expect(dialog).toContainText("Your text for “The cover letter” is replaced by Dossier’s own");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(letter.getByRole("button", { name: "Restore default" })).toBeFocused();
  await letter.getByRole("button", { name: "Restore default" }).click();
  await dialog.getByRole("button", { name: "Restore default" }).click();
  await expect(page.getByText("Restored Dossier's own text.")).toBeVisible();
  await expect(letter.getByRole("textbox", { name: "How to write it" })).toHaveValue(new RegExp(`^- ${OWN_LETTER}`));

  await page.reload();
  await expect(letter.locator("summary")).not.toContainText("Changed");
  await page.goto("/settings");
  await expect(page.getByRole("region", { name: "Writing" }).getByRole("link", { name: /^Prompts/ })).toContainText("1 prompt changed");

  await page.goto(`${url}?tab=letter`);
  await page.getByRole("button", { name: /tone$/ }).click();
  await page.getByRole("menuitemradio", { name: /^Direct/ }).click();
  await expect(page.getByRole("button", { name: "Direct tone" })).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByText(/^Writing the letter again/)).toBeHidden({ timeout: 30_000 });
  const prompt = await lastPrompt();
  expect(prompt).toContain(OWN_LETTER);
  expect(prompt).not.toContain("Two short paragraphs, under 120 words.");

  // Written with Dossier's own again: the newest change carries no such line, the earlier one keeps it (E39-4).
  await page.getByRole("button", { name: /^History · v\d+$/ }).first().click();
  const changes = page.getByRole("list", { name: "Changes" }).getByRole("listitem");
  await expect(changes.first()).toContainText("Rewrote the letter, in English and a direct tone");
  await expect(changes.first()).not.toContainText("Written with your own guidance");
  await expect(page.getByText("Written with your own guidance")).toHaveCount(1);
});
