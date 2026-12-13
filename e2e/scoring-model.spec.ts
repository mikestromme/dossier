import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { FAKE_AI_PORT, resetData, sql } from "./support";

// A model of its own for scoring (E37-6; public issue 170, from AbineshDev01's
// pull request 171): set under the main provider in Settings → AI provider,
// used by "Your AI model" in Settings → Scoring, and off to start.
test.beforeAll(resetData);
test.afterAll(async () => {
  await sql(`DELETE FROM "Setting" WHERE key IN ('scoringProvider', 'scoringBaseUrl', 'scoringModel', 'scoringApiKeyEnc')`);
});

test("gives scoring a provider of its own, tests it, and Settings → Scoring says which model scores", async ({ page }) => {
  await page.goto("/settings?section=ai");
  const toggle = page.getByRole("switch", { name: "Use a different model for scoring" });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole("region", { name: "The model for scoring" })).toHaveCount(0);

  await toggle.click();
  const scoring = page.getByRole("region", { name: "The model for scoring" });
  await expect(scoring.getByRole("radiogroup", { name: "Scoring provider" })).toBeVisible();
  // An OpenAI-compatible server of its own: the stand-in AI, at its address.
  await scoring.getByRole("radio", { name: "OpenAI-compatible" }).click();
  await scoring.getByLabel("Server address").fill(`http://localhost:${FAKE_AI_PORT}/v1`);
  await scoring.getByLabel("Server address").blur();
  await expect.poll(async () => (await sql<{ value: string }>(`SELECT value FROM "Setting" WHERE key = 'scoringBaseUrl'`))[0]?.value).toBe(`http://localhost:${FAKE_AI_PORT}/v1`);
  // The main provider is as it was: nothing of the scoring one is saved as its own.
  expect(await sql(`SELECT 1 FROM "Setting" WHERE key IN ('provider', 'baseUrl', 'model')`)).toHaveLength(0);

  // Its server's models, to choose from.
  await scoring.getByRole("combobox", { name: "Model", exact: true }).selectOption("fake-model");
  await expect.poll(async () => (await sql<{ value: string }>(`SELECT value FROM "Setting" WHERE key = 'scoringModel'`))[0]?.value).toBe("fake-model");

  await scoring.getByRole("button", { name: "Test connection" }).click();
  await expect(scoring.getByText(/^Connected\./)).toBeVisible({ timeout: 30_000 });

  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical").map((violation) => violation.id)).toEqual([]);

  // Settings → Scoring says which model scores, and where it's set.
  await page.goto("/settings?section=scoring");
  await expect(page.getByText(/Scores with fake-model, set in/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings → AI provider" })).toHaveAttribute("href", "/settings?section=ai");

  // Off again: it forgets the provider, and scoring is the main model's once more.
  await page.goto("/settings?section=ai");
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(page.getByRole("region", { name: "The model for scoring" })).toHaveCount(0);
  await expect.poll(async () => (await sql(`SELECT 1 FROM "Setting" WHERE key LIKE 'scoring%' AND key <> 'scoringUnreachable' AND key <> 'scorer'`)).length).toBe(0);
});

test("keeps Thinking: Off for an OpenAI-compatible server, and the last connection test no longer counts (E37-7, public issue 181)", async ({ page }) => {
  await page.goto("/settings?section=ai");
  const thinking = page.getByLabel("Thinking");
  await expect(thinking).toHaveValue("auto");
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByText(/^Connected\./)).toBeVisible({ timeout: 30_000 });

  await thinking.selectOption("Off");
  await expect(page.getByText("Not tested since your last change")).toBeVisible();
  await expect.poll(async () => (await sql<{ value: string }>(`SELECT value FROM "Setting" WHERE key = 'aiThinking'`))[0]?.value).toBe("off");
  expect(await sql(`SELECT 1 FROM "Setting" WHERE key = 'aiTest'`)).toHaveLength(0);

  // Kept, and the model still answers: the stand-in AI takes the instructions as servers that ignore them do.
  await page.reload();
  await expect(thinking).toHaveValue("off");
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByText(/^Connected\./)).toBeVisible({ timeout: 30_000 });

  await thinking.selectOption("Automatic");
  await expect.poll(async () => (await sql<{ value: string }>(`SELECT value FROM "Setting" WHERE key = 'aiThinking'`))[0]?.value).toBe("auto");
});
