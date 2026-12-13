import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentKind } from "@/generated/prisma/enums";
import { demoProfile } from "@/lib/demo-profile";
import { createTestClient, resetDatabase, TEST_PROFILE_ID } from "@/test/db";

import { seedBuiltIns } from "../../prisma/seed/built-ins";

import { loadDocuments } from "./application-documents";
import { changeOwnCopy, freezeSentApplications, frozenCopySchema, keepSentLinksAsAddresses, profileOfApplication, readFrozenCopy, restoreOwnCopy, sentWith, withSectionFromProfile, type CopiedProfile } from "./frozen-copy";
import { HEADER_PART, partKey } from "./own-parts";
import type { ProfileData } from "./profile";
import { loadProfile } from "./profile-data";
import { saveProfileSettings } from "./profiles";
import { applyStatusChange, undoStatusChange } from "./status-changes";

const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));
const prisma = () => db.client!;

afterAll(() => prisma().$disconnect());

const frozenOf = async (id: string) => (await prisma().application.findUniqueOrThrow({ where: { id }, select: { frozen: true, sections: true } }));

function demoWithoutPhoto() {
  const profile: Partial<ProfileData> = demoProfile();
  delete profile.photo;
  return profile as Omit<ProfileData, "photo">;
}

/** An application with a resume holding one role, from a profile with that role. */
async function draft(status: "DRAFT" | "SENT" = "DRAFT", sentAt: Date | null = null) {
  const { id } = await prisma().application.create({
    data: {
      company: "Ledgerly",
      status,
      sentAt,
      documents: {
        create: [
          { kind: DocumentKind.RESUME, themeId: "classic", units: [{ id: "summary", label: "Summary", text: "Hello" }, { id: "experience:e1", label: "Northwind role", text: "Led the portal" }] },
          { kind: DocumentKind.COVER_LETTER, themeId: "classic", units: [] },
        ],
      },
    },
  });
  return id;
}

beforeEach(async () => {
  await resetDatabase(prisma());
  await seedBuiltIns(prisma());
  await prisma().profileField.create({ data: { key: "name", value: "Jane" } });
  await prisma().experience.create({ data: { profileId: TEST_PROFILE_ID, id: "e1", role: "Designer", company: "Northwind", startYear: 2020 } });
});

describe("the first send (#299)", () => {
  it("keeps the resume as it was sent when the profile, theme and settings change", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "SENT");

    await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed", company: "Elsewhere" } });
    await prisma().profileField.update({ where: { key: "name" }, data: { value: "Changed" } });
    await prisma().setting.createMany({
      data: [
        { key: "paper", value: "LETTER" },
        { key: "resumeSections", value: JSON.stringify({ order: ["skills"], off: ["experience"] }) },
      ],
    });
    await prisma().document.updateMany({ where: { applicationId: id }, data: { themeId: "modern" } });

    const { profile, settings, resume, sections, ownCopy } = await loadDocuments(id);
    expect(ownCopy).toBe("sent");
    expect(profile.basics.name).toBe("Jane");
    expect(profile.experience[0]).toMatchObject({ role: "Designer", company: "Northwind" });
    expect(settings.paper).toBe("A4");
    expect(resume?.theme.id).toBe("classic");
    expect(sections.off).toEqual([]);
  });

  it("keeps a role that's deleted from the profile", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "SENT");
    await prisma().experience.delete({ where: { id: "e1" } });
    expect((await loadDocuments(id)).profile.experience.map((entry) => entry.id)).toEqual(["e1"]);
  });

  it("leaves a draft following the profile", async () => {
    const id = await draft();
    await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed" } });
    const { profile, ownCopy } = await loadDocuments(id);
    expect(ownCopy).toBeNull();
    expect(profile.experience[0].role).toBe("Changed");
  });

  it("doesn't freeze a draft that's declined, which was never sent", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "DECLINED");
    expect((await frozenOf(id)).frozen).toBeNull();
  });

  it("freezes on any status past Draft, such as straight to Interview", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "INTERVIEW");
    expect((await frozenOf(id)).frozen).not.toBeNull();
  });

  it("stays frozen when moved back to Draft by hand, and doesn't copy again when sent again", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "SENT");
    await applyStatusChange(prisma(), id, "DRAFT");
    await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed" } });
    expect((await loadDocuments(id)).profile.experience[0].role).toBe("Designer");
    await applyStatusChange(prisma(), id, "SENT");
    expect((await loadDocuments(id)).profile.experience[0].role).toBe("Designer");
  });

  it("is lifted by undoing the send, back to following the base resume's sections", async () => {
    const id = await draft();
    const change = await applyStatusChange(prisma(), id, "SENT");
    if (change.outcome !== "changed") throw new Error("not changed");
    expect((await frozenOf(id)).sections).not.toBeNull();
    await undoStatusChange(prisma(), change.event.id);
    expect(await frozenOf(id)).toEqual({ frozen: null, sections: null });
  });

  it("keeps a resume's own sections through undoing the send", async () => {
    const id = await draft();
    const own = { order: ["skills"], off: ["summary"] };
    await prisma().application.update({ where: { id }, data: { sections: own } });
    const change = await applyStatusChange(prisma(), id, "SENT");
    if (change.outcome !== "changed") throw new Error("not changed");
    await undoStatusChange(prisma(), change.event.id);
    expect(await frozenOf(id)).toEqual({ frozen: null, sections: own });
  });

  it("isn't lifted by undoing a later change", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "SENT");
    const change = await applyStatusChange(prisma(), id, "SCREENING");
    if (change.outcome !== "changed") throw new Error("not changed");
    await undoStatusChange(prisma(), change.event.id);
    expect((await frozenOf(id)).frozen).not.toBeNull();
  });

  it("leaves the photo out of the copy", async () => {
    await prisma().profileField.create({ data: { key: "photo", value: `data:image/jpeg;base64,${"a".repeat(100)}` } });
    const id = await draft();
    await applyStatusChange(prisma(), id, "SENT");
    expect(JSON.stringify((await frozenOf(id)).frozen)).not.toContain("data:image");
  });
});

describe("a copy from the first change by hand (E36-4)", () => {
  /** The first role's title, changed on the application. */
  const retitle = (role: string) => (profile: CopiedProfile) => ({ ...profile, experience: profile.experience.map((entry) => (entry.id === "e1" ? { ...entry, role } : entry)) });
  /** A change that has to be made. */
  const changed = async (...args: Parameters<typeof changeOwnCopy>) => {
    const change = await changeOwnCopy(...args);
    if (change.outcome !== "changed") throw new Error(`not changed: ${change.outcome}`);
    return change;
  };
  const added = { id: "own-1", role: "Mentor", company: "Design Guild", location: "", descriptor: "", volunteering: false, bullets: "", skillIds: [], startYear: 2023, startMonth: null, endYear: null, endMonth: null, current: true };

  it("is taken from the profile as it is then, and the resume is drawn from it from then on", async () => {
    const id = await draft();
    const change = await changed(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    expect(change.before).toMatchObject({ own: false, edited: [], added: [] });
    expect(change.before.profile.experience[0].role).toBe("Designer");

    const shown = await loadDocuments(id);
    expect(shown.ownCopy).toBe("edited");
    expect(shown.profile.experience[0]).toMatchObject({ role: "Lead Designer", company: "Northwind" });
    expect(readFrozenCopy((await frozenOf(id)).frozen)).toMatchObject({ edited: ["experience:e1"], added: [] });

    // A later change to the profile doesn't reach it.
    await prisma().experience.update({ where: { id: "e1" }, data: { company: "Elsewhere" } });
    await prisma().profileField.update({ where: { key: "name" }, data: { value: "Changed" } });
    const later = await loadDocuments(id);
    expect(later.profile.experience[0]).toMatchObject({ role: "Lead Designer", company: "Northwind" });
    expect(later.profile.basics.name).toBe("Jane");
    // The AI writes from it too.
    expect((await profileOfApplication((await frozenOf(id)).frozen)).experience[0].role).toBe("Lead Designer");
  });

  it("takes no copy for a change that changes nothing", async () => {
    const id = await draft();
    expect(await changeOwnCopy(id, () => null, { edited: [partKey.role("e1")] })).toEqual({ outcome: "unchanged" });
    expect((await frozenOf(id)).frozen).toBeNull();
  });

  it("can be made with other writes, in their transaction", async () => {
    const id = await draft();
    await expect(
      prisma().$transaction(async (tx) => {
        await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] }, tx);
        throw new Error("the other write failed");
      }),
    ).rejects.toThrow("the other write failed");
    expect((await frozenOf(id)).frozen).toBeNull();
  });

  it("keeps what a sent application was sent with first, when it has no copy yet", async () => {
    const id = await draft("SENT", new Date("2026-10-01T09:00:00Z"));
    const change = await changed(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    expect(change.before).toMatchObject({ own: true, edited: [] });
    const { frozen, sections } = await frozenOf(id);
    expect(sentWith(readFrozenCopy(frozen))).toMatchObject({ paper: "A4", followedBase: true });
    expect(sections).not.toBeNull();
    expect((await loadDocuments(id)).ownCopy).toBe("sent");
    // Putting the change back leaves it as sent.
    await restoreOwnCopy(id, change.before);
    expect(readFrozenCopy((await frozenOf(id)).frozen)).toMatchObject({ edited: [], paper: "A4", profile: { experience: [{ role: "Designer" }] } });
  });

  it("never writes to the profile", async () => {
    const id = await draft();
    await changeOwnCopy(id, (profile) => ({ ...retitle("Lead Designer")(profile), basics: { ...profile.basics, name: "Jane A. Doe" }, experience: [...retitle("Lead Designer")(profile).experience, added] }), { edited: [HEADER_PART, partKey.role("e1")], added: [partKey.role("own-1")] });
    expect(await prisma().experience.findMany({ select: { id: true, role: true } })).toEqual([{ id: "e1", role: "Designer" }]);
    expect((await loadProfile()).basics.name).toBe("Jane");
  });

  it("holds an entry and a section the profile doesn't have, and says which parts are its own", async () => {
    const id = await draft();
    const section = { id: "own-s", title: "Talks", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [{ id: "own-i", title: "Designing for dispatchers", subtitle: "", details: "", link: "", onResumes: true, startYear: null, startMonth: null, endYear: null, endMonth: null, current: false }] };
    await changeOwnCopy(id, (profile) => ({ ...profile, experience: [...profile.experience, added] }), { added: [partKey.role("own-1")] });
    await changeOwnCopy(id, (profile) => ({ ...profile, customSections: [...profile.customSections, section] }), { added: [partKey.section("own-s"), partKey.item("own-i")] });
    await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    // Marked once, however often it's changed.
    await changeOwnCopy(id, retitle("Principal Designer"), { edited: [partKey.role("e1")] });

    const copy = readFrozenCopy((await frozenOf(id)).frozen);
    expect(copy).toMatchObject({ edited: ["experience:e1"], added: ["experience:own-1", "custom:own-s", "custom-item:own-i"] });
    const { profile } = await loadDocuments(id);
    expect(profile.experience.map((entry) => entry.role)).toEqual(["Principal Designer", "Mentor"]);
    expect(profile.customSections).toEqual([section]);
  });

  it("leaves the theme, the settings and the sections live until it's sent", async () => {
    const id = await draft();
    await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    await prisma().setting.createMany({
      data: [
        { key: "paper", value: "LETTER" },
        { key: "entrySkills", value: "false" },
      ],
    });
    await saveProfileSettings(TEST_PROFILE_ID, { resumeSections: { order: ["skills"], off: ["projects"] } }, prisma());
    await prisma().document.updateMany({ where: { applicationId: id }, data: { themeId: "modern" } });
    const { settings, resume, sections, entrySkills } = await loadDocuments(id);
    expect(settings.paper).toBe("LETTER");
    expect(entrySkills).toBe(false);
    expect(resume?.theme.id).toBe("modern");
    expect(sections).toMatchObject({ order: ["skills"], off: ["projects"] });
    expect(sentWith(readFrozenCopy((await frozenOf(id)).frozen))).toBeNull();
  });

  it("is what the application is sent with, not the profile as it is that day", async () => {
    const id = await draft();
    await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    await prisma().experience.update({ where: { id: "e1" }, data: { company: "Elsewhere" } });
    await applyStatusChange(prisma(), id, "SENT");

    const { frozen, sections } = await frozenOf(id);
    const copy = readFrozenCopy(frozen);
    expect(copy).toMatchObject({ edited: ["experience:e1"], paper: "A4", followedBase: true });
    expect(copy?.profile.experience[0]).toMatchObject({ role: "Lead Designer", company: "Northwind" });
    expect(sentWith(copy)).not.toBeNull();
    expect(sections).not.toBeNull();
    expect((await loadDocuments(id)).ownCopy).toBe("sent");
  });

  it("is kept when the send is undone, without what the send added", async () => {
    const id = await draft();
    await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    const change = await applyStatusChange(prisma(), id, "SENT");
    if (change.outcome !== "changed") throw new Error("not sent");
    await undoStatusChange(prisma(), change.event.id);

    const { frozen, sections } = await frozenOf(id);
    expect(frozen).toEqual(expect.objectContaining({ edited: ["experience:e1"], added: [] }));
    expect(frozen).not.toHaveProperty("paper");
    expect(frozen).not.toHaveProperty("themes");
    // It followed the base resume's sections, and does again.
    expect(sections).toBeNull();
    const shown = await loadDocuments(id);
    expect(shown.ownCopy).toBe("edited");
    expect(shown.profile.experience[0].role).toBe("Lead Designer");
  });

  it("is kept too when a part was changed after sending, and that send is undone", async () => {
    const id = await draft();
    const change = await applyStatusChange(prisma(), id, "SENT");
    if (change.outcome !== "changed") throw new Error("not sent");
    await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
    expect((await loadDocuments(id)).ownCopy).toBe("sent");
    await undoStatusChange(prisma(), change.event.id);
    expect((await loadDocuments(id)).ownCopy).toBe("edited");
    expect((await loadDocuments(id)).profile.experience[0].role).toBe("Lead Designer");
  });

  describe("putting a change back", () => {
    it("lets a draft follow its profile again when that was its first", async () => {
      const id = await draft();
      const change = await changed(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
      expect(await restoreOwnCopy(id, change.before)).toBe(true);
      expect((await frozenOf(id)).frozen).toBeNull();
      await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed" } });
      expect((await loadDocuments(id)).profile.experience[0].role).toBe("Changed");
    });

    it("goes back to the copy from before, with its marks", async () => {
      const id = await draft();
      await changeOwnCopy(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
      const second = await changed(id, (profile) => ({ ...profile, experience: [...profile.experience, added] }), { added: [partKey.role("own-1")] });
      expect(second.before).toMatchObject({ own: true, edited: ["experience:e1"], added: [] });
      await restoreOwnCopy(id, second.before);
      const copy = readFrozenCopy((await frozenOf(id)).frozen);
      expect(copy).toMatchObject({ edited: ["experience:e1"], added: [] });
      expect(copy?.profile.experience.map((entry) => entry.role)).toEqual(["Lead Designer"]);
    });

    it("keeps what it was sent with, when it was sent since", async () => {
      const id = await draft();
      const change = await changed(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
      await applyStatusChange(prisma(), id, "SENT");
      await restoreOwnCopy(id, change.before);
      const copy = readFrozenCopy((await frozenOf(id)).frozen);
      expect(sentWith(copy)).toMatchObject({ paper: "A4" });
      expect(copy).toMatchObject({ edited: [], added: [] });
      expect(copy?.profile.experience[0].role).toBe("Designer");
    });

    it("says so when the application is gone", async () => {
      const id = await draft();
      const change = await changed(id, retitle("Lead Designer"), { edited: [partKey.role("e1")] });
      await prisma().application.delete({ where: { id } });
      expect(await restoreOwnCopy(id, change.before)).toBe(false);
      expect(await changeOwnCopy(id, retitle("Lead Designer"), {})).toEqual({ outcome: "gone" });
    });
  });
});

describe("freezeSentApplications (#299)", () => {
  it("freezes applications sent before the upgrade, once, with today's order", async () => {
    const sent = await draft("SENT", new Date());
    const own = await draft("SENT", new Date());
    await prisma().application.update({ where: { id: own }, data: { sections: { order: ["skills"], off: [] } } });
    const open = await draft();

    expect(await freezeSentApplications()).toBe(2);
    expect((await frozenOf(sent)).frozen).not.toBeNull();
    // Sent before this version, so with their links as addresses (E36-2).
    expect((await frozenOf(sent)).sections).toMatchObject({ order: expect.arrayContaining(["summary"]), links: "ADDRESS" });
    expect((await frozenOf(own)).sections).toEqual({ order: ["skills"], off: [], links: "ADDRESS" });
    expect((await frozenOf(open)).frozen).toBeNull();

    await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed" } });
    expect(await freezeSentApplications()).toBe(0);
    expect((await loadDocuments(sent)).profile.experience[0].role).toBe("Designer");
  });
});

describe("each entry's skills on a sent resume (E36-3)", () => {
  it("stay as Settings said when it was sent, whatever Settings says later", async () => {
    await prisma().setting.create({ data: { key: "entrySkills", value: "false" } });
    const id = await draft();
    expect((await loadDocuments(id)).entrySkills).toBe(false);
    await applyStatusChange(prisma(), id, "SENT");
    await prisma().setting.update({ where: { key: "entrySkills" }, data: { value: "true" } });
    expect((await loadDocuments(id)).entrySkills).toBe(false);
    // A draft follows Settings as they are now.
    expect((await loadDocuments(await draft())).entrySkills).toBe(true);
  });

  it("were shown on a resume sent before 1.16, whose copy doesn't say", async () => {
    const id = await draft();
    await applyStatusChange(prisma(), id, "SENT");
    const { frozen } = await frozenOf(id);
    const before = Object.fromEntries(Object.entries(frozen as object).filter(([key]) => key !== "entrySkills"));
    await prisma().application.update({ where: { id }, data: { frozen: before } });
    await prisma().setting.create({ data: { key: "entrySkills", value: "false" } });
    expect((await loadDocuments(id)).entrySkills).toBe(true);
  });
});

describe("resumes sent before 1.16 (E36-2)", () => {
  /** A sent application whose copy is as 1.15 wrote it: Website and LinkedIn, and no list of links. */
  async function sentBefore(sections: object = { order: ["summary"], off: [] }) {
    const id = await draft("SENT", new Date());
    await freezeSentApplications();
    const { frozen } = await frozenOf(id);
    const copy = frozen as { profile: { basics: Record<string, unknown> } };
    const basics = Object.fromEntries(Object.entries(copy.profile.basics).filter(([key]) => key !== "links"));
    const before = { ...copy, profile: { ...copy.profile, basics: { ...basics, website: "example.com", linkedin: "linkedin.com/in/janedoe-example" } } };
    await prisma().application.update({ where: { id }, data: { frozen: before, sections } });
    return id;
  }

  it("keep showing their links as addresses: told once, with the two fields turned into the list", async () => {
    const before = await sentBefore();
    // Sent since: through the status change, which copies what it shows now.
    const since = await draft();
    await applyStatusChange(prisma(), since, "SENT");
    const open = await draft();

    expect(await keepSentLinksAsAddresses()).toBe(1);
    expect((await frozenOf(before)).sections).toEqual({ order: ["summary"], off: [], links: "ADDRESS" });
    const { basics } = ((await frozenOf(before)).frozen as { profile: { basics: Record<string, unknown> } }).profile;
    expect(basics.links).toEqual([
      { label: "Website", url: "example.com" },
      { label: "LinkedIn", url: "linkedin.com/in/janedoe-example" },
    ]);
    expect(basics).not.toHaveProperty("website");
    // One sent since says how it shows its links itself, and a draft follows its resume.
    expect((await frozenOf(since)).sections).not.toHaveProperty("links");
    expect((await frozenOf(open)).frozen).toBeNull();

    expect(await keepSentLinksAsAddresses()).toBe(0);
  });

  it("draw the resume with the addresses it was sent with", async () => {
    const id = await sentBefore();
    await keepSentLinksAsAddresses();
    const { sections, profile } = await loadDocuments(id);
    expect(sections.links).toBe("ADDRESS");
    expect(profile.basics.links.map((link) => link.url)).toEqual(["example.com", "linkedin.com/in/janedoe-example"]);
  });
});

describe("a copy (#299)", () => {
  it("holds the whole profile but the photo, unchanged", () => {
    const profile = demoWithoutPhoto();
    const copy = { profile, themes: { RESUME: null, COVER_LETTER: null }, paper: "A4", dateFormat: "NUMERIC", includeReferences: false, followedBase: true };
    expect(frozenCopySchema.safeParse(JSON.parse(JSON.stringify(copy))).data?.profile).toEqual(profile);
  });

  it("is what the AI reads for a sent application, and the profile for one that isn't (Regenerate, the refine chat)", async () => {
    const id = await draft();
    expect((await profileOfApplication(null)).experience[0].role).toBe("Designer");
    await applyStatusChange(prisma(), id, "SENT");
    await prisma().experience.update({ where: { id: "e1" }, data: { role: "Changed" } });
    expect((await profileOfApplication((await frozenOf(id)).frozen)).experience[0].role).toBe("Designer");
    expect((await profileOfApplication(null)).experience[0].role).toBe("Changed");
  });

  it("reads one made before a field existed, with the field's default", () => {
    const copy = readFrozenCopy({
      profile: { basics: { name: "Jane" }, experience: [{ id: "e1", role: "Designer" }] },
      themes: { RESUME: null, COVER_LETTER: { id: "old", unknown: true } },
      paper: "A4",
      dateFormat: "NUMERIC",
      includeReferences: false,
      followedBase: false,
    });
    expect(copy?.profile.basics).toMatchObject({ name: "Jane", summary: "", showAge: false });
    expect(copy?.profile.experience[0]).toMatchObject({ company: "", volunteering: false, startYear: null, skillIds: [] });
    expect(copy?.profile.customSections).toEqual([]);
    // A theme that no longer reads gives way to the document's.
    expect(copy?.themes?.COVER_LETTER).toBeNull();
    // Sent before parts could be changed by hand: it has none of its own.
    expect(copy).toMatchObject({ edited: [], added: [] });
  });

  it("reads the Website and LinkedIn of a copy made before 1.16 as its links, and a newer copy's list as it is (E36-1)", () => {
    const rest = { themes: { RESUME: null, COVER_LETTER: null }, paper: "A4", dateFormat: "NUMERIC", includeReferences: false, followedBase: false };
    const before = readFrozenCopy({ ...rest, profile: { basics: { name: "Jane", website: "example.com", linkedin: "linkedin.com/in/janedoe-example" } } });
    expect(before?.profile.basics.links).toEqual([
      { label: "Website", url: "example.com" },
      { label: "LinkedIn", url: "linkedin.com/in/janedoe-example" },
    ]);
    const since = readFrozenCopy({ ...rest, profile: { basics: { name: "Jane", links: [{ label: "Code", url: "github.com/janedoe-example" }] } } });
    expect(since?.profile.basics.links).toEqual([{ label: "Code", url: "github.com/janedoe-example" }]);
  });
});

describe("withSectionFromProfile (#299)", () => {
  const base = () => {
    const profile = demoWithoutPhoto();
    return { profile, edited: [] as string[], added: [] as string[], themes: { RESUME: null, COVER_LETTER: null }, paper: "A4" as const, dateFormat: "NUMERIC" as const, includeReferences: false, entrySkills: true, followedBase: false };
  };

  it("brings in one section and leaves the rest as sent", () => {
    const copy = base();
    const live = { ...demoProfile(), certifications: [], publications: [{ id: "n", citation: "New", link: "", onResumes: true }], basics: { ...demoProfile().basics, name: "Changed" } };
    const next = withSectionFromProfile(copy, live, "publications");
    expect(next.profile.publications.map((entry) => entry.id)).toEqual(["n"]);
    expect(next.profile.certifications).toEqual(copy.profile.certifications);
    expect(next.profile.basics.name).toBe(copy.profile.basics.name);
  });

  it("brings in a custom section, and replaces it if it had an older one", () => {
    const section = { id: "s1", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [] };
    const copy = base();
    const once = withSectionFromProfile(copy, { ...demoProfile(), customSections: [section] }, "custom:s1");
    expect(once.profile.customSections).toEqual([section]);
    const twice = withSectionFromProfile(once, { ...demoProfile(), customSections: [{ ...section, title: "Honours" }] }, "custom:s1");
    expect(twice.profile.customSections.map((entry) => entry.title)).toEqual(["Honours"]);
  });

  it("keeps what was changed or added by hand in that section (E36-4)", () => {
    const [first, second] = demoProfile().projects.length > 1 ? demoProfile().projects : [demoProfile().projects[0], { ...demoProfile().projects[0], id: "p-second", name: "Second" }];
    const mine = { ...first, id: "own-p", name: "Made here" };
    const copy = { ...base(), edited: [partKey.project(first.id)], added: [partKey.project("own-p")] };
    copy.profile = { ...copy.profile, projects: [{ ...first, name: "Renamed here" }, mine] };
    const live = { ...demoProfile(), projects: [{ ...first, name: "Renamed in the profile" }, second] };
    const next = withSectionFromProfile(copy, live, "projects");
    expect(next.profile.projects.map((entry) => entry.name)).toEqual(["Renamed here", second.name, "Made here"]);
  });

  it("brings the skills a section's projects name, without touching those it has", () => {
    const copy = base();
    const skill = { id: "new-skill", name: "Rust", group: "" };
    const live = { ...demoProfile(), skills: [...demoProfile().skills, skill], projects: [{ ...demoProfile().projects[0], skillIds: ["new-skill"] }] };
    const next = withSectionFromProfile(copy, live, "projects");
    expect(next.profile.skills.at(-1)).toEqual(skill);
    expect(next.profile.skills).toHaveLength(copy.profile.skills.length + 1);
  });
});

it("loads the profile through a transaction too", async () => {
  const profile = await prisma().$transaction((tx) => loadProfile(null, tx));
  expect(profile.experience.map((entry) => entry.id)).toEqual(["e1"]);
});
