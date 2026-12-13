import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { changeOwnCopy } from "@/lib/frozen-copy";
import { saveProfileSettings } from "@/lib/profiles";

import { applyStatusChange } from "@/lib/status-changes";
import { createTestClient, resetDatabase, TEST_PROFILE_ID } from "@/test/db";

import { addResumeEntry } from "./part-actions";
import {
  addApplicationSection,
  addMatchSkill,
  addNote,
  addLetterParagraph,
  editResumeHeader,
  editEntryDetails,
  moveUnit,
  forgetKnownGap,
  markKnownGap,
  deleteNote,
  followBaseSections,
  leaveOutUnit,
  listVersions,
  loadVersion,
  putBackTrimmed,
  restoreNote,
  restoreUnit,
  restoreVersion,
  goBackTo,
  saveUnit,
  sendMessage,
  setApplicationSections,
  setApplicationTheme,
  setFollowThemeLayout,
  setInterviewDate,
  startPreparing,
  tickPrep,
  updateInterview,
  addInterviewRound,
  saveOffer,
  startWritingMessage,
  saveMessageDraft,
  markMessageSent,
  setShowPhoto,
  startRegenerating,
  startWritingEmail,
  undoEmailRewrite,
  undoMessage,
  updateFromProfile,
  updateNote,
} from "./actions";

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
// The calendar's side is tested in src/lib/google; here it's off unless a test says otherwise.
const calendar = vi.hoisted(() => ({
  sync: vi.fn<(id: string) => Promise<{ inCalendar: boolean; eventLink: string | null }>>(async () => ({ inCalendar: false, eventLink: null })),
}));
vi.mock("@/lib/google/availability", () => ({ syncInterviewToCalendar: calendar.sync }));
const ai = vi.hoisted(() => ({ ready: true }));
vi.mock("@/lib/ai/config", () => ({ isAiConfigured: async () => ai.ready }));
// Jobs are queued for real, but don't run.
vi.mock("@/lib/jobs/runner", async (importOriginal) => {
  const runner = await importOriginal<typeof import("@/lib/jobs/runner")>();
  return {
    ...runner,
    startJob: vi.fn(async (definition: { type: string }, input: object, options: { key?: string; applicationId?: string }) => {
      const { prisma } = await import("@/lib/prisma");
      return (await prisma.job.create({ data: { type: definition.type, input, key: options.key, applicationId: options.applicationId } })).id;
    }),
  };
});

const prisma = () => db.client!;

/** Undo after a change by hand (E36-9): back to the version before it. */
const undo = (made: { undo: string | null }) => goBackTo({ id: "app-1", versionIds: [made.undo!] });

const resume = [
  { id: "summary", label: "Summary", text: "Calm tools for complex work.", unverified: ["40%"] },
  { id: "experience:e1", label: "Northwind role", text: "Led the portal\nBuilt the design system" },
];

beforeEach(async () => {
  ai.ready = true;
  await resetDatabase(prisma());
  await prisma().application.create({
    data: {
      id: "app-1",
      title: "Designer at Ledgerly",
      company: "Ledgerly",
      documents: { create: [{ kind: "RESUME", units: resume }] },
    },
  });
});

const units = async () =>
  (await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } } }))
    .units as typeof resume;
afterAll(() => prisma().$disconnect());

describe("setFollowThemeLayout (E8-2)", () => {
  it("saves the layout switch on the application", async () => {
    expect(await setFollowThemeLayout({ id: "app-1", follow: true })).toEqual({ ok: true, data: null });
    expect(await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).toMatchObject({ followThemeLayout: true });
  });

  it("says so when the application is gone", async () => {
    expect(await setFollowThemeLayout({ id: "gone", follow: true })).toEqual({ ok: false, error: "That application no longer exists." });
  });
});

describe("an application's sections (#297)", () => {
  const sectionsOf = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { sections: true } })).sections;
  const unitsOf = async () =>
    (await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } }, select: { units: true } })).units as { id: string; text: string }[];

  it("follows the base resume until it has its own order, and can go back", async () => {
    expect(await sectionsOf()).toBeNull();
    const order = ["skills", "summary"];
    expect(await setApplicationSections({ id: "app-1", order, off: ["projects"] })).toEqual({ ok: true, data: null });
    expect(await sectionsOf()).toEqual({ order, off: ["projects"] });
    await followBaseSections({ id: "app-1" });
    expect(await sectionsOf()).toBeNull();
  });

  it("keeps how it shows its links (E36-2), and goes back to labels when that's left out", async () => {
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [], links: "ADDRESS" });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [], links: "ADDRESS" });
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [] });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [] });
  });

  it("keeps whether it shows each entry's skills (E36-3), and follows the setting again when that's left out", async () => {
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [], entrySkills: false });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [], entrySkills: false });
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [], entrySkills: true });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [], entrySkills: true });
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [] });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [] });
  });

  it("keeps the headings it renamed (#339)", async () => {
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [], titles: { experience: "Relevant experience" } });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [], titles: { experience: "Relevant experience" } });
  });

  it("adds a section in the profile's own words, keeping what's there", async () => {
    await prisma().certification.create({ data: { profileId: TEST_PROFILE_ID, id: "c1", name: "Accessibility Specialist" } });
    expect(await addApplicationSection({ id: "app-1", key: "certifications" })).toEqual({ ok: true, data: null });
    const units = await unitsOf();
    expect(units.find((unit) => unit.id === "certification:c1")?.text).toBe("Accessibility Specialist");
    expect(units.find((unit) => unit.id === "summary")?.text).toBe("Calm tools for complex work.");
    // It didn't need an order of its own for that.
    expect(await sectionsOf()).toBeNull();
  });

  it("adds a section the resume removed, by turning it back on", async () => {
    await setApplicationSections({ id: "app-1", order: [], off: ["summary", "skills"] });
    await addApplicationSection({ id: "app-1", key: "summary" });
    expect(await sectionsOf()).toEqual({ order: [], off: ["skills"] });
    expect((await unitsOf()).find((unit) => unit.id === "summary")?.text).toBe("Calm tools for complex work.");
  });

  it("adds references by hand, whatever the setting says", async () => {
    await addApplicationSection({ id: "app-1", key: "references" });
    expect(await sectionsOf()).toMatchObject({ withReferences: true });
  });

  describe("on a sent resume (#299)", () => {
    const frozenProfile = async () => {
      const { frozen } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } });
      return (frozen as { profile: { certifications: { id: string }[]; basics: { name: string } } }).profile;
    };
    beforeEach(async () => {
      await prisma().profileField.create({ data: { key: "name", value: "Jane" } });
      await applyStatusChange(prisma(), "app-1", "SENT");
      await prisma().certification.create({ data: { profileId: TEST_PROFILE_ID, id: "c1", name: "Specialist" } });
      await prisma().profileField.update({ where: { key: "name" }, data: { value: "Changed" } });
    });

    it("gets a section only by Add, and only that section", async () => {
      expect((await frozenProfile()).certifications).toEqual([]);
      await addApplicationSection({ id: "app-1", key: "certifications" });
      expect((await frozenProfile()).certifications.map((entry) => entry.id)).toEqual(["c1"]);
      expect((await frozenProfile()).basics.name).toBe("Jane");
      expect((await unitsOf()).map((unit) => unit.id)).toContain("certification:c1");
    });

    it("takes a removed section back on without touching its copy", async () => {
      await setApplicationSections({ id: "app-1", order: [], off: ["summary"] });
      await addApplicationSection({ id: "app-1", key: "summary" });
      expect(await sectionsOf()).toEqual({ order: [], off: [] });
    });

    it("takes the base resume's order once, rather than following it", async () => {
      await saveProfileSettings(TEST_PROFILE_ID, { resumeSections: { order: ["skills"], off: [] } }, prisma());
      await followBaseSections({ id: "app-1" });
      expect(await sectionsOf()).toEqual({ order: ["skills"], off: [] });
    });
  });

  describe("Update from profile (#301)", () => {
    const copyName = async () => {
      const { frozen } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } });
      return (frozen as { profile: { basics: { name: string } } } | null)?.profile.basics.name;
    };
    beforeEach(async () => {
      await prisma().profileField.create({ data: { key: "name", value: "Jane" } });
    });

    it("brings the profile in on request, and Undo puts it back", async () => {
      await applyStatusChange(prisma(), "app-1", "SENT");
      await prisma().profileField.update({ where: { key: "name" }, data: { value: "Janet" } });
      expect(await copyName()).toBe("Jane");

      const result = await updateFromProfile({ id: "app-1" });
      expect(await copyName()).toBe("Janet");
      if (!result.ok || !result.data) throw new Error("not updated");
      expect((await unitsOf()).find((unit) => unit.id === "summary")?.text).toBe("Calm tools for complex work.");

      await undo(result.data);
      expect(await copyName()).toBe("Jane");
    });

    it("says when there's nothing to update", async () => {
      await applyStatusChange(prisma(), "app-1", "SENT");
      expect(await updateFromProfile({ id: "app-1" })).toEqual({ ok: true, data: null });
    });

    it("adds new items to a draft, which has no copy", async () => {
      await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020 } });
      await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e2", role: "Lead", company: "Acme", startYear: 2024, bullets: "Built the team" } });
      const result = await updateFromProfile({ id: "app-1" });
      if (!result.ok || !result.data) throw new Error("not updated");
      // A draft that follows its profile takes no copy of it for that.
      expect((await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).frozen).toBeNull();
      expect((await unitsOf()).find((unit) => unit.id === "experience:e2")?.text).toBe("Built the team");
      await undo(result.data);
      expect((await unitsOf()).map((unit) => unit.id)).not.toContain("experience:e2");
    });

    it("refuses an application that's gone", async () => {
      expect(await updateFromProfile({ id: "gone" })).toMatchObject({ ok: false });
    });

    it("brings a draft changed by hand up to date, except for what was changed on it (E36-4)", async () => {
      await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020 } });
      await changeOwnCopy("app-1", (profile) => ({ ...profile, experience: profile.experience.map((entry) => ({ ...entry, role: "Lead Designer" })) }), { edited: ["experience:e1"] });
      await prisma().experience.update({ where: { id: "e1" }, data: { role: "Head of Design" } });
      await prisma().profileField.update({ where: { key: "name" }, data: { value: "Janet" } });
      expect(await copyName()).toBe("Jane");

      const result = await updateFromProfile({ id: "app-1" });
      if (!result.ok || !result.data) throw new Error("not updated");
      expect(await copyName()).toBe("Janet");
      const { frozen } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } });
      expect(frozen).toMatchObject({ edited: ["experience:e1"], profile: { experience: [{ id: "e1", role: "Lead Designer" }] } });

      await undo(result.data);
      expect(await copyName()).toBe("Jane");
    });
  });

  describe("Update from profile, with parts edited by hand (E36-10)", () => {
    const line = { kind: "experience" as const, role: "Lead Designer", company: "Northwind", descriptor: "", startYear: 2020, startMonth: null, endYear: null, endMonth: null, current: false };
    const held = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } })).frozen as { edited: string[]; added: string[]; profile: { basics: { name: string; city: string }; experience: { id: string; role: string; company: string }[] } } | null;
    beforeEach(async () => {
      await prisma().profileField.createMany({ data: [{ key: "name", value: "Jane" }, { key: "city", value: "Rotterdam" }] });
      await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020 } });
      // Edited here: the header and the role's title line. Then the profile changed both, and the company too.
      await editResumeHeader({ id: "app-1", name: "Jane A. Doe", headline: "", email: "", phone: "", city: "Rotterdam", country: "", links: [] });
      await editEntryDetails({ id: "app-1", unitId: "experience:e1", line });
      await prisma().profileField.update({ where: { key: "name" }, data: { value: "Janet Doe" } });
      await prisma().profileField.update({ where: { key: "city" }, data: { value: "Utrecht" } });
      await prisma().experience.update({ where: { id: "e1" }, data: { role: "Head of Design", company: "Northwind Logistics" } });
    });

    it("keeps each part edited here unless it's taken from the profile, and brings the rest up to date", async () => {
      // Keeping both: nothing else is new, so there's nothing to update.
      expect(await updateFromProfile({ id: "app-1" })).toEqual({ ok: true, data: null });
      expect((await held())?.edited).toEqual(["header", "experience:e1"]);

      // The role from the profile, the header as edited here.
      const result = await updateFromProfile({ id: "app-1", take: ["experience:e1", "not-a-part"] });
      if (!result.ok || !result.data) throw new Error("not updated");
      expect(await held()).toMatchObject({
        edited: ["header"],
        profile: { basics: { name: "Jane A. Doe", city: "Rotterdam" }, experience: [{ id: "e1", role: "Head of Design", company: "Northwind Logistics" }] },
      });
      // The part is named after the profile's title line now, as a new resume's would be.
      expect((await unitsOf()).find((unit) => unit.id === "experience:e1")?.text).toBe("Led the portal\nBuilt the design system");

      // Undo puts both back as they were here.
      await undo(result.data);
      expect(await held()).toMatchObject({ edited: ["header", "experience:e1"], profile: { basics: { name: "Jane A. Doe" }, experience: [{ id: "e1", role: "Lead Designer", company: "Northwind" }] } });
    });

    it("takes the header from the profile too, and then the resume has nothing of its own left to ask about", async () => {
      await updateFromProfile({ id: "app-1", take: ["header", "experience:e1"] });
      expect(await held()).toMatchObject({ edited: [], profile: { basics: { name: "Janet Doe", city: "Utrecht" }, experience: [{ role: "Head of Design" }] } });
    });

    it("never touches a part the resume added", async () => {
      const added = await addResumeEntry({ id: "app-1", section: "experience", line: { ...line, role: "Mentor", company: "Design Guild" }, text: "Mentored four designers" });
      if (!added.ok) throw new Error(added.error);
      await updateFromProfile({ id: "app-1", take: ["header", "experience:e1", added.data.unitId] });
      expect((await held())?.added).toEqual([added.data.unitId]);
      expect((await held())?.profile.experience.map((role) => role.role)).toEqual(["Head of Design", "Mentor"]);
      expect((await unitsOf()).find((unit) => unit.id === added.data.unitId)?.text).toBe("Mentored four designers");
    });
  });

  it("lets a draft changed by hand follow the base resume's order again: only its profile is its own (E36-4)", async () => {
    await changeOwnCopy("app-1", (profile) => ({ ...profile, basics: { ...profile.basics, headline: "Designer" } }), { edited: ["header"] });
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [] });
    await followBaseSections({ id: "app-1" });
    expect(await sectionsOf()).toBeNull();
  });

  it("takes an added part off the list of what was left out", async () => {
    await prisma().certification.create({ data: { profileId: TEST_PROFILE_ID, id: "c1", name: "Specialist" } });
    await prisma().document.update({
      where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } },
      data: { trimmed: [{ kind: "unit", unit: { id: "certification:c1", label: "Specialist", text: "Specialist" }, index: 2 }] },
    });
    await addApplicationSection({ id: "app-1", key: "certifications" });
    const row = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } }, select: { trimmed: true } });
    expect(row.trimmed).toBeNull();
  });
});

describe("setApplicationTheme (#226)", () => {
  const themeOf = async () =>
    Object.fromEntries(
      (await prisma().document.findMany({ where: { applicationId: "app-1" }, select: { kind: true, themeId: true } })).map((row) => [row.kind, row.themeId]),
    );

  beforeEach(async () => {
    const font = { headFont: "GARAMOND", bodyFont: "GARAMOND", accent: "#1d1c1a" } as const;
    await prisma().theme.createMany({ data: [{ id: "editorial", name: "Editorial", ...font }, { id: "classic", name: "Classic", ...font }] });
    await prisma().document.updateMany({ where: { applicationId: "app-1" }, data: { themeId: "editorial" } });
    await prisma().document.createMany({
      data: [
        { applicationId: "app-1", kind: "COVER_LETTER", units: [], themeId: null },
        { applicationId: "app-1", kind: "EMAIL", units: [] },
      ],
    });
  });

  it("gives the resume and the cover letter the theme, whatever they had, and leaves their text alone", async () => {
    expect(await setApplicationTheme({ id: "app-1", themeId: "classic" })).toEqual({ ok: true, data: null });
    expect(await themeOf()).toEqual({ RESUME: "classic", COVER_LETTER: "classic", EMAIL: null });
    expect(await units()).toEqual(resume);
  });

  it("says so when the theme or the application is gone", async () => {
    expect(await setApplicationTheme({ id: "app-1", themeId: "deleted" })).toEqual({
      ok: false,
      error: "That theme doesn't exist anymore. Reload the page to see your themes.",
    });
    expect(await setApplicationTheme({ id: "gone", themeId: "classic" })).toEqual({ ok: false, error: "That application no longer exists." });
    expect(await themeOf()).toEqual({ RESUME: "editorial", COVER_LETTER: null, EMAIL: null });
  });
});

describe("editing the header and a title line on a resume (E36-5)", () => {
  const header = { name: "Jane A. Doe", headline: "Product Designer", email: "jane.doe@example.com", phone: "", city: "Utrecht", country: "Netherlands", links: [{ label: "", url: "github.com/janedoe-example" }] };
  const role = { kind: "experience" as const, role: "Lead Designer", company: "Northwind Logistics", descriptor: "Freight platform", startYear: 2020, startMonth: 3, endYear: null, endMonth: null, current: true };
  const copy = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } })).frozen as { edited: string[]; profile: { basics: Record<string, unknown>; experience: { role: string; company: string }[] } } | null;
  beforeEach(async () => {
    await prisma().profileField.createMany({ data: [{ key: "name", value: "Jane" }, { key: "city", value: "Rotterdam" }] });
    await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020, bullets: "Led the portal" } });
  });

  it("changes the header on the application alone, and Undo lets it follow the profile again", async () => {
    const result = await editResumeHeader({ id: "app-1", ...header });
    if (!result.ok || !result.data) throw new Error("not changed");
    expect((await copy())?.edited).toEqual(["header"]);
    expect((await copy())?.profile.basics).toMatchObject({ name: "Jane A. Doe", city: "Utrecht", links: [{ label: "GitHub", url: "github.com/janedoe-example" }] });
    // The profile is as it was.
    expect(await prisma().profileField.findMany({ select: { key: true, value: true }, orderBy: { key: "asc" } })).toEqual([{ key: "city", value: "Rotterdam" }, { key: "name", value: "Jane" }]);

    expect(await undo(result.data)).toEqual({ ok: true, data: ["RESUME"] });
    expect(await copy()).toBeNull();
  });

  it("takes no copy when nothing was changed", async () => {
    expect(await editResumeHeader({ id: "app-1", name: "Jane", headline: "", email: "", phone: "", city: "Rotterdam", country: "", links: [] })).toEqual({ ok: true, data: null });
    expect(await copy()).toBeNull();
    const now = { kind: "experience" as const, role: "Designer", company: "Northwind", descriptor: "", startYear: 2020, startMonth: null, endYear: null, endMonth: null, current: false };
    expect(await editEntryDetails({ id: "app-1", unitId: "experience:e1", line: now })).toEqual({ ok: true, data: null });
    expect(await copy()).toBeNull();
  });

  it("changes a role's title line, keeps its text, and names the part after it", async () => {
    const result = await editEntryDetails({ id: "app-1", unitId: "experience:e1", line: role });
    if (!result.ok || !result.data) throw new Error("not changed");
    expect(await copy()).toMatchObject({ edited: ["experience:e1"], profile: { experience: [{ role: "Lead Designer", company: "Northwind Logistics", bullets: "Led the portal" }] } });
    expect((await prisma().experience.findUniqueOrThrow({ where: { id: "e1" } })).role).toBe("Designer");
    expect((await units()).find((unit) => unit.id === "experience:e1")).toMatchObject({ label: "Northwind Logistics role", text: "Led the portal\nBuilt the design system" });

    await undo(result.data);
    expect(await copy()).toBeNull();
    expect((await units()).find((unit) => unit.id === "experience:e1")?.label).toBe("Northwind role");
  });

  it("works the same on a resume that was sent, and keeps what it was sent with", async () => {
    await applyStatusChange(prisma(), "app-1", "SENT");
    await prisma().experience.update({ where: { id: "e1" }, data: { company: "Renamed since" } });
    const result = await editEntryDetails({ id: "app-1", unitId: "experience:e1", line: role });
    if (!result.ok || !result.data) throw new Error("not changed");
    expect(await copy()).toMatchObject({ edited: ["experience:e1"], paper: "A4", profile: { basics: { name: "Jane" }, experience: [{ role: "Lead Designer" }] } });
    await undo(result.data);
    expect(await copy()).toMatchObject({ edited: [], paper: "A4", profile: { experience: [{ role: "Designer", company: "Northwind" }] } });
  });

  it("refuses an entry that's gone, a line of another kind, and an application that's gone", async () => {
    expect(await editEntryDetails({ id: "app-1", unitId: "experience:gone", line: role })).toMatchObject({ ok: false, error: expect.stringContaining("no longer exists") });
    expect(await editEntryDetails({ id: "app-1", unitId: "experience:e1", line: { kind: "publication", link: "example.org" } })).toMatchObject({ ok: false });
    expect(await copy()).toBeNull();
    expect(await editResumeHeader({ id: "gone", ...header })).toEqual({ ok: false, error: "That application no longer exists." });
  });
});

describe("an entry's skills and its place on a resume (E36-6)", () => {
  const line = { kind: "experience" as const, role: "Designer", company: "Northwind", descriptor: "", startYear: 2020, startMonth: null, endYear: null, endMonth: null, current: false };
  const sectionsOf = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { sections: true } })).sections;
  const order = async () => (await units()).map((unit) => unit.id);
  beforeEach(async () => {
    await prisma().skill.createMany({ data: ["Figma", "Research", "Prototyping"].map((name, sort) => ({ profileId: TEST_PROFILE_ID, id: name.toLowerCase(), name, sort })) });
    await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020, skills: { create: [{ skillId: "figma" }, { skillId: "research" }, { skillId: "prototyping" }] } } });
    await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e2", role: "Intern", company: "Brik", startYear: 2018, sort: 1 } });
    await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e3", role: "Junior", company: "Fieldnote", startYear: 2019, sort: 2 } });
    await prisma().document.update({
      where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } },
      data: { units: [...resume, { id: "experience:e2", label: "Brik role", text: "Built sites" }, { id: "skills", label: "Skills", text: "Figma" }, { id: "experience:e3", label: "Fieldnote role", text: "Ran research" }] },
    });
  });

  it("keeps which skills a role's line shows with the resume's sections, and leaves the profile's links alone", async () => {
    const links = async () => (await prisma().experienceSkill.findMany({ where: { experienceId: "e1" }, select: { skillId: true } })).map((link) => link.skillId).sort();
    const pool = await links();
    const result = await editEntryDetails({ id: "app-1", unitId: "experience:e1", line, skills: ["prototyping", "figma", "not-its-skill"] });
    if (!result.ok || !result.data) throw new Error("not changed");
    // The title line is as it was, so the resume took no copy of the profile.
    expect(result.data).toEqual({ undo: expect.any(String) });
    expect((await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).frozen).toBeNull();
    expect(await sectionsOf()).toMatchObject({ skillsOf: { "experience:e1": ["prototyping", "figma"] }, order: expect.arrayContaining(["summary"]) });
    expect(await links()).toEqual(pool);
    expect(pool).toHaveLength(3);

    // The Sections menu doesn't know about them, and keeps them.
    await setApplicationSections({ id: "app-1", order: ["summary"], off: [] });
    expect(await sectionsOf()).toEqual({ order: ["summary"], off: [], skillsOf: { "experience:e1": ["prototyping", "figma"] } });
  });

  it("keeps no choice when it's all of them in the entry's own order, and Undo puts the sections back", async () => {
    const all = (await loadedSkills("e1"));
    expect(await editEntryDetails({ id: "app-1", unitId: "experience:e1", line, skills: all })).toEqual({ ok: true, data: null });
    expect(await sectionsOf()).toBeNull();

    const result = await editEntryDetails({ id: "app-1", unitId: "experience:e1", line, skills: [all[1]] });
    if (!result.ok || !result.data) throw new Error("not changed");
    await editEntryDetails({ id: "app-1", unitId: "experience:e1", line, skills: all });
    expect(await sectionsOf()).not.toHaveProperty("skillsOf");

    await editEntryDetails({ id: "app-1", unitId: "experience:e1", line, skills: [all[1]] });
    await undo(result.data);
    // Back to the entry's own skills: this resume has no choice of its own for it.
    expect(await sectionsOf()).not.toHaveProperty("skillsOf");
  });

  it("changes the title line and the skills together, and Undo takes both back", async () => {
    const result = await editEntryDetails({ id: "app-1", unitId: "experience:e1", line: { ...line, role: "Lead Designer" }, skills: ["figma"] });
    if (!result.ok || !result.data) throw new Error("not changed");
    expect(await sectionsOf()).toMatchObject({ skillsOf: { "experience:e1": ["figma"] } });
    await undo(result.data);
    expect(await sectionsOf()).not.toHaveProperty("skillsOf");
    expect((await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).frozen).toBeNull();
  });

  it("moves a role among the roles, wherever the other parts are, and back", async () => {
    expect(await order()).toEqual(["summary", "experience:e1", "experience:e2", "skills", "experience:e3"]);
    const up = await moveUnit({ id: "app-1", unitId: "experience:e3", before: "experience:e1" });
    expect(up).toEqual({ ok: true, data: { followed: null } });
    expect(await order()).toEqual(["summary", "experience:e3", "experience:e1", "experience:e2", "skills"]);
    // To the end of its section, and back before the role that followed it.
    const down = await moveUnit({ id: "app-1", unitId: "experience:e3", before: null });
    expect(down).toEqual({ ok: true, data: { followed: "experience:e1" } });
    expect(await order()).toEqual(["summary", "experience:e1", "experience:e2", "experience:e3", "skills"]);
    await moveUnit({ id: "app-1", unitId: "experience:e3", before: "experience:e1" });
    expect(await order()).toEqual(["summary", "experience:e3", "experience:e1", "experience:e2", "skills"]);
    // The text of each part is as it was.
    expect((await units()).find((unit) => unit.id === "experience:e1")?.text).toBe("Led the portal\nBuilt the design system");
  });

  it("has nothing to do where it already is, and never leaves its section", async () => {
    expect(await moveUnit({ id: "app-1", unitId: "experience:e1", before: "experience:e2" })).toEqual({ ok: true, data: null });
    expect(await moveUnit({ id: "app-1", unitId: "experience:e1", before: "skills" })).toMatchObject({ ok: false });
    expect(await moveUnit({ id: "app-1", unitId: "experience:gone", before: null })).toMatchObject({ ok: false });
    expect(await moveUnit({ id: "gone", unitId: "experience:e1", before: null })).toEqual({ ok: false, error: "That application no longer exists." });
    expect(await order()).toEqual(["summary", "experience:e1", "experience:e2", "skills", "experience:e3"]);
  });
});

/** A role's skills as the profile has them, in its order. */
async function loadedSkills(roleId: string): Promise<string[]> {
  const { loadProfile } = await import("@/lib/profile-data");
  return (await loadProfile()).experience.find((role) => role.id === roleId)!.skillIds;
}

describe("a cover letter's parts (E36-8)", () => {
  const letter = [
    { id: "sender", label: "Sender", text: "Jane Doe\njane.doe@example.com" },
    { id: "date", label: "Date", text: "28 September 2026" },
    { id: "greeting", label: "Greeting", text: "Dear Ledgerly team," },
    { id: "paragraph:1", label: "Opening", text: "I'd love to join Ledgerly." },
    { id: "paragraph:2", label: "Why me", text: "I've built design systems." },
    { id: "paragraph:3", label: "Closing", text: "Let's talk." },
    { id: "sign-off", label: "Sign-off", text: "Warm regards," },
    { id: "signature", label: "Signature", text: "Jane Doe" },
  ];
  const row = () => prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "COVER_LETTER" } } });
  const ids = async () => ((await row()).units as { id: string }[]).map((unit) => unit.id);
  beforeEach(async () => {
    await prisma().document.create({ data: { applicationId: "app-1", kind: "COVER_LETTER", units: letter } });
  });

  it("leaves out any part, the date and the greeting included, and puts it back in its place", async () => {
    const date = await leaveOutUnit({ id: "app-1", unitId: "date", document: "COVER_LETTER" });
    const middle = await leaveOutUnit({ id: "app-1", unitId: "paragraph:2", document: "COVER_LETTER" });
    await leaveOutUnit({ id: "app-1", unitId: "greeting", document: "COVER_LETTER" });
    expect(await ids()).toEqual(["sender", "paragraph:1", "paragraph:3", "sign-off", "signature"]);
    expect(((await row()).trimmed as { unit: { id: string }; byHand: boolean }[]).map((cut) => [cut.unit.id, cut.byHand])).toEqual([["date", true], ["paragraph:2", true], ["greeting", true]]);
    // The resume's list is its own.
    expect((await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } } })).trimmed).toBeNull();

    if (!date.ok || !middle.ok) throw new Error("not left out");
    await putBackTrimmed({ id: "app-1", index: middle.data.index, document: "COVER_LETTER" });
    expect(await ids()).toEqual(["sender", "paragraph:1", "paragraph:2", "paragraph:3", "sign-off", "signature"]);
    await putBackTrimmed({ id: "app-1", index: date.data.index, document: "COVER_LETTER" });
    expect(await ids()).toEqual(["sender", "date", "paragraph:1", "paragraph:2", "paragraph:3", "sign-off", "signature"]);
    await putBackTrimmed({ id: "app-1", index: 0, document: "COVER_LETTER" });
    expect(await ids()).toEqual(letter.map((unit) => unit.id));
    expect((await row()).trimmed).toBeNull();
  });

  it("leaves out a part an older letter only shows, with the text it showed", async () => {
    await prisma().document.update({ where: { applicationId_kind: { applicationId: "app-1", kind: "COVER_LETTER" } }, data: { units: letter.filter((unit) => unit.id.startsWith("paragraph:")) } });
    expect(await leaveOutUnit({ id: "app-1", unitId: "recipient", document: "COVER_LETTER", shown: "Ledgerly · Hiring team" })).toMatchObject({ ok: true });
    expect((await row()).trimmed).toEqual([{ kind: "unit", unit: { id: "recipient", label: "Recipient", text: "Ledgerly · Hiring team" }, index: 0, byHand: true }]);
    // Once is enough, and only a letter's own parts can be left out that way.
    expect(await leaveOutUnit({ id: "app-1", unitId: "recipient", document: "COVER_LETTER", shown: "Ledgerly · Hiring team" })).toMatchObject({ ok: false });
    expect(await leaveOutUnit({ id: "app-1", unitId: "paragraph:9", document: "COVER_LETTER", shown: "?" })).toMatchObject({ ok: false });
    await putBackTrimmed({ id: "app-1", index: 0, document: "COVER_LETTER" });
    expect(await ids()).toEqual(["recipient", "paragraph:1", "paragraph:2", "paragraph:3"]);
  });

  it("adds a paragraph right below the greeting or another paragraph", async () => {
    const first = await addLetterParagraph({ id: "app-1", after: "greeting", text: "  I've used Ledgerly since 2022. " });
    if (!first.ok) throw new Error(first.error);
    expect(first.data.unitId).toMatch(/^paragraph:/);
    expect(await ids()).toEqual(["sender", "date", "greeting", first.data.unitId, "paragraph:1", "paragraph:2", "paragraph:3", "sign-off", "signature"]);
    expect(((await row()).units as { id: string; label: string; text: string }[]).find((unit) => unit.id === first.data.unitId)).toEqual({ id: first.data.unitId, label: "Paragraph", text: "I've used Ledgerly since 2022." });

    const last = await addLetterParagraph({ id: "app-1", after: "paragraph:3", text: "P.S. I'm free from January." });
    if (!last.ok) throw new Error(last.error);
    expect((await ids()).slice(-4)).toEqual(["paragraph:3", last.data.unitId, "sign-off", "signature"]);
    expect(await addLetterParagraph({ id: "app-1", after: "greeting", text: " " })).toMatchObject({ ok: false });
    expect(await addLetterParagraph({ id: "gone", after: "greeting", text: "Hello" })).toMatchObject({ ok: false });
  });

  it("moves a paragraph among the paragraphs, and nothing else of the letter", async () => {
    expect(await moveUnit({ id: "app-1", document: "COVER_LETTER", unitId: "paragraph:3", before: "paragraph:1" })).toEqual({ ok: true, data: { followed: null } });
    expect(await ids()).toEqual(["sender", "date", "greeting", "paragraph:3", "paragraph:1", "paragraph:2", "sign-off", "signature"]);
    expect(await moveUnit({ id: "app-1", document: "COVER_LETTER", unitId: "paragraph:3", before: null })).toEqual({ ok: true, data: { followed: "paragraph:1" } });
    expect(await ids()).toEqual(letter.map((unit) => unit.id));
    expect(await moveUnit({ id: "app-1", document: "COVER_LETTER", unitId: "greeting", before: "paragraph:1" })).toMatchObject({ ok: false });
    expect(await moveUnit({ id: "app-1", document: "COVER_LETTER", unitId: "paragraph:1", before: "sign-off" })).toMatchObject({ ok: false });
    expect(await ids()).toEqual(letter.map((unit) => unit.id));
  });
});

describe("setApplicationTheme on a draft changed by hand (E36-4)", () => {
  it("changes its documents' theme, and its copy holds none until it's sent", async () => {
    const font = { headFont: "GARAMOND", bodyFont: "GARAMOND", accent: "#1d1c1a" } as const;
    await prisma().theme.createMany({ data: [{ id: "editorial", name: "Editorial", ...font }, { id: "classic", name: "Classic", ...font }] });
    await changeOwnCopy("app-1", (profile) => ({ ...profile, basics: { ...profile.basics, headline: "Designer" } }), { edited: ["header"] });
    await setApplicationTheme({ id: "app-1", themeId: "classic" });
    const { frozen } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } });
    expect(frozen).not.toHaveProperty("themes");
    expect(await prisma().document.findMany({ where: { applicationId: "app-1" }, select: { themeId: true } })).toEqual([{ themeId: "classic" }]);
  });
});

describe("setApplicationTheme on a sent resume (#299)", () => {
  it("changes the theme it's drawn in, which editing the theme doesn't", async () => {
    const font = { headFont: "GARAMOND", bodyFont: "GARAMOND", accent: "#1d1c1a" } as const;
    await prisma().theme.createMany({ data: [{ id: "editorial", name: "Editorial", ...font }, { id: "classic", name: "Classic", ...font }] });
    await applyStatusChange(prisma(), "app-1", "SENT");
    await setApplicationTheme({ id: "app-1", themeId: "classic" });
    const { frozen } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } });
    expect(frozen).toMatchObject({ themes: { RESUME: { id: "classic" }, COVER_LETTER: { id: "classic" } } });
  });
});

describe("setShowPhoto (#224)", () => {
  it("saves the photo switch on the application, which follows the profile until then", async () => {
    const showPhoto = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).showPhoto;
    expect(await showPhoto()).toBeNull();
    expect(await setShowPhoto({ id: "app-1", show: false })).toEqual({ ok: true, data: null });
    expect(await showPhoto()).toBe(false);
    await setShowPhoto({ id: "app-1", show: true });
    expect(await showPhoto()).toBe(true);
  });

  it("says so when the application is gone", async () => {
    expect(await setShowPhoto({ id: "gone", show: true })).toEqual({ ok: false, error: "That application no longer exists." });
  });
});

describe("setInterviewDate (E9-9)", () => {
  const saved = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).nextInterviewAt;

  it("saves the next interview, and removes it", async () => {
    expect(await setInterviewDate({ id: "app-1", at: "2026-10-01T12:00:00.000Z" })).toEqual({
      ok: true,
      data: null,
      toast: "Interview date saved. It'll show on your dashboard.",
    });
    expect(await saved()).toEqual(new Date("2026-10-01T12:00:00Z"));
    expect(await setInterviewDate({ id: "app-1", at: null })).toMatchObject({ ok: true, toast: "Interview date removed." });
    expect(await saved()).toBeNull();
  });

  it("says when the calendar followed, and when it couldn't", async () => {
    const { GoogleError } = await import("@/lib/google/errors");
    calendar.sync.mockResolvedValueOnce({ inCalendar: true, eventLink: "https://calendar.google.com/event?eid=1" });
    expect(await setInterviewDate({ id: "app-1", at: "2026-10-01T12:00:00.000Z" })).toMatchObject({ ok: true, toast: "Interview date saved, in your calendar too." });
    expect(calendar.sync).toHaveBeenLastCalledWith("app-1");
    calendar.sync.mockResolvedValueOnce({ inCalendar: true, eventLink: null });
    expect(await setInterviewDate({ id: "app-1", at: null })).toMatchObject({ ok: true, toast: "Interview date removed, from your calendar too." });
    calendar.sync.mockRejectedValueOnce(new GoogleError("unavailable", "Couldn't reach Google. Try again in a moment."));
    expect(await setInterviewDate({ id: "app-1", at: "2026-10-02T12:00:00.000Z" })).toMatchObject({
      ok: true,
      toast: "Interview date saved, but your calendar wasn't changed: Couldn't reach Google. Try again in a moment.",
    });
    expect(await saved()).toEqual(new Date("2026-10-02T12:00:00Z"));
  });

  it("refuses what isn't a moment, and says so when the application is gone", async () => {
    expect(await setInterviewDate({ id: "app-1", at: "next Tuesday" })).toMatchObject({ ok: false });
    expect(await saved()).toBeNull();
    expect(await setInterviewDate({ id: "gone", at: null })).toEqual({ ok: false, error: "That application no longer exists." });
  });
});

describe("saveUnit (E8-3)", () => {
  const edit = { id: "app-1", document: "RESUME" as const, unitId: "summary", expected: "Calm tools for complex work." };

  it("saves the text and drops the fact guard's hints", async () => {
    expect(await saveUnit({ ...edit, text: "  Calm, clear tools.  " })).toEqual({ ok: true, data: { text: "Calm, clear tools." } });
    expect(await units()).toEqual([{ id: "summary", label: "Summary", text: "Calm, clear tools." }, resume[1]]);
  });

  it("keeps a role's bullets one per line, without bullet characters", async () => {
    const result = await saveUnit({ ...edit, unitId: "experience:e1", expected: resume[1].text, text: "- Led the portal\n\n• Built the design system\n" });
    expect(result).toEqual({ ok: true, data: { text: "Led the portal\nBuilt the design system" } });
  });

  it("refuses to overwrite a change made while editing", async () => {
    const result = await saveUnit({ ...edit, expected: "What the editor started from", text: "Mine" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/^This part changed while you were editing it/) });
    expect(await units()).toEqual(resume);
  });

  it("refuses an empty text", async () => {
    expect(await saveUnit({ ...edit, text: "  " })).toEqual({ ok: false, error: "Write something first, or cancel to keep it as it was." });
  });

  it("says so when the part is gone", async () => {
    expect(await saveUnit({ ...edit, unitId: "education:x", text: "Hi" })).toMatchObject({ ok: false, error: expect.stringMatching(/no longer exists/) });
  });

  it("stores a frame part an older letter only showed, in reading order (E8-11)", async () => {
    const letter = [
      { id: "paragraph:1", label: "Opening", text: "Ich bewerbe mich." },
      { id: "sign-off", label: "Sign-off", text: "Mit freundlichen Grüßen" },
    ];
    await prisma().document.create({ data: { applicationId: "app-1", kind: "COVER_LETTER", units: letter } });
    const greeting = { id: "app-1", document: "COVER_LETTER" as const, unitId: "greeting", expected: "Dear Ledgerly team,", text: " Sehr geehrtes Ledgerly-Team, " };
    expect(await saveUnit(greeting)).toEqual({ ok: true, data: { text: "Sehr geehrtes Ledgerly-Team," } });
    expect(await saveUnit({ ...greeting, unitId: "signature", expected: "Your name", text: "Jane Doe" })).toMatchObject({ ok: true });
    const stored = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "COVER_LETTER" } } });
    expect(stored.units).toEqual([
      { id: "greeting", label: "Greeting", text: "Sehr geehrtes Ledgerly-Team," },
      ...letter,
      { id: "signature", label: "Signature", text: "Jane Doe" },
    ]);
    // Only the letter's frame: anything else that's missing is gone.
    expect(await saveUnit({ ...greeting, unitId: "paragraph:9" })).toMatchObject({ ok: false, error: expect.stringMatching(/no longer exists/) });
  });
});

describe("startRegenerating (E8-4)", () => {
  it("rewrites the unit in the background, from its current text", async () => {
    const result = await startRegenerating({ id: "app-1", document: "RESUME", unitId: "summary" });
    expect(result.ok).toBe(true);
    const job = await prisma().job.findUniqueOrThrow({ where: { id: result.ok ? result.data : "" } });
    expect(job).toMatchObject({
      type: "regenerate-unit",
      key: "units:app-1",
      applicationId: "app-1",
      input: { applicationId: "app-1", document: "RESUME", unitId: "summary", from: resume[0].text },
    });
  });

  it("follows the rewrite already under way", async () => {
    const first = await startRegenerating({ id: "app-1", document: "RESUME", unitId: "summary" });
    const again = await startRegenerating({ id: "app-1", document: "RESUME", unitId: "summary" });
    const other = await startRegenerating({ id: "app-1", document: "RESUME", unitId: "experience:e1" });
    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it("says so when the part is gone", async () => {
    expect(await startRegenerating({ id: "app-1", document: "COVER_LETTER", unitId: "paragraph:1" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no longer exists/),
    });
  });

  it("stores the greeting an older letter only showed, then rewrites it (E8-11)", async () => {
    await prisma().document.create({ data: { applicationId: "app-1", kind: "COVER_LETTER", units: [{ id: "paragraph:1", label: "Opening", text: "Ich bewerbe mich." }] } });
    const result = await startRegenerating({ id: "app-1", document: "COVER_LETTER", unitId: "greeting", shown: "Dear Ledgerly team," });
    expect(result.ok).toBe(true);
    const letter = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "COVER_LETTER" } } });
    expect(letter.units).toEqual([{ id: "greeting", label: "Greeting", text: "Dear Ledgerly team," }, { id: "paragraph:1", label: "Opening", text: "Ich bewerbe mich." }]);
    expect(await prisma().job.findUniqueOrThrow({ where: { id: result.ok ? result.data : "" } })).toMatchObject({ input: { unitId: "greeting", from: "Dear Ledgerly team," } });
  });

  it("leaves the letter's sender, date and signature to editing (E8-11)", async () => {
    for (const unitId of ["sender", "date", "signature"]) {
      expect(await startRegenerating({ id: "app-1", document: "COVER_LETTER", unitId })).toEqual({ ok: false, error: "This part isn't written by the AI. Edit it instead." });
    }
  });

  it("leaves a resume's certifications and publications as written (#293, #218)", async () => {
    expect(await startRegenerating({ id: "app-1", document: "RESUME", unitId: "certification:c1" })).toEqual({ ok: false, error: "A certification stays as you wrote it. Edit it instead." });
    expect(await startRegenerating({ id: "app-1", document: "RESUME", unitId: "publication:u1" })).toEqual({ ok: false, error: "A publication stays as you wrote it. Edit it instead." });
  });

  it("leaves the email's recipient to editing", async () => {
    await prisma().document.create({ data: { applicationId: "app-1", kind: "EMAIL", units: [{ id: "to", label: "Recipient", text: "john@example.com" }] } });
    expect(await startRegenerating({ id: "app-1", document: "EMAIL", unitId: "to" })).toEqual({ ok: false, error: "This part isn't written by the AI. Edit it instead." });
  });
});

describe("restoreUnit (E8-4)", () => {
  const undo = { id: "app-1", document: "RESUME" as const, unitId: "summary", text: "The old one.", unverified: ["2019"] };

  it("puts the previous version back", async () => {
    expect(await restoreUnit({ ...undo, expected: resume[0].text })).toEqual({ ok: true, data: null });
    expect((await units())[0]).toEqual({ id: "summary", label: "Summary", text: "The old one.", unverified: ["2019"] });
  });

  it("refuses when it changed again since", async () => {
    expect(await restoreUnit({ ...undo, expected: "The rewrite" })).toEqual({
      ok: false,
      error: "It's been changed again since, so this can't be undone.",
    });
    expect(await units()).toEqual(resume);
  });
});

describe("sendMessage (E8-5)", () => {
  const messages = () => prisma().chatMessage.findMany({ where: { applicationId: "app-1" }, orderBy: { createdAt: "asc" } });

  it("saves the message and starts the reply", async () => {
    const result = await sendMessage({ id: "app-1", text: " Shorter, please ", viewing: "RESUME", target: { document: "RESUME", unitId: "summary" } });
    expect(result.ok).toBe(true);
    const [message] = await messages();
    expect(message).toMatchObject({ role: "USER", text: "Shorter, please", targetUnit: "Summary" });
    const job = await prisma().job.findUniqueOrThrow({ where: { id: result.ok && result.data.jobId ? result.data.jobId : "" } });
    expect(job).toMatchObject({
      type: "refine",
      key: "refine:app-1",
      applicationId: "app-1",
      input: { applicationId: "app-1", messageId: message.id, request: "Shorter, please", viewing: "RESUME", target: { document: "RESUME", unitId: "summary" } },
    });
  });

  it("answers on the Job posting tab at once, in order", async () => {
    ai.ready = false;
    expect(await sendMessage({ id: "app-1", text: "Change the salary", viewing: null, target: null })).toEqual({ ok: true, data: { jobId: null } });
    expect((await messages()).map(({ role, text }) => [role, text])).toEqual([
      ["USER", "Change the salary"],
      ["AI", "I can change the resume, the cover letter or the email. Switch to one of them, or hover a section and pick “Ask AI”."],
    ]);
  });

  it("starts an answer for a question in Ask, about no part, on any tab (E30-10)", async () => {
    const result = await sendMessage({ id: "app-1", text: "What matters most?", viewing: null, target: { document: "RESUME", unitId: "summary" }, mode: "ask" });
    const job = await prisma().job.findUniqueOrThrow({ where: { id: result.ok && result.data.jobId ? result.data.jobId : "" } });
    expect(job.input).toMatchObject({ request: "What matters most?", target: null, viewing: null, mode: "ask" });
    expect((await messages()).map(({ role, text, targetUnit }) => [role, text, targetUnit])).toEqual([["USER", "What matters most?", null]]);
  });

  it("waits for the reply that's on its way", async () => {
    await sendMessage({ id: "app-1", text: "Shorter", viewing: "RESUME", target: null });
    expect(await sendMessage({ id: "app-1", text: "Longer", viewing: "RESUME", target: null })).toEqual({
      ok: false,
      error: "I'm still working on your last message. Send this one when I'm done.",
    });
    expect(await messages()).toHaveLength(1);
  });

  it("needs an AI provider for a change", async () => {
    ai.ready = false;
    expect(await sendMessage({ id: "app-1", text: "Shorter", viewing: "RESUME", target: null })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/needs an AI provider/),
    });
  });

  it("refuses an empty message", async () => {
    expect(await sendMessage({ id: "app-1", text: "  ", viewing: "RESUME", target: null })).toMatchObject({ ok: false });
  });
});

describe("undoMessage (E8-6)", () => {
  const edits = [
    { document: "RESUME", unitId: "summary", text: "Short.", previousText: resume[0].text, previousUnverified: ["40%"] },
    { document: "RESUME", unitId: "experience:e1", text: "Led it", previousText: resume[1].text },
  ];

  beforeEach(async () => {
    // The state after the reply: its edits applied, and the tone it set.
    const after = [{ id: "summary", label: "Summary", text: "Short." }, { ...resume[1], text: "Led it" }];
    await prisma().document.update({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } }, data: { units: after } });
    await prisma().application.update({ where: { id: "app-1" }, data: { tone: "FORMAL" } });
    await prisma().chatMessage.create({ data: { id: "m1", applicationId: "app-1", role: "AI", text: "Done.", edits, previousTone: "WARM" } });
  });

  it("puts the units and the tone back, and remembers it's undone", async () => {
    expect(await undoMessage({ id: "app-1", messageId: "m1" })).toEqual({
      ok: true,
      data: { edited: [{ document: "RESUME", unitId: "summary" }, { document: "RESUME", unitId: "experience:e1" }] },
    });
    expect(await units()).toEqual(resume);
    expect(await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } })).toMatchObject({ tone: "WARM" });
    expect(await prisma().chatMessage.findUniqueOrThrow({ where: { id: "m1" } })).toMatchObject({ undone: true });
    expect(await undoMessage({ id: "app-1", messageId: "m1" })).toEqual({ ok: false, error: "That's already undone." });
  });

  it("never overwrites a unit edited since", async () => {
    await saveUnit({ id: "app-1", document: "RESUME", unitId: "experience:e1", text: "My own bullets", expected: "Led it" });
    expect(await undoMessage({ id: "app-1", messageId: "m1" })).toEqual({
      ok: false,
      error: "You've changed the Northwind role since, so undoing this would overwrite that. Edit it by hand instead.",
    });
    // Nothing was put back, not even the summary.
    expect((await units())[0].text).toBe("Short.");
    expect(await prisma().chatMessage.findUniqueOrThrow({ where: { id: "m1" } })).toMatchObject({ undone: false });
  });

  it("has nothing to undo in a reply without edits", async () => {
    await prisma().chatMessage.create({ data: { id: "m2", applicationId: "app-1", role: "AI", text: "I left it out." } });
    expect(await undoMessage({ id: "app-1", messageId: "m2" })).toEqual({ ok: false, error: "There's nothing to undo in that message." });
  });
});

describe("addMatchSkill (E8-7)", () => {
  const requirement = (text: string, skill: string | null) => ({ text, kind: skill ? "skill" : "other", skill, years: null, language: null });
  const item = (text: string, result: string) => ({ requirement: text, result, skill: null, experienceIds: [], note: "Not in your profile" });

  beforeEach(async () => {
    await prisma().application.update({
      where: { id: "app-1" },
      data: {
        extracted: {
          title: null, company: "Ledgerly", role: null, location: null, mode: null, salary: null, deadline: null,
          requirements: [requirement("Experience with Kubernetes", "Kubernetes"), requirement("Fintech experience", null)],
          asksForReferences: false, language: "English",
        },
        match: { items: [item("Experience with Kubernetes", "gap"), item("Fintech experience", "gap")] },
      },
    });
  });

  it("adds the skill to the profile and marks the requirement partly covered", async () => {
    expect(await addMatchSkill({ id: "app-1", index: 0 })).toEqual({ ok: true, data: { name: "Kubernetes", where: "", experienceId: null } });
    expect(await prisma().skill.findMany({ select: { name: true } })).toEqual([{ name: "Kubernetes" }]);
    const { match } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } });
    expect(match).toMatchObject({ items: [{ result: "partial", skill: "Kubernetes", note: "In your skills, but not linked to a role yet" }, { result: "gap" }] });
  });

  it("refuses a requirement that isn't a skill", async () => {
    expect(await addMatchSkill({ id: "app-1", index: 1 })).toMatchObject({ ok: false });
    expect(await prisma().skill.count()).toBe(0);
  });

  it("links it to the role it was used in, with what was done as a new line (E30-5)", async () => {
    const { profileId } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } });
    const role = await prisma().experience.create({ data: { profileId: profileId ?? TEST_PROFILE_ID, company: "Northwind", role: "Designer", bullets: "Led the portal" } });
    const result = await addMatchSkill({ id: "app-1", index: 0, experienceId: role.id, did: " Designed the deploy dashboard " });
    expect(result).toEqual({ ok: true, data: { name: "Kubernetes", where: "Northwind", experienceId: role.id } });
    const skill = await prisma().skill.findFirstOrThrow({ where: { name: "Kubernetes" } });
    expect(await prisma().experienceSkill.findMany()).toEqual([{ experienceId: role.id, skillId: skill.id }]);
    expect((await prisma().experience.findUniqueOrThrow({ where: { id: role.id } })).bullets).toBe("Led the portal\nDesigned the deploy dashboard");
    const { match } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } });
    expect(match).toMatchObject({ items: [{ result: "covered", skill: "Kubernetes", experienceIds: [role.id], note: "At Northwind" }, { result: "gap" }] });
  });

  it("refuses a role from another profile", async () => {
    const other = await prisma().profile.create({ data: { name: "Other" } });
    const role = await prisma().experience.create({ data: { profileId: other.id, company: "Elsewhere" } });
    expect(await addMatchSkill({ id: "app-1", index: 0, experienceId: role.id })).toMatchObject({ ok: false });
    expect(await prisma().skill.count()).toBe(0);
  });

  // The engine's rows (E25-7) don't line up with the extracted requirements (#439).
  describe("in a match from the scoring engine", () => {
    beforeEach(async () => {
      await prisma().application.update({
        where: { id: "app-1" },
        data: {
          match: {
            items: [
              { ...item("Fintech or payments experience", "gap"), mustHave: false, addable: null },
              { ...item("Experience with Docker", "gap"), mustHave: true, addable: "Docker" },
            ],
          },
        },
      });
    });

    it("adds the row's own skill, not the extracted requirement's at that place", async () => {
      expect(await addMatchSkill({ id: "app-1", index: 1 })).toEqual({ ok: true, data: { name: "Docker", where: "", experienceId: null } });
      expect(await prisma().skill.findMany({ select: { name: true } })).toEqual([{ name: "Docker" }]);
      const { match } = await prisma().application.findUniqueOrThrow({ where: { id: "app-1" } });
      expect(match).toMatchObject({ items: [{ result: "gap" }, { result: "partial", skill: "Docker" }] });
    });

    it("refuses a row with nothing to add, even where the extracted list has a skill", async () => {
      expect(await addMatchSkill({ id: "app-1", index: 0 })).toMatchObject({ ok: false });
      expect(await prisma().skill.count()).toBe(0);
    });
  });
});

describe("interviews (E30-6)", () => {
  const rounds = () => prisma().interview.findMany({ where: { applicationId: "app-1" }, orderBy: { round: "asc" } });

  it("fills a round from the interview date", async () => {
    await setInterviewDate({ id: "app-1", at: "2030-12-03T10:00:00.000Z", calendar: false });
    expect((await rounds()).map((round) => [round.round, round.at?.toISOString()])).toEqual([[1, "2030-12-03T10:00:00.000Z"]]);
  });

  it("starts Prepare for the round to come, giving an application without one round 1", async () => {
    const result = await startPreparing({ id: "app-1" });
    const [round] = await rounds();
    expect(round).toMatchObject({ round: 1, at: null });
    const job = await prisma().job.findUniqueOrThrow({ where: { id: result.ok ? result.data : "" } });
    expect(job).toMatchObject({ type: "prepare-interview", key: "prepare:app-1", input: { applicationId: "app-1", interviewId: round.id } });
    // Asking again follows the same job.
    expect(await startPreparing({ id: "app-1" })).toEqual(result);
  });

  it("needs an AI provider for Prepare", async () => {
    ai.ready = false;
    expect(await startPreparing({ id: "app-1" })).toMatchObject({ ok: false, error: expect.stringMatching(/needs an AI provider/) });
  });

  it("ticks an item with when, saves a round's details, and adds the next round once it's past", async () => {
    const round = await prisma().interview.create({ data: { applicationId: "app-1", round: 1, at: new Date("2020-01-01T10:00:00Z"), prep: [{ text: "Reread the posting", why: "From the posting", done: false }] } });
    expect(await tickPrep({ id: "app-1", interviewId: round.id, index: 0, done: true })).toEqual({ ok: true, data: null });
    expect((await rounds())[0].prep).toEqual([{ text: "Reread the posting", why: "From the posting", done: true, doneAt: expect.any(String) }]);
    expect(await tickPrep({ id: "app-1", interviewId: round.id, index: 5, done: true })).toMatchObject({ ok: false });

    await updateInterview({ id: "app-1", interviewId: round.id, minutes: 45, place: "Google Meet", people: "Lotte de Vries", notes: "Went well." });
    expect((await rounds())[0]).toMatchObject({ minutes: 45, place: "Google Meet", people: "Lotte de Vries", notes: "Went well." });

    expect(await addInterviewRound({ id: "app-1" })).toMatchObject({ ok: true, data: { round: 2 } });
    expect(await addInterviewRound({ id: "app-1" })).toMatchObject({ ok: false });
  });
});

describe("the offer and drafted messages (E30-7, E30-8)", () => {
  const application = () => prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, include: { offer: true } });

  it("saves the offer by hand, its dates as calendar days", async () => {
    expect(await saveOffer({ id: "app-1", salary: "€82,000", decideBy: "2026-12-11", startDate: null, holidays: "27 days", office: "Hybrid" })).toEqual({ ok: true, data: null });
    await saveOffer({ id: "app-1", salary: "€85,000", decideBy: "2026-12-11", startDate: "2027-02-01", holidays: "27 days", office: "Hybrid" });
    expect((await application()).offer).toMatchObject({ salary: "€85,000", decideBy: new Date("2026-12-11T00:00:00Z"), startDate: new Date("2027-02-01T00:00:00Z") });
  });

  it("starts a draft on the click, one at a time", async () => {
    const result = await startWritingMessage({ id: "app-1", kind: "accept" });
    const job = await prisma().job.findUniqueOrThrow({ where: { id: result.ok ? result.data : "" } });
    expect(job).toMatchObject({ type: "write-message", key: "message:app-1", input: { applicationId: "app-1", kind: "accept" } });
    expect(await startWritingMessage({ id: "app-1", kind: "decline" })).toMatchObject({ ok: false });
  });

  it("edits a draft, and \"I sent it\" lets it go and restarts Quiet for", async () => {
    const draft = { kind: "follow-up", to: "", subject: "Following up", body: "Hi!", writtenWith: "write-message@1", at: "2026-11-17T10:00:00.000Z" };
    await prisma().application.update({ where: { id: "app-1" }, data: { messageDraft: draft } });
    await saveMessageDraft({ id: "app-1", subject: "Checking in", body: "Hello again." });
    expect((await application()).messageDraft).toEqual({ ...draft, subject: "Checking in", body: "Hello again." });
    expect(await markMessageSent({ id: "app-1" })).toEqual({ ok: true, data: null });
    const after = await application();
    expect(after.messageDraft).toBeNull();
    expect(after.contactedAt).toBeInstanceOf(Date);
  });
});

describe("known gaps (E30-5)", () => {
  it("marks a gap as known once, and Undo forgets it", async () => {
    expect(await markKnownGap({ id: "app-1", requirement: "Experience with Kubernetes" })).toEqual({ ok: true, data: null });
    expect(await markKnownGap({ id: "app-1", requirement: "Experience with Kubernetes" })).toEqual({ ok: true, data: null });
    expect(await prisma().knownGap.findMany({ select: { applicationId: true, requirement: true } })).toEqual([{ applicationId: "app-1", requirement: "Experience with Kubernetes" }]);
    expect(await forgetKnownGap({ id: "app-1", requirement: "Experience with Kubernetes" })).toEqual({ ok: true, data: null });
    expect(await prisma().knownGap.count()).toBe(0);
  });

  it("says so for an application that's gone", async () => {
    expect(await markKnownGap({ id: "gone", requirement: "Kubernetes" })).toMatchObject({ ok: false });
  });
});

describe("notes (E8-9)", () => {
  const notes = () => prisma().note.findMany({ where: { applicationId: "app-1" } });

  it("adds, edits and deletes a note, and Undo brings it back with its dates", async () => {
    expect(await addNote({ id: "app-1", body: "  Called John.  " })).toEqual({ ok: true, data: null });
    const [note] = await notes();
    expect(note.body).toBe("Called John.");

    expect(await updateNote({ id: "app-1", noteId: note.id, body: "Called John; second round next week." })).toEqual({ ok: true, data: null });
    const [edited] = await notes();
    expect(edited.body).toBe("Called John; second round next week.");
    expect(edited.updatedAt.getTime()).toBeGreaterThan(note.updatedAt.getTime());

    const deleted = await deleteNote({ id: "app-1", noteId: note.id });
    expect(deleted).toEqual({
      ok: true,
      data: { body: edited.body, createdAt: edited.createdAt.toISOString(), updatedAt: edited.updatedAt.toISOString() },
    });
    expect(await notes()).toEqual([]);

    expect(await restoreNote({ id: "app-1", ...(deleted.ok ? deleted.data : ({} as never)) })).toEqual({ ok: true, data: null });
    expect(await notes()).toEqual([expect.objectContaining({ body: edited.body, createdAt: edited.createdAt, updatedAt: edited.updatedAt })]);
  });

  it("refuses an empty note", async () => {
    expect(await addNote({ id: "app-1", body: " " })).toMatchObject({ ok: false });
  });

  it("only touches this application's notes", async () => {
    await prisma().application.create({ data: { id: "app-2", notes: { create: { id: "other", body: "Theirs" } } } });
    expect(await updateNote({ id: "app-1", noteId: "other", body: "Mine" })).toEqual({ ok: false, error: "That note no longer exists." });
    expect(await deleteNote({ id: "app-1", noteId: "other" })).toEqual({ ok: false, error: "That note no longer exists." });
  });
});

describe("putBackTrimmed (E10-10)", () => {
  const role = { id: "experience:e3", label: "Studio Brik role", text: "Built things" };
  const trimmed = [
    { kind: "unit", unit: role, index: 1 },
    { kind: "bullets", unitId: "experience:e1", label: "Northwind role", lines: ["Mentored designers"] },
  ];
  const document = () => prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } } });

  beforeEach(async () => {
    await prisma().document.updateMany({ where: { applicationId: "app-1" }, data: { trimmed } });
  });

  it("puts a role back where it was", async () => {
    expect(await putBackTrimmed({ id: "app-1", index: 0 })).toEqual({ ok: true, data: null });
    const saved = await document();
    expect((saved.units as typeof resume).map((unit) => unit.id)).toEqual(["summary", "experience:e3", "experience:e1"]);
    expect(saved.trimmed).toEqual([trimmed[1]]);
  });

  it("puts bullets back at the end of their role, and forgets the list once it's empty", async () => {
    await putBackTrimmed({ id: "app-1", index: 1 });
    await putBackTrimmed({ id: "app-1", index: 0 });
    const saved = await document();
    expect((saved.units as typeof resume).find((unit) => unit.id === "experience:e1")!.text).toBe("Led the portal\nBuilt the design system\nMentored designers");
    expect(saved.trimmed).toBeNull();
  });

  it("says so when it's already back", async () => {
    expect(await putBackTrimmed({ id: "app-1", index: 5 })).toMatchObject({ ok: false, error: expect.stringMatching(/^That's already back/) });
  });
});

describe("leaveOutUnit (#217)", () => {
  const document = () => prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } } });

  it("takes a part off the resume and lists it after what the page limit left out", async () => {
    const earlier = [{ kind: "unit", unit: { id: "experience:e3", label: "Studio Brik role", text: "Built things" }, index: 2 }];
    await prisma().document.updateMany({ where: { applicationId: "app-1" }, data: { trimmed: earlier } });

    expect(await leaveOutUnit({ id: "app-1", unitId: "summary" })).toEqual({ ok: true, data: { index: 1 } });
    const saved = await document();
    expect((saved.units as typeof resume).map((unit) => unit.id)).toEqual(["experience:e1"]);
    expect(saved.trimmed).toEqual([...earlier, { kind: "unit", unit: resume[0], index: 0, byHand: true }]);
  });

  it("is undone by Put back, with the part where it was", async () => {
    await leaveOutUnit({ id: "app-1", unitId: "summary" });
    expect(await putBackTrimmed({ id: "app-1", index: 0 })).toEqual({ ok: true, data: null });
    const saved = await document();
    expect(saved.units).toEqual(resume);
    expect(saved.trimmed).toBeNull();
  });

  it("says so when the part is gone", async () => {
    await leaveOutUnit({ id: "app-1", unitId: "summary" });
    expect(await leaveOutUnit({ id: "app-1", unitId: "summary" })).toMatchObject({ ok: false, error: expect.stringMatching(/^That part of the document no longer exists/) });
    expect((await document()).trimmed).toHaveLength(1);
  });
});

describe("versions (E8-10)", () => {
  const document = async () => prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "RESUME" } } });
  const versions = async () => {
    const result = await listVersions({ id: "app-1", document: "RESUME" });
    if (!result.ok) throw new Error(result.error);
    return result.data;
  };

  it("makes a version for an AI change, and for an edit by hand, which keeps what was there first (E36-9)", async () => {
    await saveUnit({ id: "app-1", document: "RESUME", unitId: "summary", text: "By hand.", expected: resume[0].text });
    // The document had no version yet: it gets one as it was, so the edit can be taken back.
    expect((await versions()).map((version) => [version.cause, version.detail])).toEqual([
      ["BY_HAND", "Edited the summary"],
      ["BY_HAND", "Kept it as it was, with what was changed by hand until then"],
    ]);
    await restoreUnit({ id: "app-1", document: "RESUME", unitId: "summary", text: "The AI's text.", expected: "By hand." });
    expect((await versions())[0]).toEqual({ id: expect.any(String), cause: "UNDONE", detail: "", createdAt: expect.any(String) });
    // A second edit needs no such version: the newest one is what's there.
    await saveUnit({ id: "app-1", document: "RESUME", unitId: "summary", text: "By hand again.", expected: "The AI's text." });
    expect((await versions()).map((version) => version.cause)).toEqual(["BY_HAND", "UNDONE", "BY_HAND", "BY_HAND"]);
  });

  it("restores a version, saving what was there first, and marks the restored one", async () => {
    const { id: documentId } = await document();
    const written = await prisma().documentVersion.create({ data: { documentId, units: resume, cause: "WRITTEN", createdAt: new Date("2026-09-29T08:00:00Z") } });
    await saveUnit({ id: "app-1", document: "RESUME", unitId: "summary", text: "Rewritten by hand.", expected: resume[0].text });

    const loaded = await loadVersion({ id: "app-1", versionId: written.id });
    expect(loaded).toEqual({ ok: true, data: { document: "RESUME", units: resume } });

    const restored = await restoreVersion({ id: "app-1", versionId: written.id });
    expect(restored).toMatchObject({ ok: true, toast: "Restored the resume as it was then. The version you had is in the history too." });
    expect((await units())[0].text).toBe(resume[0].text);
    const list = await versions();
    // The edit by hand is a version itself (E36-9), so there's nothing more to keep before going back.
    expect(list.map((version) => version.cause)).toEqual(["RESTORED", "BY_HAND", "WRITTEN"]);
    expect(list[0].detail).toBe("2026-09-29T08:00:00.000Z");
    const before = await loadVersion({ id: "app-1", versionId: list[1].id });
    expect(before.ok && before.data.units[0].text).toBe("Rewritten by hand.");

    // Restoring what's already there changes nothing.
    expect(await restoreVersion({ id: "app-1", versionId: written.id })).toEqual({ ok: false, error: "That's the version you have now." });
  });

  it("doesn't save the current state twice when it's already the newest version", async () => {
    const { id: documentId } = await document();
    const old = await prisma().documentVersion.create({ data: { documentId, units: [{ ...resume[0], text: "Old" }, resume[1]], cause: "WRITTEN", createdAt: new Date("2026-09-29T08:00:00Z") } });
    await prisma().documentVersion.create({ data: { documentId, units: resume, cause: "REGENERATED", detail: "Summary", createdAt: new Date("2026-09-29T09:00:00Z") } });
    await restoreVersion({ id: "app-1", versionId: old.id });
    expect((await versions()).map((version) => version.cause)).toEqual(["RESTORED", "REGENERATED", "WRITTEN"]);
  });

  it("puts parts left out to fit the page limit back in the restored version's list", async () => {
    const { id: documentId } = await document();
    const full = [...resume, { id: "experience:e2", label: "Studio role", text: "Did things" }];
    const written = await prisma().documentVersion.create({ data: { documentId, units: full, cause: "WRITTEN", createdAt: new Date("2026-09-29T08:00:00Z") } });
    await prisma().document.update({ where: { id: documentId }, data: { trimmed: [{ kind: "unit", unit: full[2], index: 2 }] } });
    await restoreVersion({ id: "app-1", versionId: written.id });
    expect((await document()).trimmed).toBeNull();
  });

  it("goes back to versions in several documents at once, skipping one that's already so (E30-11)", async () => {
    const { id: documentId } = await document();
    const letterDocument = await prisma().document.create({ data: { applicationId: "app-1", kind: "COVER_LETTER", units: [{ id: "paragraph:1", label: "Opening", text: "Now." }] } });
    const resumeThen = await prisma().documentVersion.create({ data: { documentId, units: resume, cause: "WRITTEN" } });
    const letterThen = await prisma().documentVersion.create({ data: { documentId: letterDocument.id, units: [{ id: "paragraph:1", label: "Opening", text: "Then." }], cause: "WRITTEN" } });
    expect(await goBackTo({ id: "app-1", versionIds: [resumeThen.id, letterThen.id] })).toEqual({ ok: true, data: ["COVER_LETTER"] });
    expect((await prisma().document.findUniqueOrThrow({ where: { id: letterDocument.id } })).units).toEqual([{ id: "paragraph:1", label: "Opening", text: "Then." }]);
    expect(await goBackTo({ id: "app-1", versionIds: [resumeThen.id] })).toEqual({ ok: false, error: "That's how it is now already." });
  });

  describe("every change by hand can be taken back (E36-9)", () => {
    const frozen = async () => (await prisma().application.findUniqueOrThrow({ where: { id: "app-1" }, select: { frozen: true } })).frozen as { edited: string[]; added: string[]; profile: { basics: { name: string }; experience: { id: string; role: string }[] } } | null;
    const said = async () => (await versions()).map((version) => version.detail);
    const ids = async () => (await units()).map((unit) => unit.id);
    const ok = async <T,>(result: Promise<{ ok: true; data: T } | { ok: false; error: string }>): Promise<T> => {
      const settled = await result;
      if (!settled.ok) throw new Error(settled.error);
      return settled.data;
    };
    const line = { kind: "experience" as const, role: "Lead Designer", company: "Northwind", descriptor: "", startYear: 2020, startMonth: null, endYear: null, endMonth: null, current: false };
    const mentor = { line: { ...line, role: "Mentor", company: "Design Guild" }, text: "Mentored four designers" };
    beforeEach(async () => {
      await prisma().profileField.create({ data: { key: "name", value: "Jane" } });
      await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020, bullets: "Led the portal" } });
    });

    it("says in words what each change was", async () => {
      await ok(editResumeHeader({ id: "app-1", name: "Jane A. Doe", headline: "", email: "", phone: "", city: "", country: "", links: [] }));
      await ok(editEntryDetails({ id: "app-1", unitId: "experience:e1", line }));
      const added = await ok(addResumeEntry({ id: "app-1", section: "experience", ...mentor }));
      await ok(moveUnit({ id: "app-1", unitId: added.unitId, before: "experience:e1" }));
      await ok(leaveOutUnit({ id: "app-1", unitId: "summary" }));
      await ok(putBackTrimmed({ id: "app-1", index: 0 }));
      expect(await said()).toEqual([
        "Put back the summary",
        "Left out the summary",
        "Moved the Design Guild role",
        "Added the Design Guild role",
        "Edited the details of the Northwind role",
        "Edited the name and contact details",
        "Kept it as it was, with what was changed by hand until then",
      ]);
      expect((await versions()).every((version) => version.cause === "BY_HAND")).toBe(true);
    });

    it("goes back to any version with its parts, their order and their title lines", async () => {
      await ok(editEntryDetails({ id: "app-1", unitId: "experience:e1", line }));
      const added = await ok(addResumeEntry({ id: "app-1", section: "experience", ...mentor }));
      await ok(moveUnit({ id: "app-1", unitId: added.unitId, before: "experience:e1" }));
      await ok(leaveOutUnit({ id: "app-1", unitId: "summary" }));
      const [leftOut, moved, , edited, baseline] = await versions();
      expect(await ids()).toEqual([added.unitId, "experience:e1"]);

      // To just after the title line was edited: no added role, the summary back, the title as edited.
      await ok(goBackTo({ id: "app-1", versionIds: [edited.id] }));
      expect(await ids()).toEqual(["summary", "experience:e1"]);
      expect(await frozen()).toMatchObject({ edited: ["experience:e1"], added: [], profile: { experience: [{ id: "e1", role: "Lead Designer" }] } });
      expect((await document()).trimmed).toBeNull();

      // Forward again, to where the added role was first: it's in the copy again, and the summary is on the page.
      await ok(goBackTo({ id: "app-1", versionIds: [moved.id] }));
      expect(await ids()).toEqual(["summary", added.unitId, "experience:e1"]);
      expect((await frozen())?.profile.experience.map((role) => role.role)).toEqual(["Lead Designer", "Mentor"]);
      expect((await frozen())?.added).toEqual([added.unitId]);

      // To where the summary was left out: left out again, with Put back.
      await ok(goBackTo({ id: "app-1", versionIds: [leftOut.id] }));
      expect(await ids()).toEqual([added.unitId, "experience:e1"]);
      expect((await document()).trimmed).toMatchObject([{ kind: "unit", unit: { id: "summary" } }]);

      // And all the way to before any of it: the resume follows its profile again.
      await ok(goBackTo({ id: "app-1", versionIds: [baseline.id] }));
      expect(await ids()).toEqual(["summary", "experience:e1"]);
      expect(await frozen()).toBeNull();
      expect((await document()).trimmed).toBeNull();
      // Going back is a change too, and can be taken back.
      expect((await said())[0]).toMatch(/^\d{4}-/);
      expect((await versions())[0].cause).toBe("RESTORED");
    });

    it("keeps the copy of the profile only in the versions that changed it", async () => {
      await ok(editEntryDetails({ id: "app-1", unitId: "experience:e1", line }));
      await ok(saveUnit({ id: "app-1", document: "RESUME", unitId: "summary", text: "By hand.", expected: resume[0].text }));
      const rows = await prisma().documentVersion.findMany({ orderBy: { createdAt: "asc" }, select: { detail: true, state: true } });
      const states = rows.map((row) => [row.detail, Object.keys(row.state as object).sort()]);
      expect(states).toEqual([
        ["Kept it as it was, with what was changed by hand until then", ["skillsOf", "trimmed"]],
        ["Edited the details of the Northwind role", ["copy", "copyBefore", "skillsOf", "trimmed"]],
        ["Edited the summary", ["skillsOf", "trimmed"]],
      ]);
      // Going back to the text edit keeps the title line it had then.
      const [textEdit] = await versions();
      await ok(editEntryDetails({ id: "app-1", unitId: "experience:e1", line: { ...line, role: "Head of Design" } }));
      await ok(goBackTo({ id: "app-1", versionIds: [textEdit.id] }));
      expect((await frozen())?.profile.experience[0].role).toBe("Lead Designer");
    });

    it("restores a version from before 1.16 as it always did, with the title lines from before anything was changed by hand", async () => {
      const { id: documentId } = await document();
      const written = await prisma().documentVersion.create({ data: { documentId, units: resume, cause: "WRITTEN", createdAt: new Date("2026-09-29T08:00:00Z") } });
      await ok(editEntryDetails({ id: "app-1", unitId: "experience:e1", line }));
      await ok(saveUnit({ id: "app-1", document: "RESUME", unitId: "summary", text: "By hand.", expected: resume[0].text }));
      // No version of the state before was needed: the written one is it.
      expect((await versions()).map((version) => version.cause)).toEqual(["BY_HAND", "BY_HAND", "WRITTEN"]);

      await ok(goBackTo({ id: "app-1", versionIds: [written.id] }));
      expect((await units())[0].text).toBe(resume[0].text);
      expect(await frozen()).toBeNull();
    });

    it("takes back what was done to a letter: a part left out, a paragraph added and one moved", async () => {
      const letter = [
        { id: "greeting", label: "Greeting", text: "Dear Ledgerly team," },
        { id: "paragraph:1", label: "Opening", text: "I'd love to join Ledgerly." },
        { id: "paragraph:2", label: "Closing", text: "Let's talk." },
      ];
      const { id: letterId } = await prisma().document.create({ data: { applicationId: "app-1", kind: "COVER_LETTER", units: letter } });
      const row = () => prisma().document.findUniqueOrThrow({ where: { id: letterId } });
      await ok(leaveOutUnit({ id: "app-1", unitId: "greeting", document: "COVER_LETTER" }));
      const added = await ok(addLetterParagraph({ id: "app-1", after: "paragraph:1", text: "I've used it since 2022." }));
      await ok(moveUnit({ id: "app-1", document: "COVER_LETTER", unitId: "paragraph:2", before: "paragraph:1" }));
      const list = await ok(listVersions({ id: "app-1", document: "COVER_LETTER" }));
      expect(list.map((version) => version.detail)).toEqual(["Moved the closing paragraph", "Added a paragraph", "Left out the greeting", "Kept it as it was, with what was changed by hand until then"]);
      expect(((await row()).units as { id: string }[]).map((unit) => unit.id)).toEqual(["paragraph:2", "paragraph:1", added.unitId]);

      await ok(goBackTo({ id: "app-1", versionIds: [list.at(-1)!.id] }));
      expect((await row()).units).toEqual(letter);
      expect((await row()).trimmed).toBeNull();
      // The resume wasn't touched by any of it.
      expect(await versions()).toEqual([]);
    });
  });

  it("only shows an application's own versions", async () => {
    const other = await prisma().application.create({ data: { title: "Other", company: "Other", documents: { create: [{ kind: "RESUME", units: resume }] } }, include: { documents: true } });
    const version = await prisma().documentVersion.create({ data: { documentId: other.documents[0].id, units: resume, cause: "WRITTEN" } });
    expect(await loadVersion({ id: "app-1", versionId: version.id })).toMatchObject({ ok: false });
    expect(await restoreVersion({ id: "app-1", versionId: version.id })).toMatchObject({ ok: false });
  });
});

describe("the email", () => {
  const email = [
    { id: "to", label: "Recipient", text: "john@example.com" },
    { id: "subject", label: "Subject", text: "Application" },
    { id: "body", label: "Message", text: "Dear John,\n\nHello." },
  ];
  const rewritten = email.map((unit) => (unit.id === "body" ? { ...unit, text: "Dear John,\n\nHi again." } : unit));
  const saved = async () => (await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: "app-1", kind: "EMAIL" } } })).units;
  const finishedRewrite = (result: object) =>
    prisma().job.create({ data: { type: "write-email", key: "email:app-1", status: "DONE", input: { applicationId: "app-1" }, result } });

  it("is written in the background, following a job already under way", async () => {
    const first = await startWritingEmail({ id: "app-1" });
    expect(first.ok).toBe(true);
    expect(await prisma().job.findUniqueOrThrow({ where: { id: first.ok ? first.data : "" } })).toMatchObject({
      type: "write-email",
      key: "email:app-1",
      applicationId: "app-1",
      input: { applicationId: "app-1" },
    });
    expect(await startWritingEmail({ id: "app-1" })).toEqual(first);
  });

  it("needs an AI provider and the application", async () => {
    expect(await startWritingEmail({ id: "gone" })).toEqual({ ok: false, error: "That application no longer exists." });
    ai.ready = false;
    expect(await startWritingEmail({ id: "app-1" })).toMatchObject({ ok: false, error: expect.stringMatching(/needs an AI provider/) });
  });

  it("lets the recipient be emptied, but nothing else", async () => {
    await prisma().document.create({ data: { applicationId: "app-1", kind: "EMAIL", units: email } });
    expect(await saveUnit({ id: "app-1", document: "EMAIL", unitId: "to", text: "  ", expected: "john@example.com" })).toMatchObject({ ok: true });
    expect(await saved()).toMatchObject([{ id: "to", text: "" }, { id: "subject" }, { id: "body" }]);
    expect(await saveUnit({ id: "app-1", document: "EMAIL", unitId: "subject", text: "", expected: "Application" })).toMatchObject({ ok: false });
  });

  it("puts back the email a rewrite replaced, with a version", async () => {
    await prisma().document.create({ data: { applicationId: "app-1", kind: "EMAIL", units: rewritten } });
    const job = await finishedRewrite({ units: rewritten, previous: email });
    expect(await undoEmailRewrite({ id: "app-1", jobId: job.id })).toEqual({ ok: true, data: null });
    expect(await saved()).toEqual(email);
    expect(await prisma().documentVersion.findMany({ select: { cause: true } })).toEqual([{ cause: "UNDONE" }]);
  });

  it("never undoes over a change made since, or a first email", async () => {
    await prisma().document.create({ data: { applicationId: "app-1", kind: "EMAIL", units: email } });
    const changed = await finishedRewrite({ units: rewritten, previous: email });
    expect(await undoEmailRewrite({ id: "app-1", jobId: changed.id })).toMatchObject({ ok: false, error: expect.stringMatching(/changed since/) });
    const first = await finishedRewrite({ units: email, previous: null });
    expect(await undoEmailRewrite({ id: "app-1", jobId: first.id })).toEqual({ ok: false, error: "There's nothing to undo." });
    expect(await saved()).toEqual(email);
  });
});
