import { describe, expect, it } from "vitest";

import { demoProfile } from "@/lib/demo-profile";

import { emptyTitleLine, entryKindOf, hasSomethingToShow, withEntryFromProfile, withNewEntry, withNewSection } from "./own-entries";

const profile = demoProfile();
const dates = { startYear: 2024, startMonth: 2, endYear: null, endMonth: null, current: true };

describe("what a section's entries are (E36-7)", () => {
  it("knows the built-in sections that hold entries, and a section of the user's own by its format", () => {
    const own = [{ id: "s1", format: "ENTRIES" as const }, { id: "s2", format: "LINES" as const }, { id: "s3", format: "INLINE" as const }];
    expect(["experience", "volunteering", "projects", "education", "certifications", "publications"].map((key) => entryKindOf(key, own))).toEqual(["experience", "experience", "project", "education", "certification", "publication"]);
    expect(["custom:s1", "custom:s2", "custom:s3"].map((key) => entryKindOf(key, own))).toEqual(["custom-entry", "custom-line", "custom-inline"]);
    // One part each, or not edited on a resume.
    expect(["summary", "skills", "languages", "references", "custom:gone"].map((key) => entryKindOf(key, own))).toEqual([null, null, null, null, null]);
  });

  it("starts a new entry from an empty title line, except an inline item, which has none", () => {
    expect(emptyTitleLine("experience")).toEqual({ kind: "experience", role: "", company: "", descriptor: "", startYear: null, startMonth: null, endYear: null, endMonth: null, current: false });
    expect(emptyTitleLine("publication")).toEqual({ kind: "publication", link: "" });
    expect(emptyTitleLine("custom-inline")).toBeNull();
  });

  it("needs something a resume would draw it by", () => {
    expect(hasSomethingToShow({ line: emptyTitleLine("experience"), text: "Did things" })).toBe(false);
    expect(hasSomethingToShow({ line: { ...emptyTitleLine("experience")!, kind: "experience", role: "", company: "Design Guild", descriptor: "", ...dates }, text: "" })).toBe(true);
    expect(hasSomethingToShow({ line: emptyTitleLine("certification"), text: " " })).toBe(false);
    expect(hasSomethingToShow({ line: emptyTitleLine("certification"), text: "Certified Scrum Master" })).toBe(true);
    expect(hasSomethingToShow({ line: null, text: "Climbing" })).toBe(true);
  });
});

describe("a new entry on a resume (E36-7)", () => {
  it("adds a role to the copy, paid or volunteering by its section, with the part a resume draws it by", () => {
    const line = { kind: "experience" as const, role: "Mentor", company: "Design Guild", descriptor: "", ...dates };
    const made = withNewEntry(profile, "volunteering", "n1", { line, text: "Mentored four designers\nRan portfolio reviews" });
    expect(made).toMatchObject({ unitId: "experience:n1", part: "experience:n1", inline: false, text: "Mentored four designers\nRan portfolio reviews" });
    expect(made?.profile.experience.at(-1)).toEqual({ id: "n1", role: "Mentor", company: "Design Guild", descriptor: "", location: "", volunteering: true, bullets: "Mentored four designers\nRan portfolio reviews", skillIds: [], ...dates });
    expect(made?.profile.experience).toHaveLength(profile.experience.length + 1);
    expect(withNewEntry(profile, "experience", "n1", { line, text: "" })?.profile.experience.at(-1)?.volunteering).toBe(false);
  });

  it("adds each other kind where it belongs, with its text where that kind keeps it", () => {
    expect(withNewEntry(profile, "projects", "n", { line: { kind: "project", name: "Tidewater", link: "example.org", ...dates }, text: "Built it" })?.profile.projects.at(-1)).toMatchObject({ id: "n", name: "Tidewater", link: "example.org", bullets: "Built it", skillIds: [] });
    expect(withNewEntry(profile, "education", "n", { line: { kind: "education", degree: "MBA", school: "Erasmus", ...dates }, text: "Cum laude" })?.profile.education.at(-1)).toMatchObject({ degree: "MBA", school: "Erasmus", notes: "Cum laude" });
    const certificate = withNewEntry(profile, "certifications", "n", { line: { ...emptyTitleLine("certification")!, kind: "certification", issuer: "Scrum Alliance", year: 2025, month: null, expiryYear: null, expiryMonth: null, credentialId: "", link: "" }, text: " Certified Scrum Master " });
    expect(certificate).toMatchObject({ unitId: "certification:n", text: "Certified Scrum Master" });
    expect(certificate?.profile.certifications.at(-1)).toMatchObject({ name: "Certified Scrum Master", issuer: "Scrum Alliance", year: 2025, onResumes: true });
    expect(withNewEntry(profile, "publications", "n", { line: { kind: "publication", link: "doi.org/10.1/x" }, text: "Doe, J. (2026). A paper." })?.profile.publications.at(-1)).toEqual({ id: "n", citation: "Doe, J. (2026). A paper.", link: "doi.org/10.1/x", onResumes: true });
  });

  it("adds an item to a section of the user's own, in that section's format", () => {
    const entries = withNewSection(profile, "s1", " Talks ", "ENTRIES");
    expect(entries.customSections.at(-1)).toEqual({ id: "s1", title: "Talks", format: "ENTRIES", countsAs: "EXTRA_ACTIVITIES", items: [] });
    const talk = withNewEntry(entries, "custom:s1", "i1", { line: { kind: "custom-entry", title: "Designing for dispatchers", subtitle: "UX Rotterdam", link: "", ...dates }, text: "40 people" });
    expect(talk).toMatchObject({ unitId: "custom-entry:i1", part: "custom-item:i1" });
    expect(talk?.profile.customSections.at(-1)?.items).toEqual([{ id: "i1", title: "Designing for dispatchers", subtitle: "UX Rotterdam", details: "40 people", link: "", onResumes: true, ...dates }]);

    const lines = withNewEntry(withNewSection(profile, "s2", "Awards", "LINES"), "custom:s2", "i2", { line: { kind: "custom-line", link: "example.org/award" }, text: "Best Paper, CHI 2023" });
    expect(lines).toMatchObject({ unitId: "custom-line:i2", text: "Best Paper, CHI 2023" });
    expect(lines?.profile.customSections.at(-1)?.items[0]).toMatchObject({ title: "Best Paper, CHI 2023", link: "example.org/award" });

    // An inline section is one part: the item is a line more of it.
    const inline = withNewEntry(withNewSection(profile, "s3", "Interests", "INLINE"), "custom:s3", "i3", { line: null, text: "Climbing" });
    expect(inline).toMatchObject({ unitId: "custom-inline:s3", part: "custom-item:i3", inline: true, text: "Climbing" });
  });

  it("refuses a section that isn't there, and a title line of another kind", () => {
    expect(withNewEntry(profile, "custom:gone", "n", { line: null, text: "Climbing" })).toBeNull();
    expect(withNewEntry(profile, "summary", "n", { line: null, text: "Hello" })).toBeNull();
    expect(withNewEntry(profile, "projects", "n", { line: { kind: "publication", link: "" }, text: "A paper" })).toBeNull();
    expect(withNewEntry(profile, "experience", "n", { line: null, text: "A role" })).toBeNull();
  });
});

describe("an entry brought in from the profile (E36-7)", () => {
  it("puts the profile's entry in a copy that hasn't got it, with the skills it names", () => {
    const [role, ...others] = profile.experience;
    const copy = { ...profile, experience: others, skills: profile.skills.filter((skill) => !role.skillIds.includes(skill.id)) };
    const next = withEntryFromProfile(copy, profile, `experience:${role.id}`);
    expect(next?.experience.map((entry) => entry.id)).toEqual([...others.map((entry) => entry.id), role.id]);
    expect(role.skillIds.every((id) => next?.skills.some((skill) => skill.id === id))).toBe(true);
    expect(next?.projects).toBe(copy.projects);
  });

  it("replaces the copy's own older version of it", () => {
    const [role] = profile.experience;
    const copy = { ...profile, experience: profile.experience.map((entry) => (entry.id === role.id ? { ...entry, role: "As it was" } : entry)) };
    expect(withEntryFromProfile(copy, profile, `experience:${role.id}`)?.experience.find((entry) => entry.id === role.id)?.role).toBe(role.role);
  });

  it("brings an item of one of the user's sections, and the section when the copy hasn't got it", () => {
    const item = { id: "i1", title: "Best Paper", subtitle: "", details: "", link: "", onResumes: true, startYear: null, startMonth: null, endYear: null, endMonth: null, current: false };
    const section = { id: "s1", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [item, { ...item, id: "i2", title: "Runner-up" }] };
    const live = { ...profile, customSections: [section] };
    expect(withEntryFromProfile(profile, live, "custom-line:i1")?.customSections).toEqual([{ ...section, items: [item] }]);
    // The copy's section keeps its format and its other items.
    const held = { ...profile, customSections: [{ ...section, format: "ENTRIES" as const, items: [section.items[1]] }] };
    expect(withEntryFromProfile(held, live, "custom-line:i1")?.customSections).toEqual([{ ...section, format: "ENTRIES", items: [section.items[1], item] }]);
  });

  it("has nothing to bring when the profile doesn't have it", () => {
    expect(withEntryFromProfile(profile, profile, "experience:gone")).toBeNull();
    expect(withEntryFromProfile(profile, profile, "custom-line:gone")).toBeNull();
    expect(withEntryFromProfile(profile, profile, "summary")).toBeNull();
  });
});
