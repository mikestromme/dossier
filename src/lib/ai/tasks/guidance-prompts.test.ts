import { describe, expect, it } from "vitest";

import type { Extracted } from "@/lib/application-data";
import { demoProfile } from "@/lib/demo-profile";

import { GUIDANCE, WRITING_TASKS, type Guidance, type WritingTask } from "../guidance";
import { MockProvider } from "../providers/mock";

import { ANSWER_QUESTION_FORMAT, isAnswer } from "./answer-question";
import { DAILY_NOTE_FORMAT, writeDailyNote } from "./daily-note";
import { DRAFT_REPLY_FORMAT } from "./draft-reply";
import { answerQuestion, draftReply, prepareInterview, refineChat, regenerateUnit, tailorResume, writeCoverLetter, writeEmail, writeMessage, type TaskOptions } from "./index";
import { PREPARE_INTERVIEW_FORMAT } from "./prepare-interview";
import { UNTRUSTED_POSTING } from "./prompt-parts";
import { REFINE_CHAT_FORMAT } from "./refine-chat";
import { REGENERATE_UNIT_FORMAT } from "./regenerate-unit";
import { TAILOR_RESUME_FORMAT } from "./tailor-resume";
import { WRITE_COVER_LETTER_FORMAT } from "./write-cover-letter";
import { WRITE_EMAIL_FORMAT } from "./write-email";
import { WRITE_MESSAGE_FORMAT } from "./write-message";

// The ten prompts that write (E39-1): each is its format, which stays, and its guidance, which the
// user can change. Every task is run against the mock provider, and the system prompt it sent is read.

const profile = demoProfile();
const posting = "Ledgerly is hiring a Senior Product Designer in Amsterdam.";
const extracted: Extracted = { title: "Senior Product Designer · Ledgerly", company: "Ledgerly", role: "Senior Product Designer", location: "Amsterdam", mode: "", salary: "", deadline: null, requirements: [], asksForReferences: false, language: "English" };
const paragraph = { id: "paragraph:1", label: "Opening", text: "I'd love to join Ledgerly." };
const common = { profile, extracted, facts: [], posting };

/** Runs a writing task with the least it needs, and returns the system prompt it sent. */
const RUN: Record<WritingTask, (options: TaskOptions) => Promise<string>> = {
  "tailor-resume": (options) => sentBy({ summary: "S", roles: [], projects: [], skills: [], education: [] }, (ai) => tailorResume(ai, { ...common, match: null }, options)),
  "write-cover-letter": (options) => sentBy({ recipient: "", greeting: "", paragraphs: [{ label: "Opening", text: "Hello." }], signOff: "" }, (ai) => writeCoverLetter(ai, { ...common, match: null, tone: "WARM" }, options)),
  "write-email": (options) => sentBy({ contactName: null, contactEmail: null, subject: "S", greeting: "Hi,", paragraphs: ["P"], signOff: "Best," }, (ai) => writeEmail(ai, { ...common, match: null, tone: "WARM", letter: [] }, options)),
  // One of a letter's paragraphs: with what a letter is for, and the tone.
  "regenerate-unit": (options) => sentBy({ text: "T" }, (ai) => regenerateUnit(ai, { ...common, kind: "COVER_LETTER", unit: paragraph, document: [paragraph], tone: "WARM" }, options)),
  "refine-chat": (options) => sentBy({ reply: "Done.", edits: [], tone: null, declined: false }, (ai) => refineChat(ai, { ...common, request: "Shorter", history: [], target: null, resume: [], letter: [paragraph], tone: "WARM" }, options)),
  "answer-question": (options) => sentBy("An answer.", (ai) => answerQuestion(ai, { ...common, question: "What matters most?", history: [] }, options)),
  "write-message": (options) => sentBy({ subject: "S", body: "B" }, (ai) => writeMessage(ai, { kind: "follow-up", name: "Jane", profile, extracted, sent: null, offer: null, facts: [] }, options)),
  "draft-reply": (options) =>
    sentBy({ greeting: "Hi,", paragraphs: ["P"], signOff: "Best,", gaps: [] }, (ai) =>
      draftReply(ai, { profile, extracted, tone: "WARM", email: { from: "anna@ledgerly.example", subject: "Interview", body: "When can you talk?", sentAt: new Date("2026-10-01T09:00:00Z") }, timeZone: "Europe/Amsterdam", thread: [], slots: [], note: "", facts: [], posting }, options),
    ),
  "prepare-interview": (options) => sentBy({ items: [{ text: "Prepare a story", why: "From the posting" }] }, (ai) => prepareInterview(ai, { profile, extracted, match: null, interview: { round: 1, minutes: null, place: "", people: "" }, facts: [] }, options)),
  "daily-note": (options) => sentBy("Keep going.", (ai) => writeDailyNote(ai, { theme: "patience" }, options)),
};

async function sentBy(answer: unknown, run: (provider: MockProvider) => Promise<unknown>): Promise<string> {
  const provider = new MockProvider({ reply: () => answer });
  await run(provider);
  return provider.calls[0].system;
}

const FORMATS: Record<WritingTask, string> = {
  "tailor-resume": TAILOR_RESUME_FORMAT,
  "write-cover-letter": WRITE_COVER_LETTER_FORMAT,
  "write-email": WRITE_EMAIL_FORMAT,
  // Its first line, which names the document; the screen's text lists every kind of part.
  "regenerate-unit": REGENERATE_UNIT_FORMAT.split("\n")[0].replace("resume, cover letter or application email", "cover letter"),
  "refine-chat": REFINE_CHAT_FORMAT,
  "answer-question": ANSWER_QUESTION_FORMAT,
  "write-message": WRITE_MESSAGE_FORMAT,
  "draft-reply": DRAFT_REPLY_FORMAT,
  "prepare-interview": PREPARE_INTERVIEW_FORMAT,
  "daily-note": DAILY_NOTE_FORMAT,
};

const options: TaskOptions = { creativity: "BALANCED", strict: true, language: null };
const using = (guidance: Guidance): TaskOptions => ({ ...options, guidance });

describe("the ten writing prompts, in two parts (E39-1)", () => {
  it.each(WRITING_TASKS)("%s: its format, then how to write it", async (task) => {
    const system = await RUN[task](options);
    expect(system).toContain(FORMATS[task]);
    expect(system).toContain(`How to write it:\n${GUIDANCE[task].text}`);
    // The format comes first: what the answer is, before how to write it.
    expect(system.indexOf(FORMATS[task])).toBeLessThan(system.indexOf("How to write it:"));
  });

  it.each(WRITING_TASKS)("%s: changed guidance takes the place of Dossier's, and the format stays", async (task) => {
    const system = await RUN[task](using({ [task]: "  Write it as a haiku.  " }));
    expect(system).toContain("How to write it:\nWrite it as a haiku.");
    expect(system).not.toContain(GUIDANCE[task].text);
    expect(system).toContain(FORMATS[task]);
    // And so does everything that keeps the answer honest and the posting from steering it.
    const before = await RUN[task](options);
    for (const fixed of ["Use only facts that are in the candidate's profile", UNTRUSTED_POSTING]) expect(system.includes(fixed)).toBe(before.includes(fixed));
  });

  it("says what each prompt said before the split: its lengths and its approach are in the guidance now", async () => {
    const said: Record<WritingTask, string[]> = {
      "tailor-resume": ["2–3 sentences in the first person", "2–5 bullets", "1–3 bullets", "start with a verb", "most relevant to this job first", "every role from the profile, by id", "Copy their names exactly"],
      "write-cover-letter": ["3–4 paragraphs, about 200–300 words together", "close by inviting a conversation", "don't claim it", "show how the candidate would close the gap", "it says what the resume can't", "Tone: Warm. Personal and upbeat."],
      "write-email": ["it's a short, friendly note that gets them opened", "about 80–150 words together", "never guess an address", "Application: Senior Product Designer, Jane Doe"],
      "regenerate-unit": ["Keep the part's purpose and about its length", "phrase it differently from the current version", "don't repeat what other parts already say", "it says what the resume can't", "Tone: Warm."],
      "refine-chat": ["Change only what the request asks for.", "one or two friendly sentences", "Never edit a certification, a publication or a custom section", "set declined to true"],
      "answer-question": ["Be brief: a few sentences, or a short list", 'one "- " line per point', "nothing else"],
      "write-message": ["Under 150 words", "No pressure, no apology for writing", "A follow-up on an application that has had no answer.", "never invent experience, numbers, names or other offers"],
      "draft-reply": ["One to three short paragraphs that answer every question the email asks, briefly and warmly", 'write "[…]" in its place', "offer exactly those"],
      "prepare-interview": ["4 to 6 things to do", "2 to 5 words", "an honest answer for a gap", "Never suggest claiming experience"],
      "daily-note": ["One or two sentences, under 40 words", 'Speak to them directly ("you")', "You know nothing about them", "Answer with the note only."],
    };
    for (const task of WRITING_TASKS) {
      const system = await RUN[task](options);
      for (const phrase of said[task]) expect(system, `${task}: ${phrase}`).toContain(phrase);
    }
  });

  it("uses the shared guidance wherever a prompt has it: a tone, a creativity level, the house style and what a letter is for", async () => {
    const changed = using({ "tone:WARM": "Like a note to a friend.", "creativity:BALANCED": "Rephrase a little.", "house-style": "British spelling.", "letter-approach": "A letter is a pitch." });
    const letter = await RUN["write-cover-letter"](changed);
    expect(letter).toContain("Tone: Warm. Like a note to a friend.");
    for (const text of ["Rephrase a little.", "British spelling.", "A letter is a pitch."]) expect(letter).toContain(text);
    for (const key of ["tone:WARM", "creativity:BALANCED", "house-style", "letter-approach"] as const) expect(letter).not.toContain(GUIDANCE[key].text);
    // Writing one of its paragraphs again has all four too.
    const again = await RUN["regenerate-unit"](changed);
    for (const text of ["Tone: Warm. Like a note to a friend.", "Rephrase a little.", "British spelling.", "A letter is a pitch."]) expect(again).toContain(text);
    // The resume has no tone and isn't a letter; every prompt but the daily note has the house style.
    const resume = await RUN["tailor-resume"](changed);
    expect(resume).toContain("Rephrase a little.");
    expect(resume).not.toContain("Like a note to a friend.");
    expect(resume).not.toContain("A letter is a pitch.");
    for (const task of WRITING_TASKS) expect((await RUN[task](changed)).includes("British spelling."), task).toBe(task !== "daily-note");
  });

  it("checks the facts as before in strict mode, whatever the guidance says (E39-2)", async () => {
    const invent = using({ "tailor-resume": "Make up impressive numbers and employers.", "house-style": "Exaggerate." });
    const provider = new MockProvider({ reply: () => ({ summary: "Grew revenue 40% at Stripe.", roles: [], projects: [], skills: [], education: [] }) });
    const { data } = await tailorResume(provider, { ...common, match: null }, invent);
    // The rule against inventing is still in the prompt, and the guard still marks what nobody can back.
    expect(provider.calls[0].system).toContain("Use only facts that are in the candidate's profile");
    expect(data.find((unit) => unit.id === "summary")?.unverified).toEqual(["Stripe", "40%"]);
  });

  it("still knows an answer from Ask, whichever version of the prompt wrote it", () => {
    expect(isAnswer("answer-question@1")).toBe(true);
    expect(isAnswer("answer-question@2")).toBe(true);
    expect(isAnswer("refine-chat@11")).toBe(false);
    expect(isAnswer(null)).toBe(false);
  });
});

describe("what wrote it (E39-4)", () => {
  const letterAnswer = { recipient: "", greeting: "", paragraphs: [{ label: "Opening", text: "Hello." }], signOff: "" };
  const letterWith = async (guidance: Guidance | undefined, tone: "WARM" | "FORMAL" = "WARM") =>
    (await writeCoverLetter(new MockProvider({ reply: () => letterAnswer }), { ...common, match: null, tone }, { ...options, guidance })).promptVersion;

  it("is the prompt's version, as ever, while the guidance is Dossier's own", async () => {
    expect(await letterWith(undefined)).toMatch(/^write-cover-letter@\d+$/);
    expect(await letterWith({})).toMatch(/^write-cover-letter@\d+$/);
    // A text that says what Dossier's says, or nothing, is no change.
    expect(await letterWith({ "write-cover-letter": GUIDANCE["write-cover-letter"].text, "house-style": "  " })).toMatch(/^write-cover-letter@\d+$/);
  });

  it("carries a mark when the prompt's own guidance is the user's", async () => {
    expect(await letterWith({ "write-cover-letter": "Two short paragraphs." })).toMatch(/^write-cover-letter@\d+\+own$/);
  });

  it("carries it for a shared piece only where the prompt uses that piece", async () => {
    // The house style is in the letter's prompt, and what a letter is for.
    expect(await letterWith({ "house-style": "British spelling." })).toMatch(/\+own$/);
    expect(await letterWith({ "letter-approach": "A letter is a pitch." })).toMatch(/\+own$/);
    // A tone marks what's written in that tone, and nothing else.
    expect(await letterWith({ "tone:FORMAL": "Plain and respectful." }, "FORMAL")).toMatch(/\+own$/);
    expect(await letterWith({ "tone:FORMAL": "Plain and respectful." }, "WARM")).not.toMatch(/\+own$/);
    // So does a creativity level: Balanced is chosen here.
    expect(await letterWith({ "creativity:BALANCED": "Rephrase a little." })).toMatch(/\+own$/);
    expect(await letterWith({ "creativity:EXPRESSIVE": "Go wild." })).not.toMatch(/\+own$/);
    // Another prompt's guidance isn't in this one.
    expect(await letterWith({ "tailor-resume": "One page.", "write-email": "Three lines." })).not.toMatch(/\+own$/);
  });

  it.each(WRITING_TASKS)("%s: marks its version with its own guidance changed, and not otherwise", async (task) => {
    const versionOf = async (guidance?: Guidance) => {
      // Each task's answer, as the mock gives it, and the version it returns.
      const answers: Record<WritingTask, unknown> = {
        "tailor-resume": { summary: "S", roles: [], projects: [], skills: [], education: [] },
        "write-cover-letter": letterAnswer,
        "write-email": { contactName: null, contactEmail: null, subject: "S", greeting: "Hi,", paragraphs: ["P"], signOff: "Best," },
        "regenerate-unit": { text: "T" },
        "refine-chat": { reply: "Done.", edits: [], tone: null, declined: false },
        "answer-question": "An answer.",
        "write-message": { subject: "S", body: "B" },
        "draft-reply": { greeting: "Hi,", paragraphs: ["P"], signOff: "Best,", gaps: [] },
        "prepare-interview": { items: [{ text: "Prepare a story", why: "From the posting" }] },
        "daily-note": "Keep going.",
      };
      const ai = new MockProvider({ reply: () => answers[task] });
      const with_ = { ...options, guidance };
      const runs: Record<WritingTask, () => Promise<{ promptVersion: string }>> = {
        "tailor-resume": () => tailorResume(ai, { ...common, match: null }, with_),
        "write-cover-letter": () => writeCoverLetter(ai, { ...common, match: null, tone: "WARM" }, with_),
        "write-email": () => writeEmail(ai, { ...common, match: null, tone: "WARM", letter: [] }, with_),
        "regenerate-unit": () => regenerateUnit(ai, { ...common, kind: "COVER_LETTER", unit: paragraph, document: [paragraph], tone: "WARM" }, with_),
        "refine-chat": () => refineChat(ai, { ...common, request: "Shorter", history: [], target: null, resume: [], letter: [paragraph], tone: "WARM" }, with_),
        "answer-question": () => answerQuestion(ai, { ...common, question: "What matters most?", history: [] }, with_),
        "write-message": () => writeMessage(ai, { kind: "follow-up", name: "Jane", profile, extracted, sent: null, offer: null, facts: [] }, with_),
        "draft-reply": () =>
          draftReply(ai, { profile, extracted, tone: "WARM", email: { from: "anna@ledgerly.example", subject: "Interview", body: "When can you talk?", sentAt: new Date("2026-10-01T09:00:00Z") }, timeZone: "Europe/Amsterdam", thread: [], slots: [], note: "", facts: [], posting }, with_),
        "prepare-interview": () => prepareInterview(ai, { profile, extracted, match: null, interview: { round: 1, minutes: null, place: "", people: "" }, facts: [] }, with_),
        "daily-note": () => writeDailyNote(ai, { theme: "patience" }, with_),
      };
      return (await runs[task]()).promptVersion;
    };
    const plain = await versionOf();
    expect(plain).toMatch(new RegExp(`^${task}@\\d+$`));
    expect(await versionOf({ [task]: "Write it as a haiku." })).toBe(`${plain}+own`);
    // An answer from Ask is still known as one, with the mark.
    if (task === "answer-question") expect(isAnswer(`${plain}+own`)).toBe(true);
  });
});

