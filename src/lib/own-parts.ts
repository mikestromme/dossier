import type { ProfileData } from "@/lib/profile";

// The parts of a profile an application can change or add for itself
// (E36-4), and what each is called in its copy's marks. A resume's entries
// go by their unit's id, so an entry and its text share one name.

/** The header: the name, the headline and the contact details. */
export const HEADER_PART = "header";

export const partKey = {
  role: (id: string) => `experience:${id}`,
  project: (id: string) => `project:${id}`,
  education: (id: string) => `education:${id}`,
  certification: (id: string) => `certification:${id}`,
  publication: (id: string) => `publication:${id}`,
  reference: (id: string) => `reference:${id}`,
  /** One of the user's own sections: its title and format. Its items have their own. */
  section: (id: string) => `custom:${id}`,
  item: (id: string) => `custom-item:${id}`,
};

type Copied = Omit<ProfileData, "photo">;
type Marks = { edited: readonly string[]; added: readonly string[] };

/**
 * A copy brought up to date with the profile, except for what's the
 * application's own: a part edited by hand stays as edited, and one added
 * there, or deleted from the profile since, stays as it is. A section keeps
 * the format it had, since its parts are written for it; a new section stays
 * out, for Add.
 */
export function updatedCopy(copy: Copied, live: ProfileData, marks: Marks = { edited: [], added: [] }): Copied {
  const own = new Set([...marks.edited, ...marks.added]);
  /** The current entries, then the ones the profile no longer has, which stay. Order doesn't matter: a resume follows its units. */
  const merged = <T extends { id: string }>(old: readonly T[], now: readonly T[], key: (id: string) => string): T[] => [
    ...now.map((entry) => (own.has(key(entry.id)) ? (old.find(({ id }) => id === entry.id) ?? entry) : entry)),
    ...old.filter((entry) => !now.some(({ id }) => id === entry.id)),
  ];
  const plain = (id: string) => id;
  return {
    basics: own.has(HEADER_PART) ? { ...copy.basics, summary: live.basics.summary } : live.basics,
    skills: merged(copy.skills, live.skills, plain),
    languages: merged(copy.languages, live.languages, plain),
    experience: merged(copy.experience, live.experience, partKey.role),
    projects: merged(copy.projects, live.projects, partKey.project),
    education: merged(copy.education, live.education, partKey.education),
    certifications: merged(copy.certifications, live.certifications, partKey.certification),
    publications: merged(copy.publications, live.publications, partKey.publication),
    references: merged(copy.references, live.references, partKey.reference),
    customSections: copy.customSections.map((section) => {
      const now = live.customSections.find(({ id }) => id === section.id);
      if (!now) return section;
      const items = merged(section.items, now.items, partKey.item);
      return own.has(partKey.section(section.id)) ? { ...section, items } : { ...now, format: section.format, items };
    }),
    facts: live.facts,
  };
}
