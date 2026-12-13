import { expect, test } from "@playwright/test";

import { FIRST_PROFILE, fillPosting, lastPrompt, resetData, sql } from "./support";

// Tailoring chooses which projects go on a resume (E36-13, public issue 97):
// the ones that fit the posting best, up to the profile's number, with the
// rest under "Left out", each with Put back.
test.beforeAll(async () => {
  await resetData();
  // The demo profile has one project, about design tokens; these make it four.
  await sql(
    `INSERT INTO "Project" (id, "profileId", name, bullets, "startYear", sort, "updatedAt") VALUES
      ('e2e-garden', ${FIRST_PROFILE}, 'Allotment planner', 'Planned crop rotation for a shared allotment', 2021, 10, now()),
      ('e2e-zine', ${FIRST_PROFILE}, 'Photo zine', 'Printed a zine of film photographs', 2020, 11, now()),
      ('e2e-checkout', ${FIRST_PROFILE}, 'Checkout study', 'Prototyped a payments checkout in Figma and tested it with shop owners', 2019, 12, now())`,
  );
});

const POSTING = `Ledgerly: Senior Product Designer, Payments
Amsterdam (hybrid)

What we're looking for
- You've built or maintained a design system
- Strong prototyping skills in Figma
- You've designed a payments checkout`;

test("keeps the projects that fit the posting, leaves the rest out with Put back, and says so", async ({ page }) => {
  // Two projects to a tailored resume, for this profile.
  await page.goto("/resume");
  const projects = page.getByRole("combobox", { name: "Projects on a tailored resume" });
  await expect(projects).toHaveValue("3");
  await projects.selectOption("2");
  await expect.poll(async () => (await sql<{ settings: Record<string, string> }>(`SELECT settings FROM "Profile" WHERE id = ${FIRST_PROFILE}`))[0].settings.projectsOnResume).toBe("2");

  await page.goto("/new?fresh=1");
  await fillPosting(page, POSTING);
  await page.getByRole("button", { name: "Read the posting" }).click();
  await expect(page.getByRole("heading", { name: "What I read from the posting" })).toBeVisible();
  await page.getByRole("button", { name: "Write resume and letter" }).first().click();
  await page.waitForURL(/\/applications\/c/, { timeout: 30_000 });

  // The two about design systems and a payments checkout are on it; the allotment and the zine aren't.
  const resume = page.getByRole("article", { name: "Resume" });
  await expect(resume).toContainText("Tidewater design tokens");
  await expect(resume).toContainText("Checkout study");
  await expect(resume).not.toContainText("Allotment planner");
  await expect(resume).not.toContainText("Photo zine");

  // They wait under "Left out", saying why, each with Put back.
  const leftOut = page.getByRole("note").filter({ hasText: "Left out of this resume:" });
  await expect(leftOut.getByRole("listitem")).toHaveText([/^Allotment planner project · fits this job less/, /^Photo zine project · fits this job less/]);
  // And the opening message says how many.
  const [opening] = await sql<{ text: string }>(`SELECT text FROM "ChatMessage" WHERE "applicationId" = $1 ORDER BY "createdAt" LIMIT 1`, [new URL(page.url()).pathname.split("/").at(-1)]);
  expect(opening.text).toContain("- Left out 2 projects that fit this job less. “Put back”, above the resume, brings any of them back");

  await leftOut.getByRole("button", { name: "Put back the Photo zine project" }).click();
  await expect(resume).toContainText("Photo zine");
  await expect(resume).toContainText("Printed a zine of film photographs");
  await expect(leftOut.getByRole("listitem")).toHaveText([/^Allotment planner project/]);
});

test("asks the model to write only about what was chosen", async ({ page }) => {
  await page.goto("/new?fresh=1");
  await fillPosting(page, POSTING.replace("Ledgerly", "Northwind"));
  await page.getByRole("button", { name: "Read the posting" }).click();
  await expect(page.getByRole("heading", { name: "What I read from the posting" })).toBeVisible();
  // The resume only, so the last thing the AI was asked is the resume.
  await page.getByRole("radiogroup", { name: "Write" }).getByRole("radio", { name: "Resume", exact: true }).click();
  await page.getByRole("button", { name: "Write the resume" }).first().click();
  await page.waitForURL(/\/applications\/c/, { timeout: 30_000 });
  await expect(page.getByRole("article", { name: "Resume" })).toContainText("Checkout study");
  const prompt = await lastPrompt();
  expect(prompt).toContain("Checkout study");
  expect(prompt).not.toContain("Allotment planner");
  expect(prompt).not.toContain("Photo zine");
});
