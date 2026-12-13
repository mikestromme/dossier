import { z } from "zod";

import { CustomSectionFormat } from "@/generated/prisma/enums";
import { titleLineSchema, type TitleLine } from "@/lib/own-edits";
import { partKey } from "@/lib/own-parts";
import type { CustomItem, CustomSection, ProfileData } from "@/lib/profile";
import { customKey } from "@/lib/resume-sections";

// What a tailored resume can get that its profile doesn't have (E36-7): an
// entry in one of its sections, or a section of its own. Both live in the
// application's own copy of the profile, marked as added there, and never
// reach the profile unless "Add to my profile too" copies them.

type Copied = Omit<ProfileData, "photo">;

/** What an entry of a section is: the kinds a title line has, or an item of an inline section, which is text alone. */
export type EntryKind = TitleLine["kind"] | "custom-inline";

const BUILT_IN: Record<string, EntryKind> = {
  experience: "experience",
  volunteering: "experience",
  projects: "project",
  education: "education",
  certifications: "certification",
  publications: "publication",
};
const FORMAT_KIND: Record<CustomSectionFormat, EntryKind> = { ENTRIES: "custom-entry", LINES: "custom-line", INLINE: "custom-inline" };

/** The built-in sections that hold entries, in the order resumes draw them. */
export const ENTRY_SECTIONS = Object.keys(BUILT_IN);

/** What kind of entry a section holds; null for one that's a single part (the summary, skills, languages) or isn't edited here (references). */
export function entryKindOf(sectionKey: string, customSections: readonly Pick<CustomSection, "id" | "format">[]): EntryKind | null {
  if (sectionKey in BUILT_IN) return BUILT_IN[sectionKey];
  const section = customSections.find((entry) => customKey(entry.id) === sectionKey);
  return section ? FORMAT_KIND[section.format] : null;
}

const NO_DATES = { startYear: null, startMonth: null, endYear: null, endMonth: null, current: false };

/** A title line with nothing in it, to start a new entry from; null for an inline item, which has none. */
export function emptyTitleLine(kind: EntryKind): TitleLine | null {
  switch (kind) {
    case "experience":
      return { kind, role: "", company: "", descriptor: "", ...NO_DATES };
    case "project":
      return { kind, name: "", link: "", ...NO_DATES };
    case "education":
      return { kind, degree: "", school: "", ...NO_DATES };
    case "certification":
      return { kind, issuer: "", year: null, month: null, expiryYear: null, expiryMonth: null, credentialId: "", link: "" };
    case "publication":
    case "custom-line":
      return { kind, link: "" };
    case "custom-entry":
      return { kind, title: "", subtitle: "", link: "", ...NO_DATES };
    case "custom-inline":
      return null;
  }
}

/** A new entry: its title line, when its kind has one, and its own text (bullets, notes, a name, a citation or a line). */
export const newEntrySchema = z.object({ line: titleLineSchema.nullable(), text: z.string().max(10_000) });
export type NewEntry = z.infer<typeof newEntrySchema>;

/** A new section of a resume's own: what it's called, how its items are drawn, and its first item. */
export const newSectionSchema = z.object({ title: z.string().trim().min(1, "Give the section a name.").max(100), format: z.enum(CustomSectionFormat), entry: newEntrySchema });

/**
 * Whether a new entry has what a resume draws it by: a role without a title
 * or an employer, or a line without text, would be an empty space on the page.
 */
export function hasSomethingToShow({ line, text }: NewEntry): boolean {
  const filled = (...values: string[]) => values.some((value) => value.trim() !== "");
  switch (line?.kind) {
    case "experience":
      return filled(line.role, line.company);
    case "project":
      return filled(line.name);
    case "education":
      return filled(line.degree, line.school);
    case "custom-entry":
      return filled(line.title);
    default:
      // A certification's name, a publication's citation, a line or an inline item: the text is the entry.
      return filled(text);
  }
}

/**
 * The profile with a new entry in a section, and the unit a resume draws it
 * by. An inline section is one unit, an item per line, so its new item is a
 * line more of that unit (`inline`). Null when the section isn't there, or
 * the title line isn't the kind its entries have.
 */
export function withNewEntry(profile: Copied, sectionKey: string, id: string, { line, text }: NewEntry): { profile: Copied; unitId: string; part: string; text: string; inline: boolean } | null {
  const kind = entryKindOf(sectionKey, profile.customSections);
  if (kind === null || (line?.kind ?? "custom-inline") !== kind) return null;
  const made = (next: Partial<Copied>, unitId: string, part: string, unitText = text) => ({ profile: { ...profile, ...next }, unitId, part, text: unitText.trim(), inline: false });
  const fields = line ? Object.fromEntries(Object.entries(line).filter(([key]) => key !== "kind")) : {};
  const inSection = (item: CustomItem) => profile.customSections.map((section) => (customKey(section.id) === sectionKey ? { ...section, items: [...section.items, item] } : section));
  const item = (values: Partial<CustomItem>): CustomItem => ({ id, title: "", subtitle: "", details: "", link: "", onResumes: true, ...NO_DATES, ...values });

  switch (line?.kind) {
    case "experience":
      return made({ experience: [...profile.experience, { id, location: "", volunteering: sectionKey === "volunteering", bullets: text, skillIds: [], ...(fields as Omit<Extract<TitleLine, { kind: "experience" }>, "kind">) }] }, `experience:${id}`, partKey.role(id));
    case "project":
      return made({ projects: [...profile.projects, { id, bullets: text, skillIds: [], ...(fields as Omit<Extract<TitleLine, { kind: "project" }>, "kind">) }] }, `project:${id}`, partKey.project(id));
    case "education":
      return made({ education: [...profile.education, { id, notes: text, ...(fields as Omit<Extract<TitleLine, { kind: "education" }>, "kind">) }] }, `education:${id}`, partKey.education(id));
    case "certification":
      return made({ certifications: [...profile.certifications, { id, name: text.trim(), onResumes: true, ...(fields as Omit<Extract<TitleLine, { kind: "certification" }>, "kind">) }] }, `certification:${id}`, partKey.certification(id));
    case "publication":
      return made({ publications: [...profile.publications, { id, citation: text.trim(), onResumes: true, link: line.link }] }, `publication:${id}`, partKey.publication(id));
    case "custom-entry":
      return made({ customSections: inSection(item({ ...(fields as Partial<CustomItem>), details: text })) }, `custom-entry:${id}`, partKey.item(id));
    case "custom-line":
      return made({ customSections: inSection(item({ title: text.trim(), link: line.link })) }, `custom-line:${id}`, partKey.item(id));
    default: {
      const section = profile.customSections.find((entry) => customKey(entry.id) === sectionKey)!;
      return { ...made({ customSections: inSection(item({ title: text.trim() })) }, `custom-inline:${section.id}`, partKey.item(id)), inline: true };
    }
  }
}

/** The profile with an empty section of the user's own, for `withNewEntry` to put its first item in. */
export function withNewSection(profile: Copied, id: string, title: string, format: CustomSectionFormat): Copied {
  return { ...profile, customSections: [...profile.customSections, { id, title: title.trim(), format, countsAs: "EXTRA_ACTIVITIES", items: [] }] };
}

/**
 * A copy with one entry brought in from the profile as it is now, for a
 * resume that doesn't hold it: the entry itself, the section of the user's
 * own it belongs to when the copy hasn't got that, and the skills it names.
 * Null when the profile has no such entry.
 */
export function withEntryFromProfile(copy: Copied, live: ProfileData, unitId: string): Copied | null {
  const id = unitId.slice(unitId.indexOf(":") + 1);
  const put = <T extends { id: string }>(held: readonly T[], entry: T | undefined): T[] | null => (entry ? [...held.filter((other) => other.id !== entry.id), entry] : null);
  const withSkills = (profile: Copied): Copied => {
    const known = new Set(profile.skills.map((skill) => skill.id));
    const named = new Set([...profile.experience, ...profile.projects].flatMap((entry) => entry.skillIds));
    return { ...profile, skills: [...profile.skills, ...live.skills.filter((skill) => named.has(skill.id) && !known.has(skill.id))] };
  };
  const taken = <K extends "experience" | "projects" | "education" | "certifications" | "publications">(list: K): Copied | null => {
    const entries = put<Copied[K][number]>(copy[list], live[list].find((entry) => entry.id === id));
    return entries && withSkills({ ...copy, [list]: entries });
  };
  if (unitId.startsWith("experience:")) return taken("experience");
  if (unitId.startsWith("project:")) return taken("projects");
  if (unitId.startsWith("education:")) return taken("education");
  if (unitId.startsWith("certification:")) return taken("certifications");
  if (unitId.startsWith("publication:")) return taken("publications");
  if (unitId.startsWith("custom-entry:") || unitId.startsWith("custom-line:")) {
    const section = live.customSections.find((entry) => entry.items.some((item) => item.id === id));
    const item = section?.items.find((entry) => entry.id === id);
    if (!section || !item) return null;
    const held = copy.customSections.find((entry) => entry.id === section.id);
    // The section stays where the copy has it, in the format it has there.
    return { ...copy, customSections: held ? copy.customSections.map((entry) => (entry.id === section.id ? { ...held, items: put(held.items, item)! } : entry)) : [...copy.customSections, { ...section, items: [item] }] };
  }
  return null;
}
