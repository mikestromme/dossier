import { z } from "zod";

import type { Extracted, Match } from "@/lib/application-data";
import type { ProfileData } from "@/lib/profile";

import {
  applicationFacts,
  candidateFacts,
  guidance,
  houseStyle,
  jobForPrompt,
  languageRule,
  profileForPrompt,
  system,
  truthfulness,
  UNTRUSTED_POSTING,
  type Task,
  writtenWith,
} from "./prompt-parts";

const PREPARE_INTERVIEW_VERSION = "prepare-interview@2";

// "Getting ready" (E30-6, U3): a short checklist for the next interview,
// from the job's requirements and the interview, written only when the user
// clicks Prepare.

const answerSchema = z.object({ items: z.array(z.object({ text: z.string(), why: z.string() })) });

// The format (E39-1): what the answer holds. How many items, how they read and what they're built from is its guidance.
export const PREPARE_INTERVIEW_FORMAT = `You write a short checklist to help a candidate get ready for one job interview, as JSON.

- items: things to do before this interview, most useful first. Each text is one line.
- why: where it comes from, e.g. "From a must-have", "For the payments gap", "From the posting".
- Never suggest claiming experience, skills or credentials the profile doesn't show.`;

export type PrepareInput = {
  profile: ProfileData;
  extracted: Extracted;
  match: Match | null;
  /** The round and what's known about it. */
  interview: { round: number; minutes: number | null; place: string; people: string };
  /** What the candidate tells the AI for this application (APP-15). */
  facts: string[];
};

/** E30-6: the checklist, 6 lines at most. */
export const prepareInterview: Task<PrepareInput, { text: string; why: string }[]> = async (provider, { profile, extracted, match, interview, facts }, options) => {
  const instructions = system(PREPARE_INTERVIEW_FORMAT, guidance("prepare-interview", options), truthfulness(options.strict), candidateFacts(profile, facts), languageRule(options.language), UNTRUSTED_POSTING, houseStyle(options));
  const answer = await provider.complete({
    task: "prepare-interview",
    system: instructions,
    messages: [
      {
        role: "user",
        content: [
          `The candidate's profile:\n${profileForPrompt(profile)}`,
          `The job:\n${jobForPrompt(extracted, match)}`,
          `The interview: round ${interview.round}${interview.minutes ? `, ${interview.minutes} minutes` : ""}${interview.place ? `, ${interview.place}` : ""}${interview.people.trim() ? `, with ${interview.people.split("\n").join(", ")}` : ""}.`,
          applicationFacts(facts),
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    schema: answerSchema,
    schemaName: "interview_checklist",
    creativity: options.creativity,
    signal: options.signal,
  });
  const items = answer.items.map((item) => ({ text: item.text.trim(), why: item.why.trim() })).filter((item) => item.text);
  return { data: items.slice(0, 6), promptVersion: writtenWith(PREPARE_INTERVIEW_VERSION, instructions, options) };
};
