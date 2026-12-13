import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { DocumentKind, VersionCause } from "@/generated/prisma/enums";
import { trimmedSchema, unitsSchema, type Trimmed, type Unit } from "@/lib/application-data";
import { saveVersion, type CopyState, type VersionNote, type VersionState } from "@/lib/document-versions";
import { readFrozenCopy } from "@/lib/frozen-copy";
import { prisma } from "@/lib/prisma";
import { sectionLayoutSchema } from "@/lib/resume-sections";

// Changes to a tailored document's units: an edit by hand (E8-3), a
// regenerated unit (E8-4), the refine chat's edits and their undo (E8-5,
// E8-6). They can overlap, since AI work runs in the background, so every
// change reads, edits and writes in one go, and starts over if a document
// changed in between. Nothing is overwritten unseen.

/** An application's documents by kind; a missing document is absent. */
export type DocumentUnits = Partial<Record<DocumentKind, Unit[]>>;

/** What a change can set besides the units: the parts left out of each document (null for none). */
export type DocumentExtras = { trimmed: Partial<Record<DocumentKind, Trimmed | null>> };

class ChangedMeanwhile extends Error {}

const ATTEMPTS = 3;

/** What a baseline version says: the document as it stood before the first change that versions kept. */
const BASELINE_DETAIL = "Kept it as it was, with what was changed by hand until then";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What an application holds of its profile, as a version keeps it. */
export function copyStateOf(frozen: unknown): CopyState {
  const copy = readFrozenCopy(frozen);
  return copy ? { own: true, profile: copy.profile, edited: copy.edited, added: copy.added } : { own: false, edited: [], added: [] };
}

/** A resume's own choice of the skills on its entries' lines, from the application's sections; null for none. */
export function skillsOfIn(sections: unknown): Record<string, string[]> | null {
  const layout = sectionLayoutSchema.safeParse(sections);
  return (layout.success && layout.data.skillsOf) || null;
}

/**
 * Lets `change` edit the application's units (in place), what's left out of
 * them (`extras.trimmed`), and make other writes with `tx`, then saves the
 * documents that changed, all in one transaction. With `version`, each
 * changed document also gets a version (E8-10, E36-9), with what its units
 * don't say; as a function it's asked once `change` has run, and may answer
 * null for none. Returns what `change` returns.
 */
export async function updateDocuments<T>(
  applicationId: string,
  change: (documents: DocumentUnits, tx: Prisma.TransactionClient, extras: DocumentExtras) => Promise<T>,
  { version }: { version?: VersionNote | (() => VersionNote | null) } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const rows = await tx.document.findMany({ where: { applicationId } });
        const documents: DocumentUnits = {};
        const extras: DocumentExtras = { trimmed: {} };
        for (const row of rows) {
          documents[row.kind] = unitsSchema.parse(row.units);
          const trimmed = trimmedSchema.safeParse(row.trimmed);
          extras.trimmed[row.kind] = trimmed.success && trimmed.data.length > 0 ? trimmed.data : null;
        }
        const before = new Map(rows.map((row) => [row.kind, { units: structuredClone(documents[row.kind]!), trimmed: structuredClone(extras.trimmed[row.kind] ?? null) }]));
        const applicationOf = () => tx.application.findUnique({ where: { id: applicationId }, select: { frozen: true, sections: true } });
        const was = version ? await applicationOf() : null;

        const result = await change(documents, tx, extras);

        const note = typeof version === "function" ? version() : (version ?? null);
        const now = note ? await applicationOf() : null;
        for (const row of rows) {
          const units = unitsSchema.parse(documents[row.kind]);
          const trimmed = extras.trimmed[row.kind]?.length ? extras.trimmed[row.kind]! : null;
          const held = before.get(row.kind)!;
          const [unitsChanged, trimmedChanged] = [!same(units, held.units), !same(trimmed, held.trimmed)];
          if (!unitsChanged && !trimmedChanged && note?.of !== row.kind) continue;

          // A change by hand can always be taken back to exactly what was there: a document that's no longer
          // what its newest version holds, as one edited before versions kept such edits, gets a version first.
          if (note?.cause === VersionCause.BY_HAND) {
            const newest = await tx.documentVersion.findFirst({ where: { documentId: row.id }, orderBy: { createdAt: "desc" }, select: { units: true } });
            if (!newest || !same(unitsSchema.parse(newest.units), held.units)) {
              await saveVersion(tx, row.id, held.units, { cause: VersionCause.BY_HAND, detail: BASELINE_DETAIL }, { trimmed: held.trimmed, ...(row.kind === DocumentKind.RESUME ? { skillsOf: skillsOfIn(was?.sections) } : {}) });
            }
          }
          if (unitsChanged || trimmedChanged) {
            // Only if nobody else saved it since it was read.
            const { count } = await tx.document.updateMany({
              where: { id: row.id, updatedAt: row.updatedAt },
              data: { units, ...(trimmedChanged ? { trimmed: trimmed ?? Prisma.DbNull } : {}) },
            });
            if (count === 0) throw new ChangedMeanwhile();
          }
          if (!note) continue;
          const state: VersionState = { trimmed };
          if (row.kind === DocumentKind.RESUME) {
            state.skillsOf = skillsOfIn(now?.sections);
            const [copyBefore, copy] = [copyStateOf(was?.frozen), copyStateOf(now?.frozen)];
            // The copy is large: only a change that changed it keeps it.
            if (!same(copyBefore, copy)) Object.assign(state, { copy, copyBefore });
          }
          await saveVersion(tx, row.id, units, note, state);
        }
        return result;
      });
    } catch (error) {
      if (!(error instanceof ChangedMeanwhile) || attempt === ATTEMPTS) throw error;
    }
  }
}
