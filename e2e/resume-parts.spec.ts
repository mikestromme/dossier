import { expect, test } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";

import { FIRST_PROFILE, resetData, sql } from "./support";

// A tailored resume part by part (E36): what it shows of the profile besides
// its text can be changed on the resume itself, for that application alone.
let id = "";
test.beforeAll(async () => {
  await resetData();
  [{ id }] = await sql<{ id: string }>(`SELECT id FROM "Application" WHERE company = 'Ledgerly' LIMIT 1`);
});

const pdfText = async (page: import("@playwright/test").Page, application: string) => {
  const pdf = await page.request.get(`/api/pdf?doc=resume&application=${application}`);
  expect(pdf.ok()).toBe(true);
  return (await extractText(await getDocumentProxy(new Uint8Array(await pdf.body())), { mergePages: true })).text;
};

test("takes a change back with Undo, and a resume that was only looked at still follows the profile (E36-5)", async ({ page }) => {
  const copy = async () => (await sql<{ frozen: unknown }>(`SELECT frozen FROM "Application" WHERE id = $1`, [id]))[0].frozen;
  await sql(`UPDATE "Application" SET frozen = NULL WHERE id = $1`, [id]);
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });
  const header = resume.getByRole("group", { name: "Name and headline" });
  const form = page.getByRole("form", { name: "Name and contact details" });

  // Opened and saved as it is: nothing changed, so the resume takes no copy of the profile.
  await header.hover();
  await header.getByRole("button", { name: "Edit" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  expect(await copy()).toBeNull();

  await header.hover();
  await header.getByRole("button", { name: "Edit" }).click();
  await form.getByLabel("Headline").fill("Design lead for payments");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(resume).toContainText("Design lead for payments");
  // Undo goes back to the version before the change (E36-9).
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone. It's in the history if you want it back.")).toBeVisible();
  await expect(resume).not.toContainText("Design lead for payments");
  await expect(resume).toContainText("Senior Product Designer");
  expect(await copy()).toBeNull();
});

test("edits the header and a role's title line on a resume, by keyboard and by mouse, and the profile stays as it is (E36-5)", async ({ page }) => {
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });

  // By keyboard: the header takes focus, Tab reaches Edit, and Enter in a field saves.
  const header = resume.getByRole("group", { name: "Name and headline" });
  await header.focus();
  await page.keyboard.press("Tab");
  await expect(header.getByRole("button", { name: "Edit" })).toBeFocused();
  await page.keyboard.press("Enter");
  const form = page.getByRole("form", { name: "Name and contact details" });
  await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
  await form.getByLabel("Name", { exact: true }).fill("Jane A. Doe");
  await form.getByLabel("City").fill("Utrecht");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(resume.getByRole("heading", { level: 1 })).toHaveText("Jane A. Doe");
  await expect(resume).toContainText("Utrecht, Netherlands");
  await expect(page.getByText("Changed on this resume. Your profile stays as it is.")).toBeVisible();

  // By mouse: a role's title and dates, from the same toolbar as its text.
  const role = resume.getByRole("group", { name: "Northwind Logistics role" });
  await role.hover();
  await role.getByRole("button", { name: "Details" }).click();
  const line = page.getByRole("form", { name: "Northwind Logistics role" });
  await line.getByLabel("Role", { exact: true }).fill("Lead Product Designer");
  await line.getByLabel("Company or organisation").fill("Northwind Freight");
  await line.getByLabel("Started year").fill("2020");
  await line.getByRole("button", { name: "Save" }).click();
  await expect(line).toHaveCount(0);
  // The part is named after its new title line, and its text is as it was.
  const renamed = resume.getByRole("group", { name: "Northwind Freight role" });
  await expect(renamed).toContainText("Lead Product Designer, Northwind Freight");
  await expect(renamed).toContainText("Mar 2020 – Present");
  await expect(renamed).toContainText("Led the redesign of the carrier portal");

  // It stays after a reload, and the PDF has it.
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(resume.getByRole("heading", { level: 1 })).toHaveText("Jane A. Doe");
  const text = await pdfText(page, id);
  expect(text).toContain("Jane A. Doe");
  expect(text).toContain("Lead Product Designer");
  expect(text).toContain("Northwind Freight");

  // The resume says why the profile no longer reaches it.
  await page.getByRole("button", { name: /^Sections/ }).click();
  await expect(page.getByText(/^You changed this resume by hand, so changes to your profile don't reach it\./)).toBeVisible();
  await page.keyboard.press("Escape");

  // The profile, and the Base resume drawn from it, are as they were.
  await page.goto("/resume");
  const base = page.getByRole("article", { name: "Resume" });
  await expect(base.getByRole("heading", { level: 1 })).toHaveText("Jane Doe");
  await expect(base).toContainText("Senior Product Designer, Northwind Logistics");
  await expect(base).not.toContainText("Northwind Freight");
});

test("chooses the skills on a role's line, and moves roles by keyboard and by dragging (E36-6)", async ({ page }) => {
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });
  const roles = resume.locator('[data-unit^="experience:"]');
  const firstId = (await roles.nth(0).getAttribute("data-unit"))!;
  const secondId = (await roles.nth(1).getAttribute("data-unit"))!;
  const first = resume.locator(`[data-unit="${firstId}"]`);
  await expect(first).toContainText("Skills · Interaction design, Design systems, User research, Workshop facilitation");

  // Which skills its line shows, and in which order: one off, the last one first.
  await first.hover();
  await first.getByRole("button", { name: "Details" }).click();
  const skills = page.getByRole("group", { name: "Skills on its line" });
  await skills.getByRole("checkbox", { name: "Design systems" }).uncheck();
  const up = skills.getByRole("button", { name: "Move “Workshop facilitation” up" });
  await up.focus();
  for (let moves = 0; moves < 3; moves++) await page.keyboard.press("Enter");
  await page.getByRole("form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("form")).toHaveCount(0);
  await expect(first).toContainText("Skills · Workshop facilitation, Interaction design, User research");
  await expect(first).not.toContainText("Design systems,");
  expect(await pdfText(page, id)).toContain("Workshop facilitation, Interaction design, User research");

  // By keyboard: its ↓ moves it below the next role, and keeps focus for the next move.
  const down = first.getByRole("button", { name: /^Move “.+” down$/ });
  await down.focus();
  await page.keyboard.press("Enter");
  await expect(roles.nth(0)).toHaveAttribute("data-unit", secondId);
  await expect(roles.nth(1)).toHaveAttribute("data-unit", firstId);
  await expect(down).toBeFocused();
  await page.waitForLoadState("networkidle");

  // By dragging: back above the role that's first now.
  await first.hover();
  const handle = (await first.getByTitle("Drag to move").boundingBox())!;
  const target = (await roles.nth(0).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, target.y + 4, { steps: 10 });
  await page.mouse.up();
  await expect(roles.nth(0)).toHaveAttribute("data-unit", firstId);
  // Saved, not only shown.
  await expect
    .poll(async () => (await sql<{ units: { id: string }[] }>(`SELECT units FROM "Document" WHERE "applicationId" = $1 AND kind = 'RESUME'`, [id]))[0].units.filter((unit) => unit.id.startsWith("experience:"))[0].id)
    .toBe(firstId);
  await page.waitForLoadState("networkidle");

  // Both stay after a reload.
  await page.reload();
  await expect(roles.nth(0)).toHaveAttribute("data-unit", firstId);
  await expect(roles.nth(0)).toContainText("Skills · Workshop facilitation, Interaction design, User research");

  // The profile still links all four skills to the role: the Base resume shows them.
  await page.goto("/resume");
  await expect(page.getByRole("article", { name: "Resume" })).toContainText("Skills · Interaction design, Design systems, User research, Workshop facilitation");
});

test("adds a role the profile doesn't have, has the AI write a project from a line, and copies the role to the profile (E36-7)", async ({ page }) => {
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });

  // Add, at the end of a section's heading: a role for this resume alone.
  await resume.getByRole("heading", { name: "Experience" }).hover();
  await resume.getByRole("button", { name: "Add to Experience" }).click();
  const form = page.getByRole("form", { name: "Add to Experience" });
  await expect(form.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await form.getByLabel("Role", { exact: true }).fill("Mentor");
  await form.getByLabel("Company or organisation").fill("Design Guild");
  await form.getByLabel("Started year").fill("2024");
  await form.getByRole("checkbox", { name: "Still there" }).check();
  await form.getByLabel("What you did there").fill("Mentored four designers through their first year\nRan monthly portfolio reviews");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form).toHaveCount(0);
  const mentor = resume.getByRole("group", { name: "Design Guild role" });
  await expect(mentor).toContainText("Mentor, Design Guild");
  await expect(mentor).toContainText("2024 – Present");
  await expect(mentor.getByRole("listitem")).toHaveText(["Mentored four designers through their first year", "Ran monthly portfolio reviews"]);
  // The last of its section, with a toolbar like any other part.
  await expect(resume.locator('[data-unit^="experience:"]').last()).toHaveAttribute("aria-label", "Design Guild role");
  await mentor.hover();
  await expect(mentor.getByRole("button", { name: "Leave out" })).toBeVisible();
  expect(await pdfText(page, id)).toContain("Design Guild");
  expect((await sql<{ count: string }>(`SELECT count(*) FROM "Experience" WHERE company = 'Design Guild'`))[0].count).toBe("0");

  // Add to my profile too, from the toast: now the profile has it as the resume shows it.
  await page.getByRole("button", { name: "Add to my profile too" }).click();
  await expect(page.getByText("Added to your profile too.")).toBeVisible();
  expect(await sql(`SELECT role, bullets, "startYear", current FROM "Experience" WHERE company = 'Design Guild'`)).toEqual([
    { role: "Mentor", bullets: "Mentored four designers through their first year\nRan monthly portfolio reviews", startYear: 2024, current: true },
  ]);
  // Its Details no longer offer it.
  await mentor.hover();
  await mentor.getByRole("button", { name: "Details" }).click();
  await expect(page.getByRole("form", { name: "Design Guild role" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to my profile too" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Write it: a project from one line of notes, which the AI turns into its text.
  await resume.getByRole("heading", { name: "Projects" }).hover();
  await resume.getByRole("button", { name: "Add to Projects" }).click();
  const project = page.getByRole("form", { name: "Add to Projects" });
  await project.getByLabel("Project").fill("Harbour planner");
  await project.getByLabel("What you built").fill("a planning board for a rowing club, used every week");
  await project.getByRole("button", { name: "Write it" }).click();
  await expect(project).toHaveCount(0);
  await expect(resume.getByRole("group", { name: "Harbour planner project" })).toContainText("In short: a planning board for a rowing club, used every week", { timeout: 20_000 });
});

test("gives a resume a section of its own, and an entry from the profile it didn't hold (E36-7)", async ({ page }) => {
  // A role the profile has and this resume doesn't.
  await sql(`INSERT INTO "Experience" (id, "profileId", role, company, bullets, "startYear", sort, "updatedAt") VALUES ('e2e-intern', ${FIRST_PROFILE}, 'Design Intern', 'Acme Studio', 'Built landing pages', 2014, 99, now()) ON CONFLICT (id) DO NOTHING`);
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });

  await resume.getByRole("heading", { name: "Experience" }).hover();
  await resume.getByRole("button", { name: "Add to Experience" }).click();
  const form = page.getByRole("form", { name: "Add to Experience" });
  await expect(form.getByText("From your profile")).toBeVisible();
  await form.getByRole("button", { name: "Add Acme Studio role" }).click();
  await expect(form).toHaveCount(0);
  await expect(resume.getByRole("group", { name: "Acme Studio role" })).toContainText("Built landing pages");
  await expect(page.getByText("Added from your profile.")).toBeVisible();

  // A section of its own, from the Sections menu: Lines, with its first item.
  await page.getByRole("button", { name: /^Sections/ }).click();
  await page.getByRole("button", { name: "A section of its own" }).click();
  const section = page.getByRole("form", { name: "A section of its own" });
  await section.getByLabel("Section name").fill("Talks");
  await section.getByLabel("Text").fill("Designing for dispatchers, UX Rotterdam 2025");
  await section.getByLabel("Link").fill("example.org/talks/dispatchers");
  await section.getByRole("button", { name: "Add section" }).click();
  await expect(section).toHaveCount(0);
  const talks = resume.locator("section", { has: page.getByRole("heading", { name: "Talks" }) });
  await expect(talks).toContainText("Designing for dispatchers, UX Rotterdam 2025");
  await expect(talks.getByRole("link", { name: "example.org/talks/dispatchers" })).toHaveAttribute("href", "https://example.org/talks/dispatchers");
  expect(await pdfText(page, id)).toContain("Designing for dispatchers");

  // One more item, from the section's own Add; and the Base resume has no such section.
  await resume.getByRole("heading", { name: "Talks" }).hover();
  await resume.getByRole("button", { name: "Add to Talks" }).click();
  await page.getByRole("form", { name: "Add to Talks" }).getByLabel("Text").fill("Calm tools, Design Week 2024");
  await page.getByRole("form", { name: "Add to Talks" }).getByRole("button", { name: "Add", exact: true }).click();
  await expect(talks).toContainText("Calm tools, Design Week 2024");
  await page.waitForLoadState("networkidle");
  await page.goto("/resume");
  await expect(page.getByRole("article", { name: "Resume" }).getByRole("heading", { name: "Experience" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Resume" }).getByRole("heading", { name: "Talks" })).toHaveCount(0);
});

test("leaves out the date and a paragraph of the letter, adds a paragraph the AI writes, and moves one (E36-8)", async ({ page }) => {
  const letterPdf = async () => {
    const pdf = await page.request.get(`/api/pdf?doc=letter&application=${id}`);
    expect(pdf.ok()).toBe(true);
    return (await extractText(await getDocumentProxy(new Uint8Array(await pdf.body())), { mergePages: true })).text;
  };
  await page.goto(`/applications/${id}?tab=letter`);
  await page.waitForLoadState("networkidle");
  const letter = page.getByRole("article", { name: "Cover letter" });
  const paragraphs = letter.locator('[data-unit^="paragraph:"]');
  const [firstId, secondId] = [(await paragraphs.nth(0).getAttribute("data-unit"))!, (await paragraphs.nth(1).getAttribute("data-unit"))!];
  const firstText = ((await paragraphs.nth(0).textContent()) ?? "").slice(0, 40);

  // Leave out: the date, which this letter shows without storing it, and a paragraph.
  const date = letter.getByRole("group", { name: "Date" });
  const shownDate = ((await date.textContent()) ?? "").replace(/Edit.*$/, "").trim();
  await date.hover();
  await date.getByRole("button", { name: "Leave out" }).click();
  await expect(date).toHaveCount(0);
  await paragraphs.nth(1).hover();
  await paragraphs.nth(1).getByRole("button", { name: "Leave out" }).click();
  await expect(letter.locator(`[data-unit="${secondId}"]`)).toHaveCount(0);
  const note = page.getByRole("note").filter({ hasText: "Left out of this letter:" });
  await expect(note.getByRole("button", { name: /^Put back/ })).toHaveCount(2);
  // The PDF, which is also what the email attaches, is the letter as it is now.
  await page.waitForLoadState("networkidle");
  const without = await letterPdf();
  expect(without).not.toContain(shownDate);
  expect(without).toContain(firstText);

  // Put back: the paragraph is where it was.
  await note.getByRole("button", { name: /^Put back/ }).nth(1).click();
  await expect(paragraphs.nth(1)).toHaveAttribute("data-unit", secondId);

  // Add below the greeting: a paragraph the AI writes from one line.
  const greeting = letter.getByRole("group", { name: "Greeting" });
  await greeting.hover();
  await greeting.getByRole("button", { name: "Add below" }).click();
  const form = page.getByRole("form", { name: "A new paragraph" });
  await form.getByLabel("Paragraph").fill("why I want to move into payments");
  await form.getByRole("button", { name: "Write it" }).click();
  await expect(form).toHaveCount(0);
  await expect(paragraphs.nth(0)).toContainText("In short: why I want to move into payments", { timeout: 20_000 });
  await expect(paragraphs.nth(1)).toHaveAttribute("data-unit", firstId);

  // Move it down by keyboard, and back up by dragging.
  const added = (await paragraphs.nth(0).getAttribute("data-unit"))!;
  const mine = letter.locator(`[data-unit="${added}"]`);
  await mine.getByRole("button", { name: /^Move “.+” down$/ }).focus();
  await page.keyboard.press("Enter");
  await expect(paragraphs.nth(1)).toHaveAttribute("data-unit", added);
  await page.waitForLoadState("networkidle");
  await mine.hover();
  const handle = (await mine.getByTitle("Drag to move").boundingBox())!;
  const target = (await paragraphs.nth(0).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, target.y + 4, { steps: 10 });
  await page.mouse.up();
  await expect(paragraphs.nth(0)).toHaveAttribute("data-unit", added);
  await page.waitForLoadState("networkidle");

  await page.reload();
  await expect(paragraphs.nth(0)).toHaveAttribute("data-unit", added);
  await expect(letter.getByRole("group", { name: "Date" })).toHaveCount(0);
  expect(await letterPdf()).toContain("In short: why I want to move into payments");
});

test("goes back, from the history, to the resume as it was before parts were changed, added and moved by hand (E36-9)", async ({ page }) => {
  await resetData();
  [{ id }] = await sql<{ id: string }>(`SELECT id FROM "Application" WHERE company = 'Ledgerly' LIMIT 1`);
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });
  const roles = resume.locator('[data-unit^="experience:"]');
  const firstRole = (await roles.nth(0).getAttribute("data-unit"))!;

  // A title line, a new role, a move and a part left out.
  await roles.nth(0).hover();
  await roles.nth(0).getByRole("button", { name: "Details" }).click();
  await page.getByRole("form").getByLabel("Role", { exact: true }).fill("Principal Designer");
  await page.getByRole("form").getByRole("button", { name: "Save" }).click();
  await expect(roles.nth(0)).toContainText("Principal Designer");
  await resume.getByRole("heading", { name: "Experience" }).hover();
  await resume.getByRole("button", { name: "Add to Experience" }).click();
  await page.getByRole("form", { name: "Add to Experience" }).getByLabel("Role", { exact: true }).fill("Mentor");
  await page.getByRole("form", { name: "Add to Experience" }).getByRole("button", { name: "Add", exact: true }).click();
  const mentor = resume.getByRole("group", { name: "Mentor role" });
  await expect(mentor).toBeVisible();
  await mentor.getByRole("button", { name: /^Move “.+” up$/ }).focus();
  await page.keyboard.press("Enter");
  await page.waitForLoadState("networkidle");
  const summary = resume.locator('[data-unit="summary"]');
  await summary.hover();
  await summary.getByRole("button", { name: "Leave out" }).click();
  await expect(summary).toHaveCount(0);
  await page.waitForLoadState("networkidle");

  // The history says each in words, newest first.
  await page.getByRole("button", { name: /^History · v\d+$/ }).first().click();
  const changes = page.getByRole("list", { name: "Changes" });
  // The sample resume had no version yet, so the first change kept it as it was, as its first.
  await expect(changes.getByRole("listitem").filter({ hasText: "By hand" })).toHaveText([
    /Left out the summary/,
    /Moved the Mentor role/,
    /Added the Mentor role/,
    /Edited the details of the Northwind Logistics role/,
    /Resume v1 .*Kept it as it was/,
  ]);

  // Back to just after the title line was edited: no Mentor, the summary there, the title as edited.
  await changes.getByRole("listitem").filter({ hasText: "Edited the details" }).getByRole("button", { name: /^Go back to this/ }).click();
  await expect(page.getByText("Went back. What you had is in the history too.")).toBeVisible();
  await expect(summary).toBeVisible();
  await expect(resume.getByRole("group", { name: "Mentor role" })).toHaveCount(0);
  await expect(roles.nth(0)).toHaveAttribute("data-unit", firstRole);
  await expect(roles.nth(0)).toContainText("Principal Designer");

  // And to the first version, from before any of it: the title line is the profile's again.
  await page.getByRole("button", { name: /^History · v\d+$/ }).first().click();
  await changes.getByRole("listitem").filter({ hasText: "Resume v1" }).getByRole("button", { name: /^Go back to this/ }).click();
  await expect(roles.nth(0)).toContainText("Senior Product Designer");
  await expect(roles.nth(0)).not.toContainText("Principal Designer");
  await page.reload();
  await expect(roles.nth(0)).toContainText("Senior Product Designer");
  expect(await pdfText(page, id)).not.toContain("Principal Designer");
});

test("asks which version to keep when the profile changed a part that was edited on the resume (E36-10)", async ({ page }) => {
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });
  const role = resume.locator('[data-unit^="experience:"]').first();
  await role.hover();
  await role.getByRole("button", { name: "Details" }).click();
  await page.getByRole("form").getByLabel("Role", { exact: true }).fill("Principal Designer");
  await page.getByRole("form").getByRole("button", { name: "Save" }).click();
  await expect(role).toContainText("Principal Designer");
  await page.waitForLoadState("networkidle");

  // Meanwhile the profile changes the same role, and the phone number, which nobody edited here.
  await sql(`UPDATE "Experience" SET role = 'Head of Design' WHERE role = 'Senior Product Designer'`);
  await sql(`UPDATE "ProfileField" SET value = '+31 6 0000 0000' WHERE key = 'phone'`);
  await page.reload();
  await expect(resume).toContainText("+31 6 1234 5678");

  // Update from profile asks about the role, this resume's version next to the profile's.
  await page.getByRole("button", { name: /^Sections/ }).click();
  // In the menu: the part on the resume goes by the same name.
  const question = page.getByRole("dialog").getByRole("group", { name: "Northwind Logistics role" });
  await expect(question.getByRole("radio", { name: /This resume's.*Principal Designer, Northwind Logistics/ })).toBeChecked();
  await expect(question.getByRole("radio", { name: /Your profile's.*Head of Design, Northwind Logistics/ })).not.toBeChecked();

  // Keeping this resume's: the rest is brought up to date all the same.
  await page.getByRole("button", { name: "Update from profile" }).click();
  await expect(page.getByText("Updated from your profile.")).toBeVisible();
  await expect(resume).toContainText("+31 6 0000 0000");
  await expect(role).toContainText("Principal Designer");
  await page.waitForLoadState("networkidle");

  // It still differs, so it's asked again: the profile's this time, and then there's nothing left to ask.
  await question.getByRole("radio", { name: /Your profile's/ }).check();
  await page.getByRole("button", { name: "Update from profile" }).click();
  await expect(role).toContainText("Head of Design");
  await expect(role).not.toContainText("Principal Designer");
  await expect(question).toHaveCount(0);

  // Undo puts the role back as it was edited here.
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Put the resume back as it was.")).toBeVisible();
  await expect(role).toContainText("Principal Designer");
});

test("edits a title line on a resume that was sent, which keeps what it was sent with (E36-5)", async ({ page }) => {
  // Sent, and without its copy yet, as an application sent before this version is until the next start.
  await sql(`UPDATE "Application" SET status = 'SENT', "sentAt" = now(), frozen = NULL WHERE id = $1`, [id]);
  await page.goto(`/applications/${id}`);
  await page.waitForLoadState("networkidle");
  const resume = page.getByRole("article", { name: "Resume" });
  const degree = resume.locator('[data-unit^="education:"]').first();
  await degree.hover();
  await degree.getByRole("button", { name: "Details" }).click();
  const form = page.getByRole("form");
  await form.getByLabel("School").fill("Delft University of Technology");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(degree).toContainText("Delft University of Technology");
  expect(await pdfText(page, id)).toContain("Delft University of Technology");

  await page.getByRole("button", { name: /^Sections/ }).click();
  await expect(page.getByText(/^This resume was sent, so changes to your profile don't reach it\./)).toBeVisible();
});
