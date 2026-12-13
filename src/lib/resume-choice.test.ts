import { describe, expect, it } from "vitest";

import type { Extracted } from "@/lib/application-data";
import { demoProfile } from "@/lib/demo-profile";
import type { CustomItem, CustomSection, ProfileData, ProjectItem } from "@/lib/profile";

import { chooseForResume } from "./resume-choice";

const base = demoProfile();
const skill = (name: string) => base.skills.find((entry) => entry.name === name)!.id;
const none = { startYear: null, startMonth: null, endYear: null, endMonth: null, current: false };

const project = (id: string, name: string, bullets: string, skills: string[] = []): ProjectItem => ({ id, name, link: "", bullets, ...none, skillIds: skills.map(skill) });
const item = (id: string, title: string, extra: Partial<CustomItem> = {}): CustomItem => ({ id, title, subtitle: "", details: "", link: "", onResumes: true, ...none, ...extra });
const section = (id: string, title: string, format: CustomSection["format"], items: CustomItem[]): CustomSection => ({ id, title, format, countsAs: "EXTRA_ACTIVITIES", items });

/** Five projects, newest first as the profile has them: two about payments and design systems, three about other things. */
const projects = [
  project("garden", "Allotment planner", "Planned crop rotation for a shared allotment\nBuilt a watering calendar"),
  project("tokens", "Tidewater design tokens", "Built a token pipeline for a design system\nDocumented components in Figma", ["Design systems", "Figma"]),
  project("chess", "Chess club site", "Ran the club's website and its league table"),
  project("checkout", "Checkout redesign", "Redesigned a payments checkout and cut drop-off\nRan usability tests with merchants", ["User research"]),
  project("zine", "Photo zine", "Printed a zine of film photographs"),
];
const profile: ProfileData = { ...base, projects };

const extracted: Extracted = {
  title: "Senior Product Designer, Payments · Ledgerly",
  company: "Ledgerly",
  role: "Senior Product Designer, Payments",
  location: "Amsterdam",
  mode: "",
  salary: "",
  deadline: null,
  requirements: [{ text: "Experience with design systems" }, { text: "Usability testing with merchants" }],
  asksForReferences: false,
  language: "English",
} as Extracted;
const job = { extracted, match: null, posting: "Ledgerly builds payments for small shops. You'll own the checkout and our Figma library, and run research with merchants." };

const leftOutIds = (trimmed: ReturnType<typeof chooseForResume>["trimmed"]) => trimmed.map((cut) => (cut.kind === "unit" ? cut.unit.id : cut.unitId));

describe("chooseForResume (E36-13)", () => {
  it("keeps the projects that fit the posting best, up to the cap, and leaves the rest out as less relevant", () => {
    const choice = chooseForResume(profile, job, { projects: 2, items: 5 });
    // The two the posting is about stay, in the profile's own order.
    expect(choice.profile.projects.map((entry) => entry.id)).toEqual(["tokens", "checkout"]);
    expect(leftOutIds(choice.trimmed)).toEqual(["project:garden", "project:chess", "project:zine"]);
    for (const cut of choice.trimmed) expect(cut).toMatchObject({ kind: "unit", lessRelevant: true });
    // Each is kept in the profile's words, with the place it would have had among all the resume's parts.
    const garden = choice.trimmed.find((cut) => cut.kind === "unit" && cut.unit.id === "project:garden");
    expect(garden).toMatchObject({ unit: { label: "Allotment planner project", text: "Planned crop rotation for a shared allotment\nBuilt a watering calendar" } });
    const places = choice.trimmed.map((cut) => (cut.kind === "unit" ? cut.index : -1));
    const first = 1 + profile.experience.length;
    expect(places).toEqual([first, first + 2, first + 4]);
  });

  it("never leaves a role off, and changes nothing else in the profile", () => {
    const choice = chooseForResume(profile, job, { projects: 1, items: 1 });
    expect(choice.profile.experience).toEqual(profile.experience);
    expect(choice.profile.education).toEqual(profile.education);
    expect(choice.profile.skills).toEqual(profile.skills);
    expect(leftOutIds(choice.trimmed).every((id) => id.startsWith("project:"))).toBe(true);
  });

  it("keeps everything when the cap is All, or isn't reached", () => {
    expect(chooseForResume(profile, job, { projects: 0, items: 0 })).toEqual({ profile, trimmed: [] });
    expect(chooseForResume(profile, job, { projects: 5, items: 5 })).toEqual({ profile, trimmed: [] });
    expect(chooseForResume(profile, job, { projects: 8, items: 5 }).trimmed).toEqual([]);
  });

  it("keeps the first ones, in the profile's order, when the posting says nothing about any", () => {
    const choice = chooseForResume(profile, { ...job, extracted: { ...extracted, title: "", role: "", requirements: [] }, posting: "Wir suchen Verstärkung." }, { projects: 3, items: 5 });
    expect(choice.profile.projects.map((entry) => entry.id)).toEqual(["garden", "tokens", "chess"]);
  });

  it("ranks by the requirements before the rest of the posting, and counts a skill the posting names", () => {
    // "design systems" is asked for; "checkout" is only in the posting's text.
    expect(chooseForResume(profile, job, { projects: 1, items: 5 }).profile.projects.map((entry) => entry.id)).toEqual(["tokens"]);
    // With the match, its requirements are the ones that count.
    const match = { items: [{ requirement: "Has redesigned a checkout", result: "covered" as const, skill: null, experienceIds: [], note: "" }] };
    expect(chooseForResume(profile, { ...job, match }, { projects: 1, items: 5 }).profile.projects.map((entry) => entry.id)).toEqual(["checkout"]);
    // A skill is a word of its own: "Figma" in the posting counts for the project that used it, "Go" isn't in "good".
    const two = { ...profile, skills: [...profile.skills, { ...profile.skills[0], id: "go", name: "Go" }], projects: [project("a", "A", "Something"), { ...project("b", "B", "Something"), skillIds: ["go"] }] };
    const good = { extracted: { ...extracted, title: "", role: "", requirements: [] }, match: null, posting: "A good team." };
    expect(chooseForResume(two, good, { projects: 1, items: 5 }).profile.projects.map((entry) => entry.id)).toEqual(["a"]);
    expect(chooseForResume(two, { ...good, posting: "We write Go." }, { projects: 1, items: 5 }).profile.projects.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("chooses the items of the user's own sections the same way, each section by itself", () => {
    const talks = section("talks", "Talks", "ENTRIES", [
      item("t1", "Gardening for beginners", { details: "A talk at the allotment society" }),
      item("t2", "Design systems at scale", { details: "How a token pipeline keeps a design system honest" }),
      item("t3", "Checkout patterns", { subtitle: "Payments meetup", details: "What merchants need from a checkout" }),
    ]);
    const awards = section("awards", "Awards", "LINES", [item("a1", "Chess club champion"), item("a2", "Best payments product, Fintech Awards"), item("a3", "Photo of the year")]);
    const interests = section("interests", "Interests", "INLINE", [item("i1", "Climbing"), item("i2", "Chess"), item("i3", "Film photography")]);
    const withSections = { ...profile, projects: [], customSections: [talks, awards, interests] };

    const choice = chooseForResume(withSections, job, { projects: 3, items: 2 });
    const kept = Object.fromEntries(choice.profile.customSections.map((entry) => [entry.id, entry.items.map((entry) => entry.id)]));
    expect(kept).toEqual({
      talks: ["t2", "t3"],
      // Nothing in the posting about the other two: the first stays with the one that fits.
      awards: ["a1", "a2"],
      // One line on the page, so it stays whole.
      interests: ["i1", "i2", "i3"],
    });
    expect(leftOutIds(choice.trimmed)).toEqual(["custom-entry:t1", "custom-line:a3"]);
    expect(choice.trimmed[1]).toMatchObject({ kind: "unit", lessRelevant: true, unit: { text: "Photo of the year" } });
  });

  it("counts only what a resume shows of a section: an item kept off resumes is neither chosen nor left out", () => {
    const awards = section("awards", "Awards", "LINES", [item("a1", "Chess club champion"), item("a2", "Private note", { onResumes: false }), item("a3", "Best payments product"), item("a4", "")]);
    const choice = chooseForResume({ ...profile, projects: [], customSections: [awards] }, job, { projects: 3, items: 2 });
    // Two are shown, which is the cap: nothing is left out, and the hidden ones stay where they are.
    expect(choice.trimmed).toEqual([]);
    const one = chooseForResume({ ...profile, projects: [], customSections: [awards] }, job, { projects: 3, items: 1 });
    expect(one.profile.customSections[0].items.map((entry) => entry.id)).toEqual(["a2", "a3", "a4"]);
    expect(leftOutIds(one.trimmed)).toEqual(["custom-line:a1"]);
  });
});
