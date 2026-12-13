import { Creativity, Tone } from "@/generated/prisma/enums";
import { TONES } from "@/lib/tones";

import { GUIDANCE, WRITING_TASKS, type GuidanceKey, type GuidanceSetting, type WritingTask } from "./guidance";
import { ANSWER_QUESTION_FORMAT } from "./tasks/answer-question";
import { DAILY_NOTE_FORMAT } from "./tasks/daily-note";
import { UNTRUSTED_EMAIL } from "./tasks/classify-reply";
import { DRAFT_REPLY_FORMAT } from "./tasks/draft-reply";
import { PREPARE_INTERVIEW_FORMAT } from "./tasks/prepare-interview";
import { languageRule, SERVES_RULE, truthfulness, UNTRUSTED_POSTING } from "./tasks/prompt-parts";
import { REFINE_CHAT_FORMAT } from "./tasks/refine-chat";
import { REGENERATE_UNIT_FORMAT } from "./tasks/regenerate-unit";
import { TAILOR_RESUME_FORMAT } from "./tasks/tailor-resume";
import { WRITE_COVER_LETTER_FORMAT } from "./tasks/write-cover-letter";
import { WRITE_EMAIL_FORMAT } from "./tasks/write-email";
import { WRITE_MESSAGE_FORMAT } from "./tasks/write-message";

// The prompts as Settings → Prompts shows them (E39-3): each of the ten that
// write, by what it writes, and the pieces of guidance several of them share.
// For each: Dossier's own guidance and its version, the user's text when they
// changed it, and the fixed part around it, which is shown and locked.

/** What each prompt writes, and when it's used. */
const PROMPTS: Record<WritingTask, { name: string; about: string }> = {
  "tailor-resume": { name: "The resume", about: "When a resume is tailored to a posting." },
  "write-cover-letter": { name: "The cover letter", about: "When a cover letter is written, or written again in another tone or language." },
  "write-email": { name: "The application email", about: "The email the documents are sent with." },
  "regenerate-unit": { name: "Writing a part again", about: "Regenerate on one part of a resume, a letter or an email, and Write it on a part you add." },
  "refine-chat": { name: "Changes you ask for", about: "What you ask for in the chat on an application." },
  "answer-question": { name: "Answers in Ask", about: "Questions about a job, which change nothing." },
  "write-message": { name: "Follow-ups and answers to an offer", about: "A follow-up on a quiet application, and accepting, declining or asking about an offer." },
  "draft-reply": { name: "Answers to an employer's email", about: "A draft answer to a mail in your inbox." },
  "prepare-interview": { name: "The interview checklist", about: "Getting ready for an interview." },
  "daily-note": { name: "The dashboard's daily note", about: "One note a day, when the AI writes it." },
};

const CREATIVITY_NAMES: Record<Creativity, string> = { FAITHFUL: "Faithful", BALANCED: "Balanced", EXPRESSIVE: "Expressive" };

/** The shared pieces, in the order the screen lists them. */
const SHARED: { key: GuidanceKey; name: string; about: string; fixed: string }[] = [
  ...Object.values(Tone).map((tone) => ({
    key: `tone:${tone}` as GuidanceKey,
    name: `The ${TONES[tone].label} tone`,
    about: "What the tone means, for letters, emails and answers written in it.",
    fixed: `Tone: ${TONES[tone].label}.`,
  })),
  ...Object.values(Creativity).map((level) => ({
    key: `creativity:${level}` as GuidanceKey,
    name: `Creativity: ${CREATIVITY_NAMES[level]}`,
    about: "What the level in Settings → AI provider means, for everything written while it's chosen.",
    fixed: "",
  })),
  { key: "house-style", name: "House style", about: "For everything the AI writes, except the daily note.", fixed: "" },
  { key: "letter-approach", name: "What a cover letter is for", about: "For writing a letter, and for writing one of its paragraphs again.", fixed: "" },
];

/** The rules a prompt has besides its format, which the user can't change. */
const RULES: Record<WritingTask, { serves?: boolean; truthful?: boolean; language?: boolean; material?: "posting" | "email" }> = {
  "tailor-resume": { serves: true, truthful: true, language: true, material: "posting" },
  "write-cover-letter": { serves: true, truthful: true, language: true, material: "posting" },
  "write-email": { truthful: true, language: true, material: "posting" },
  "regenerate-unit": { truthful: true, language: true, material: "posting" },
  "refine-chat": { serves: true, truthful: true, language: true, material: "posting" },
  "answer-question": { language: true, material: "posting" },
  "write-message": { language: true, material: "posting" },
  "draft-reply": { truthful: true, material: "email" },
  "prepare-interview": { truthful: true, language: true, material: "posting" },
  "daily-note": {},
};

const FORMATS: Record<WritingTask, string> = {
  "tailor-resume": TAILOR_RESUME_FORMAT,
  "write-cover-letter": WRITE_COVER_LETTER_FORMAT,
  "write-email": WRITE_EMAIL_FORMAT,
  "regenerate-unit": REGENERATE_UNIT_FORMAT,
  "refine-chat": REFINE_CHAT_FORMAT,
  "answer-question": ANSWER_QUESTION_FORMAT,
  "write-message": WRITE_MESSAGE_FORMAT,
  "draft-reply": DRAFT_REPLY_FORMAT,
  "prepare-interview": PREPARE_INTERVIEW_FORMAT,
  "daily-note": DAILY_NOTE_FORMAT,
};

export type PromptEntry = {
  key: GuidanceKey;
  group: "prompts" | "shared";
  name: string;
  about: string;
  /** Dossier's own guidance, as this version has it, and its version. */
  own: string;
  version: number;
  /** The user's text, with the version of Dossier's own it was made from; null while it's Dossier's. */
  mine: { text: string; from: number } | null;
  /** Dossier's own has changed since the user's text was made from it (plan, P5). */
  stale: boolean;
  /** The part that stays as it is, shown and locked; empty for a shared piece that's used as written. */
  fixed: string;
};

/** A prompt's fixed part as it is with the current settings: its format, then the rules every request carries. */
function fixedPart(task: WritingTask, { strict, language }: { strict: boolean; language: string | null }): string {
  const rules = RULES[task];
  return [
    FORMATS[task],
    rules.serves && SERVES_RULE,
    rules.truthful && truthfulness(strict),
    rules.language && languageRule(language),
    rules.material === "posting" && UNTRUSTED_POSTING,
    rules.material === "email" && UNTRUSTED_EMAIL,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Every prompt and shared piece, for Settings → Prompts. */
export function promptCatalog(setting: GuidanceSetting, settings: { strict: boolean; language: string | null }): PromptEntry[] {
  const entry = (key: GuidanceKey, group: PromptEntry["group"], name: string, about: string, fixed: string): PromptEntry => {
    const mine = setting[key]?.text.trim() ? setting[key] : null;
    return { key, group, name, about, own: GUIDANCE[key].text, version: GUIDANCE[key].version, mine, stale: mine !== null && mine.from < GUIDANCE[key].version, fixed };
  };
  return [
    ...WRITING_TASKS.map((task) => entry(task, "prompts", PROMPTS[task].name, PROMPTS[task].about, fixedPart(task, settings))),
    ...SHARED.map((piece) => entry(piece.key, "shared", piece.name, piece.about, piece.fixed)),
  ];
}

/** How many prompts are changed, and how many of those Dossier's own has moved on from. */
export function changedPrompts(setting: GuidanceSetting): { changed: number; stale: number } {
  const entries = promptCatalog(setting, { strict: true, language: null }).filter((entry) => entry.mine);
  return { changed: entries.length, stale: entries.filter((entry) => entry.stale).length };
}
