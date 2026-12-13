"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { Prisma } from "@/generated/prisma/client";
import { ChatRole, DocumentKind, Tone, VersionCause } from "@/generated/prisma/enums";
import { action, ActionError } from "@/lib/action";
import { isAiConfigured } from "@/lib/ai/config";
import { profileUnits } from "@/lib/ai/tasks/tailor-resume";
import { addableSkill, editsSchema, extractedSchema, matchSchema, SIGN_OFF_UNIT, trimmedSchema, unitsSchema, withSkillAdded, type Trimmed } from "@/lib/application-data";
import { loadDocuments, readJson } from "@/lib/application-documents";
import { WRITTEN_EMAIL_UNITS } from "@/lib/application-email";
import { documentLabels } from "@/lib/document-labels";
import { changeOwnCopy, frozenProfile, profileOfApplication, readFrozenCopy, restoreOwnCopy, sentWith, withSectionFromProfile } from "@/lib/frozen-copy";
import { copyStateOf, skillsOfIn, updateDocuments } from "@/lib/document-units";
import { DOCUMENT_LABELS } from "@/lib/file-name";
import { syncInterviewToCalendar } from "@/lib/google/availability";
import { addNextRound, prepSchema, setUpcomingInterview, upcomingRound } from "@/lib/interviews";
import { prepareInterviewJob, prepareJobKey } from "@/lib/jobs/prepare-interview";
import { messageJobKey, writeMessageJob } from "@/lib/jobs/write-message";
import { MESSAGE_KINDS, messageDraftSchema } from "@/lib/message-draft";
import { GoogleError } from "@/lib/google/errors";
import { FRAME_LABELS, isFrameUnit, isParagraph, leftOutOf, NEW_PARAGRAPH_LABEL, withFrame, WRITTEN_FRAME_UNITS } from "@/lib/letter-frame";
import { copyAt, readVersionState, saveVersion } from "@/lib/document-versions";
import { refineJob, refineJobKey } from "@/lib/jobs/refine";
import { regenerateUnitJob, unitJobKey } from "@/lib/jobs/regenerate-unit";
import { cancelJob, findUnfinishedJobs, startJob } from "@/lib/jobs/runner";
import { writeApplicationJobKey } from "@/lib/jobs/write-application";
import { emailJobKey, writeEmailJob } from "@/lib/jobs/write-email";
import { writeDocumentJob, writeDocumentJobKey } from "@/lib/jobs/write-document";
import { checkRequirementsJob, checkRequirementsJobKey } from "@/lib/jobs/check-requirements";
import { scoringProblem } from "@/lib/scoring";
import { headerEditSchema, headerOf, partOfUnit, sameEdit, titleLineOf, titleLineSchema, withHeader, withTitleLine } from "@/lib/own-edits";
import { HEADER_PART } from "@/lib/own-parts";
import { prisma } from "@/lib/prisma";
import { loadProfile } from "@/lib/profile-data";
import { findOrCreateSkill } from "@/lib/profile-entries";
import { profileUpdate } from "@/lib/profile-update";
import { sectionLayoutSchema, sectionName, sectionOfUnit, shownSkillIds } from "@/lib/resume-sections";
import { applicationProfileId, loadProfileSettings } from "@/lib/profiles";
import { THEME_FIELDS } from "@/lib/theme-data";
import { unitMoved } from "@/lib/unit-order";
import { cleanUnitText, isPublicationUnit, isVerbatimUnit, unitName } from "@/lib/unit-text";

const GONE = "That application no longer exists.";
const PART_GONE = "That part of the document no longer exists. Reload the page to see what's there now.";

const refresh = (id: string) => revalidatePath(`/applications/${id}`);

/** The Resume tab's layout switch (APP-4): the theme's own layout, or a single column. */
export const setFollowThemeLayout = action(
  z.object({ id: z.string().min(1), follow: z.boolean() }),
  async ({ id, follow }) => {
    const { count } = await prisma.application.updateMany({ where: { id }, data: { followThemeLayout: follow } });
    if (count === 0) throw new ActionError(GONE);
    refresh(id);
    return null;
  },
);

/** The Resume tab's Photo switch (#224): show the profile photo on this resume or not, whatever the profile says. */
export const setShowPhoto = action(z.object({ id: z.string().min(1), show: z.boolean() }), async ({ id, show }) => {
  const { count } = await prisma.application.updateMany({ where: { id }, data: { showPhoto: show } });
  if (count === 0) throw new ActionError(GONE);
  refresh(id);
  return null;
});

/** The Sections menu (#297): this resume's own order and which sections are on it. */
export const setApplicationSections = action(z.object({ id: z.string().min(1), order: sectionLayoutSchema.shape.order, off: sectionLayoutSchema.shape.off, titles: sectionLayoutSchema.shape.titles, links: sectionLayoutSchema.shape.links, entrySkills: sectionLayoutSchema.shape.entrySkills }), async ({ id, order, off, titles, links, entrySkills }) => {
  const application = await prisma.application.findUnique({ where: { id }, select: { sections: true } });
  if (!application) throw new ActionError(GONE);
  // What the menu doesn't hold stays as it is: references added by hand, and each entry's own skills (E36-6).
  const stored = readJson(sectionLayoutSchema, application.sections);
  const [withReferences, skillsOf] = [stored?.withReferences, stored?.skillsOf];
  await prisma.application.update({
    where: { id },
    data: { sections: { order, off, ...(titles ? { titles } : {}), ...(links ? { links } : {}), ...(entrySkills === undefined ? {} : { entrySkills }), ...(withReferences ? { withReferences } : {}), ...(skillsOf ? { skillsOf } : {}) } },
  });
  refresh(id);
  return null;
});

/** "Use the base resume's order": a draft follows the base resume again; one that was sent takes its order as it is now, once. */
export const followBaseSections = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  const application = await prisma.application.findUnique({ where: { id }, select: { frozen: true, profileId: true } });
  if (!application) throw new ActionError(GONE);
  const sections = sentWith(readFrozenCopy(application.frozen)) === null ? Prisma.DbNull : (await loadProfileSettings(application.profileId)).resumeSections;
  await prisma.application.update({ where: { id }, data: { sections } });
  refresh(id);
  return null;
});

/**
 * "Add" on the Sections menu (#297): puts a section from the profile on this
 * resume, in the profile's own words. Nothing else ever does: a resume only
 * holds what it was written with and what's added here.
 */
export const addApplicationSection = action(z.object({ id: z.string().min(1), key: z.string().min(1) }), async ({ id, key }) => {
  // From the profile it was made from (E24-6).
  const profileId = await applicationProfileId(id);
  const [application, profile, settings] = await Promise.all([
    prisma.application.findUnique({ where: { id }, select: { sections: true, language: true, frozen: true } }),
    loadProfile(profileId),
    loadProfileSettings(profileId),
  ]);
  if (!application) throw new ActionError(GONE);

  const fresh = profileUnits(profile, documentLabels(application.language)).filter((unit) => sectionOfUnit(unit.id, profile) === key);
  const added = new Set(fresh.map((unit) => unit.id));
  const copy = readFrozenCopy(application.frozen);
  await updateDocuments(
    id,
    async (documents, tx, extras) => {
      const units = documents[DocumentKind.RESUME];
      if (!units) throw new ActionError(PART_GONE);
      // A sent resume is drawn from its copy, so the section has to reach that too (#299). Taking one back on that it still holds changes nothing.
      const holdsIt = copy !== null && units.some((unit) => unit.text.trim() && sectionOfUnit(unit.id, frozenProfile(copy, profile)) === key);
      if (copy && !holdsIt) {
        await tx.application.update({ where: { id }, data: { frozen: withSectionFromProfile(copy, profile, key) as unknown as Prisma.InputJsonValue } });
      }
      for (const unit of fresh) {
        const index = units.findIndex((entry) => entry.id === unit.id);
        if (index < 0) units.push(unit);
        else if (!units[index].text.trim()) units[index] = unit;
      }
      // Back through here, so they're no longer listed as left out.
      const trimmed = extras.trimmed[DocumentKind.RESUME];
      if (trimmed) extras.trimmed[DocumentKind.RESUME] = trimmed.filter((cut) => !(cut.kind === "unit" ? added.has(cut.unit.id) : added.has(cut.unitId)));
    },
    { version: byHand(`Added the ${sectionName(key, profile.customSections)} section from the profile`) },
  );

  const own = readJson(sectionLayoutSchema, application.sections);
  const layout = own ?? settings.resumeSections;
  if (layout.off.includes(key) || key === "references") {
    await prisma.application.update({
      where: { id },
      data: {
        sections: {
          ...layout,
          off: layout.off.filter((entry) => entry !== key),
          ...(key === "references" ? { withReferences: true } : {}),
        },
      },
    });
  }
  refresh(id);
  return null;
});

/**
 * "Update from profile" (#301): titles, dates, contact details and links as
 * the profile has them now, with what's new in the sections this resume
 * holds. A part edited by hand on the resume stays as it is, unless `take`
 * names it (E36-10): then the profile's version comes in, and the part is the
 * profile's again. Parts the resume added are never touched. Answers with
 * the version Undo goes back to, or null when there was nothing to update.
 */
export const updateFromProfile = action(z.object({ id: z.string().min(1), take: z.array(z.string().max(200)).max(2000).default([]) }), async ({ id, take }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  const { application, liveProfile, resume, includeReferences } = await loadDocuments(id);
  if (!resume) throw new ActionError(PART_GONE);
  const copy = readFrozenCopy(application.frozen);
  const update = profileUpdate({ copy: copy?.profile ?? null, marks: copy ?? undefined, take, live: liveProfile, units: resume.units, trimmed: resume.trimmed ?? null, language: application.language, includeReferences });
  const taken = copy ? copy.edited.filter((part) => take.includes(part)) : [];
  if (!update.changed && taken.length === 0) return null;

  await updateDocuments(
    id,
    async (documents, tx) => {
      documents[DocumentKind.RESUME] = update.units;
      if (copy && update.copy) {
        const next = { ...copy, profile: update.copy, edited: copy.edited.filter((part) => !taken.includes(part)) };
        await tx.application.update({ where: { id }, data: { frozen: next as unknown as Prisma.InputJsonValue } });
      }
    },
    { version: byHand("Updated from the profile", DocumentKind.RESUME) },
  );
  refresh(id);
  return { undo: await undoVersion(id, DocumentKind.RESUME) };
});

/** A change by hand, as a version says it (E36-9). `of` makes one even when the units are as they were. */
const byHand = (detail: string, of?: DocumentKind) => ({ cause: VersionCause.BY_HAND, detail, ...(of ? { of } : {}) });

/**
 * The version to go back to in order to take a document's latest change
 * back: the one before its newest. Every change by hand answers with it, for
 * Undo on its toast.
 */
async function undoVersion(applicationId: string, kind: DocumentKind): Promise<string | null> {
  const [, previous] = await prisma.documentVersion.findMany({ where: { document: { applicationId, kind } }, orderBy: { createdAt: "desc" }, take: 2, select: { id: true } });
  return previous?.id ?? null;
}

/** "Edit" on a tailored resume's header (E36-5): its name, headline and contact details, for this application alone. */
export const editResumeHeader = action(headerEditSchema.extend({ id: z.string().min(1) }), async ({ id, ...header }) => {
  let changed = false;
  await updateDocuments(
    id,
    async (_documents, tx) => {
      const made = await changeOwnCopy(
        id,
        (profile) => {
          const next = withHeader(profile, header);
          return sameEdit(headerOf(next), headerOf(profile)) ? null : next;
        },
        { edited: [HEADER_PART] },
        tx,
      );
      if (made.outcome === "gone") throw new ActionError(GONE);
      changed = made.outcome === "changed";
    },
    { version: () => (changed ? byHand("Edited the name and contact details", DocumentKind.RESUME) : null) },
  );
  if (!changed) return null;
  refresh(id);
  return { undo: await undoVersion(id, DocumentKind.RESUME) };
});

/**
 * Which of a role's or project's skills its "Skills · …" line shows on this
 * resume, and in which order (E36-6): kept with the resume's sections, so the
 * profile's links between skills and entries stay as they are. All of them in
 * the entry's own order is no choice at all, and isn't kept. Says whether
 * anything changed.
 */
async function chooseEntrySkills(tx: Prisma.TransactionClient, id: string, unitId: string, skills: readonly string[]): Promise<boolean> {
  const application = await tx.application.findUnique({ where: { id }, select: { sections: true, frozen: true, profileId: true } });
  if (!application) throw new ActionError(GONE);
  const profile = readFrozenCopy(application.frozen)?.profile ?? (await loadProfile(application.profileId, tx));
  const entry = [...profile.experience.map((role) => ({ ...role, unit: `experience:${role.id}` })), ...profile.projects.map((project) => ({ ...project, unit: `project:${project.id}` }))].find(({ unit }) => unit === unitId);
  if (!entry) return false;
  const own = readJson(sectionLayoutSchema, application.sections);
  const layout = own ?? (await loadProfileSettings(application.profileId, tx)).resumeSections;
  const chosen = shownSkillIds({ skillsOf: { [unitId]: [...skills] } }, unitId, entry.skillIds);
  if (chosen.join("\n") === shownSkillIds(layout, unitId, entry.skillIds).join("\n")) return false;

  const others = Object.entries(layout.skillsOf ?? {}).filter(([key]) => key !== unitId);
  const skillsOf = Object.fromEntries(chosen.join("\n") === entry.skillIds.join("\n") ? others : [...others, [unitId, chosen]]);
  const rest = Object.fromEntries(Object.entries(layout).filter(([key]) => key !== "skillsOf"));
  await tx.application.update({ where: { id }, data: { sections: { ...rest, ...(Object.keys(skillsOf).length > 0 ? { skillsOf } : {}) } } });
  return true;
}

/**
 * "Details" on an entry of a tailored resume: its title line (E36-5: its
 * title, where, the dates and its link) and, for a role or a project, the
 * skills its line shows (E36-6), for this application alone. The part is
 * named after its new title line, as a newly written resume's would be.
 */
export const editEntryDetails = action(
  z.object({ id: z.string().min(1), unitId: z.string().min(1).max(200), line: titleLineSchema, skills: z.array(z.string().max(200)).max(200).optional() }),
  async ({ id, unitId, line, skills }) => {
    const application = await prisma.application.findUnique({ where: { id }, select: { language: true } });
    if (!application) throw new ActionError(GONE);
    let said: string | null = null;
    await updateDocuments(
      id,
      async (documents, tx) => {
        said = null;
        const made = await changeOwnCopy(
          id,
          (profile) => {
            const now = titleLineOf(profile, unitId);
            const next = withTitleLine(profile, unitId, line);
            if (!now || !next) throw new ActionError(PART_GONE);
            return sameEdit(now, line) ? null : next;
          },
          { edited: [partOfUnit(unitId)] },
          tx,
        );
        if (made.outcome === "gone") throw new ActionError(GONE);
        const unit = documents[DocumentKind.RESUME]?.find((entry) => entry.id === unitId);
        if (made.outcome === "changed" && unit) {
          unit.label = profileUnits({ ...made.copy.profile, photo: null }, documentLabels(application.language)).find((entry) => entry.id === unitId)?.label ?? unit.label;
        }
        const chose = skills ? await chooseEntrySkills(tx, id, unitId, skills) : false;
        if (made.outcome === "changed" || chose) said = `Edited the details of the ${unitName(unit ?? { id: unitId, label: "" })}`;
      },
      { version: () => (said ? byHand(said, DocumentKind.RESUME) : null) },
    );
    if (!said) return null;
    refresh(id);
    return { undo: await undoVersion(id, DocumentKind.RESUME) };
  },
);

/**
 * Moves an entry within its section on a tailored resume (E36-6), or a
 * paragraph among a letter's paragraphs (E36-8): before another one, or to
 * the end. Answers with the one that followed it, which is where Undo puts
 * it back, or null when it's there already.
 */
export const moveUnit = action(
  z.object({ id: z.string().min(1), document: z.enum([DocumentKind.RESUME, DocumentKind.COVER_LETTER]).default(DocumentKind.RESUME), unitId: z.string().min(1).max(200), before: z.string().min(1).max(200).nullable() }),
  async ({ id, document, unitId, before }) => {
    const application = await prisma.application.findUnique({ where: { id }, select: { frozen: true, profileId: true } });
    if (!application) throw new ActionError(GONE);
    let inSection: (unit: { id: string }) => boolean = isParagraph;
    if (document === DocumentKind.RESUME) {
      const profile = await profileOfApplication(application.frozen, application.profileId);
      const section = sectionOfUnit(unitId, profile);
      inSection = (unit) => section !== null && sectionOfUnit(unit.id, profile) === section;
    }
    let said = "";
    const moved = await updateDocuments(
      id,
      async (documents) => {
        const units = documents[document];
        const there = (unit: string | null) => unit === null || units?.some((entry) => entry.id === unit && inSection(entry));
        if (!units || !there(unitId) || !there(before)) throw new ActionError(PART_GONE);
        const next = unitMoved(units, unitId, before, inSection);
        if (!next) return null;
        said = `Moved the ${unitName(units.find((unit) => unit.id === unitId)!)}`;
        documents[document] = next.units;
        return { followed: next.followed };
      },
      { version: () => byHand(said) },
    );
    if (moved) refresh(id);
    return moved;
  },
);

/**
 * "Add below" on a letter's greeting or one of its paragraphs (E36-8): a new
 * paragraph right after it, with what was typed. "Write it" then has the AI
 * write it from that line, as Regenerate does.
 */
export const addLetterParagraph = action(z.object({ id: z.string().min(1), after: z.string().min(1).max(200), text: z.string().trim().min(1, "Write the paragraph, or say what it's for.").max(5000) }), async ({ id, after, text }) => {
  const unitId = `paragraph:${randomUUID()}`;
  await updateDocuments(id, async (documents) => {
    const units = documents[DocumentKind.COVER_LETTER];
    if (!units) throw new ActionError(PART_GONE);
    const unit = { id: unitId, label: NEW_PARAGRAPH_LABEL, text };
    const at = units.findIndex((entry) => entry.id === after && isParagraph(entry));
    // After that paragraph; after the greeting, or anything else of the frame, is before the first paragraph.
    const first = units.findIndex(isParagraph);
    const to = at >= 0 ? at + 1 : first >= 0 ? first : units.length;
    units.splice(to, 0, unit);
    documents[DocumentKind.COVER_LETTER] = withFrame(units, {});
  }, { version: byHand("Added a paragraph") });
  refresh(id);
  return { unitId, label: NEW_PARAGRAPH_LABEL };
});

/**
 * The Theme menu on the Resume and Cover letter tabs (#226, public issue 10):
 * gives the application's resume and cover letter another theme, together.
 * Only their look changes, so nothing is written again.
 */
export const setApplicationTheme = action(z.object({ id: z.string().min(1), themeId: z.string().min(1) }), async ({ id, themeId }) => {
  if (!(await prisma.theme.count({ where: { id: themeId } }))) {
    throw new ActionError("That theme doesn't exist anymore. Reload the page to see your themes.");
  }
  const application = await prisma.application.findUnique({ where: { id }, select: { frozen: true } });
  if (!application) throw new ActionError(GONE);
  await prisma.document.updateMany({
    where: { applicationId: id, kind: { in: [DocumentKind.RESUME, DocumentKind.COVER_LETTER] } },
    data: { themeId },
  });
  // A sent resume is drawn in the theme it was sent with, until it's given another here (#299).
  const copy = readFrozenCopy(application.frozen);
  if (copy && sentWith(copy)) {
    const theme = await prisma.theme.findUniqueOrThrow({ where: { id: themeId }, select: THEME_FIELDS });
    await prisma.application.update({ where: { id }, data: { frozen: { ...copy, themes: { RESUME: theme, COVER_LETTER: theme } } as unknown as Prisma.InputJsonValue } });
  }
  refresh(id);
  return null;
});

/**
 * The next interview's date and time (E9-9), or null to remove it. It shows
 * on the dashboard's Needs you while the application is in Interview,
 * and while Dossier keeps interviews in Google Calendar, the event is added,
 * moved or deleted to match.
 */
export const setInterviewDate = action(
  // `calendar: false` leaves Google Calendar out of this one interview (E29-5, LB3).
  z.object({ id: z.string().min(1), at: z.iso.datetime().nullable(), calendar: z.boolean().default(true) }),
  async ({ id, at, calendar }, { toast }) => {
    const { count } = await prisma.application.updateMany({ where: { id }, data: { nextInterviewAt: at ? new Date(at) : null } });
    if (count === 0) throw new ActionError(GONE);
    // The upcoming round gets it, or it starts the next one (E30-6).
    await setUpcomingInterview(id, at ? new Date(at) : null);
    refresh(id);
    // The board's card and the dashboard show it too (E29-5).
    revalidatePath("/applications");
    revalidatePath("/");
    if (!calendar) {
      toast(at ? "Interview date saved. It'll show on your dashboard." : "Interview date removed.");
      return null;
    }
    try {
      const { inCalendar } = await syncInterviewToCalendar(id);
      if (inCalendar) toast(at ? "Interview date saved, in your calendar too." : "Interview date removed, from your calendar too.");
      else toast(at ? "Interview date saved. It'll show on your dashboard." : "Interview date removed.");
    } catch (error) {
      if (!(error instanceof GoogleError)) throw error;
      toast(`${at ? "Interview date saved" : "Interview date removed"}, but your calendar wasn't changed: ${error.message}`);
    }
    return null;
  },
);

/**
 * Saves a unit edited by hand (APP-6). `expected` is the text the editor
 * started from: if the unit changed since (an AI rewrite that finished
 * meanwhile), nothing is saved, so neither version is lost unseen. The
 * text is the user's own, so the fact guard's hints go.
 */
export const saveUnit = action(
  z.object({
    id: z.string().min(1),
    document: z.enum(DocumentKind),
    unitId: z.string().min(1),
    text: z.string().max(10_000),
    expected: z.string(),
  }),
  async ({ id, document, unitId, text, expected }) => {
    const clean = cleanUnitText(unitId, text);
    // The email's recipient may be left empty, for the mail app to fill in.
    if (!clean && !(document === DocumentKind.EMAIL && unitId === "to")) {
      throw new ActionError("Write something first, or cancel to keep it as it was.");
    }

    let said = "";
    await updateDocuments(
      id,
      async (documents) => {
        const units = documents[document];
        const unit = units?.find((entry) => entry.id === unitId);
        said = `Edited the ${unitName(unit ?? { id: unitId, label: isFrameUnit(unitId) ? FRAME_LABELS[unitId] : "" })}`;
        // A letter written before E8-11 shows its frame without storing it: the first edit stores that part.
        if (!unit && units && document === DocumentKind.COVER_LETTER && isFrameUnit(unitId)) {
          documents[document] = withFrame(units, { [unitId]: clean });
          return;
        }
        if (!unit) throw new ActionError(PART_GONE);
        if (unit.text !== expected) {
          throw new ActionError("This part changed while you were editing it. Copy your text, cancel, and edit the new version.");
        }
        unit.text = clean;
        delete unit.unverified;
      },
      // An edit by hand is a version like any other change (E36-9), so it can be taken back.
      { version: () => byHand(said) },
    );
    refresh(id);
    return { text: clean };
  },
);

const unitInput = { id: z.string().min(1), document: z.enum(DocumentKind), unitId: z.string().min(1) };

/**
 * "Regenerate" (E8-4): rewrites one unit in the background and returns the
 * job's id. Asking again while it's being rewritten follows the same job.
 */
export const startRegenerating = action(
  z.object({
    ...unitInput,
    /** For a letter part an older letter only shows (E8-11): the text on screen, stored before it's rewritten. */
    shown: z.string().trim().min(1).max(2000).optional(),
  }),
  async ({ id, document, unitId, shown }) => {
    const frame = document === DocumentKind.COVER_LETTER && isFrameUnit(unitId);
    // The sender, date and signature come from the profile and the day, not the AI (E8-11).
    if ((frame && !WRITTEN_FRAME_UNITS.has(unitId)) || (document === DocumentKind.EMAIL && !WRITTEN_EMAIL_UNITS.has(unitId))) {
      throw new ActionError("This part isn't written by the AI. Edit it instead.");
    }
    // A certification or publication is the user's own (#293, #218).
    if (document === DocumentKind.RESUME && isVerbatimUnit(unitId)) {
      throw new ActionError(`A ${isPublicationUnit(unitId) ? "publication" : "certification"} stays as you wrote it. Edit it instead.`);
    }
    if (frame && shown) {
      await updateDocuments(id, async (documents) => {
        const units = documents[document];
        if (units && !units.some((entry) => entry.id === unitId)) documents[document] = withFrame(units, { [unitId]: shown });
      });
    }
    const row = await prisma.document.findUnique({ where: { applicationId_kind: { applicationId: id, kind: document } } });
    const unit = row && unitsSchema.parse(row.units).find((entry) => entry.id === unitId);
    if (!unit) throw new ActionError(PART_GONE);

    for (const job of await findUnfinishedJobs(unitJobKey(id))) {
      const input = regenerateUnitJob.input.safeParse(job.input);
      if (input.success && input.data.document === document && input.data.unitId === unitId) return job.id;
    }
    return startJob(regenerateUnitJob, { applicationId: id, document, unitId, from: unit.text }, { key: unitJobKey(id), applicationId: id });
  },
);

/**
 * Undo on the "Rewrote the summary." toast (E8-4): puts the previous
 * version back, unless the unit has changed again since.
 */
export const restoreUnit = action(
  z.object({
    ...unitInput,
    text: z.string().max(10_000),
    unverified: z.array(z.string()).optional(),
    /** The text it has now, which Undo replaces. */
    expected: z.string(),
  }),
  async ({ id, document, unitId, text, unverified, expected }) => {
    await updateDocuments(id, async (documents) => {
      const unit = documents[document]?.find((entry) => entry.id === unitId);
      if (!unit) throw new ActionError(PART_GONE);
      if (unit.text !== expected) throw new ActionError("It's been changed again since, so this can't be undone.");
      unit.text = text;
      if (unverified?.length) unit.unverified = unverified;
      else delete unit.unverified;
    }, { version: { cause: VersionCause.UNDONE } });
    refresh(id);
    return null;
  },
);

/** The answer on the Job posting tab, where there's nothing to change. */
const POSTING_REPLY = "I can change the resume, the cover letter or the email. Switch to one of them, or hover a section and pick “Ask AI”.";

/**
 * Sends a message from the Refine with AI panel (E8-5): saves it and starts
 * the reply in the background, returning the job's id. On the Job posting
 * tab without a picked unit, the reply comes at once and needs no AI.
 */
export const sendMessage = action(
  z.object({
    id: z.string().min(1),
    text: z.string().trim().min(1, "Write what should change first.").max(2000),
    /** The document on screen; null on the Job posting and Notes tabs, and on the Email tab before there's an email. */
    viewing: z.enum(DocumentKind).nullable(),
    /** The unit picked with "Ask AI". */
    target: z.object({ document: z.enum(DocumentKind), unitId: z.string().min(1) }).nullable(),
    /** Change, or Ask, which only answers (E30-10, AP5). */
    mode: z.enum(["change", "ask"]).default("change"),
  }),
  async ({ id, text, viewing, target, mode }) => {
    if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
    if (mode === "ask") target = null;

    if (mode === "change" && !viewing && !target) {
      const now = Date.now();
      await prisma.chatMessage.createMany({
        data: [
          { applicationId: id, role: ChatRole.USER, text, createdAt: new Date(now) },
          { applicationId: id, role: ChatRole.AI, text: POSTING_REPLY, createdAt: new Date(now + 1) },
        ],
      });
      refresh(id);
      return { jobId: null };
    }

    if (!(await isAiConfigured())) throw new ActionError("That needs an AI provider. Choose one in Settings → AI provider.");
    if ((await findUnfinishedJobs(refineJobKey(id))).length > 0) {
      throw new ActionError("I'm still working on your last message. Send this one when I'm done.");
    }
    let targetLabel: string | null = null;
    if (target) {
      const row = await prisma.document.findUnique({ where: { applicationId_kind: { applicationId: id, kind: target.document } } });
      const unit = row && unitsSchema.parse(row.units).find((entry) => entry.id === target.unitId);
      if (!unit) throw new ActionError(PART_GONE);
      targetLabel = unit.label;
    }

    const message = await prisma.chatMessage.create({
      data: { applicationId: id, role: ChatRole.USER, text, targetUnit: targetLabel },
      select: { id: true },
    });
    const jobId = await startJob(refineJob, { applicationId: id, messageId: message.id, request: text, target, viewing, mode }, { key: refineJobKey(id), applicationId: id });
    refresh(id);
    return { jobId };
  },
);

/** "A, B and C" */
const listOf = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * "Undo" under a reply in the chat (E8-6, APP-8): puts back what the reply
 * changed, units and tone, all or nothing. A unit edited again since is
 * never overwritten; the answer says which.
 */
export const undoMessage = action(z.object({ id: z.string().min(1), messageId: z.string().min(1) }), async ({ id, messageId }) => {
  const message = await prisma.chatMessage.findFirst({ where: { id: messageId, applicationId: id, role: ChatRole.AI } });
  const edits = message && editsSchema.safeParse(message.edits);
  if (!message || !edits?.success || edits.data.length === 0) throw new ActionError("There's nothing to undo in that message.");
  if (message.undone) throw new ActionError("That's already undone.");

  await updateDocuments(id, async (documents, tx) => {
    const changed = edits.data.flatMap((edit) => {
      const unit = documents[edit.document]?.find((entry) => entry.id === edit.unitId);
      return unit?.text === edit.text ? [] : [`the ${unitName(unit ?? { id: edit.unitId, label: "" })}`];
    });
    if (changed.length > 0) {
      throw new ActionError(
        `You've changed ${listOf(changed)} since, so undoing this would overwrite that. Edit ${changed.length === 1 ? "it" : "them"} by hand instead.`,
      );
    }
    for (const edit of edits.data) {
      const unit = documents[edit.document]!.find((entry) => entry.id === edit.unitId)!;
      unit.text = edit.previousText;
      if (edit.previousUnverified?.length) unit.unverified = edit.previousUnverified;
      else delete unit.unverified;
    }
    if (message.previousTone) await tx.application.update({ where: { id }, data: { tone: message.previousTone } });
    // Only once, even when two clicks race.
    const { count } = await tx.chatMessage.updateMany({ where: { id: messageId, undone: false }, data: { undone: true } });
    if (count === 0) throw new ActionError("That's already undone.");
  }, { version: { cause: VersionCause.UNDONE } });
  refresh(id);
  return { edited: edits.data.map(({ document, unitId }) => ({ document, unitId })) };
});

/**
 * "+ Add to profile" on the Job posting tab (E8-7, NEW-5): adds a missing
 * skill to the profile, and the requirement becomes partly covered.
 */
export const addMatchSkill = action(
  z.object({
    id: z.string().min(1),
    index: z.number().int().min(0),
    /** The role it was used in (E30-5): linked to the skill, and given the line below. */
    experienceId: z.string().min(1).nullish(),
    /** What was done with it, a line for that role's points; optional. */
    did: z.string().trim().max(500).optional(),
  }),
  async ({ id, index, experienceId, did }) => {
    const application = await prisma.application.findUnique({ where: { id }, select: { match: true, extracted: true } });
    if (!application) throw new ActionError(GONE);
    const match = matchSchema.safeParse(application.match);
    const extracted = extractedSchema.safeParse(application.extracted);
    const item = match.success ? match.data.items[index] : undefined;
    // The skill the button showed: the engine's, or the extracted requirement's in a match from before (#439).
    const name = item ? addableSkill(item, extracted.success ? extracted.data.requirements[index] : undefined)?.trim() : undefined;
    if (!match.success || !item || item.result !== "gap" || !name) {
      throw new ActionError("That requirement can't be added to your profile. Reload the page to see what's there now.");
    }

    // Into the profile it was made from (E24-6).
    const profileId = await applicationProfileId(id);
    const role = experienceId ? await prisma.experience.findFirst({ where: { id: experienceId, profileId }, select: { id: true, company: true, role: true, bullets: true } }) : null;
    if (experienceId && !role) throw new ActionError("That role is no longer in your profile. Reload the page to see what's there now.");
    const { skill } = await findOrCreateSkill(profileId, name);
    if (role) {
      await prisma.experienceSkill.upsert({ where: { experienceId_skillId: { experienceId: role.id, skillId: skill.id } }, create: { experienceId: role.id, skillId: skill.id }, update: {} });
      if (did) await prisma.experience.update({ where: { id: role.id }, data: { bullets: role.bullets.trim() ? `${role.bullets.trimEnd()}\n${did}` : did } });
    }
    const where = role ? role.company.trim() || role.role.trim() : "";
    const items = match.data.items.map((entry, position) =>
      position !== index ? entry : role ? { ...entry, result: "covered" as const, skill: skill.name, experienceIds: [role.id], note: where ? `At ${where}` : "In a role" } : withSkillAdded(entry, skill.name),
    );
    await prisma.application.update({ where: { id }, data: { match: { items } } });
    refresh(id);
    return { name: skill.name, where, experienceId: role?.id ?? null };
  },
);

// ─── Interviews (E30-6) ──────────────────────────────────────────────────────

const ROUND_GONE = "That round no longer exists. Reload the page to see what's there now.";

/**
 * "Prepare": writes "Getting ready" for the upcoming round, or the latest
 * one, in the background (only ever on this click), and returns the job's
 * id. An application in Interview without a round gets round 1.
 */
export const startPreparing = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  if (!(await isAiConfigured())) throw new ActionError("That needs an AI provider. Choose one in Settings → AI provider.");
  const key = prepareJobKey(id);
  const [running] = await findUnfinishedJobs(key);
  if (running) return running.id;
  const rounds = await prisma.interview.findMany({ where: { applicationId: id }, select: { id: true, round: true, at: true }, orderBy: { round: "asc" } });
  const round = upcomingRound(rounds) ?? rounds.at(-1) ?? (await addNextRound(id));
  if (!round) throw new ActionError(ROUND_GONE);
  return startJob(prepareInterviewJob, { applicationId: id, interviewId: round.id }, { key, applicationId: id });
});

/** A tick on "Getting ready", with when. */
export const tickPrep = action(
  z.object({ id: z.string().min(1), interviewId: z.string().min(1), index: z.number().int().min(0), done: z.boolean() }),
  async ({ id, interviewId, index, done }) => {
    const interview = await prisma.interview.findFirst({ where: { id: interviewId, applicationId: id }, select: { prep: true } });
    const prep = prepSchema.safeParse(interview?.prep);
    if (!interview || !prep.success || !prep.data[index]) throw new ActionError(ROUND_GONE);
    prep.data[index] = { ...prep.data[index], done, doneAt: done ? new Date().toISOString() : null };
    await prisma.interview.update({ where: { id: interviewId }, data: { prep: prep.data } });
    refresh(id);
    return null;
  },
);

/** A round's length, place, people and notes, by hand. */
export const updateInterview = action(
  z.object({
    id: z.string().min(1),
    interviewId: z.string().min(1),
    minutes: z.number().int().min(1).max(24 * 60).nullable(),
    place: z.string().trim().max(300),
    people: z.string().trim().max(2000),
    notes: z.string().trim().max(10_000),
  }),
  async ({ id, interviewId, minutes, place, people, notes }) => {
    const { count } = await prisma.interview.updateMany({ where: { id: interviewId, applicationId: id }, data: { minutes, place, people, notes } });
    if (count === 0) throw new ActionError(ROUND_GONE);
    refresh(id);
    return null;
  },
);

/** "Add the next round", once every round is past. */
export const addInterviewRound = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  const round = await addNextRound(id);
  if (!round) throw new ActionError("There's a round still to come. Change its date instead.");
  refresh(id);
  return round;
});

// ─── The offer, and messages drafted on a click (E30-7, E30-8) ──────────────

const calendarDate = z.iso.date().nullable();

/** The offer's details, by hand. */
export const saveOffer = action(
  z.object({
    id: z.string().min(1),
    salary: z.string().trim().max(200),
    decideBy: calendarDate,
    startDate: calendarDate,
    holidays: z.string().trim().max(200),
    office: z.string().trim().max(300),
  }),
  async ({ id, salary, decideBy, startDate, holidays, office }) => {
    if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
    const data = { salary, holidays, office, decideBy: decideBy ? new Date(`${decideBy}T00:00:00Z`) : null, startDate: startDate ? new Date(`${startDate}T00:00:00Z`) : null };
    await prisma.offer.upsert({ where: { applicationId: id }, create: { applicationId: id, ...data }, update: data });
    refresh(id);
    // Decide by shows on the board and the dashboard too.
    revalidatePath("/applications");
    revalidatePath("/");
    return null;
  },
);

/**
 * Draft an acceptance, Ask for more, Decline politely (E30-7), and Draft a
 * follow-up (E30-8): drafted in the background on this click, over any
 * draft before it. Returns the job's id.
 */
export const startWritingMessage = action(z.object({ id: z.string().min(1), kind: z.enum(MESSAGE_KINDS) }), async ({ id, kind }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  if (!(await isAiConfigured())) throw new ActionError("That needs an AI provider. Choose one in Settings → AI provider.");
  const key = messageJobKey(id);
  const [running] = await findUnfinishedJobs(key);
  if (running) throw new ActionError("A message is being drafted already. Try again once it's done.");
  return startJob(writeMessageJob, { applicationId: id, kind }, { key, applicationId: id });
});

/** A drafted message, as edited by hand. */
export const saveMessageDraft = action(
  z.object({ id: z.string().min(1), subject: z.string().max(500), body: z.string().max(20_000) }),
  async ({ id, subject, body }) => {
    const application = await prisma.application.findUnique({ where: { id }, select: { messageDraft: true } });
    const draft = messageDraftSchema.safeParse(application?.messageDraft);
    if (!draft.success) throw new ActionError("That draft is gone. Draft it again.");
    await prisma.application.update({ where: { id }, data: { messageDraft: { ...draft.data, subject, body } } });
    return null;
  },
);

/** "I sent it": sent some other way, so it's let go and "Quiet for" starts again (decided 17 November). */
export const markMessageSent = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  const { count } = await prisma.application.updateMany({ where: { id }, data: { messageDraft: Prisma.DbNull, contactedAt: new Date() } });
  if (count === 0) throw new ActionError(GONE);
  refresh(id);
  revalidatePath("/applications");
  revalidatePath("/");
  return null;
});

/** Lets a drafted message go, unsent. */
export const discardMessageDraft = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  await prisma.application.updateMany({ where: { id }, data: { messageDraft: Prisma.DbNull } });
  refresh(id);
  return null;
});

// ─── Known gaps (E30-5) ──────────────────────────────────────────────────────

/** "I don't have this" on a gap: it's never asked about again for this application. */
export const markKnownGap = action(z.object({ id: z.string().min(1), requirement: z.string().trim().min(1).max(2000) }), async ({ id, requirement }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  await prisma.knownGap.upsert({ where: { applicationId_requirement: { applicationId: id, requirement } }, create: { applicationId: id, requirement }, update: {} });
  refresh(id);
  return null;
});

/** Undo on "I don't have this". */
export const forgetKnownGap = action(z.object({ id: z.string().min(1), requirement: z.string().trim().min(1).max(2000) }), async ({ id, requirement }) => {
  await prisma.knownGap.deleteMany({ where: { applicationId: id, requirement } });
  refresh(id);
  return null;
});

// Private notes (E8-9, APP-14). They stay on this server and never go into
// a prompt: no AI task reads the Note table.

const noteBody = z.string().trim().min(1, "Write something first.").max(5000);

export const addNote = action(z.object({ id: z.string().min(1), body: noteBody }), async ({ id, body }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  await prisma.note.create({ data: { applicationId: id, body } });
  refresh(id);
  return null;
});

const NOTE_GONE = "That note no longer exists.";

export const updateNote = action(
  z.object({ id: z.string().min(1), noteId: z.string().min(1), body: noteBody }),
  async ({ id, noteId, body }) => {
    const { count } = await prisma.note.updateMany({ where: { id: noteId, applicationId: id }, data: { body } });
    if (count === 0) throw new ActionError(NOTE_GONE);
    refresh(id);
    return null;
  },
);

/** Deletes a note at once; it comes back with its date through `restoreNote` (Undo on the toast). */
export const deleteNote = action(z.object({ id: z.string().min(1), noteId: z.string().min(1) }), async ({ id, noteId }) => {
  const note = await prisma.note.findFirst({ where: { id: noteId, applicationId: id } });
  if (!note) throw new ActionError(NOTE_GONE);
  await prisma.note.delete({ where: { id: note.id } });
  refresh(id);
  return { body: note.body, createdAt: note.createdAt.toISOString(), updatedAt: note.updatedAt.toISOString() };
});

export const restoreNote = action(
  z.object({ id: z.string().min(1), body: noteBody, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }),
  async ({ id, body, createdAt, updatedAt }) => {
    if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
    await prisma.note.create({ data: { applicationId: id, body, createdAt: new Date(createdAt), updatedAt: new Date(updatedAt) } });
    refresh(id);
    return null;
  },
);

/**
 * "Leave out" (#217): takes a part off the tailored resume. It's listed with
 * what the page limit left out, so "Put back" brings it back to its place.
 * Returns where it is in that list, for Undo.
 */
export const leaveOutUnit = action(
  z.object({
    id: z.string().min(1),
    unitId: z.string().min(1),
    /** The resume, or the cover letter (E36-8), where any part can be left out, the date, the recipient and the greeting included. */
    document: z.enum([DocumentKind.RESUME, DocumentKind.COVER_LETTER]).default(DocumentKind.RESUME),
    /** For a part an older letter only shows (E8-11): its text on screen, kept for Put back. */
    shown: z.string().trim().max(2000).optional(),
  }),
  async ({ id, unitId, document, shown }) => {
    let said = "";
    const index = await updateDocuments(
      id,
      async (documents, _tx, extras) => {
        const units = documents[document];
        if (!units) throw new ActionError(PART_GONE);
        const earlier = extras.trimmed[document] ?? [];
        const at = units.findIndex((unit) => unit.id === unitId);
        let cut: Trimmed[number];
        if (at >= 0) {
          // A letter's paragraph goes back by its place among the paragraphs, whatever else is left out or put back meanwhile.
          const place = document === DocumentKind.COVER_LETTER && isParagraph(units[at]) ? units.filter(isParagraph).indexOf(units[at]) : at;
          const [unit] = units.splice(at, 1);
          cut = { kind: "unit", unit, index: place, byHand: true };
        } else {
          // A part of the letter's frame it doesn't store: left out all the same, with what it showed.
          const framed = document === DocumentKind.COVER_LETTER && (isFrameUnit(unitId) || unitId === SIGN_OFF_UNIT);
          if (!framed || leftOutOf(earlier).includes(unitId)) throw new ActionError(PART_GONE);
          cut = { kind: "unit", unit: { id: unitId, label: isFrameUnit(unitId) ? FRAME_LABELS[unitId] : "Sign-off", text: shown ?? "" }, index: 0, byHand: true };
        }
        said = `Left out the ${unitName(cut.unit)}`;
        // With the document itself, so a version has both (E36-9).
        extras.trimmed[document] = [...earlier, cut];
        return earlier.length;
      },
      { version: () => byHand(said, document) },
    );
    refresh(id);
    return { index };
  },
);

/**
 * "Put back" (E10-10, #217): restores a part or bullets left out, by hand or
 * to fit the page limit. Putting back twice changes nothing more.
 */
export const putBackTrimmed = action(
  z.object({ id: z.string().min(1), index: z.number().int().min(0), document: z.enum([DocumentKind.RESUME, DocumentKind.COVER_LETTER]).default(DocumentKind.RESUME) }),
  async ({ id, index, document }) => {
    let said = "";
    await updateDocuments(
      id,
      async (documents, _tx, extras) => {
        const units = documents[document];
        const trimmed = extras.trimmed[document] ?? [];
        const item = trimmed[index];
        if (!item) throw new ActionError(`That's already back. Reload the page to see the ${document === DocumentKind.RESUME ? "resume" : "letter"} as it is.`);
        if (!units) throw new ActionError(PART_GONE);
        if (item.kind === "unit") {
          said = `Put back the ${unitName(item.unit)}`;
          if (!units.some((unit) => unit.id === item.unit.id)) {
            if (document === DocumentKind.COVER_LETTER) {
              // A part of the letter's frame goes back to its place in the letter; a paragraph to its place among the paragraphs.
              const paragraphs = units.filter(isParagraph);
              if (isParagraph(item.unit)) paragraphs.splice(Math.min(item.index, paragraphs.length), 0, item.unit);
              documents[document] = withFrame([...units.filter((unit) => !isParagraph(unit)), ...(isParagraph(item.unit) ? [] : [item.unit]), ...paragraphs], {});
            } else units.splice(Math.min(item.index, units.length), 0, item.unit);
          }
        } else {
          const unit = units.find((entry) => entry.id === item.unitId);
          if (!unit) throw new ActionError(PART_GONE);
          said = `Put back ${item.lines.length === 1 ? "a bullet" : `${item.lines.length} bullets`} in the ${unitName(unit)}`;
          const lines = unit.text.split("\n");
          unit.text = [...lines, ...item.lines.filter((line) => !lines.includes(line))].filter(Boolean).join("\n");
        }
        extras.trimmed[document] = trimmed.filter((_, position) => position !== index);
      },
      { version: () => byHand(said, document) },
    );
    refresh(id);
    return null;
  },
);

// ─── Versions (E8-10, APP-13) ────────────────────────────────────────────────

const VERSION_GONE = "That version no longer exists. Open the history again to see what's there.";

/** A document's versions, newest first, without their units. */
export const listVersions = action(z.object({ id: z.string().min(1), document: z.enum(DocumentKind) }), async ({ id, document }) => {
  const versions = await prisma.documentVersion.findMany({
    where: { document: { applicationId: id, kind: document } },
    orderBy: { createdAt: "desc" },
    select: { id: true, cause: true, detail: true, createdAt: true },
  });
  return versions.map((version) => ({ ...version, createdAt: version.createdAt.toISOString() }));
});

/** One version's units, to look at before restoring it. */
export const loadVersion = action(z.object({ id: z.string().min(1), versionId: z.string().min(1) }), async ({ id, versionId }) => {
  const version = await prisma.documentVersion.findFirst({
    where: { id: versionId, document: { applicationId: id } },
    select: { units: true, document: { select: { kind: true } } },
  });
  if (!version) throw new ActionError(VERSION_GONE);
  return { document: version.document.kind, units: unitsSchema.parse(version.units) };
});

/**
 * Brings back an earlier version: its parts and their order, and since 1.16
 * what was left out of it, each entry's skills, and the application's own
 * copy of the profile as it was then, with the header, the title lines and
 * the parts only this resume has (E36-9). The document as it is now is
 * saved as a version first (unless it's already the newest), so nothing is
 * lost, and the restored state becomes a version of its own. A version from
 * before 1.16 brings back its units, as it always did. Returns its document,
 * or null when it's what's there now and `same` says to skip it.
 */
async function bringBack(id: string, versionId: string, { same = "refuse" }: { same?: "refuse" | "skip" } = {}): Promise<DocumentKind | null> {
  const version = await prisma.documentVersion.findFirst({
    where: { id: versionId, document: { applicationId: id } },
    select: { units: true, state: true, createdAt: true, document: { select: { id: true, kind: true } } },
  });
  if (!version) throw new ActionError(VERSION_GONE);
  const { kind } = version.document;
  const units = unitsSchema.parse(version.units);
  const state = readVersionState(version.state);
  const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  let skipped = false;
  await updateDocuments(
    id,
    async (documents, tx, extras) => {
      const current = documents[kind];
      if (!current) throw new ActionError(PART_GONE);
      const application = await tx.application.findUniqueOrThrow({ where: { id }, select: { frozen: true, sections: true, profileId: true } });
      const leftOutNow = extras.trimmed[kind] ?? null;

      // What was left out then; a version that doesn't say takes back what it holds again.
      const savedTrimmed = state && state.trimmed !== undefined ? trimmedSchema.safeParse(state.trimmed ?? []) : null;
      const leftOut = savedTrimmed?.success
        ? savedTrimmed.data
        : (leftOutNow ?? []).filter((cut) =>
            cut.kind === "unit" ? !units.some((unit) => unit.id === cut.unit.id) : !cut.lines.every((line) => units.find((unit) => unit.id === cut.unitId)?.text.includes(line)),
          );
      // The copy of the profile and the entries' skills are the resume's.
      const versions = kind === DocumentKind.RESUME ? await tx.documentVersion.findMany({ where: { documentId: version.document.id }, orderBy: { createdAt: "asc" }, select: { id: true, state: true } }) : [];
      const copy = copyAt(versions, versionId);
      const skills = kind === DocumentKind.RESUME && state?.skillsOf !== undefined ? state.skillsOf : undefined;
      const [copyNow, skillsNow] = [copyStateOf(application.frozen), skillsOfIn(application.sections)];

      if (alike(current, units) && alike(leftOutNow ?? [], leftOut) && (copy === undefined || alike(copyNow, copy)) && (skills === undefined || alike(skillsNow, skills))) {
        if (same === "skip") {
          skipped = true;
          return;
        }
        throw new ActionError("That's the version you have now.");
      }
      const newest = await tx.documentVersion.findFirst({ where: { documentId: version.document.id }, orderBy: { createdAt: "desc" }, select: { units: true, state: true } });
      const newestState = readVersionState(newest?.state);
      if (!newest || !alike(unitsSchema.parse(newest.units), current) || (newestState?.trimmed !== undefined && !alike(newestState.trimmed ?? [], leftOutNow ?? []))) {
        await saveVersion(tx, version.document.id, current, { cause: VersionCause.BEFORE_RESTORE }, { trimmed: leftOutNow, ...(kind === DocumentKind.RESUME ? { skillsOf: skillsNow } : {}) });
      }

      documents[kind] = units;
      extras.trimmed[kind] = leftOut.length > 0 ? leftOut : null;
      if (copy && !alike(copyNow, copy)) await restoreOwnCopy(id, copy, tx);
      if (skills !== undefined && !alike(skillsNow, skills)) {
        const own = readJson(sectionLayoutSchema, application.sections);
        const layout = own ?? (await loadProfileSettings(application.profileId, tx)).resumeSections;
        const rest = Object.fromEntries(Object.entries(layout).filter(([key]) => key !== "skillsOf"));
        // A resume that followed the base resume's sections and has no choice to keep follows them still.
        if (own || skills) await tx.application.update({ where: { id }, data: { sections: { ...rest, ...(skills ? { skillsOf: skills } : {}) } } });
      }
    },
    { version: () => (skipped ? null : { cause: VersionCause.RESTORED, detail: version.createdAt.toISOString(), of: kind }) },
  );
  if (skipped) return null;
  return kind;
}

/** "Restore this version" over an earlier version shown in place (E8-10). */
export const restoreVersion = action(z.object({ id: z.string().min(1), versionId: z.string().min(1) }), async ({ id, versionId }, { toast }) => {
  const kind = (await bringBack(id, versionId))!;
  toast(`Restored the ${DOCUMENT_LABELS[kind].toLowerCase()} as it was then. The version you had is in the history too.`);
  refresh(id);
  return null;
});

/**
 * Undo on the latest change, and "Go back to this" on an older one
 * (E30-11, AP2): brings back each version given, one per document, as a
 * new version. Returns the documents that changed.
 */
export const goBackTo = action(z.object({ id: z.string().min(1), versionIds: z.array(z.string().min(1)).min(1).max(3) }), async ({ id, versionIds }) => {
  const changed: DocumentKind[] = [];
  for (const versionId of versionIds) {
    const kind = await bringBack(id, versionId, { same: "skip" });
    if (kind) changed.push(kind);
  }
  if (changed.length === 0) throw new ActionError("That's how it is now already.");
  refresh(id);
  return changed;
});

// ─── A document it was created without (#367) ──────────────────────────────

/**
 * "Write the cover letter" (or resume) on an application created without
 * it: writes it in the background and returns the job's id. Asking again
 * while it's being written follows the same job.
 */
export const startWritingDocument = action(
  z.object({ id: z.string().min(1), kind: z.enum([DocumentKind.RESUME, DocumentKind.COVER_LETTER]) }),
  async ({ id, kind }) => {
    const application = await prisma.application.findUnique({ where: { id }, select: { documents: { select: { kind: true } } } });
    if (!application) throw new ActionError(GONE);
    if (application.documents.some((document) => document.kind === kind)) throw new ActionError("It's been written already. Reload the page to see it.");
    if (!(await isAiConfigured())) throw new ActionError("That needs an AI provider. Choose one in Settings → AI provider.");
    const key = writeDocumentJobKey(id, kind);
    const [running] = await findUnfinishedJobs(key);
    return running?.id ?? startJob(writeDocumentJob, { applicationId: id, kind }, { key, applicationId: id });
  },
);

// ─── The letter's tone and language (E30-9) ─────────────────────────────────

/**
 * Another tone or language on the cover letter's toolbar: kept on the
 * application, then the letter is written again in it, in the background,
 * through the writing job (AP3); it doesn't translate. Returns the job's id.
 */
export const rewriteLetter = action(
  z.object({ id: z.string().min(1), tone: z.enum(Tone).optional(), language: z.string().trim().min(1).max(60).optional() }),
  async ({ id, tone, language }) => {
    const application = await prisma.application.findUnique({ where: { id }, select: { documents: { where: { kind: DocumentKind.COVER_LETTER }, select: { id: true } } } });
    if (!application) throw new ActionError(GONE);
    if (application.documents.length === 0) throw new ActionError("Write the cover letter first.");
    if (!(await isAiConfigured())) throw new ActionError("That needs an AI provider. Choose one in Settings → AI provider.");
    const key = writeDocumentJobKey(id, DocumentKind.COVER_LETTER);
    const [running] = await findUnfinishedJobs(key);
    if (running) throw new ActionError("The letter is being written already. Try again once it's done.");
    await prisma.application.update({ where: { id }, data: { ...(tone ? { tone } : {}), ...(language ? { language } : {}) } });
    refresh(id);
    return startJob(writeDocumentJob, { applicationId: id, kind: DocumentKind.COVER_LETTER, rewrite: true }, { key, applicationId: id });
  },
);

// ─── Check again (E30-1) ─────────────────────────────────────────────────────

/** "Check again" next to the coverage ring: checks the requirements against the profile as it is now, in the background, and returns the job's id. */
export const startCheckingRequirements = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  const application = await prisma.application.findUnique({ where: { id }, select: { postingText: true } });
  if (!application) throw new ActionError(GONE);
  if (!application.postingText.trim()) throw new ActionError("This application has no posting to check against.");
  const problem = await scoringProblem();
  if (problem) throw new ActionError(problem);
  const key = checkRequirementsJobKey(id);
  const [running] = await findUnfinishedJobs(key);
  return running?.id ?? startJob(checkRequirementsJob, { applicationId: id }, { key, applicationId: id });
});

// ─── The email (Email tab) ───────────────────────────────────────────────────

/**
 * "Write the email" and "Rewrite": writes the application's email in the
 * background and returns the job's id. Asking again while it's being
 * written follows the same job.
 */
export const startWritingEmail = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  if (!(await prisma.application.count({ where: { id } }))) throw new ActionError(GONE);
  if (!(await isAiConfigured())) throw new ActionError("That needs an AI provider. Choose one in Settings → AI provider.");
  const [running] = await findUnfinishedJobs(emailJobKey(id));
  return running?.id ?? startJob(writeEmailJob, { applicationId: id }, { key: emailJobKey(id), applicationId: id });
});

/**
 * Undo on the "Rewrote the email." toast: puts back the email the rewrite
 * replaced, unless it has changed again since.
 */
export const undoEmailRewrite = action(z.object({ id: z.string().min(1), jobId: z.string().min(1) }), async ({ id, jobId }) => {
  const job = await prisma.job.findFirst({ where: { id: jobId, key: emailJobKey(id), status: "DONE" }, select: { result: true } });
  const result = writeEmailJob.result.safeParse(job?.result);
  const previous = result.success ? result.data.previous : null;
  if (!result.success || !previous) throw new ActionError("There's nothing to undo.");

  const same = (a: unknown, b: unknown) => JSON.stringify(unitsSchema.parse(a)) === JSON.stringify(unitsSchema.parse(b));
  await updateDocuments(id, async (documents) => {
    const current = documents[DocumentKind.EMAIL];
    if (!current) throw new ActionError(PART_GONE);
    if (!same(current, result.data.units)) {
      throw new ActionError("The email has changed since, so this can't be undone. Earlier versions are in its history.");
    }
    documents[DocumentKind.EMAIL] = previous;
  }, { version: { cause: VersionCause.UNDONE } });
  refresh(id);
  return null;
});

// ─── Writing a new application (E31-5) ───────────────────────────────────────

/** *Stop* while New application writes the documents: what's written stays (NA1). */
export const stopWritingApplication = action(z.object({ id: z.string().min(1) }), async ({ id }) => {
  for (const job of await findUnfinishedJobs(writeApplicationJobKey(id))) await cancelJob(job.id);
  refresh(id);
  return null;
});
