import { profileUnits } from "@/lib/ai/tasks/tailor-resume";
import type { Extracted, Match, Trimmed } from "@/lib/application-data";
import { resumeCustomSections, type ProfileData } from "@/lib/profile";
import type { TailoringCaps } from "@/lib/tailoring-caps";

// What tailoring leaves off a resume (E36-13, plan R2, public issue 97): a
// profile can hold more projects, and more items in the sections its user
// made, than one resume should carry. The most relevant to the posting
// stay, up to a cap the profile sets, and the rest go to "Left out", where
// each has Put back. Roles are never left off: a work history has no gaps.
//
// The choice is made here, in code, and not by the model: a small local
// model names the same three projects whatever the posting says (found on
// public issue 97). The model then writes only about what was chosen.

/** What a part is ranked against: the job as read, and the posting as pasted. */
export type JobText = { extracted: Pick<Extracted, "title" | "role" | "requirements">; match: Match | null; posting: string };

/** Words that say nothing about what a text is about, in the languages documents are most often written in. */
const STOP = new Set(
  (
    "the and for with from that this these those you your our are was were will can have has had not but all any who what when where which while into over more most than then them they their there here also about such via per " +
    "der die das den dem des und oder für mit von aus bei nach ist sind war wird werden ein eine einen einem einer auf als auch wir sie ihr ihre uns nicht sowie durch über unter zum zur " +
    "het een van voor met naar bij zijn dat deze die wij jij ons als ook niet " +
    "les des une pour avec dans sur par est sont nous vous votre notre que qui aux " +
    "los las una para con por del que como sus nos más"
  ).split(" "),
);

/** A text's words as they're compared: lower case, a plural's "s" off, and short ones only when written in capitals (UI, QA, ML). */
function wordsOf(text: string): string[] {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}+#]*(?:[.-][\p{L}\p{N}+#]+)*/gu) ?? []).flatMap((raw) => {
    const short = raw.length < 3;
    if (short && (raw !== raw.toUpperCase() || !/\p{L}/u.test(raw))) return [];
    const word = raw.toLowerCase();
    if (STOP.has(word)) return [];
    return [word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word];
  });
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `text` names the skill as a word or phrase of its own: "Go" isn't in "good", and "Node.js" is also "NodeJS". */
function mentions(text: string, skill: string): boolean {
  const name = skill.trim();
  if (name.length < 2) return false;
  const spelled = escape(name.toLowerCase()).replace(/\\\.(?=js\b)/, "\\.?").replace(/\s+/g, "[\\s-]?");
  return new RegExp(`(^|[^\\p{L}\\p{N}+#])${spelled}($|[^\\p{L}\\p{N}+#])`, "iu").test(text);
}

/** What the requirements and the title say counts for more than a word anywhere in the posting. */
const [ASKED_FOR, IN_POSTING, SKILL] = [3, 1, 4];

/** Scores parts against a job: the weight of each of a part's words that the job uses, and of each of its skills the job names. */
function scorer({ extracted, match, posting }: JobText) {
  const asked = [extracted.title, extracted.role, ...(match ? match.items.map((item) => item.requirement) : extracted.requirements.map((requirement) => requirement.text))].filter(Boolean).join("\n");
  const weights = new Map<string, number>();
  for (const word of wordsOf(posting)) weights.set(word, IN_POSTING);
  for (const word of wordsOf(asked)) weights.set(word, ASKED_FOR);
  const everything = `${asked}\n${posting}`;
  return (text: string, skills: readonly string[] = []) =>
    [...new Set(wordsOf(text))].reduce((sum, word) => sum + (weights.get(word) ?? 0), 0) + [...new Set(skills)].filter((skill) => mentions(everything, skill)).length * SKILL;
}

/** The ids of the best `cap` of `parts`, by score and then by their own order; all of them when the cap is 0 or isn't reached. */
function best<T extends { id: string }>(parts: readonly T[], cap: number, score: (part: T) => number): Set<string> {
  if (!(cap > 0) || parts.length <= cap) return new Set(parts.map((part) => part.id));
  const ranked = parts.map((part, index) => ({ id: part.id, index, score: score(part) })).sort((a, b) => b.score - a.score || a.index - b.index);
  return new Set(ranked.slice(0, cap).map((part) => part.id));
}

/**
 * Chooses what goes on a resume tailored to `job`: the profile with only
 * the projects and section items that stay, which is what the model is
 * given to write from, and the rest as the resume's "Left out", each where
 * it would have stood, in the profile's own words.
 *
 * `profile` is the one the resume is made from, without the sections that
 * are off. An inline section is one line on the page, so it stays whole.
 */
export function chooseForResume(profile: ProfileData, job: JobText, caps: TailoringCaps): { profile: ProfileData; trimmed: Trimmed } {
  const score = scorer(job);
  const skillNames = new Map(profile.skills.map((skill) => [skill.id, skill.name]));
  const projects = best(profile.projects, caps.projects, (entry) => score(`${entry.name}\n${entry.bullets}`, entry.skillIds.flatMap((id) => skillNames.get(id) ?? [])));

  // Only what a resume shows of a section is counted and ranked: an item kept off resumes was never going on one.
  const shown = new Map(resumeCustomSections(profile.customSections).map((section) => [section.id, section]));
  const items = new Map(
    [...shown.values()]
      .filter((section) => section.format !== "INLINE")
      .map((section) => [section.id, best(section.items, caps.items, (item) => score(section.format === "ENTRIES" ? `${item.title}\n${item.subtitle}\n${item.details}` : item.title))]),
  );
  const keeps = (sectionId: string, itemId: string) => items.get(sectionId)?.has(itemId) ?? true;

  const leftOut = new Set([
    ...profile.projects.filter((entry) => !projects.has(entry.id)).map((entry) => `project:${entry.id}`),
    ...[...shown.values()].flatMap((section) => section.items.filter((item) => !keeps(section.id, item.id)).flatMap((item) => [`custom-entry:${item.id}`, `custom-line:${item.id}`])),
  ]);
  if (leftOut.size === 0) return { profile, trimmed: [] };

  return {
    profile: {
      ...profile,
      projects: profile.projects.filter((entry) => projects.has(entry.id)),
      customSections: profile.customSections.map((section) => (items.has(section.id) ? { ...section, items: section.items.filter((item) => !shown.get(section.id)!.items.includes(item) || keeps(section.id, item.id)) } : section)),
    },
    // As the whole profile would have stood on the resume, so Put back finds each one's place.
    trimmed: profileUnits(profile).flatMap((unit, index) => (leftOut.has(unit.id) ? [{ kind: "unit" as const, unit, index, lessRelevant: true as const }] : [])),
  };
}
