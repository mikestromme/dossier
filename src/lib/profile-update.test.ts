import { describe, expect, it } from "vitest";

import { demoProfile, demoResumeUnits } from "@/lib/demo-profile";

import { editedParts, profileUpdate } from "./profile-update";
import type { ProfileData } from "./profile";

const live = demoProfile();
const units = demoResumeUnits();
const copyOf = (profile: ProfileData): Omit<ProfileData, "photo"> => {
  const copy: Partial<ProfileData> = { ...profile };
  delete copy.photo;
  return copy as Omit<ProfileData, "photo">;
};
const update = (changes: Partial<Parameters<typeof profileUpdate>[0]>) =>
  profileUpdate({ copy: copyOf(live), live, units, trimmed: null, language: "English", includeReferences: false, ...changes });
const line = (id: string, title: string) => ({ id, title, subtitle: "", startYear: null, startMonth: null, endYear: null, endMonth: null, current: false, details: "", link: "", onResumes: true });

describe("profileUpdate (#301)", () => {
  it("has nothing to do when the profile hasn't changed", () => {
    expect(update({}).changed).toBe(false);
    expect(update({ copy: null }).changed).toBe(false);
  });

  it("ignores a change resumes don't show, such as the order of a list", () => {
    expect(update({ live: { ...live, facts: [{ id: "f", text: "A new fact" }] } }).changed).toBe(false);
  });

  it("brings in a corrected title and contact details, and keeps the resume's own text", () => {
    const [role, ...rest] = live.experience;
    const changed = { ...live, basics: { ...live.basics, email: "new@example.com" }, experience: [{ ...role, role: "Head of Design", bullets: "From the profile" }, ...rest] };
    const result = update({ live: changed });
    expect(result.changed).toBe(true);
    expect(result.copy?.experience[0].role).toBe("Head of Design");
    expect(result.copy?.basics.email).toBe("new@example.com");
    expect(result.units).toEqual(units);
  });

  it("leaves what was changed or added by hand on the resume as it is (E36-4)", () => {
    const [role, ...rest] = live.experience;
    const mine = { ...role, id: "own-1", role: "Mentor", company: "Design Guild" };
    const copy = { ...copyOf(live), basics: { ...live.basics, name: "Jane A. Doe" }, experience: [{ ...role, role: "Lead Designer" }, ...rest, mine] };
    const marks = { edited: ["header", `experience:${role.id}`], added: ["experience:own-1"] };
    // An entry made on the resume has its part there.
    const held = [...units, { id: "experience:own-1", label: "Design Guild role", text: "Mentored four designers" }];
    const changed = {
      ...live,
      basics: { ...live.basics, name: "Janet Doe", summary: "A new summary." },
      experience: [{ ...role, role: "Head of Design" }, ...rest.map((entry, index) => (index === 0 ? { ...entry, company: "Renamed Co" } : entry))],
    };
    const result = update({ copy, marks, units: held, live: changed });
    // The header and the role edited here stay; the summary isn't part of the header.
    expect(result.copy?.basics).toMatchObject({ name: "Jane A. Doe", summary: "A new summary." });
    expect(result.copy?.experience.find((entry) => entry.id === role.id)?.role).toBe("Lead Designer");
    // The entry made here stays, and everything else is brought up to date.
    expect(result.copy?.experience.find((entry) => entry.id === "own-1")).toEqual(mine);
    expect(result.copy?.experience.find((entry) => entry.id === rest[0].id)?.company).toBe("Renamed Co");
    expect(result.changed).toBe(true);

    // With nothing else changed in the profile, there's nothing to update.
    expect(update({ copy, marks, units: held, live: { ...live, experience: [{ ...role, role: "Head of Design" }, ...rest] } }).changed).toBe(false);
    // Without the marks, the profile's version wins, as on a resume that was only sent.
    expect(update({ copy, units: held, live: changed }).copy?.experience.find((entry) => entry.id === role.id)?.role).toBe("Head of Design");
  });

  it("takes a part edited by hand from the profile when that's the answer, and keeps the others (E36-10)", () => {
    const [role, second, ...rest] = live.experience;
    const copy = { ...copyOf(live), basics: { ...live.basics, name: "Jane A. Doe" }, experience: [{ ...role, role: "Lead Designer" }, { ...second, role: "Edited too" }, ...rest] };
    const marks = { edited: ["header", `experience:${role.id}`, `experience:${second.id}`], added: [] };
    const changed = { ...live, basics: { ...live.basics, name: "Janet Doe" }, experience: [{ ...role, role: "Head of Design" }, { ...second, role: "From the profile" }, ...rest] };
    const result = update({ copy, marks, take: [`experience:${role.id}`], live: changed });
    expect(result.copy?.experience.slice(0, 2).map((entry) => entry.role)).toEqual(["Head of Design", "Edited too"]);
    expect(result.copy?.basics.name).toBe("Jane A. Doe");
    expect(result.changed).toBe(true);
  });

  it("keeps an entry since deleted from the profile", () => {
    const [role, ...rest] = live.experience;
    const result = update({ live: { ...live, experience: rest } });
    expect(result.copy?.experience.map((entry) => entry.id)).toContain(role.id);
    expect(result.units).toEqual(units);
    expect(result.changed).toBe(false);
  });

  it("adds a new role to the section it holds, where the profile has it, in the profile's words", () => {
    const newest = { ...live.experience[0], id: "new-role", role: "Head of Design", company: "Acme", bullets: "Built the team" };
    const result = update({ live: { ...live, experience: [newest, ...live.experience] } });
    expect(result.changed).toBe(true);
    const ids = result.units.map((unit) => unit.id);
    expect(ids.indexOf("experience:new-role")).toBe(ids.indexOf(`experience:${live.experience[0].id}`) - 1);
    expect(result.units.find((unit) => unit.id === "experience:new-role")?.text).toBe("Built the team");
  });

  it("leaves out what was left out on purpose", () => {
    const [cut, ...kept] = units.filter((unit) => unit.id.startsWith("experience:"));
    const held = units.filter((unit) => unit.id !== cut.id);
    const result = update({ units: held, trimmed: [{ kind: "unit", unit: cut, index: 1 }] });
    expect(result.units.map((unit) => unit.id)).not.toContain(cut.id);
    expect(kept.length).toBeGreaterThan(0);
    expect(result.changed).toBe(false);
  });

  it("doesn't bring in a new section, which is for Add", () => {
    const withSection = { ...live, customSections: [{ id: "s1", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [line("i1", "Best Paper")] }] };
    const result = update({ live: withSection });
    expect(result.changed).toBe(false);
    expect(result.copy?.customSections).toEqual([]);
    expect(result.units).toEqual(units);
  });

  it("adds a new item to a custom section the resume holds, leaves its format alone, and joins inline items", () => {
    const sent = { id: "s1", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [line("i1", "Best Paper")] };
    const inline = { id: "s2", title: "Interests", format: "INLINE" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [line("i2", "Chess")] };
    const held = [...units, { id: "custom-line:i1", label: "Best Paper", text: "Best Paper, edited" }, { id: "custom-inline:s2", label: "Interests", text: "Chess" }];
    const now = {
      ...live,
      customSections: [
        { ...sent, format: "ENTRIES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [...sent.items, line("i3", "Fellow")] },
        { ...inline, items: [...inline.items, line("i4", "Climbing")] },
      ],
    };
    const result = update({ copy: copyOf({ ...live, customSections: [sent, inline] }), live: now, units: held });
    expect(result.changed).toBe(true);
    expect(result.copy?.customSections[0].format).toBe("LINES");
    expect(result.units.find((unit) => unit.id === "custom-line:i1")?.text).toBe("Best Paper, edited");
    expect(result.units.find((unit) => unit.id === "custom-line:i3")?.text).toBe("Fellow");
    expect(result.units.some((unit) => unit.id.startsWith("custom-entry:"))).toBe(false);
    expect(result.units.find((unit) => unit.id === "custom-inline:s2")?.text).toBe("Chess\nClimbing");
  });

  it("gives a draft only the new items, since its details follow the profile already", () => {
    const newest = { ...live.projects[0], id: "new-project", name: "Tideline" };
    const result = update({ copy: null, live: { ...live, projects: [newest, ...live.projects] } });
    expect(result.copy).toBeNull();
    expect(result.changed).toBe(true);
    expect(result.units.map((unit) => unit.id)).toContain("project:new-project");
  });
});

describe("the parts edited by hand that the profile has differently (E36-10)", () => {
  const [role, second] = live.experience;
  const asked = (changes: Partial<Parameters<typeof editedParts>[0]>) => editedParts({ copy: copyOf(live), marks: { edited: [] }, live, units, language: "English", ...changes });

  it("lists each with this resume's version next to the profile's, in words", () => {
    const copy = { ...copyOf(live), basics: { ...live.basics, name: "Jane A. Doe", city: "Utrecht" }, experience: [{ ...role, role: "Lead Designer", endYear: 2025, endMonth: 6, current: false }, ...live.experience.slice(1)] };
    const parts = asked({ copy, marks: { edited: ["header", `experience:${role.id}`] } });
    expect(parts.map((part) => [part.part, part.name])).toEqual([["header", "Name and contact details"], [`experience:${role.id}`, units.find((unit) => unit.id === `experience:${role.id}`)?.label]]);
    expect(parts[0].here).toContain("Jane A. Doe");
    expect(parts[0].here).toContain("Utrecht, Netherlands");
    expect(parts[0].inProfile).toContain(`${live.basics.name} · ${live.basics.headline}`);
    expect(parts[1].here).toMatch(/^Lead Designer, Northwind Logistics · Mar 2021 – Jun 2025/);
    expect(parts[1].inProfile).toMatch(/^Senior Product Designer, Northwind Logistics · Mar 2021 – Present/);
  });

  it("leaves out a part the profile has the same way, one it no longer has, and one that was never edited", () => {
    const copy = { ...copyOf(live), experience: [role, { ...second, role: "Edited here" }, ...live.experience.slice(2)] };
    // Marked, but the same as the profile's again.
    expect(asked({ copy, marks: { edited: [`experience:${role.id}`] } })).toEqual([]);
    // Edited here, and since deleted from the profile: there's no profile version to take.
    expect(asked({ copy, marks: { edited: [`experience:${second.id}`] }, live: { ...live, experience: live.experience.filter((entry) => entry.id !== second.id) } })).toEqual([]);
    // Different from the profile, but not by hand: the update just brings it up to date.
    expect(asked({ copy, marks: { edited: [] } })).toEqual([]);
  });

  it("finds an item of the user's own sections by its part on the resume", () => {
    const item = { id: "i1", title: "Mentor", subtitle: "Code Club", details: "", link: "", onResumes: true, startYear: 2022, startMonth: null, endYear: null, endMonth: null, current: true };
    const section = { id: "s1", title: "Volunteering", format: "ENTRIES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [item] };
    const copy = { ...copyOf(live), customSections: [{ ...section, items: [{ ...item, subtitle: "Coder Dojo" }] }] };
    const parts = asked({ copy, marks: { edited: ["custom-item:i1"] }, live: { ...live, customSections: [section] }, units: [...units, { id: "custom-entry:i1", label: "Mentor", text: "" }] });
    expect(parts).toEqual([{ part: "custom-item:i1", name: "Mentor", here: "Mentor, Coder Dojo · 2022 – Present", inProfile: "Mentor, Code Club · 2022 – Present" }]);
  });
});
