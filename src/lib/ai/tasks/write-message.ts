import { z } from "zod";

import type { Extracted } from "@/lib/application-data";
import type { MessageKind } from "@/lib/message-draft";
import type { ProfileData } from "@/lib/profile";

import {
  applicationFacts,
  guidance,
  houseStyle,
  jobForPrompt,
  languageRule,
  system,
  UNTRUSTED_POSTING,
  type Task,
  writtenWith,
} from "./prompt-parts";

const WRITE_MESSAGE_VERSION = "write-message@2";

// A short message drafted on a click (E30-7, E30-8, U3): a follow-up for an
// application that has gone quiet, or an answer to an offer. Never sent
// without the user.

const answerSchema = z.object({ subject: z.string(), body: z.string() });

// Which message it is, for the format (E39-1). How each is written is the prompt's guidance.
const WHAT: Record<MessageKind, string> = {
  "follow-up": "A follow-up on an application that has had no answer.",
  accept: "An acceptance of the job offer.",
  more: "An answer to the job offer that asks whether there's room on the salary. Never threaten or invent other offers.",
  decline: "A decline of the job offer.",
};

export const WRITE_MESSAGE_FORMAT = `You write one short email a job candidate will send about an application, as JSON.

- subject: the email's subject line.
- body: the whole message, from the greeting to the sign-off and the candidate's name, in plain text with blank lines between paragraphs.
- Use only what's given: never invent experience, numbers, names or other offers.`;

export type MessageInput = {
  kind: MessageKind;
  /** The candidate's name, for the sign-off. */
  name: string;
  profile: ProfileData;
  extracted: Extracted;
  /** When it was sent, e.g. "Mon 2 Nov", for a follow-up. */
  sent: string | null;
  /** The offer as kept (E30-7), and the posting's own salary. */
  offer: { salary: string; startDate: string | null; postedSalary: string } | null;
  /** What the candidate tells the AI for this application (APP-15). */
  facts: string[];
};

/** E30-7, E30-8: the message's subject and body. */
export const writeMessage: Task<MessageInput, { subject: string; body: string }> = async (provider, { kind, name, profile, extracted, sent, offer, facts }, options) => {
  const instructions = system(WRITE_MESSAGE_FORMAT, `What to write: ${WHAT[kind]}`, guidance("write-message", options), languageRule(options.language), UNTRUSTED_POSTING, houseStyle(options));
  const answer = await provider.complete({
    task: "write-message",
    system: instructions,
    messages: [
      {
        role: "user",
        content: [
          `The candidate: ${name || "the candidate"}${profile.basics.headline ? `, ${profile.basics.headline}` : ""}.${profile.basics.summary ? ` ${profile.basics.summary}` : ""}`,
          `The job:\n${jobForPrompt(extracted, null)}`,
          sent && `The application was sent ${sent}.`,
          offer && `The offer: ${[offer.salary && `salary ${offer.salary}`, offer.startDate && `starting ${offer.startDate}`].filter(Boolean).join(", ") || "no details kept"}. The posting said: ${offer.postedSalary || "no salary"}.`,
          applicationFacts(facts),
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    schema: answerSchema,
    schemaName: "message",
    creativity: options.creativity,
    signal: options.signal,
  });
  return { data: { subject: answer.subject.trim(), body: answer.body.trim() }, promptVersion: writtenWith(WRITE_MESSAGE_VERSION, instructions, options) };
};
