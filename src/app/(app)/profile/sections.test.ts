import { describe, expect, it } from "vitest";

import { BUILT_IN_SECTIONS } from "@/lib/resume-sections";

import { demoProfile } from "@/lib/demo-profile";

import { navSections, partHref, SECTIONS, sectionFromParam, sectionHref } from "./sections";

describe("profile sections", () => {
  it("start in a resume's usual order, between Basics and Facts about me", () => {
    expect(SECTIONS.map((section) => section.id)).toEqual(["basics", ...BUILT_IN_SECTIONS, "facts"]);
  });

  it("mark the ones that don't count towards Profile strength as optional (#216)", () => {
    expect(SECTIONS.filter((section) => section.optional).map((section) => section.id)).toEqual(["volunteering", "projects", "certifications", "publications", "references", "languages", "facts"]);
  });

  it("list in the order given, with a section the user made above References", () => {
    const section = { id: "a", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [] };
    const ids = navSections([section], ["facts", ...BUILT_IN_SECTIONS, "basics"]).map((entry) => entry.id);
    expect([ids[0], ids[1], ids.at(-1)]).toEqual(["facts", "summary", "basics"]);
    expect(ids.indexOf("custom:a")).toBe(ids.indexOf("references") - 1);
    expect(new Set(ids).size).toBe(SECTIONS.length + 1);
  });

  it("read the current section from the URL, falling back to Basics", () => {
    expect(sectionFromParam("experience")).toBe("experience");
    expect(sectionFromParam("facts")).toBe("facts");
    expect(sectionFromParam(undefined)).toBe("basics");
    expect(sectionFromParam("unknown")).toBe("basics");
    expect(sectionFromParam("new")).toBe("new");
    expect(sectionFromParam(["skills", "education"])).toBe("basics");
    expect(sectionHref("references")).toBe("/profile?section=references");
  });
});

describe("where a part of a resume is edited in the profile (E36-11)", () => {
  const profile = demoProfile();
  const [role] = profile.experience;

  it("is its section, with its entry open, on the profile the resume belongs to", () => {
    expect(partHref(`experience:${role.id}`, profile, "p1")).toBe(`/profile?section=experience&profile=p1&entry=${role.id}`);
    expect(partHref(`project:${profile.projects[0].id}`, profile)).toBe(`/profile?section=projects&entry=${profile.projects[0].id}`);
    expect(partHref(`education:${profile.education[0].id}`, profile)).toBe(`/profile?section=education&entry=${profile.education[0].id}`);
    expect(partHref(`certification:${profile.certifications[0].id}`, profile)).toContain("section=certifications&entry=");
    expect(partHref(`publication:${profile.publications[0].id}`, profile)).toContain("section=publications&entry=");
    // A volunteering role is listed under Volunteering.
    const volunteering = { ...profile, experience: [{ ...role, volunteering: true }] };
    expect(partHref(`experience:${role.id}`, volunteering)).toBe(`/profile?section=volunteering&entry=${role.id}`);
  });

  it("is the section alone for a part that's all of it, and Basics for the header and the contact details", () => {
    expect(partHref("summary", profile, "p1")).toBe("/profile?section=summary&profile=p1");
    expect(partHref("skills", profile)).toBe("/profile?section=skills");
    expect(partHref("languages", profile)).toBe("/profile?section=languages");
    expect(partHref("header", profile, "p1")).toBe("/profile?section=basics&profile=p1");
    expect(partHref("contact", profile)).toBe("/profile?section=basics");
  });

  it("finds an item of one of the user's own sections, and an inline section as a whole", () => {
    const item = { id: "i1", title: "Best Paper", subtitle: "", details: "", link: "", onResumes: true, startYear: null, startMonth: null, endYear: null, endMonth: null, current: false };
    const own = { ...profile, customSections: [{ id: "s1", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [item] }, { id: "s2", title: "Interests", format: "INLINE" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [] }] };
    expect(partHref("custom-line:i1", own)).toBe("/profile?section=custom:s1&entry=i1");
    expect(partHref("custom-inline:s2", own)).toBe("/profile?section=custom:s2");
    // A role the profile no longer has still leads to its section, where nothing opens for it.
    expect(partHref("experience:gone", profile)).toBe("/profile?section=experience&entry=gone");
    expect(partHref("custom-line:gone", own)).toBe("/profile?section=basics");
  });
});
