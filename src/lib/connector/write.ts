import "server-only";

import { z } from "zod";

import { ApplicationStatus, DocumentKind, VersionCause, type Tone } from "@/generated/prisma/enums";
import { guardSources, guardUnits, ownText, type FactSources } from "@/lib/ai/fact-guard";
import { resumeUnits } from "@/lib/ai/tasks/tailor-resume";
import { withoutFrame } from "@/lib/ai/tasks/write-cover-letter";
import { createApplicationFromDocuments } from "@/lib/application-create";
import { extractedOf, SIGN_OFF_UNIT, unitsSchema, type Extracted, type Match, type Trimmed, type Unit } from "@/lib/application-data";
import { citationText } from "@/lib/citation";
import { documentLabels } from "@/lib/document-labels";
import { updateDocuments } from "@/lib/document-units";
import { FRAME_LABELS, isFrameUnit, leftOutOf, withFrame, type Frame } from "@/lib/letter-frame";
import { prisma } from "@/lib/prisma";
import { formatDateRange, resumeCustomSections, type ProfileData } from "@/lib/profile";
import { profileOfApplication } from "@/lib/frozen-copy";
import { loadFactTexts, loadProfile } from "@/lib/profile-data";
import { loadProfileSettings } from "@/lib/profiles";
import { sectionLayoutSchema, withoutSectionsOff } from "@/lib/resume-sections";
import { loadSettings } from "@/lib/settings-data";
import { TONES } from "@/lib/tones";

// An application written in Claude chat and saved through the connector
// (#221, save_application): Claude reads the profile and the posting, writes
// the tailored resume and cover letter itself, and Dossier keeps them as a
// Draft application, as if it had written them. So Dossier needs no AI model
// of its own for this. The parts are checked like the AI's: roles, projects
// and degrees must be the profile's, skills its own skills, certifications,
// publications and custom sections come from the profile word for word, and with "Never invent experience" on,
// names and numbers the profile and posting don't back are marked "check this".
// A Draft saved this way can be revised the same way (public issue 116,
// update_application), rather than saved again as a second application.

/** Shown as what wrote the documents, where Dossier would show a prompt version. */
export const WRITTEN_IN_CLAUDE = "claude-chat";

export const writtenResumeSchema = z.object({
  summary: z.string().max(2000).describe("The candidate as this job would see them, as long as howToWrite.resume from get_profile says"),
  roles: z
    .array(z.object({ id: z.string(), bullets: z.array(z.string().max(400)).max(8) }))
    .describe("Every role from get_profile by its id, with its bullets tailored as howToWrite.resume says. A role you don't list stays on the resume with its own bullets: roles are never left off"),
  projects: z
    .array(z.object({ id: z.string(), bullets: z.array(z.string().max(400)).max(6) }))
    .default([])
    .describe(
      "The projects that belong on this resume, by their ids from get_profile, with their bullets tailored. In save_application, a project you don't list isn't on the resume: " +
        "Dossier keeps it under “Left out”, where the user can put it back. In update_application, one you don't list stays as it is",
    ),
  section_items: z
    .array(z.string().max(100))
    .max(300)
    .optional()
    .describe(
      "For save_application: the items of the user's own sections (otherSections in get_profile) that belong on this resume, by their ids. They go on word for word. " +
        "Leave it out to keep every item; when you give it, an item you don't list is kept under “Left out”, like a project. A section whose items have no ids is one line and stays whole",
    ),
  skills: z.array(z.string().max(100)).describe("The profile's own skills, most relevant first; others are dropped"),
  education: z.array(z.object({ id: z.string(), notes: z.string().max(600) })).default([]),
});

export const writtenLetterSchema = z.object({
  recipient: z.string().max(400).default("").describe("Address block, one line per line, e.g. 'Acme · Hiring team\\nBerlin'"),
  greeting: z.string().max(200).default("").describe("e.g. 'Dear Acme team,'"),
  paragraphs: z
    .array(z.object({ label: z.string().max(60).default(""), text: z.string().min(1).max(3000) }))
    .min(1)
    .max(6)
    .describe("The letter's paragraphs, without greeting, sign-off or name: as many and as long as howToWrite.coverLetter from get_profile says"),
  sign_off: z.string().max(60).default("").describe("e.g. 'Warm regards,'; empty uses the tone's own"),
});

export const writtenDetailsSchema = z.object({
  company: z.string().max(300),
  role: z.string().max(300),
  title: z.string().max(500).optional(),
  location: z.string().max(300).default(""),
  mode: z.string().max(100).default("").describe("e.g. Remote, Hybrid, On-site"),
  salary: z.string().max(200).default(""),
  deadline: z.iso.date().nullable().default(null),
  language: z.string().max(60).default("English").describe("The language the documents are written in"),
});

export const writtenMatchSchema = z
  .array(
    z.object({
      requirement: z.string().max(300),
      result: z.enum(["covered", "partial", "gap"]),
      note: z.string().max(300).nullable().default(null),
    }),
  )
  .max(30)
  .default([]);

export type WrittenApplication = {
  /** The profile it was written from (E24-6); the first when it's missing. */
  profileId?: string;
  posting: string;
  postingUrl: string;
  postingId: string | null;
  details: z.output<typeof writtenDetailsSchema>;
  resume: z.output<typeof writtenResumeSchema>;
  letter: z.output<typeof writtenLetterSchema>;
  match: z.output<typeof writtenMatchSchema>;
  note: string;
};

/** The cover letter's parts, as the AI's are made (src/lib/ai/tasks/write-cover-letter.ts). */
function letterUnits(letter: z.output<typeof writtenLetterSchema>, signOff: string): Unit[] {
  const tidy = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n");
  return unitsSchema.parse([
    ...(letter.recipient.trim() ? [{ id: "recipient", label: FRAME_LABELS.recipient, text: tidy(letter.recipient) }] : []),
    ...(letter.greeting.trim() ? [{ id: "greeting", label: FRAME_LABELS.greeting, text: letter.greeting.trim() }] : []),
    ...withoutFrame(letter.paragraphs, signOff)
      .filter((paragraph) => paragraph.text.trim())
      .map((paragraph, index) => ({ id: `paragraph:${index + 1}`, label: paragraph.label.trim() || `Paragraph ${index + 1}`, text: paragraph.text.trim() })),
    { id: SIGN_OFF_UNIT, label: "Sign-off", text: signOff },
  ]);
}

/** The tone's sign-off for a letter in English or without its own, else the letter's. */
function signOffFor(letter: z.output<typeof writtenLetterSchema>, tone: Tone, language: string): string {
  const english = /^english$/i.test(language.trim() || "English");
  return english || !letter.sign_off.trim() ? TONES[tone].signOff : letter.sign_off.trim();
}

/** The units with names and numbers `sources` don't back marked; the recipient and greeting aren't claims about the candidate. */
function checked(units: Unit[], sources: FactSources): Unit[] {
  return guardUnits(units, sources).map((unit) => (isFrameUnit(unit.id) ? units.find((entry) => entry.id === unit.id)! : unit));
}

const unverifiedOf = (units: Unit[]) => units.filter((unit) => unit.unverified?.length).map((unit) => ({ part: unit.label, items: unit.unverified! }));

const matchOf = (items: z.output<typeof writtenMatchSchema>): Match => ({
  items: items.map((item) => ({ requirement: item.requirement, result: item.result, skill: null, experienceIds: [], note: item.note })),
});

/**
 * The parts of the profile a resume Claude wrote leaves off, by their unit ids (E36-14): every project it doesn't
 * list, and, once it lists any items of the user's own sections, every item it doesn't. An inline section is one
 * line on the page, so it stays whole.
 */
function unlistedParts(profile: ProfileData, resume: z.output<typeof writtenResumeSchema>): Set<string> {
  const projects = new Set(resume.projects.map((project) => project.id));
  const items = resume.section_items && new Set(resume.section_items);
  return new Set([
    ...profile.projects.filter((entry) => !projects.has(entry.id)).map((entry) => `project:${entry.id}`),
    ...(items
      ? resumeCustomSections(profile.customSections)
          .filter((section) => section.format !== "INLINE")
          .flatMap((section) => section.items.filter((item) => !items.has(item.id)).flatMap((item) => [`custom-entry:${item.id}`, `custom-line:${item.id}`]))
      : []),
  ]);
}

/**
 * The sections the user made, as get_profile gives them, with each item's id for save_application's section_items.
 * An inline section's items share one line and can't be left out one by one, so they come as plain text.
 */
export function sectionsForClaude(profile: ProfileData) {
  return resumeCustomSections(profile.customSections).map((section) => ({
    title: section.title,
    items: section.items.map((item) =>
      section.format === "ENTRIES"
        ? { id: item.id, title: item.title, subtitle: item.subtitle, dates: formatDateRange(item), details: item.details.split("\n").map((line) => line.trim()).filter(Boolean) }
        : section.format === "LINES"
          ? { id: item.id, text: citationText(item.title) }
          : citationText(item.title),
    ),
  }));
}

/** Saves an application Claude wrote; returns its id and the parts marked "check this". */
export async function saveWrittenApplication(input: WrittenApplication): Promise<{ applicationId: string; unverified: { part: string; items: string[] }[] }> {
  const [fullProfile, settings, own] = await Promise.all([loadProfile(input.profileId), loadSettings(), loadProfileSettings(input.profileId)]);
  // A section that's off on the base resume isn't on it (#297).
  const profile = withoutSectionsOff(fullProfile, own.resumeSections);
  const { details } = input;
  const extracted: Extracted = {
    title: details.title?.trim() || null,
    company: details.company.trim() || null,
    role: details.role.trim() || null,
    location: details.location.trim() || null,
    mode: details.mode.trim() || null,
    salary: details.salary.trim() || null,
    deadline: details.deadline,
    requirements: input.match.map((item) => ({ text: item.requirement, kind: "other", skill: null, years: null, language: null })),
    asksForReferences: false,
    language: details.language.trim() || null,
  };
  const match = matchOf(input.match);

  const tone = settings.defaultTone;
  // What Claude didn't list isn't on the resume (E36-14, public issue 97): it waits under "Left out", with Put back,
  // in the profile's own words and where it would have stood. Roles stay whether listed or not.
  const every = resumeUnits(profile, input.resume, documentLabels(details.language));
  const unlisted = unlistedParts(profile, input.resume);
  const resumeLeftOut: Trimmed = every.flatMap((unit, index) => (unlisted.has(unit.id) ? [{ kind: "unit" as const, unit, index, lessRelevant: true as const }] : []));
  let resume = every.filter((unit) => !unlisted.has(unit.id));
  let letter = letterUnits(input.letter, signOffFor(input.letter, tone, details.language));
  if (settings.strict) {
    const facts = input.note.trim() ? [input.note.trim()] : [];
    const sources = guardSources(profile, extracted, input.posting, facts);
    resume = checked(resume, sources);
    letter = checked(letter, sources);
  }

  const applicationId = await createApplicationFromDocuments({
    reading: { posting: input.posting, extracted, extractedWith: WRITTEN_IN_CLAUDE, matchedWith: WRITTEN_IN_CLAUDE },
    documents: { resume, resumeWith: WRITTEN_IN_CLAUDE, resumeLeftOut, letter, letterWith: WRITTEN_IN_CLAUDE },
    match,
    details: {
      title: details.title?.trim() || [details.role, details.company].filter((part) => part.trim()).join(" · "),
      company: details.company.trim(),
      role: details.role.trim(),
      location: details.location.trim(),
      mode: details.mode.trim(),
      salary: details.salary.trim(),
      deadline: details.deadline ?? "",
    },
    postingUrl: input.postingUrl,
    tone,
    note: input.note,
    claim: { kind: "connector", postingId: input.postingId },
    profileId: input.profileId,
  });
  return { applicationId, unverified: unverifiedOf([...resume, ...letter]) };
}

export type WrittenRevision = {
  resume?: z.output<typeof writtenResumeSchema>;
  letter?: z.output<typeof writtenLetterSchema>;
  match?: z.output<typeof writtenMatchSchema>;
  /** What the user asked to change, for the documents' version history. */
  change: string;
};

/**
 * Replaces the resume, the cover letter or the match of a Draft, checked as
 * saveWrittenApplication checks them. A sent application keeps the resume it
 * was sent with (#299), so only a Draft changes. Each changed document gets a
 * version, as a change from the refine chat does.
 */
export async function reviseWrittenApplication(
  applicationId: string,
  revision: WrittenRevision,
): Promise<{ error: string } | { unverified: { part: string; items: string[] }[] }> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId, awaitingReview: false },
    select: {
      status: true,
      tone: true,
      language: true,
      sections: true,
      postingText: true,
      extracted: true,
      title: true,
      company: true,
      role: true,
      location: true,
      mode: true,
      salary: true,
      profileId: true,
      frozen: true,
      documents: { select: { kind: true, units: true } },
    },
  });
  if (!application) return { error: "That application no longer exists." };
  if (application.status !== ApplicationStatus.DRAFT) return { error: "Only a Draft can be changed: this application was sent, and keeps what it was sent with." };
  const has = (kind: DocumentKind) => application.documents.some((document) => document.kind === kind);
  if (revision.resume && !has(DocumentKind.RESUME)) return { error: "This application has no tailored resume. The user can write one from the application in Dossier." };
  if (revision.letter && !has(DocumentKind.COVER_LETTER)) return { error: "This application has no cover letter. The user can write one from the application in Dossier." };

  // The application's own profile (E24), with its own sections when it has them, or its base resume's (#297).
  const [fullProfile, settings, own, facts] = await Promise.all([
    // A draft changed by hand is written from its own copy of the profile (E36-4).
    profileOfApplication(application.frozen, application.profileId),
    loadSettings(),
    loadProfileSettings(application.profileId),
    loadFactTexts(applicationId),
  ]);
  const sections = sectionLayoutSchema.safeParse(application.sections);
  const profile = withoutSectionsOff(fullProfile, sections.success ? sections.data : own.resumeSections);
  const language = application.language || "English";
  let resume = revision.resume ? resumeUnits(profile, revision.resume, documentLabels(language)) : null;
  let letter = revision.letter ? letterUnits(revision.letter, signOffFor(revision.letter, application.tone, language)) : null;
  if (settings.strict) {
    // What the documents say already counts too (E36-12): a part the user wrote by hand backs what's written from it.
    const written = application.documents.flatMap((document) => {
      const units = unitsSchema.safeParse(document.units);
      return units.success ? units.data : [];
    });
    const sources = guardSources(profile, extractedOf(application), [application.postingText, ownText(written)].join("\n"), facts);
    if (resume) resume = checked(resume, sources);
    if (letter) letter = checked(letter, sources);
  }

  // What the revision speaks for: the summary and the skills, and the roles, projects and degrees it names.
  const given = new Set(["summary", "skills", ...(revision.resume?.roles ?? []).map((role) => `experience:${role.id}`), ...(revision.resume?.projects ?? []).map((project) => `project:${project.id}`), ...(revision.resume?.education ?? []).map((degree) => `education:${degree.id}`)]);
  let saved: Unit[] = [];
  await updateDocuments(
    applicationId,
    async (documents, tx, extras) => {
      const current = documents.RESUME;
      if (resume && current) {
        // The rest stays (E36-12): a part the revision doesn't name keeps its text as it is on the resume now,
        // whether the AI wrote it, the user edited it or added it by hand, and every part keeps its place.
        const kept = resume.map((unit) => (given.has(unit.id) ? unit : (current.find((entry) => entry.id === unit.id) ?? unit)));
        const place = (unit: Unit) => {
          const at = current.findIndex((entry) => entry.id === unit.id);
          return at < 0 ? Number.MAX_SAFE_INTEGER : at;
        };
        const units = kept.map((unit, index) => ({ unit, index })).sort((a, b) => place(a.unit) - place(b.unit) || a.index - b.index).map(({ unit }) => unit);
        // What's left out stays out (#217). The revision holds every part of the profile, so the parts
        // left out come off it again, and Put back brings the revised part rather than the old one.
        const cuts = extras.trimmed.RESUME ?? [];
        const out = new Set(cuts.flatMap((cut) => (cut.kind === "unit" ? [cut.unit.id] : [])));
        // Bullets taken off to fit the page that the revision has again are no longer left out, as after restoring a version.
        extras.trimmed.RESUME = cuts.flatMap((cut): Trimmed => {
          if (cut.kind === "bullets") return cut.lines.every((line) => units.find((unit) => unit.id === cut.unitId)?.text.includes(line)) ? [] : [cut];
          const revised = units.find((unit) => unit.id === cut.unit.id);
          return [revised && given.has(revised.id) ? { ...cut, unit: revised } : cut];
        });
        documents.RESUME = units.filter((unit) => !out.has(unit.id));
        saved = [...saved, ...documents.RESUME];
      }
      if (letter && documents.COVER_LETTER) {
        // The sender, date and signature stay, and the recipient and greeting when none was written.
        const frame: Partial<Frame> = Object.fromEntries(documents.COVER_LETTER.filter((unit) => isFrameUnit(unit.id)).map((unit) => [unit.id, unit.text]));
        // A part of the letter that was left out by hand stays out (E36-8), whatever the revision wrote for it.
        const out = leftOutOf(extras.trimmed.COVER_LETTER);
        documents.COVER_LETTER = withFrame(letter, frame).filter((unit) => !out.includes(unit.id));
        saved = [...saved, ...documents.COVER_LETTER];
      }
      if (revision.match) await tx.application.update({ where: { id: applicationId }, data: { match: matchOf(revision.match), matchedWith: WRITTEN_IN_CLAUDE } });
    },
    { version: { cause: VersionCause.REFINED, detail: revision.change } },
  );
  return { unverified: unverifiedOf(saved) };
}
