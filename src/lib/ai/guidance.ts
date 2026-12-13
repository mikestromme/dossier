import { z } from "zod";

import { Creativity, Tone } from "@/generated/prisma/enums";
import { TONES } from "@/lib/tones";

// How the AI writes, as far as the user can change it (E39). Each of the ten
// prompts that write text the user reads or sends is in two parts: its
// format, which the answer's schema and the code depend on and which stays
// in the task's own file, and its guidance, which says how to write and
// lives here: structure and length, the approach, and the style rules. A few
// pieces of guidance are shared by several prompts and defined once: what
// each tone and each creativity level means, the house style, and what a
// cover letter is for.
//
// A default has a version, bumped whenever Dossier changes its text, so a
// text the user changed knows which default it was made from (plan, P5).

/** The tasks whose guidance can be changed: the ten that write. The five that read or judge stay as they are. */
export const WRITING_TASKS = [
  "tailor-resume",
  "write-cover-letter",
  "write-email",
  "regenerate-unit",
  "refine-chat",
  "answer-question",
  "write-message",
  "draft-reply",
  "prepare-interview",
  "daily-note",
] as const;
export type WritingTask = (typeof WRITING_TASKS)[number];

/** Guidance several prompts share. */
type SharedGuidance = `tone:${Tone}` | `creativity:${Creativity}` | "house-style" | "letter-approach";
export type GuidanceKey = WritingTask | SharedGuidance;

/** The texts the user changed, by what they're for; anything missing is Dossier's own. */
export type Guidance = Partial<Record<GuidanceKey, string>>;

type Default = { version: number; text: string };

export const GUIDANCE: Record<GuidanceKey, Default> = {
  "tailor-resume": {
    version: 1,
    text: `- The summary: 2–3 sentences in the first person, without "I" at the start of every sentence.
- A role: 2–5 bullets. Lead with what this job cares about, keep each bullet to one line, and start with a verb.
- A project: 1–3 bullets, written like a role's: what was built and what it shows that this job cares about.
- Skills: the most relevant to this job first.
- Education: each entry's notes shortened or left empty.`,
  },
  "write-cover-letter": {
    version: 1,
    text: `- 3–4 paragraphs, about 200–300 words together.
- Open with why this role and this company, then the problem the job is there to solve and where the candidate has solved it before, and close by inviting a conversation, with where the candidate is based if it matters for the job.
- Where the job asks for something the profile doesn't have and it matters, say so honestly in a sentence and show how the candidate would close the gap.`,
  },
  "write-email": {
    version: 1,
    text: `- The email doesn't repeat the resume or the cover letter: it's a short, friendly note that gets them opened.
- The subject: clear, with the role and the candidate's name, e.g. "Application: Senior Product Designer, Jane Doe".
- Two or three short paragraphs, about 80–150 words together: the role the candidate is applying for, the one or two things that make them a strong fit for it (not a summary of the resume or the letter), that the resume and cover letter are attached, and that they'd be glad to talk.`,
  },
  "regenerate-unit": {
    version: 1,
    text: `- Keep the part's purpose and about its length, but phrase it differently from the current version, and don't repeat what other parts already say.
- A role gets 2–5 bullets and a project 1–3, each starting with a verb.
- An email's message has two or three short paragraphs, about 80–150 words together, on the role the candidate is applying for, what makes them a strong fit and that the resume and cover letter are attached. It doesn't repeat the cover letter.`,
  },
  "refine-chat": {
    version: 1,
    text: `- Change only what the request asks for.
- The reply: one or two friendly sentences.`,
  },
  "answer-question": {
    version: 1,
    text: `- Be brief: a few sentences, or a short list.`,
  },
  "write-message": {
    version: 1,
    text: `- Under 150 words.
- A follow-up: short and friendly. Say when the application was sent and for which role, restate in one sentence why the candidate fits, and ask whether there's news. No pressure, no apology for writing.
- Accepting an offer: warm and brief. Thank them, and confirm the start date if the offer gives one.
- Asking whether there's room on the salary: polite, keen on the role, grounded in the posted range and what the candidate brings.
- Declining an offer: polite and warm. Thank them for their time and leave the door open, without a long explanation.`,
  },
  "draft-reply": {
    version: 1,
    text: `- One to three short paragraphs that answer every question the email asks, briefly and warmly.`,
  },
  "prepare-interview": {
    version: 1,
    text: `- 4 to 6 things to do, each one short line that starts with a verb, e.g. "Prepare a payments story for the fintech gap".
- Where each comes from: 2 to 5 words.
- Build them from the job's requirements, the candidate's profile and the interview: a story for a strength the job asks for, an honest answer for a gap, questions to ask the people they'll meet, anything practical about the place or length.`,
  },
  "daily-note": {
    version: 1,
    text: `- One or two sentences, under 40 words.
- Warm. Speak to them directly ("you"). Encouraging and calm, never pushy or cheesy.`,
  },
  // What each tone means (NEW-6, SET-6), as the letter menus say it too.
  [`tone:${Tone.WARM}`]: { version: 1, text: TONES[Tone.WARM].description },
  [`tone:${Tone.DIRECT}`]: { version: 1, text: TONES[Tone.DIRECT].description },
  [`tone:${Tone.FORMAL}`]: { version: 1, text: TONES[Tone.FORMAL].description },
  // What each creativity level means (SET-3), as wording, for every provider.
  [`creativity:${Creativity.FAITHFUL}`]: { version: 1, text: "Stay close to the candidate's own wording; rephrase only where it makes things clearer." },
  [`creativity:${Creativity.BALANCED}`]: { version: 1, text: "Rephrase freely for clarity and relevance to this job, keeping every fact as it is." },
  [`creativity:${Creativity.EXPRESSIVE}`]: { version: 1, text: "Write with personality and varied phrasing. Only the wording is free: the facts stay exactly as they are." },
  // The house style, for everything the model writes.
  "house-style": { version: 1, text: "Never use em-dashes (—). Use a comma, colon, full stop or parentheses instead." },
  // What a cover letter is for: for writing one, and for writing one of its paragraphs again.
  "letter-approach": {
    version: 1,
    text: `The reader has the resume already, so the letter must not repeat it: it says what the resume can't, and gives them a reason to read the resume differently.
- Why this role, why this company and why now. Take the reasons from the posting, the profile and the candidate's facts; leave out a reason they don't back up rather than invent motives or facts about the company.
- The problem the candidate would be hired to solve, as the posting shows it.
- Above all, where the candidate has already solved that problem, or the closest one their profile shows: one or two specific stories (the challenge, the decisions made, the result, as far as the profile tells them) rather than a walk through their roles or a list of skills. What counts is having faced a similar challenge, not having held the right title.
- Keep it short and specific. The aim isn't a letter that reads as well written but one that makes the reader want to talk to the candidate, so skip stock phrases such as "I am writing to apply" or "I am passionate about".`,
  },
} as Record<GuidanceKey, Default>;

/**
 * How long a changed text may be (plan, P6): about 4,000 characters, so a
 * prompt still fits a local model's context with the profile and the posting.
 */
export const GUIDANCE_MAX = 4000;

/**
 * The changed texts as Settings keeps them (E39-2), one set for the install:
 * each with the version of Dossier's own text it was made from, so the screen
 * can say when that has changed since (plan, P5).
 */
export const guidanceSettingSchema = z.record(z.string(), z.object({ text: z.string().max(GUIDANCE_MAX), from: z.number().int().min(1) }));
export type GuidanceSetting = z.infer<typeof guidanceSettingSchema>;

export const isGuidanceKey = (key: string): key is GuidanceKey => Object.hasOwn(GUIDANCE, key);

/** The texts to write with: those the setting holds for a prompt Dossier has, with something in them. */
export function changedGuidance(setting: GuidanceSetting | null | undefined): Guidance {
  return Object.fromEntries(Object.entries(setting ?? {}).flatMap(([key, { text }]) => (isGuidanceKey(key) && text.trim() ? [[key, text]] : [])));
}

/** The guidance for a prompt, or a shared piece of it: the user's text where they changed it, else Dossier's own. */
export function guidanceFor(key: GuidanceKey, changed?: Guidance | null): string {
  return changed?.[key]?.trim() || GUIDANCE[key].text;
}

// What wrote something is saved next to it as the prompt's version ("write-cover-letter@8"). When the
// prompt held guidance the user changed, the version carries a mark (E39-4, plan P7), so the history
// can say so and a document can be told from one Dossier's own guidance wrote.
const OWN_MARK = "+own";

/** A prompt's version, marked as written with the user's own guidance. */
export const markedOwn = (version: string) => (version.endsWith(OWN_MARK) ? version : `${version}${OWN_MARK}`);

/** Whether what a `writtenWith` names was written with guidance the user changed. */
export const withOwnGuidance = (writtenWith: string | null | undefined) => Boolean(writtenWith?.endsWith(OWN_MARK));

