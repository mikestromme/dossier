import { z } from "zod";

import { partKey } from "@/lib/own-parts";
import { LINK_LABEL_MAX, LINK_URL_MAX, linksFrom, MAX_LINKS, type ProfileData } from "@/lib/profile";

// What a tailored resume shows of the profile besides its text, and can
// change for itself (E36-5): the header, and each entry's title line. An
// edit changes the application's own copy of the profile, never the profile.
// Only what a resume draws can be edited here: a role's place isn't, so it
// isn't. The limits are the profile editor's (profile/actions.ts).

type Copied = Omit<ProfileData, "photo">;

const text = (max: number) => z.string().max(max);
const year = z.number().int().min(1900).max(2100).nullable();
const month = z.number().int().min(1).max(12).nullable();
const span = { startYear: year, startMonth: month, endYear: year, endMonth: month, current: z.boolean() };

/** The header: the name, the headline and the contact details. */
export const headerEditSchema = z.object({
  name: text(200),
  headline: text(300),
  email: text(320),
  phone: text(60),
  city: text(120),
  country: text(120),
  links: z.array(z.object({ label: text(LINK_LABEL_MAX), url: text(LINK_URL_MAX) })).max(MAX_LINKS),
});
export type HeaderEdit = z.infer<typeof headerEditSchema>;

/**
 * An entry's title line, by the kind of unit it heads: everything the resume
 * draws around the unit's own text. A certification's name, a publication's
 * citation and a line's text are the unit's text, edited as text.
 */
export const titleLineSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("experience"), role: text(200), company: text(200), descriptor: text(300), ...span }),
  z.object({ kind: z.literal("project"), name: text(200), link: text(500), ...span }),
  z.object({ kind: z.literal("education"), degree: text(200), school: text(200), ...span }),
  z.object({ kind: z.literal("certification"), issuer: text(200), year, month, expiryYear: year, expiryMonth: month, credentialId: text(200), link: text(500) }),
  z.object({ kind: z.literal("publication"), link: text(500) }),
  z.object({ kind: z.literal("custom-entry"), title: text(3000), subtitle: text(300), link: text(500), ...span }),
  z.object({ kind: z.literal("custom-line"), link: text(500) }),
]);
export type TitleLine = z.infer<typeof titleLineSchema>;

/** The header as a profile has it. */
export function headerOf({ basics }: Copied): HeaderEdit {
  return { name: basics.name, headline: basics.headline, email: basics.email, phone: basics.phone, city: basics.city, country: basics.country, links: basics.links };
}

/** The profile with another header. Links without an address are dropped, and one without a name is named after its site, as in Basics. */
export function withHeader(profile: Copied, { links, ...fields }: HeaderEdit): Copied {
  return { ...profile, basics: { ...profile.basics, ...fields, links: linksFrom(links) } };
}

const spanOf = ({ startYear, startMonth, endYear, endMonth, current }: z.infer<z.ZodObject<typeof span>>) => ({ startYear, startMonth, endYear, endMonth, current });
const idOf = (unitId: string) => unitId.slice(unitId.indexOf(":") + 1);
const kindOf = (unitId: string) => unitId.slice(0, unitId.indexOf(":"));

/** The name a unit's entry goes by in a copy's marks (see own-parts.ts): a custom section's item is one part, whatever its section's format. */
export function partOfUnit(unitId: string): string {
  return unitId.startsWith("custom-entry:") || unitId.startsWith("custom-line:") ? partKey.item(idOf(unitId)) : unitId;
}

/** The title line of the entry a unit belongs to, as the profile has it; null for a unit without one, or whose entry is gone. */
export function titleLineOf(profile: Copied, unitId: string): TitleLine | null {
  const id = idOf(unitId);
  const item = () => profile.customSections.flatMap((section) => section.items).find((entry) => entry.id === id);
  switch (kindOf(unitId)) {
    case "experience": {
      const entry = profile.experience.find((role) => role.id === id);
      return entry ? { kind: "experience", role: entry.role, company: entry.company, descriptor: entry.descriptor, ...spanOf(entry) } : null;
    }
    case "project": {
      const entry = profile.projects.find((project) => project.id === id);
      return entry ? { kind: "project", name: entry.name, link: entry.link, ...spanOf(entry) } : null;
    }
    case "education": {
      const entry = profile.education.find((degree) => degree.id === id);
      return entry ? { kind: "education", degree: entry.degree, school: entry.school, ...spanOf(entry) } : null;
    }
    case "certification": {
      const entry = profile.certifications.find((certification) => certification.id === id);
      return entry
        ? { kind: "certification", issuer: entry.issuer, year: entry.year, month: entry.month, expiryYear: entry.expiryYear, expiryMonth: entry.expiryMonth, credentialId: entry.credentialId, link: entry.link }
        : null;
    }
    case "publication": {
      const entry = profile.publications.find((publication) => publication.id === id);
      return entry ? { kind: "publication", link: entry.link } : null;
    }
    case "custom-entry": {
      const entry = item();
      return entry ? { kind: "custom-entry", title: entry.title, subtitle: entry.subtitle, link: entry.link, ...spanOf(entry) } : null;
    }
    case "custom-line": {
      const entry = item();
      return entry ? { kind: "custom-line", link: entry.link } : null;
    }
    default:
      return null;
  }
}

/** The profile with a unit's title line changed; null when the unit has none of that kind, or its entry is gone. */
export function withTitleLine(profile: Copied, unitId: string, line: TitleLine): Copied | null {
  if (kindOf(unitId) !== line.kind || titleLineOf(profile, unitId) === null) return null;
  const id = idOf(unitId);
  const fields = Object.fromEntries(Object.entries(line).filter(([key]) => key !== "kind"));
  const changed = <T extends { id: string }>(entries: T[]): T[] => entries.map((entry) => (entry.id === id ? ({ ...entry, ...fields } as T) : entry));
  switch (line.kind) {
    case "experience":
      return { ...profile, experience: changed(profile.experience) };
    case "project":
      return { ...profile, projects: changed(profile.projects) };
    case "education":
      return { ...profile, education: changed(profile.education) };
    case "certification":
      return { ...profile, certifications: changed(profile.certifications) };
    case "publication":
      return { ...profile, publications: changed(profile.publications) };
    case "custom-entry":
    case "custom-line":
      return { ...profile, customSections: profile.customSections.map((section) => ({ ...section, items: changed(section.items) })) };
  }
}

/** Whether two edits say the same, however their fields are ordered. */
export const sameEdit = (a: object, b: object) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
