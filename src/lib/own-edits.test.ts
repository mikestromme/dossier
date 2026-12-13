import { describe, expect, it } from "vitest";

import { demoProfile } from "@/lib/demo-profile";

import { headerOf, partOfUnit, sameEdit, titleLineOf, titleLineSchema, withHeader, withTitleLine, type TitleLine } from "./own-edits";

const profile = demoProfile();
const item = { id: "i1", title: "Mentor", subtitle: "Code Club", details: "Taught 40 pupils", link: "example.org/club", onResumes: true, startYear: 2022, startMonth: 3, endYear: null, endMonth: null, current: true };
const withSections = { ...profile, customSections: [{ id: "s1", title: "Volunteering", format: "ENTRIES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [item] }, { id: "s2", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [{ ...item, id: "i2", title: "Best Paper", link: "" }] }] };

describe("a resume's header (E36-5)", () => {
  it("is the name, the headline and the contact details", () => {
    expect(headerOf(profile)).toEqual({
      name: profile.basics.name,
      headline: profile.basics.headline,
      email: profile.basics.email,
      phone: profile.basics.phone,
      city: profile.basics.city,
      country: profile.basics.country,
      links: profile.basics.links,
    });
  });

  it("changes those and nothing else of the profile", () => {
    const next = withHeader(profile, { ...headerOf(profile), name: "Jane A. Doe", city: "Utrecht" });
    expect(next.basics).toMatchObject({ name: "Jane A. Doe", city: "Utrecht", summary: profile.basics.summary, dob: profile.basics.dob });
    expect(next.experience).toBe(profile.experience);
  });

  it("drops a link without an address and names one after its site, as Basics does", () => {
    const next = withHeader(profile, { ...headerOf(profile), links: [{ label: "", url: "github.com/janedoe-example" }, { label: "Empty", url: " " }] });
    expect(next.basics.links).toEqual([{ label: "GitHub", url: "github.com/janedoe-example" }]);
  });
});

describe("an entry's title line (E36-5)", () => {
  const role = profile.experience[0];

  it("is what the resume draws around the entry's text, for each kind of entry", () => {
    expect(titleLineOf(profile, `experience:${role.id}`)).toEqual({ kind: "experience", role: role.role, company: role.company, descriptor: role.descriptor, startYear: role.startYear, startMonth: role.startMonth, endYear: role.endYear, endMonth: role.endMonth, current: role.current });
    expect(titleLineOf(profile, `project:${profile.projects[0].id}`)).toMatchObject({ kind: "project", name: profile.projects[0].name, link: profile.projects[0].link });
    expect(titleLineOf(profile, `education:${profile.education[0].id}`)).toMatchObject({ kind: "education", degree: profile.education[0].degree, school: profile.education[0].school });
    expect(titleLineOf(profile, `certification:${profile.certifications[0].id}`)).toMatchObject({ kind: "certification", issuer: profile.certifications[0].issuer, credentialId: profile.certifications[0].credentialId });
    expect(titleLineOf(profile, `publication:${profile.publications[0].id}`)).toEqual({ kind: "publication", link: profile.publications[0].link });
    expect(titleLineOf(withSections, "custom-entry:i1")).toMatchObject({ kind: "custom-entry", title: "Mentor", subtitle: "Code Club", link: "example.org/club", current: true });
    expect(titleLineOf(withSections, "custom-line:i2")).toEqual({ kind: "custom-line", link: "" });
  });

  it("has none for a part that's all text, or an entry that's gone", () => {
    for (const id of ["summary", "skills", "languages", "custom-inline:s1", "experience:gone", "custom-entry:gone"]) expect(titleLineOf(withSections, id)).toBeNull();
  });

  it("changes that entry alone, and keeps its text and its skills", () => {
    const line = { ...(titleLineOf(profile, `experience:${role.id}`) as Extract<TitleLine, { kind: "experience" }>), role: "Lead Designer", endYear: 2025, endMonth: 6, current: false };
    const next = withTitleLine(profile, `experience:${role.id}`, line);
    expect(next?.experience[0]).toEqual({ ...role, role: "Lead Designer", endYear: 2025, endMonth: 6, current: false });
    expect(next?.experience.slice(1)).toEqual(profile.experience.slice(1));
    expect(next?.projects).toBe(profile.projects);
  });

  it("changes an item of one of the user's own sections, whichever section holds it", () => {
    const next = withTitleLine(withSections, "custom-line:i2", { kind: "custom-line", link: "example.org/best-paper" });
    expect(next?.customSections[1].items[0]).toMatchObject({ title: "Best Paper", link: "example.org/best-paper" });
    expect(next?.customSections[0]).toEqual(withSections.customSections[0]);
  });

  it("refuses a line of another kind, and an entry that's gone", () => {
    expect(withTitleLine(profile, `experience:${role.id}`, { kind: "publication", link: "" })).toBeNull();
    expect(withTitleLine(profile, "publication:gone", { kind: "publication", link: "" })).toBeNull();
  });

  it("takes dates as the profile editor does", () => {
    const line = { kind: "education", degree: "MSc", school: "TU Delft", startYear: 2013, startMonth: null, endYear: 2015, endMonth: null, current: false };
    expect(titleLineSchema.safeParse(line).success).toBe(true);
    expect(titleLineSchema.safeParse({ ...line, startYear: 13 }).success).toBe(false);
    expect(titleLineSchema.safeParse({ ...line, endMonth: 13 }).success).toBe(false);
    expect(titleLineSchema.safeParse({ ...line, kind: "degree" }).success).toBe(false);
  });
});

describe("what a part goes by in a copy's marks", () => {
  it("is its unit's id, and for an item of the user's own sections one name whatever the section's format", () => {
    expect(partOfUnit("experience:e1")).toBe("experience:e1");
    expect(partOfUnit("publication:p1")).toBe("publication:p1");
    expect(partOfUnit("custom-entry:i1")).toBe("custom-item:i1");
    expect(partOfUnit("custom-line:i1")).toBe("custom-item:i1");
  });
});

it("tells an edit that changes nothing, however its fields are ordered", () => {
  expect(sameEdit({ kind: "publication", link: "a" }, { link: "a", kind: "publication" })).toBe(true);
  expect(sameEdit({ kind: "publication", link: "a" }, { kind: "publication", link: "b" })).toBe(false);
});
