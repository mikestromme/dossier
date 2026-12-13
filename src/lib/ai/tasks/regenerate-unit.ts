import { z } from "zod";

import { DocumentKind, type Tone } from "@/generated/prisma/enums";
import { SIGN_OFF_UNIT, type Extracted, type Unit } from "@/lib/application-data";
import { emailParts } from "@/lib/application-email";
import { isFrameUnit } from "@/lib/letter-frame";
import type { ProfileData } from "@/lib/profile";
import { TONES } from "@/lib/tones";
import { bulletLines, isBulletUnit } from "@/lib/unit-text";

import { guardSources, guardUnits, ownText } from "../fact-guard";

import {
  applicationFacts,
  candidateFacts,
  creativityRule,
  guidance,
  houseStyle,
  jobForPrompt,
  languageRule,
  letterApproach,
  profileForPrompt,
  system,
  toneRule,
  truthfulness,
  UNTRUSTED_POSTING,
  type Task,
  writtenWith,
} from "./prompt-parts";

const REGENERATE_UNIT_VERSION = "regenerate-unit@7";

/** What the letter's frame parts are, for the model (E8-11). */
const FRAME_PARTS: Record<string, string> = {
  greeting:
    "It's the letter's greeting: the salutation before the first paragraph, usual for a letter in its language, with its punctuation, to the contact person the posting names, else the hiring team.",
  recipient:
    "It's the letter's address block, one line per line: who it's for (the company's hiring team, or the contact person the posting names, at the company), then the place if the job has one.",
};

/** What the email's parts are, for the model. */
const EMAIL_PARTS: Record<string, string> = {
  subject: "It's the email's subject line: the role and the candidate's name, or the reference or subject line the posting asks for. One line.",
  body: "It's the email's whole message, sent with the resume and cover letter attached: the greeting (to the contact person the posting names, else the hiring team), its paragraphs, then the sign-off and the candidate's name. A blank line between paragraphs.",
};

/** What each document is called in the prompt. */
const DOCUMENT_NAMES: Record<DocumentKind, string> = {
  [DocumentKind.RESUME]: "resume",
  [DocumentKind.COVER_LETTER]: "cover letter",
  [DocumentKind.EMAIL]: "application email",
};

const answerSchema = z.object({ text: z.string() });

/** The first line of the format: what's asked for. */
const regenerateFormat = (what: string) => `You write a new version of one part of a candidate's ${what} for one job, as JSON with the new text.`;
/** The format as the Settings screen shows it, for any document. */
export const REGENERATE_UNIT_FORMAT = `${regenerateFormat("resume, cover letter or application email")}

- A role or a project: its bullets one per line, without bullet characters.
- The letter's greeting, its address block, the email's subject line or its whole message: that part, as a letter or an email has it.`;

export type RegenerateInput = {
  kind: DocumentKind;
  /** The part to write again. */
  unit: Unit;
  /** The whole document, for context and to avoid repeating other parts. */
  document: Unit[];
  profile: ProfileData;
  extracted: Extracted;
  tone: Tone;
  /** What the candidate tells the AI for this application (APP-15). */
  facts: string[];
  /** The posting as pasted, for the fact guard. */
  posting: string;
};

/** APP-5: a fresh version of one part, the rest left alone; the unit comes back with its new text. */
export const regenerateUnit: Task<RegenerateInput, Unit> = async (provider, input, options) => {
  const { kind, unit, document, profile, extracted, tone, facts, posting } = input;
  const bullets = isBulletUnit(unit.id);
  const isProject = unit.id.startsWith("project:");
  const what = DOCUMENT_NAMES[kind];
  const instructions = system(
    // The format (E39-1): what's asked for, and what kind of part it is.
    regenerateFormat(what),
    bullets && `It's a ${isProject ? "project" : "role"}: answer its bullets one per line, without bullet characters.`,
    kind === DocumentKind.COVER_LETTER && FRAME_PARTS[unit.id],
    kind === DocumentKind.EMAIL && EMAIL_PARTS[unit.id],
    // How to write it: the prompt's guidance, with what a letter is for where it's one of a letter's paragraphs
    // (its greeting and address block aren't where its argument goes), and the tone outside a resume.
    guidance("regenerate-unit", options),
    kind === DocumentKind.COVER_LETTER && !isFrameUnit(unit.id) && letterApproach(options),
    kind !== DocumentKind.RESUME && toneRule(tone, options),
    truthfulness(options.strict),
    candidateFacts(profile, facts),
    creativityRule(options),
    languageRule(options.language),
    UNTRUSTED_POSTING,
    houseStyle(options),
  );
  const answer = await provider.complete({
    task: "regenerate-unit",
    system: instructions,
    messages: [
      {
        role: "user",
        content: [
          `The candidate's profile:\n${profileForPrompt(profile)}`,
          `The job:\n${jobForPrompt(extracted, null)}`,
          `The whole ${what} now:\n${JSON.stringify(document, null, 2)}`,
          applicationFacts(facts),
          `Write a new version of "${unit.label}" (${unit.id}). Its current text:\n${unit.text}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    schema: answerSchema,
    schemaName: "new_text",
    creativity: options.creativity,
    signal: options.signal,
  });
  const text = bullets ? bulletLines(answer.text) : answer.text.trim();
  // An English sign-off stays the tone's.
  const english = /^english$/i.test(options.language ?? extracted.language ?? "English");
  const updated = { ...unit, text: unit.id === SIGN_OFF_UNIT && english ? TONES[tone].signOff : text || unit.text };
  return {
    // The letter's recipient and greeting aren't claims about the candidate.
    data:
      options.strict && !isFrameUnit(unit.id)
        ? // The email's greeting names its recipient, from the posting or typed in by the user.
          // And what the document says already, the part's own text included: on a part added by hand, that's all its facts (E36-12).
          guardUnits([updated], guardSources(profile, extracted, [posting, ownText(document), ...(kind === DocumentKind.EMAIL ? [emailParts(document).to] : [])].join("\n"), facts))[0]
        : { ...updated, unverified: undefined },
    promptVersion: writtenWith(REGENERATE_UNIT_VERSION, instructions, options),
  };
};
