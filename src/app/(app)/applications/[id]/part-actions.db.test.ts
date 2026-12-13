import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { loadDocuments } from "@/lib/application-documents";
import { readFrozenCopy } from "@/lib/frozen-copy";
import { loadProfile } from "@/lib/profile-data";
import { createTestClient, resetDatabase, TEST_PROFILE_ID } from "@/test/db";

import { leaveOutUnit, setApplicationSections } from "./actions";
import { addEntryFromProfile, addPartToProfile, addResumeEntry, addResumeSection } from "./part-actions";

// The actions run against the test database, signed in.
const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ persistent: false, issuedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  unstable_rethrow: () => {},
}));
const prisma = () => db.client!;
afterAll(() => prisma().$disconnect());

const resume = [
  { id: "summary", label: "Summary", text: "Calm tools for complex work." },
  { id: "experience:e1", label: "Northwind role", text: "Led the portal" },
  { id: "skills", label: "Skills", text: "Figma" },
];
const dates = { startYear: 2024, startMonth: 2, endYear: null, endMonth: null, current: true };
const mentor = { line: { kind: "experience" as const, role: "Mentor", company: "Design Guild", descriptor: "", ...dates }, text: "- Mentored four designers\n\nRan portfolio reviews" };

beforeEach(async () => {
  await resetDatabase(prisma());
  await prisma().profileField.create({ data: { key: "name", value: "Jane" } });
  await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020, bullets: "Led the portal" } });
  await prisma().application.create({ data: { id: "app-1", title: "Designer at Ledgerly", company: "Ledgerly", documents: { create: [{ kind: "RESUME", units: resume }] } } });
});

const units = async () => (await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } } })).units as { id: string; label: string; text: string }[];
const copy = async () => readFrozenCopy((await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } })).frozen);
const ok = async <T,>(result: Promise<{ ok: true; data: T } | { ok: false; error: string }>): Promise<T> => {
  const settled = await result;
  if (!settled.ok) throw new Error(settled.error);
  return settled.data;
};

describe("adding an entry the profile doesn't have (E36-7)", () => {
  it("puts a role on the resume after the other roles, in the application's own copy, and nowhere in the profile", async () => {
    const added = await ok(addResumeEntry({ id: "app-1", section: "experience", ...mentor }));
    expect(added).toMatchObject({ label: "Design Guild role", inline: false });
    expect((await units()).map((unit) => unit.id)).toEqual(["summary", "experience:e1", added.unitId, "skills"]);
    // Its text as a role's: a bullet per line, without bullet characters.
    expect((await units()).find((unit) => unit.id === added.unitId)).toMatchObject({ label: "Design Guild role", text: "Mentored four designers\nRan portfolio reviews" });

    const held = await copy();
    expect(held?.added).toEqual([added.unitId]);
    expect(held?.edited).toEqual([]);
    expect(held?.profile.experience.map((role) => role.role)).toEqual(["Designer", "Mentor"]);
    expect(await prisma().experience.count()).toBe(1);

    // The resume draws it, from its copy.
    const { profile, ownCopy } = await loadDocuments("app-1");
    expect(ownCopy).toBe("edited");
    expect(profile.experience.at(-1)).toMatchObject({ role: "Mentor", company: "Design Guild", volunteering: false, ...dates });
  });

  it("starts a section the resume didn't have, such as a first certificate, and turns one back on that was removed", async () => {
    const line = { kind: "certification" as const, issuer: "Scrum Alliance", year: 2025, month: null, expiryYear: null, expiryMonth: null, credentialId: "", link: "" };
    await setApplicationSections({ id: "app-1", order: ["summary"], off: ["certifications"] });
    const added = await ok(addResumeEntry({ id: "app-1", section: "certifications", line, text: "Certified Scrum Master" }));
    expect((await units()).at(-1)).toMatchObject({ id: added.unitId, text: "Certified Scrum Master" });
    expect((await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).sections).toMatchObject({ off: [] });
    expect(await prisma().certification.count()).toBe(0);
  });

  it("can be left out like any other part", async () => {
    const added = await ok(addResumeEntry({ id: "app-1", section: "experience", ...mentor }));
    expect(await leaveOutUnit({ id: "app-1", unitId: added.unitId })).toMatchObject({ ok: true });
    expect((await units()).map((unit) => unit.id)).toEqual(["summary", "experience:e1", "skills"]);
    // The copy still holds it, for Put back.
    expect((await copy())?.profile.experience).toHaveLength(2);
  });

  it("needs something to show, a section that takes entries, and an application that's there", async () => {
    expect(await addResumeEntry({ id: "app-1", section: "experience", line: { ...mentor.line, role: "", company: "" }, text: "Did things" })).toMatchObject({ ok: false, error: expect.stringContaining("something to show") });
    expect(await addResumeEntry({ id: "app-1", section: "summary", line: null, text: "Hello" })).toMatchObject({ ok: false });
    expect(await addResumeEntry({ id: "app-1", section: "projects", ...mentor })).toMatchObject({ ok: false });
    expect(await addResumeEntry({ id: "gone", section: "experience", ...mentor })).toEqual({ ok: false, error: "That application no longer exists." });
    expect(await copy()).toBeNull();
    expect((await units()).map((unit) => unit.id)).toEqual(["summary", "experience:e1", "skills"]);
  });
});

describe("a section of the resume's own (E36-7)", () => {
  it("makes the section with its first item, in each of the three formats", async () => {
    const talks = await ok(addResumeSection({ id: "app-1", title: "Talks", format: "ENTRIES", entry: { line: { kind: "custom-entry", title: "Designing for dispatchers", subtitle: "UX Rotterdam", link: "", ...dates }, text: "40 people" } }));
    const awards = await ok(addResumeSection({ id: "app-1", title: "Awards", format: "LINES", entry: { line: { kind: "custom-line", link: "example.org/award" }, text: "Best Paper, CHI 2023" } }));
    const interests = await ok(addResumeSection({ id: "app-1", title: "Interests", format: "INLINE", entry: { line: null, text: "Climbing" } }));

    const held = await copy();
    expect(held?.profile.customSections.map((section) => [section.title, section.format, section.items.length])).toEqual([["Talks", "ENTRIES", 1], ["Awards", "LINES", 1], ["Interests", "INLINE", 1]]);
    expect(held?.added).toHaveLength(6);
    expect(held?.added).toEqual(expect.arrayContaining([talks.section, awards.section, interests.section]));
    expect((await units()).slice(-3)).toEqual([
      { id: talks.unitId, label: "Designing for dispatchers", text: "40 people" },
      { id: awards.unitId, label: expect.stringContaining("Best Paper"), text: "Best Paper, CHI 2023" },
      { id: interests.unitId, label: "Interests", text: "Climbing" },
    ]);
    expect(await prisma().customSection.count()).toBe(0);

    // More items go in as lines of the one inline part, or parts of their own.
    await ok(addResumeEntry({ id: "app-1", section: interests.section, line: null, text: "Chess" }));
    expect((await units()).find((unit) => unit.id === interests.unitId)?.text).toBe("Climbing\nChess");
    const second = await ok(addResumeEntry({ id: "app-1", section: awards.section, line: { kind: "custom-line", link: "" }, text: "Runner-up, Dutch Design Awards" }));
    const ids = (await units()).map((unit) => unit.id);
    expect(ids.indexOf(second.unitId)).toBe(ids.indexOf(awards.unitId) + 1);
  });

  it("needs a name, an item to show, and fields that fit the format", async () => {
    expect(await addResumeSection({ id: "app-1", title: " ", format: "INLINE", entry: { line: null, text: "Climbing" } })).toMatchObject({ ok: false });
    expect(await addResumeSection({ id: "app-1", title: "Interests", format: "INLINE", entry: { line: null, text: " " } })).toMatchObject({ ok: false });
    expect(await addResumeSection({ id: "app-1", title: "Interests", format: "ENTRIES", entry: { line: null, text: "Climbing" } })).toMatchObject({ ok: false });
    expect(await copy()).toBeNull();
  });
});

describe("adding an entry from the profile (E36-7)", () => {
  beforeEach(async () => {
    await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e2", role: "Lead", company: "Acme", startYear: 2024, bullets: "Built the team", sort: 1 } });
  });

  it("puts a role the profile has on a resume that doesn't, in the profile's own words", async () => {
    expect(await addEntryFromProfile({ id: "app-1", unitId: "experience:e2" })).toEqual({ ok: true, data: null });
    expect(await units()).toEqual([resume[0], resume[1], { id: "experience:e2", label: "Acme role", text: "Built the team" }, resume[2]]);
    // A draft that follows its profile needs no copy for that.
    expect(await copy()).toBeNull();
    // Twice is once.
    await addEntryFromProfile({ id: "app-1", unitId: "experience:e2" });
    expect(await units()).toHaveLength(4);
  });

  it("brings the entry into a resume's own copy, and leaves a part changed by hand as it is", async () => {
    await ok(addResumeEntry({ id: "app-1", section: "experience", ...mentor }));
    await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed since" } });
    await addEntryFromProfile({ id: "app-1", unitId: "experience:e2" });
    const held = await copy();
    expect(held?.profile.experience.map((role) => role.role)).toEqual(["Designer", "Mentor", "Lead"]);
    expect(held?.added).toHaveLength(1);
  });

  it("takes it off the list of what was left out", async () => {
    await addEntryFromProfile({ id: "app-1", unitId: "experience:e2" });
    await leaveOutUnit({ id: "app-1", unitId: "experience:e2" });
    await addEntryFromProfile({ id: "app-1", unitId: "experience:e2" });
    const row = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } }, select: { trimmed: true } });
    expect(row.trimmed).toBeNull();
    expect((await units()).filter((unit) => unit.id === "experience:e2")).toHaveLength(1);
  });

  it("refuses what the profile doesn't have", async () => {
    expect(await addEntryFromProfile({ id: "app-1", unitId: "experience:gone" })).toMatchObject({ ok: false });
    expect(await addEntryFromProfile({ id: "gone", unitId: "experience:e2" })).toMatchObject({ ok: false });
  });
});

describe("Add to my profile too (E36-7)", () => {
  it("copies a role the resume added into the profile, as the resume shows it, and it's the same entry from then on", async () => {
    const added = await ok(addResumeEntry({ id: "app-1", section: "volunteering", ...mentor }));
    const entryId = added.unitId.slice("experience:".length);
    // Its text was edited on the resume since.
    await prisma().document.update({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } }, data: { units: (await units()).map((unit) => (unit.id === added.unitId ? { ...unit, text: "Mentored six designers" } : unit)) } });

    expect(await addPartToProfile({ id: "app-1", unitId: added.unitId })).toEqual({ ok: true, data: null });
    const inProfile = (await loadProfile()).experience.find((role) => role.id === entryId);
    expect(inProfile).toMatchObject({ role: "Mentor", company: "Design Guild", volunteering: true, bullets: "Mentored six designers", ...dates });
    // No longer one of the parts only this resume has, and the rest of the copy is as it was.
    expect((await copy())?.added).toEqual([]);
    expect((await copy())?.profile.experience).toHaveLength(2);
    expect(await addPartToProfile({ id: "app-1", unitId: added.unitId })).toEqual({ ok: false, error: "That's in your profile already." });
  });

  it("copies each other kind, with its text where the profile keeps it", async () => {
    const certificate = await ok(addResumeEntry({ id: "app-1", section: "certifications", line: { kind: "certification", issuer: "Scrum Alliance", year: 2025, month: 3, expiryYear: null, expiryMonth: null, credentialId: "CSM-1", link: "" }, text: "Certified Scrum Master" }));
    const paper = await ok(addResumeEntry({ id: "app-1", section: "publications", line: { kind: "publication", link: "doi.org/10.1/x" }, text: "Doe, J. (2026). A paper." }));
    const degree = await ok(addResumeEntry({ id: "app-1", section: "education", line: { kind: "education", degree: "MBA", school: "Erasmus", ...dates }, text: "Cum laude" }));
    const project = await ok(addResumeEntry({ id: "app-1", section: "projects", line: { kind: "project", name: "Tidewater", link: "example.org", ...dates }, text: "Built it" }));
    for (const part of [certificate, paper, degree, project]) await ok(addPartToProfile({ id: "app-1", unitId: part.unitId }));

    const profile = await loadProfile();
    expect(profile.certifications).toEqual([expect.objectContaining({ name: "Certified Scrum Master", issuer: "Scrum Alliance", year: 2025, month: 3, credentialId: "CSM-1" })]);
    expect(profile.publications).toEqual([expect.objectContaining({ citation: "Doe, J. (2026). A paper.", link: "doi.org/10.1/x" })]);
    expect(profile.education).toEqual([expect.objectContaining({ degree: "MBA", school: "Erasmus", notes: "Cum laude" })]);
    expect(profile.projects).toEqual([expect.objectContaining({ name: "Tidewater", link: "example.org", bullets: "Built it" })]);
    expect((await copy())?.added).toEqual([]);
  });

  it("takes the section along when that's the resume's own too", async () => {
    const awards = await ok(addResumeSection({ id: "app-1", title: "Awards", format: "LINES", entry: { line: { kind: "custom-line", link: "example.org/award" }, text: "Best Paper, CHI 2023" } }));
    const second = await ok(addResumeEntry({ id: "app-1", section: awards.section, line: { kind: "custom-line", link: "" }, text: "Runner-up" }));
    await ok(addPartToProfile({ id: "app-1", unitId: awards.unitId }));
    const [section] = (await loadProfile()).customSections;
    expect(section).toMatchObject({ title: "Awards", format: "LINES", items: [expect.objectContaining({ title: "Best Paper, CHI 2023", link: "example.org/award" })] });
    // The other item is still the resume's alone, until it's added too, to the section the profile now has.
    expect((await copy())?.added).toEqual([second.unitId.replace("custom-line:", "custom-item:")]);
    await ok(addPartToProfile({ id: "app-1", unitId: second.unitId }));
    expect((await loadProfile()).customSections[0].items.map((item) => item.title)).toEqual(["Best Paper, CHI 2023", "Runner-up"]);
  });

  it("refuses a part the profile has already, and an application that's gone", async () => {
    expect(await addPartToProfile({ id: "app-1", unitId: "experience:e1" })).toEqual({ ok: false, error: "That's in your profile already." });
    expect(await addPartToProfile({ id: "gone", unitId: "experience:e1" })).toEqual({ ok: false, error: "That application no longer exists." });
  });
});
