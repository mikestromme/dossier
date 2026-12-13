"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { Prisma } from "@/generated/prisma/client";
import { DocumentKind, VersionCause } from "@/generated/prisma/enums";
import { action, ActionError } from "@/lib/action";
import { profileUnits } from "@/lib/ai/tasks/tailor-resume";
import type { Unit } from "@/lib/application-data";
import { readJson } from "@/lib/application-documents";
import { documentLabels } from "@/lib/document-labels";
import { updateDocuments } from "@/lib/document-units";
import { changeOwnCopy, readFrozenCopy, type CopiedProfile, type FrozenCopy } from "@/lib/frozen-copy";
import { partOfUnit } from "@/lib/own-edits";
import { hasSomethingToShow, newEntrySchema, newSectionSchema, withEntryFromProfile, withNewEntry, withNewSection } from "@/lib/own-entries";
import { partKey } from "@/lib/own-parts";
import { prisma } from "@/lib/prisma";
import { loadProfile } from "@/lib/profile-data";
import { nextSort } from "@/lib/profile-entries";
import { applicationProfileId, loadProfileSettings } from "@/lib/profiles";
import { customKey, sectionLayoutSchema, sectionOfUnit } from "@/lib/resume-sections";
import { unitAdded } from "@/lib/unit-order";
import { cleanUnitText, unitName } from "@/lib/unit-text";

// Parts a tailored resume gets on the application itself (E36-7): an entry
// its profile doesn't have, a section of its own, an entry the profile has
// and the resume doesn't, and a new part copied to the profile on request.

const GONE = "That application no longer exists.";
const NO_RESUME = "This application has no tailored resume to add to.";
const SECTION_GONE = "That section is no longer on this resume. Reload the page to see what's there now.";
const NOTHING_TO_SHOW = "Fill in what it's called first, so there's something to show.";
const refresh = (id: string) => revalidatePath(`/applications/${id}`);
const asJson = (value: unknown) => value as Prisma.InputJsonValue;

/** A change by hand, as a version says it (E36-9). */
const byHand = (detail: string) => ({ cause: VersionCause.BY_HAND, detail });

const id = z.string().min(1);
const sectionKey = z.string().min(1).max(200);
type Tx = Prisma.TransactionClient;

/** What a resume's new part is called, as a newly written resume would call it. */
function labelOf(profile: CopiedProfile, unitId: string, language: string): string {
  return profileUnits({ ...profile, photo: null }, documentLabels(language)).find((unit) => unit.id === unitId)?.label ?? "New part";
}

/** A section that was taken off the resume is on it again once something is added to it. */
async function turnSectionOn(tx: Tx, applicationId: string, key: string) {
  const application = await tx.application.findUniqueOrThrow({ where: { id: applicationId }, select: { sections: true, profileId: true } });
  const layout = readJson(sectionLayoutSchema, application.sections) ?? (await loadProfileSettings(application.profileId, tx)).resumeSections;
  if (!layout.off.includes(key)) return;
  await tx.application.update({ where: { id: applicationId }, data: { sections: { ...layout, off: layout.off.filter((entry) => entry !== key) } } });
}

/**
 * "Add" on a section of a tailored resume: a role, project, degree,
 * certificate, publication or item its profile doesn't have. It lives in the
 * application's own copy of the profile, marked as added there, with a part
 * of its own on the resume, after the section's other entries.
 */
export const addResumeEntry = action(newEntrySchema.extend({ id, section: sectionKey }), async ({ id: applicationId, section, ...entry }) => {
  if (!hasSomethingToShow(entry)) throw new ActionError(NOTHING_TO_SHOW);
  const application = await prisma.application.findUnique({ where: { id: applicationId }, select: { language: true } });
  if (!application) throw new ActionError(GONE);
  const entryId = randomUUID();
  let said = "";
  const added = await updateDocuments(applicationId, async (documents, tx) => {
    const units = documents[DocumentKind.RESUME];
    if (!units) throw new ActionError(NO_RESUME);
    let made: ReturnType<typeof withNewEntry> = null;
    const result = await changeOwnCopy(
      applicationId,
      (profile) => {
        made = withNewEntry(profile, section, entryId, entry);
        if (!made) throw new ActionError(SECTION_GONE);
        return made.profile;
      },
      () => ({ added: [made!.part] }),
      tx,
    );
    const next = made as ReturnType<typeof withNewEntry>;
    if (result.outcome !== "changed" || !next) throw new ActionError(GONE);
    const profile = { ...result.copy.profile, photo: null };
    const held = units.find((unit) => unit.id === next.unitId);
    // An inline section is one part: its new item is one more line of it.
    if (next.inline && held) held.text = [held.text.trim(), next.text].filter(Boolean).join("\n");
    else if (!held) {
      const unit: Unit = { id: next.unitId, label: labelOf(result.copy.profile, next.unitId, application.language), text: cleanUnitText(next.unitId, next.text) };
      documents[DocumentKind.RESUME] = unitAdded(units, unit, (other) => sectionOfUnit(other.id, profile) === section);
    }
    await turnSectionOn(tx, applicationId, section);
    const label = labelOf(result.copy.profile, next.unitId, application.language);
    said = next.inline ? `Added “${next.text}” to ${label}` : `Added the ${unitName({ id: next.unitId, label })}`;
    return { unitId: next.unitId, label, inline: next.inline };
  }, { version: () => byHand(said) });
  refresh(applicationId);
  return added;
});

/**
 * "A section of its own": a section this resume has and its profile doesn't,
 * in one of the three formats the profile's own sections have, with its
 * first item, since a section without one isn't drawn.
 */
export const addResumeSection = action(newSectionSchema.extend({ id }), async ({ id: applicationId, title, format, entry }) => {
  if (!hasSomethingToShow(entry)) throw new ActionError(NOTHING_TO_SHOW);
  const application = await prisma.application.findUnique({ where: { id: applicationId }, select: { language: true } });
  if (!application) throw new ActionError(GONE);
  const [sectionId, itemId] = [randomUUID(), randomUUID()];
  const added = await updateDocuments(applicationId, async (documents, tx) => {
    const units = documents[DocumentKind.RESUME];
    if (!units) throw new ActionError(NO_RESUME);
    let made: ReturnType<typeof withNewEntry> = null;
    const result = await changeOwnCopy(
      applicationId,
      (profile) => {
        made = withNewEntry(withNewSection(profile, sectionId, title, format), customKey(sectionId), itemId, entry);
        if (!made) throw new ActionError("Those fields don't fit that format. Choose the format again.");
        return made.profile;
      },
      () => ({ added: [partKey.section(sectionId), made!.part] }),
      tx,
    );
    const next = made as ReturnType<typeof withNewEntry>;
    if (result.outcome !== "changed" || !next) throw new ActionError(GONE);
    units.push({ id: next.unitId, label: labelOf(result.copy.profile, next.unitId, application.language), text: cleanUnitText(next.unitId, next.text) });
    return { section: customKey(sectionId), unitId: next.unitId };
  }, { version: byHand(`Added a section of its own: ${title}`) });
  refresh(applicationId);
  return added;
});

/**
 * "From your profile" under a section's Add: an entry the profile has and
 * this resume doesn't, in the profile's own words, after the section's other
 * entries. A resume with its own copy of the profile gets the entry there
 * too, unless it holds one it changed by hand.
 */
export const addEntryFromProfile = action(z.object({ id, unitId: z.string().min(1).max(200) }), async ({ id: applicationId, unitId }) => {
  const application = await prisma.application.findUnique({ where: { id: applicationId }, select: { language: true } });
  if (!application) throw new ActionError(GONE);
  const live = await loadProfile(await applicationProfileId(applicationId));
  const fromProfile = profileUnits(live, documentLabels(application.language)).find((unit) => unit.id === unitId);
  const section = sectionOfUnit(unitId, live);
  if (!fromProfile || section === null || unitId.startsWith("custom-inline:")) throw new ActionError("Your profile no longer has that. Reload the page to see what's there now.");

  await updateDocuments(applicationId, async (documents, tx, extras) => {
    const units = documents[DocumentKind.RESUME];
    if (!units) throw new ActionError(NO_RESUME);
    if (units.some((unit) => unit.id === unitId)) return;
    // Back on the resume, so no longer among what was left out of it.
    const leftOut = extras.trimmed[DocumentKind.RESUME];
    if (leftOut) extras.trimmed[DocumentKind.RESUME] = leftOut.filter((cut) => (cut.kind === "unit" ? cut.unit.id : cut.unitId) !== unitId);
    const { frozen } = await tx.application.findUniqueOrThrow({ where: { id: applicationId }, select: { frozen: true } });
    const copy = readFrozenCopy(frozen);
    let profile: CopiedProfile = live;
    if (copy) {
      const own = [...copy.edited, ...copy.added].includes(partOfUnit(unitId));
      profile = (own ? copy.profile : withEntryFromProfile(copy.profile, live, unitId)) ?? copy.profile;
      if (!own) await tx.application.update({ where: { id: applicationId }, data: { frozen: asJson({ ...copy, profile } satisfies FrozenCopy) } });
    }
    const shown = { ...profile, photo: null };
    documents[DocumentKind.RESUME] = unitAdded(units, fromProfile, (other) => sectionOfUnit(other.id, shown) === section);
    await turnSectionOn(tx, applicationId, section);
  }, { version: byHand(`Added the ${unitName(fromProfile)} from the profile`) });
  refresh(applicationId);
  return null;
});

/**
 * "Add to my profile too" on a part this resume added: copies it into the
 * profile, as the resume shows it now, under the same id, so the two are the
 * same entry from then on. Its section goes with it when that's the
 * resume's own too. Nothing else of the resume reaches the profile.
 */
export const addPartToProfile = action(z.object({ id, unitId: z.string().min(1).max(200) }), async ({ id: applicationId, unitId }) => {
  const application = await prisma.application.findUnique({ where: { id: applicationId }, select: { frozen: true, documents: { where: { kind: DocumentKind.RESUME }, select: { units: true } } } });
  if (!application) throw new ActionError(GONE);
  const copy = readFrozenCopy(application.frozen);
  // An inline section is one part, which goes by its section.
  const part = unitId.startsWith("custom-inline:") ? partKey.section(unitId.slice(unitId.indexOf(":") + 1)) : partOfUnit(unitId);
  if (!copy || !copy.added.includes(part)) throw new ActionError("That's in your profile already.");
  const profileId = await applicationProfileId(applicationId);
  const text = (readJson(z.array(z.object({ id: z.string(), text: z.string() })), application.documents[0]?.units) ?? []).find((unit) => unit.id === unitId)?.text;
  const entryId = unitId.slice(unitId.indexOf(":") + 1);
  const { profile } = copy;
  const span = ({ startYear, startMonth, endYear, endMonth, current }: { startYear: number | null; startMonth: number | null; endYear: number | null; endMonth: number | null; current: boolean }) => ({ startYear, startMonth, endYear, endMonth, current });
  const gone = () => new ActionError("That part is no longer on this resume. Reload the page to see what's there now.");
  let alsoAdded: string[] = [];

  if (unitId.startsWith("experience:")) {
    const entry = profile.experience.find((role) => role.id === entryId);
    if (!entry) throw gone();
    await prisma.experience.create({
      data: { id: entry.id, profileId, role: entry.role, company: entry.company, location: entry.location, descriptor: entry.descriptor, volunteering: entry.volunteering, bullets: text ?? entry.bullets, sort: await nextSort(prisma.experience, { profileId }), ...span(entry) },
    });
  } else if (unitId.startsWith("project:")) {
    const entry = profile.projects.find((project) => project.id === entryId);
    if (!entry) throw gone();
    await prisma.project.create({ data: { id: entry.id, profileId, name: entry.name, link: entry.link, bullets: text ?? entry.bullets, sort: await nextSort(prisma.project, { profileId }), ...span(entry) } });
  } else if (unitId.startsWith("education:")) {
    const entry = profile.education.find((degree) => degree.id === entryId);
    if (!entry) throw gone();
    await prisma.education.create({ data: { id: entry.id, profileId, degree: entry.degree, school: entry.school, notes: text ?? entry.notes, sort: await nextSort(prisma.education, { profileId }), ...span(entry) } });
  } else if (unitId.startsWith("certification:")) {
    const entry = profile.certifications.find((certification) => certification.id === entryId);
    if (!entry) throw gone();
    const { issuer, year, month, expiryYear, expiryMonth, credentialId, link, onResumes } = entry;
    await prisma.certification.create({ data: { id: entry.id, profileId, name: text ?? entry.name, issuer, year, month, expiryYear, expiryMonth, credentialId, link, onResumes, sort: await nextSort(prisma.certification, { profileId }) } });
  } else if (unitId.startsWith("publication:")) {
    const entry = profile.publications.find((publication) => publication.id === entryId);
    if (!entry) throw gone();
    await prisma.publication.create({ data: { id: entry.id, profileId, citation: text ?? entry.citation, link: entry.link, onResumes: entry.onResumes, sort: await nextSort(prisma.publication, { profileId }) } });
  } else if (unitId.startsWith("custom-inline:")) {
    // A section of the resume's own that's one part: the section goes, with an item for each of its lines.
    const section = profile.customSections.find((entry) => entry.id === entryId);
    if (!section || !copy.added.includes(partKey.section(section.id))) throw gone();
    const lines = (text ?? section.items.map((item) => item.title).join("\n")).split("\n").map((line) => line.trim()).filter(Boolean);
    await prisma.customSection.create({
      data: { id: section.id, profileId, title: section.title, format: section.format, countsAs: section.countsAs, items: { create: lines.map((title, sort) => ({ title, sort })) } },
    });
    alsoAdded = [partKey.section(section.id), ...section.items.map((item) => partKey.item(item.id))];
  } else {
    const section = profile.customSections.find((entry) => entry.items.some((item) => item.id === entryId));
    const item = section?.items.find((entry) => entry.id === entryId);
    if (!section || !item) throw gone();
    // Its section first, when that's this resume's own as well.
    if (copy.added.includes(partKey.section(section.id))) {
      await prisma.customSection.create({ data: { id: section.id, profileId, title: section.title, format: section.format, countsAs: section.countsAs } });
      alsoAdded = [partKey.section(section.id)];
    } else if (!(await prisma.customSection.count({ where: { id: section.id } }))) throw new ActionError("Your profile no longer has that section. Add the section to your profile first.");
    const last = await prisma.customItem.aggregate({ where: { sectionId: section.id }, _max: { sort: true } });
    const own = section.format === "ENTRIES" ? { title: item.title, details: text ?? item.details } : { title: text ?? item.title, details: item.details };
    await prisma.customItem.create({ data: { id: item.id, sectionId: section.id, subtitle: item.subtitle, link: item.link, onResumes: item.onResumes, sort: (last._max.sort ?? -1) + 1, ...own, ...span(item) } });
  }

  // It's the profile's now: no longer one of the parts only this resume has.
  const inProfile = new Set([part, ...alsoAdded]);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE "Application" SET id = id WHERE id = ${applicationId}`;
    const now = readFrozenCopy((await tx.application.findUniqueOrThrow({ where: { id: applicationId }, select: { frozen: true } })).frozen);
    if (now) await tx.application.update({ where: { id: applicationId }, data: { frozen: asJson({ ...now, added: now.added.filter((entry) => !inProfile.has(entry)) } satisfies FrozenCopy) } });
  });
  refresh(applicationId);
  revalidatePath("/profile");
  return null;
});
