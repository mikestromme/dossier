import "server-only";

import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import type { DocumentKind, VersionCause } from "@/generated/prisma/enums";
import type { Unit } from "@/lib/application-data";

// Versions of a tailored document (E8-10, APP-13): saved after each change,
// by the AI or by hand (E36-9), and before each restore, so any earlier state
// can be looked at and brought back.
//
// A version holds the document's units, and since 1.16 what the units don't
// say: the parts that were left out, each entry's own choice of skills, and
// the application's own copy of the profile, which has the header, the title
// lines and the parts only this resume has. The copy is large, so only a
// change that changed it keeps it, as it was before and after; any other
// version had the copy of the nearest one that says. A version from before
// 1.16 has no state, and restores its units as it always did.

/** Versions kept per document; older ones are dropped. */
const MAX_VERSIONS = 50;

/**
 * Why a version was saved, with what changed in a few words. `of` saves one
 * for that document even when its units are as they were: a title line, or
 * a part left out, changes the document without changing them.
 */
export type VersionNote = {
  cause: VersionCause;
  detail?: string;
  of?: DocumentKind;
  /** The prompt version that wrote it, when the AI did (E39-4): marked when the user's own guidance was in the prompt. */
  writtenWith?: string;
};

/** What an application held of its profile: its own copy, or none while it followed the profile. */
const copyStateSchema = z.object({ own: z.boolean(), profile: z.unknown().optional(), edited: z.array(z.string()).default([]), added: z.array(z.string()).default([]) });
export type CopyState = z.infer<typeof copyStateSchema>;

const versionStateSchema = z.object({
  /** The parts left out of the document then; null for none. */
  trimmed: z.unknown().nullable().optional(),
  /** A resume's own choice of the skills on its entries' lines then; null for none. */
  skillsOf: z.record(z.string(), z.array(z.string())).nullable().optional(),
  /** The application's copy of the profile after this change, kept when the change changed it. */
  copy: copyStateSchema.optional(),
  /** And as it was just before. */
  copyBefore: copyStateSchema.optional(),
});
export type VersionState = z.infer<typeof versionStateSchema>;

/** A version's state, or null for one from before 1.16, or one that no longer reads. */
export function readVersionState(value: unknown): VersionState | null {
  const parsed = versionStateSchema.safeParse(value);
  return value !== null && value !== undefined && parsed.success ? parsed.data : null;
}

let lastTime = 0;
/** Strictly increasing times: several versions saved in one go still sort in the order they were made. */
function nextTime(): Date {
  lastTime = Math.max(Date.now(), lastTime + 1);
  return new Date(lastTime);
}

/** Saves `units` as a version of the document, with what they don't say, keeping the newest MAX_VERSIONS. */
export async function saveVersion(tx: Prisma.TransactionClient, documentId: string, units: Unit[], { cause, detail = "", writtenWith }: VersionNote, state?: VersionState): Promise<void> {
  await tx.documentVersion.create({
    data: {
      documentId,
      units: units as Prisma.InputJsonValue,
      cause,
      detail: detail.trim().slice(0, 200),
      createdAt: nextTime(),
      ...(writtenWith ? { writtenWith } : {}),
      ...(state ? { state: state as Prisma.InputJsonValue } : {}),
    },
  });
  const older = await tx.documentVersion.findMany({
    where: { documentId },
    orderBy: { createdAt: "desc" },
    skip: MAX_VERSIONS,
    select: { id: true },
  });
  if (older.length > 0) await tx.documentVersion.deleteMany({ where: { id: { in: older.map((version) => version.id) } } });
}

/**
 * The application's copy of the profile as a version of its resume had it:
 * what the nearest earlier version that kept one says it was after its
 * change, or else what the first later one says it was before. Undefined
 * when no version says, which leaves the copy as it is.
 */
export function copyAt(versions: readonly { id: string; state: unknown }[], versionId: string): CopyState | undefined {
  const at = versions.findIndex((version) => version.id === versionId);
  if (at < 0) return undefined;
  for (let index = at; index >= 0; index--) {
    const copy = readVersionState(versions[index].state)?.copy;
    if (copy) return copy;
  }
  for (let index = at + 1; index < versions.length; index++) {
    const before = readVersionState(versions[index].state)?.copyBefore;
    if (before) return before;
  }
  return undefined;
}
