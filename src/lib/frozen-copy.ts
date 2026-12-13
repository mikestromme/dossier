import "server-only";

import { z } from "zod";

import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import {
  CustomSectionCountsAs, CustomSectionFormat,
  DateFormat,
  DateStyle,
  Density,
  DocumentKind,
  HeaderStyle,
  HeadingStyle,
  LanguageLevel,
  PaperSize,
  PhotoPosition,
  PhotoShape,
  SidebarStyle,
  ThemeAlign,
  ThemeFont,
  ThemeLayout,
} from "@/generated/prisma/enums";
import { extractedSchema } from "@/lib/application-data";
import { prisma } from "@/lib/prisma";
import { partKey } from "@/lib/own-parts";
import { BASICS_FIELDS, linksFrom, type Basics, type ProfileData } from "@/lib/profile";
import { loadProfile } from "@/lib/profile-data";
import type { ProfileSettings } from "@/lib/profile-settings";
import { loadProfileSettings } from "@/lib/profiles";
import { sectionOfUnit } from "@/lib/resume-sections";
import { themeLooksSchema } from "@/lib/theme-file";
import { THEME_STYLE_DEFAULTS, BUILT_IN_THEMES, type ThemeData } from "@/lib/themes";
import { loadSettings } from "@/lib/settings-data";
import { THEME_FIELDS } from "@/lib/theme-data";

// A resume that was sent stays the resume that was sent (#299). A tailored
// document only stores its text, with titles, dates, contact details and the
// theme read when it's drawn. So on its first send, an application keeps its
// own copy of those, and is drawn from the copy from then on. Only what's done
// to the application itself changes it. The photo stays live: at its size, a
// copy per application could soon push an export past the import limit.
//
// An application takes the copy earlier when one of those parts is changed on
// the application itself (E36-4): a title line edited by hand, or an entry
// its profile never had. That copy holds the profile alone, and says which
// parts are the application's own; the theme and the settings stay live until
// it's sent, as on any draft.

type Db = PrismaClient | Prisma.TransactionClient;

const text = z.string().default("");
const list = <T extends z.ZodType>(item: T) => z.array(item).default([]);
const when = { startYear: z.number().nullable().default(null), startMonth: z.number().nullable().default(null), endYear: z.number().nullable().default(null), endMonth: z.number().nullable().default(null), current: z.boolean().default(false) };

/**
 * The profile as a copy holds it. Every field has a default, so a copy made
 * by an older version keeps reading when the profile gains a field: add new
 * fields here, with one. `satisfies` below fails the build otherwise.
 */
const frozenProfileSchema = z.object({
  basics: z.record(z.string(), z.unknown()).transform((raw): Basics => ({
    ...(Object.fromEntries(BASICS_FIELDS.map((field) => [field, typeof raw[field] === "string" ? raw[field] : ""])) as Record<(typeof BASICS_FIELDS)[number], string>),
    showAge: raw.showAge === true,
    links: linksFrom(raw.links, raw),
  })),
  skills: list(z.object({ id: z.string(), name: text, group: text })),
  languages: list(z.object({ id: z.string(), name: text, level: z.enum(LanguageLevel) })),
  experience: list(z.object({ id: z.string(), role: text, company: text, location: text, descriptor: text, volunteering: z.boolean().default(false), bullets: text, skillIds: z.array(z.string()).default([]), ...when })),
  projects: list(z.object({ id: z.string(), name: text, link: text, bullets: text, skillIds: z.array(z.string()).default([]), ...when })),
  education: list(z.object({ id: z.string(), degree: text, school: text, notes: text, ...when })),
  certifications: list(
    z.object({
      id: z.string(),
      name: text,
      issuer: text,
      year: z.number().nullable().default(null),
      month: z.number().nullable().default(null),
      expiryYear: z.number().nullable().default(null),
      expiryMonth: z.number().nullable().default(null),
      credentialId: text,
      link: text,
      onResumes: z.boolean().default(true),
    }),
  ),
  publications: list(z.object({ id: z.string(), citation: text, link: text, onResumes: z.boolean().default(true) })),
  references: list(z.object({ id: z.string(), name: text, relation: text, company: text, email: text, phone: text })),
  customSections: list(
    z.object({
      id: z.string(),
      title: text,
      format: z.enum(CustomSectionFormat),
      // Copies made before E24-5 say nothing: every section was Extra activities then.
      countsAs: z.enum(CustomSectionCountsAs).catch("EXTRA_ACTIVITIES"),
      items: list(z.object({ id: z.string(), title: text, subtitle: text, details: text, link: text, onResumes: z.boolean().default(true), ...when })),
    }),
  ),
  facts: list(z.object({ id: z.string(), text })),
}) satisfies z.ZodType<Omit<ProfileData, "photo">, unknown>;

/** A theme as a copy holds it. One that no longer reads gives way to the document's own. */
const frozenTheme = z
  .object({
    id: z.string(),
    name: z.string(),
    builtIn: z.boolean(),
    headFont: z.enum(ThemeFont),
    bodyFont: z.enum(ThemeFont),
    accent: z.string(),
    layout: z.enum(ThemeLayout),
    align: z.enum(ThemeAlign),
    headingStyle: z.enum(HeadingStyle),
    density: z.enum(Density),
    headerStyle: z.enum(HeaderStyle).default(THEME_STYLE_DEFAULTS.headerStyle),
    sidebarStyle: z.enum(SidebarStyle).default(THEME_STYLE_DEFAULTS.sidebarStyle),
    dateStyle: z.enum(DateStyle).default(THEME_STYLE_DEFAULTS.dateStyle),
    photoShape: z.enum(PhotoShape).default(THEME_STYLE_DEFAULTS.photoShape),
    photoPosition: z.enum(PhotoPosition).default(THEME_STYLE_DEFAULTS.photoPosition),
    ...themeLooksSchema,
  })
  .nullable()
  .catch(null) satisfies z.ZodType<ThemeData | null, unknown>;

export const frozenCopySchema = z.object({
  profile: frozenProfileSchema,
  /**
   * The parts changed by hand on the application (E36-4), by part key (see
   * `src/lib/own-parts.ts`): they differ from the profile on purpose, so
   * "Update from profile" leaves them as they are.
   */
  edited: z.array(z.string().max(200)).max(2000).default([]),
  /** The parts added on the application, which its profile never had. */
  added: z.array(z.string().max(200)).max(2000).default([]),
  // What a send keeps besides. A copy taken at an edit has none of these until it's sent.
  themes: z.object({ RESUME: frozenTheme, COVER_LETTER: frozenTheme }).optional(),
  paper: z.enum(PaperSize).optional(),
  dateFormat: z.enum(DateFormat).optional(),
  includeReferences: z.boolean().optional(),
  /** Settings → "Show each entry's skills" as it was (E36-3); a copy sent before 1.16 showed them. */
  entrySkills: z.boolean().optional(),
  /** It was following the base resume's sections, so undoing the send can put that back. */
  followedBase: z.boolean().optional(),
});
export type FrozenCopy = z.infer<typeof frozenCopySchema>;
/** The profile as a copy holds it: everything but the photo. */
export type CopiedProfile = FrozenCopy["profile"];

/** An application's copy, or null while it has none. */
export function readFrozenCopy(value: unknown): FrozenCopy | null {
  const parsed = frozenCopySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What an application was sent with besides its profile, or null for a copy that was never sent. */
export function sentWith(copy: FrozenCopy | null) {
  if (!copy || !copy.themes || !copy.paper || !copy.dateFormat) return null;
  return {
    themes: copy.themes,
    paper: copy.paper,
    dateFormat: copy.dateFormat,
    includeReferences: copy.includeReferences ?? false,
    entrySkills: copy.entrySkills ?? true,
    followedBase: copy.followedBase ?? false,
  };
}

/** Whether the copy holds anything of the application's own, edited or added by hand. */
const hasOwnParts = (copy: FrozenCopy) => copy.edited.length > 0 || copy.added.length > 0;

/** The copy's profile with today's photo. */
export const frozenProfile = (copy: FrozenCopy, live: ProfileData): ProfileData => ({ ...copy.profile, photo: live.photo });

/** The profile an application is written and drawn from: its copy once it has one, for the AI too; else its own profile now (E24-6). */
export async function profileOfApplication(frozen: unknown, profileId?: string | null): Promise<ProfileData> {
  const [live, copy] = [await loadProfile(profileId), readFrozenCopy(frozen)];
  return copy ? frozenProfile(copy, live) : live;
}

const asJson = (value: unknown) => value as Prisma.InputJsonValue;

type Shared = { profile: ProfileData; settings: Awaited<ReturnType<typeof loadSettings>>; own: ProfileSettings; baseTheme: ThemeData };

/** What a send freezes from the application's profile (E24-6) and the settings. */
async function loadShared(db: Db, profileId: string | null): Promise<Shared> {
  const [profile, settings, own] = await Promise.all([loadProfile(profileId, db), loadSettings(db), loadProfileSettings(profileId, db)]);
  const baseTheme = (await db.theme.findUnique({ where: { id: own.baseThemeId }, select: THEME_FIELDS })) ?? BUILT_IN_THEMES[0];
  return { profile, settings, own, baseTheme };
}

/** What to write on an application to freeze it. */
async function frozenData(db: Db, applicationId: string, shared: Shared) {
  const { profile, settings, baseTheme } = shared;
  const application = await db.application.findUniqueOrThrow({
    where: { id: applicationId },
    select: { sections: true, extracted: true, frozen: true, documents: { select: { kind: true, theme: { select: THEME_FIELDS } } } },
  });
  const themeOf = (kind: DocumentKind) => application.documents.find((document) => document.kind === kind)?.theme ?? baseTheme;
  const extracted = extractedSchema.safeParse(application.extracted);
  // Edited by hand before it was sent (E36-4): it's sent with the profile it shows, not today's.
  const own = readFrozenCopy(application.frozen);
  const copy: FrozenCopy = {
    // The schema keeps what it knows, which leaves out the photo.
    profile: own ? own.profile : frozenProfileSchema.parse(profile),
    edited: own?.edited ?? [],
    added: own?.added ?? [],
    themes: { RESUME: themeOf(DocumentKind.RESUME), COVER_LETTER: themeOf(DocumentKind.COVER_LETTER) },
    paper: settings.paper,
    dateFormat: settings.dateFormat,
    includeReferences: settings.includeRefs && extracted.success && extracted.data.asksForReferences === true,
    entrySkills: settings.entrySkills,
    followedBase: application.sections === null,
  };
  return { frozen: asJson(copy), sections: application.sections === null ? asJson(shared.own.resumeSections) : asJson(application.sections) };
}

/** On an application's first send. */
export async function frozenDataForSend(db: Db, applicationId: string) {
  const { profileId } = await db.application.findUniqueOrThrow({ where: { id: applicationId }, select: { profileId: true } });
  return frozenData(db, applicationId, await loadShared(db, profileId));
}

/**
 * Undoing that send: it follows the profile again, and the base resume's
 * sections if it did. One with parts of its own keeps its copy of the
 * profile (E36-4), as a draft that was edited by hand has.
 */
export function unfrozenData(frozen: unknown) {
  const copy = readFrozenCopy(frozen);
  const kept = copy && hasOwnParts(copy) ? asJson({ profile: copy.profile, edited: copy.edited, added: copy.added } satisfies FrozenCopy) : Prisma.DbNull;
  return { frozen: kept, ...(copy?.followedBase ? { sections: Prisma.DbNull } : {}) };
}

/** What an application held of its profile before a change by hand: its copy, or the profile it was following. */
export type CopyBefore = { own: boolean; profile: CopiedProfile; edited: string[]; added: string[] };

type OwnMarks = { edited?: readonly string[]; added?: readonly string[] };

/** How a change by hand went: made, with what the application held before; not needed; or the application is gone. */
export type OwnCopyChange = { outcome: "changed"; before: CopyBefore; copy: FrozenCopy } | { outcome: "unchanged" } | { outcome: "gone" };

/**
 * Changes what an application shows of its profile, on the application
 * alone (E36-4): `change` gets the profile as the application holds it and
 * returns it changed, or null to leave it, and `marks` name the parts that
 * are now its own. The first such change takes the copy, from the profile
 * as it is then; the profile itself is never written. What it held before
 * is what `restoreOwnCopy` puts back. Give it a transaction to make the
 * change with other writes.
 */
export async function changeOwnCopy(
  applicationId: string,
  change: (profile: CopiedProfile) => CopiedProfile | null,
  /** The parts that are now its own; as a function, it's asked once `change` has run, for parts that are only known then. */
  marks: OwnMarks | (() => OwnMarks),
  db: Db = prisma,
): Promise<OwnCopyChange> {
  const within = async (tx: Prisma.TransactionClient): Promise<OwnCopyChange> => {
    // One change at a time: a write that changes nothing locks the row in PostgreSQL and SQLite alike.
    await tx.$executeRaw`UPDATE "Application" SET id = id WHERE id = ${applicationId}`;
    const application = await tx.application.findUnique({ where: { id: applicationId }, select: { frozen: true, profileId: true, sentAt: true } });
    if (!application) return { outcome: "gone" };
    let held = readFrozenCopy(application.frozen);
    if (!held && application.sentAt) {
      // Sent, and without its copy yet, as sample data is until the next start: it keeps what it was sent with first.
      const sent = await frozenData(tx, applicationId, await loadShared(tx, application.profileId));
      await tx.application.update({ where: { id: applicationId }, data: sent });
      held = readFrozenCopy(sent.frozen);
    }
    const before: CopyBefore = held
      ? { own: true, profile: held.profile, edited: held.edited, added: held.added }
      : { own: false, profile: frozenProfileSchema.parse(await loadProfile(application.profileId, tx)), edited: [], added: [] };
    const changed = change(before.profile);
    if (!changed) return { outcome: "unchanged" };
    const made = typeof marks === "function" ? marks() : marks;
    const added = [...new Set([...before.added, ...(made.added ?? [])])];
    const copy: FrozenCopy = {
      ...(held ?? {}),
      profile: frozenProfileSchema.parse(changed),
      // A part made here is the application's own already, however often it's edited.
      edited: [...new Set([...before.edited, ...(made.edited ?? [])])].filter((part) => !added.includes(part)),
      added,
    };
    await tx.application.update({ where: { id: applicationId }, data: { frozen: asJson(copy) } });
    return { outcome: "changed", before, copy };
  };
  return "$transaction" in db ? db.$transaction(within) : within(db);
}

/**
 * Puts back what an application held before a change by hand. A draft that
 * had no copy then follows its profile again. One that was sent since keeps
 * what it was sent with, and gets the profile from before the change.
 */
export async function restoreOwnCopy(applicationId: string, before: Omit<CopyBefore, "profile"> & { profile?: unknown }, db: Db = prisma): Promise<boolean> {
  const within = async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`UPDATE "Application" SET id = id WHERE id = ${applicationId}`;
    const application = await tx.application.findUnique({ where: { id: applicationId }, select: { frozen: true, profileId: true } });
    if (!application) return false;
    const now = readFrozenCopy(application.frozen);
    if (!before.own && !sentWith(now)) {
      await tx.application.update({ where: { id: applicationId }, data: { frozen: Prisma.DbNull } });
      return true;
    }
    // It followed its profile then, and was sent since: it's sent with the profile as it is, and nothing of its own.
    const profile = before.profile === undefined ? await loadProfile(application.profileId, tx) : before.profile;
    const copy: FrozenCopy = { ...(now ?? {}), profile: frozenProfileSchema.parse(profile), edited: [...before.edited], added: [...before.added] };
    await tx.application.update({ where: { id: applicationId }, data: { frozen: asJson(copy) } });
    return true;
  };
  return "$transaction" in db ? db.$transaction(within) : within(db);
}

/**
 * Freezes the applications sent without one: those sent before this version,
 * at the first start after the upgrade, and those in an older export file, after
 * importing it. They keep what they show now; earlier changes can't be undone.
 */
export async function freezeSentApplications(db: Db = prisma): Promise<number> {
  const sent = await db.application.findMany({ where: { sentAt: { not: null }, frozen: { equals: Prisma.DbNull } }, select: { id: true, profileId: true } });
  if (sent.length === 0) return 0;
  // Each from its own profile, read once for all its applications.
  const shared = new Map<string | null, Shared>();
  for (const { id, profileId } of sent) {
    if (!shared.has(profileId)) shared.set(profileId, await loadShared(db, profileId));
    const data = await frozenData(db, id, shared.get(profileId)!);
    // Sent before this version, so with its links as addresses (E36-2), unless it says otherwise.
    await db.application.update({ where: { id }, data: { ...data, sections: asJson({ links: "ADDRESS", ...(data.sections as object) }) } });
  }
  return sent.length;
}

/**
 * Resumes sent before 1.16 showed their links as addresses, and keep doing
 * so (E36-2): the first start after the upgrade, and an import of an older
 * export, tell each of them, once. Such a resume's copy has no list of links
 * yet, only the Website and LinkedIn fields; it gets the list here, which
 * also settles it. A resume sent since says how it shows its links itself.
 */
export async function keepSentLinksAsAddresses(db: Db = prisma): Promise<number> {
  const sent = await db.application.findMany({ where: { frozen: { not: Prisma.DbNull } }, select: { id: true, frozen: true, sections: true } });
  let kept = 0;
  for (const { id, frozen, sections } of sent) {
    const copy = frozen as { profile?: { basics?: Record<string, unknown> } } | null;
    const basics = copy?.profile?.basics;
    if (!copy || !basics || "links" in basics) continue;
    // The two fields become the list, as a profile's do when it's saved.
    const rest = Object.fromEntries(Object.entries(basics).filter(([key]) => key !== "website" && key !== "linkedin"));
    await db.application.update({
      where: { id },
      data: {
        frozen: asJson({ ...copy, profile: { ...copy.profile, basics: { ...rest, links: linksFrom(undefined, basics) } } }),
        sections: asJson({ links: "ADDRESS", ...((sections as object | null) ?? {}) }),
      },
    });
    kept += 1;
  }
  return kept;
}

/**
 * The copy with one section brought in from the current profile: adding a
 * section to a resume with a copy is the one way the profile reaches it,
 * along with any skills that section's roles or projects name. What was
 * changed or added by hand in that section stays as it is (E36-4).
 */
export function withSectionFromProfile(copy: FrozenCopy, live: ProfileData, key: string): FrozenCopy {
  const profile = { ...copy.profile };
  const fromLive = (unitId: string) => sectionOfUnit(unitId, live) === key;
  const own = new Set([...copy.edited, ...copy.added]);
  /** The profile's entries, each as the copy has it if it's the application's own, then the ones only the application has. */
  const taken = <T extends { id: string }>(held: readonly T[], now: readonly T[], part: (id: string) => string): T[] => [
    ...now.map((entry) => (own.has(part(entry.id)) ? (held.find(({ id }) => id === entry.id) ?? entry) : entry)),
    ...held.filter((entry) => own.has(part(entry.id)) && !now.some(({ id }) => id === entry.id)),
  ];
  if (key === "summary") profile.basics = { ...profile.basics, summary: live.basics.summary };
  if (key === "skills") profile.skills = live.skills;
  if (key === "languages") profile.languages = live.languages;
  if (key === "experience" || key === "volunteering") {
    const isKey = (entry: { volunteering: boolean }) => entry.volunteering === (key === "volunteering");
    profile.experience = [...profile.experience.filter((entry) => !isKey(entry)), ...taken(profile.experience.filter(isKey), live.experience.filter(isKey), partKey.role)];
  }
  if (key === "projects") profile.projects = taken(profile.projects, live.projects, partKey.project);
  if (key === "education") profile.education = taken(profile.education, live.education, partKey.education);
  if (key === "certifications") profile.certifications = taken(profile.certifications, live.certifications, partKey.certification);
  if (key === "publications") profile.publications = taken(profile.publications, live.publications, partKey.publication);
  if (key === "references") profile.references = taken(profile.references, live.references, partKey.reference);
  const section = live.customSections.find((entry) => fromLive(`custom-inline:${entry.id}`));
  if (section) {
    const held = profile.customSections.find((entry) => entry.id === section.id);
    const items = taken(held?.items ?? [], section.items, partKey.item);
    profile.customSections = [...profile.customSections.filter((entry) => entry.id !== section.id), held && own.has(partKey.section(section.id)) ? { ...held, items } : { ...section, items }];
  }

  // A role's or project's skills are drawn by name: the copy needs the ones it hasn't got.
  const known = new Set(profile.skills.map((skill) => skill.id));
  const named = new Set([...profile.experience, ...profile.projects].flatMap((entry) => entry.skillIds));
  profile.skills = [...profile.skills, ...live.skills.filter((skill) => named.has(skill.id) && !known.has(skill.id))];
  return { ...copy, profile };
}
