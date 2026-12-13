import { profileUnits } from "@/lib/ai/tasks/tailor-resume";
import type { Trimmed, Unit } from "@/lib/application-data";
import { documentLabels, type DocumentLabels } from "@/lib/document-labels";
import { headerOf, partOfUnit, sameEdit, titleLineOf, type HeaderEdit, type TitleLine } from "@/lib/own-edits";
import { HEADER_PART, updatedCopy } from "@/lib/own-parts";
import { formatDateRange, formatMonthYear, type ProfileData } from "@/lib/profile";
import { resumeContent } from "@/lib/resume-content";
import { sectionOfUnit } from "@/lib/resume-sections";

// "Update from profile" (#301): a resume that was sent, or edited by hand
// (E36-4), stopped following the profile. This brings its titles, dates and
// links up to date on request, with any items added since to sections the
// resume already has. The resume's own text stays, nothing leaves it, and
// what was changed or added by hand on the resume stays as it is.

type CopiedProfile = Omit<ProfileData, "photo">;

/**
 * The resume's units with what's new in the sections it holds, each where the
 * profile has it. What's left out stays out; a section it doesn't hold is for
 * Add. An inline section is one part, so its new items join its lines.
 */
function withNewParts(units: readonly Unit[], trimmed: Trimmed | null, profile: ProfileData, labels: DocumentLabels): Unit[] {
  const next = units.map((unit) => ({ ...unit }));
  const leftOut = (trimmed ?? []).map((cut) => (cut.kind === "unit" ? cut.unit.id : cut.unitId));
  const held = new Set([...units.map((unit) => unit.id), ...leftOut]);
  const heldSections = new Set([...held].map((id) => sectionOfUnit(id, profile)));
  const parts = profileUnits(profile, labels);
  const place = new Map(parts.map((part, index) => [part.id, index]));

  for (const part of parts) {
    const section = sectionOfUnit(part.id, profile);
    if (part.id.startsWith("custom-inline:")) {
      const unit = next.find((entry) => entry.id === part.id);
      if (!unit) continue;
      const lines = unit.text.split("\n");
      unit.text = [...lines, ...part.text.split("\n").filter((line) => !lines.includes(line))].join("\n");
    } else if (!held.has(part.id) && heldSections.has(section)) {
      const sameSection = next.filter((unit) => sectionOfUnit(unit.id, profile) === section);
      const later = sameSection.find((unit) => (place.get(unit.id) ?? -1) > place.get(part.id)!);
      const index = later ? next.indexOf(later) : next.indexOf(sameSection.at(-1)!) + 1;
      next.splice(index, 0, part);
    }
  }
  return next;
}

/** What "Update from profile" would do to a resume, and whether that changes what it shows. */
export function profileUpdate({
  copy,
  marks,
  take = [],
  live,
  units,
  trimmed,
  language,
  includeReferences,
}: {
  /** The profile it holds a copy of, since it was sent or edited by hand, or null for a draft that follows the profile already. */
  copy: CopiedProfile | null;
  /** The parts of the copy that are the application's own (E36-4), which stay as they are. */
  marks?: { edited: readonly string[]; added: readonly string[] };
  /** The parts edited by hand to take from the profile after all (E36-10): the user's answer for each. */
  take?: readonly string[];
  live: ProfileData;
  units: readonly Unit[];
  trimmed: Trimmed | null;
  language: string;
  includeReferences: boolean;
}): { copy: CopiedProfile | null; units: Unit[]; changed: boolean } {
  const labels = documentLabels(language);
  const nextCopy = copy && updatedCopy(copy, live, marks && { ...marks, edited: marks.edited.filter((part) => !take.includes(part)) });
  const profileOf = (held: CopiedProfile | null): ProfileData => (held ? { ...held, photo: null } : live);
  const nextUnits = withNewParts(units, trimmed, profileOf(nextCopy), labels);
  const shown = (profile: ProfileData, parts: readonly Unit[]) => JSON.stringify(resumeContent(profile, { units: [...parts], includeReferences }, labels));
  return { copy: nextCopy, units: nextUnits, changed: shown(profileOf(copy), units) !== shown(profileOf(nextCopy), nextUnits) };
}

/** A part edited by hand on a resume that the profile has differently now, in words: the resume's version and the profile's. */
export type EditedPart = { part: string; name: string; here: string; inProfile: string };

const joined = (...values: (string | null | undefined)[]) => values.map((value) => value?.trim()).filter(Boolean).join(" · ");

/** The header as one line: who, what, and how to reach them. */
const headerText = (header: HeaderEdit) => joined(header.name, header.headline, header.email, header.phone, [header.city, header.country].map((value) => value.trim()).filter(Boolean).join(", "), ...header.links.map((link) => link.label || link.url));

/** A title line as one line, with its dates as a resume in that language writes them. */
export function titleLineText(line: TitleLine, labels: DocumentLabels): string {
  const dates = { locale: labels.locale, present: labels.present };
  const titled = (title: string, at: string) => [title.trim(), at.trim()].filter(Boolean).join(", ");
  switch (line.kind) {
    case "experience":
      return joined(titled(line.role, line.company), formatDateRange(line, dates), line.descriptor);
    case "project":
      return joined(line.name, line.link, formatDateRange(line, dates));
    case "education":
      return joined(titled(line.degree, line.school), formatDateRange(line, dates));
    case "certification":
      return joined(line.issuer, formatMonthYear(line.year, line.month, dates), line.expiryYear === null ? "" : labels.validUntil(formatMonthYear(line.expiryYear, line.expiryMonth, dates)), line.credentialId, line.link);
    case "custom-entry":
      return joined(titled(line.title, line.subtitle), formatDateRange(line, dates), line.link);
    case "publication":
    case "custom-line":
      return line.link.trim() || "No link";
  }
}

/**
 * The parts of a resume that were edited by hand and that the profile has
 * differently now (E36-10): "Update from profile" asks about each, with the
 * resume's version next to the profile's. A part the profile no longer has,
 * or has the same way, isn't one; nor is a part the resume added.
 */
export function editedParts({ copy, marks, live, units, language }: { copy: CopiedProfile; marks: { edited: readonly string[] }; live: ProfileData; units: readonly Unit[]; language: string }): EditedPart[] {
  const labels = documentLabels(language);
  return marks.edited.flatMap((part): EditedPart[] => {
    if (part === HEADER_PART) {
      const [here, there] = [headerOf(copy), headerOf(live)];
      return sameEdit(here, there) ? [] : [{ part, name: "Name and contact details", here: headerText(here), inProfile: headerText(there) }];
    }
    // An item of the user's own sections goes by one name whatever its section's format; its part on the resume says which.
    const unit = units.find((entry) => partOfUnit(entry.id) === part);
    const unitId = unit?.id ?? (part.startsWith("custom-item:") ? null : part);
    const [here, there] = unitId ? [titleLineOf(copy, unitId), titleLineOf(live, unitId)] : [null, null];
    if (!here || !there || sameEdit(here, there)) return [];
    return [{ part, name: unit?.label || "A part of this resume", here: titleLineText(here, labels), inProfile: titleLineText(there, labels) }];
  });
}
