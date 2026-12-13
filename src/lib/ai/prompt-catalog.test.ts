import { describe, expect, it } from "vitest";

import { GUIDANCE, WRITING_TASKS } from "./guidance";
import { changedPrompts, promptCatalog } from "./prompt-catalog";
import { WRITE_COVER_LETTER_FORMAT } from "./tasks/write-cover-letter";

const settings = { strict: true, language: null };

describe("the prompts as Settings shows them (E39-3)", () => {
  it("lists the ten that write by what they write, then the pieces they share", () => {
    const catalog = promptCatalog({}, settings);
    expect(catalog.filter((entry) => entry.group === "prompts").map((entry) => [entry.key, entry.name])).toEqual([
      ["tailor-resume", "The resume"],
      ["write-cover-letter", "The cover letter"],
      ["write-email", "The application email"],
      ["regenerate-unit", "Writing a part again"],
      ["refine-chat", "Changes you ask for"],
      ["answer-question", "Answers in Ask"],
      ["write-message", "Follow-ups and answers to an offer"],
      ["draft-reply", "Answers to an employer's email"],
      ["prepare-interview", "The interview checklist"],
      ["daily-note", "The dashboard's daily note"],
    ]);
    expect(catalog.filter((entry) => entry.group === "shared").map((entry) => entry.name)).toEqual([
      "The Warm tone",
      "The Direct tone",
      "The Formal tone",
      "Creativity: Faithful",
      "Creativity: Balanced",
      "Creativity: Expressive",
      "House style",
      "What a cover letter is for",
    ]);
    // Every piece of guidance there is has its place on the screen, once.
    expect(catalog.map((entry) => entry.key).sort()).toEqual(Object.keys(GUIDANCE).sort());
    expect(catalog.every((entry) => entry.about.length > 10)).toBe(true);
  });

  it("gives each Dossier's own text and version, and nothing of the user's until they change it", () => {
    for (const entry of promptCatalog({}, settings)) {
      expect(entry.own, entry.key).toBe(GUIDANCE[entry.key].text);
      expect(entry.version, entry.key).toBe(GUIDANCE[entry.key].version);
      expect(entry.mine, entry.key).toBeNull();
      expect(entry.stale, entry.key).toBe(false);
    }
  });

  it("shows a prompt's fixed part: its format and the rules every request carries, never its guidance", () => {
    const catalog = promptCatalog({}, settings);
    const letter = catalog.find((entry) => entry.key === "write-cover-letter")!;
    expect(letter.fixed.startsWith(WRITE_COVER_LETTER_FORMAT)).toBe(true);
    expect(letter.fixed).toContain("posting");
    for (const task of WRITING_TASKS) {
      const entry = catalog.find((one) => one.key === task)!;
      expect(entry.fixed.length, task).toBeGreaterThan(40);
      expect(entry.fixed, task).not.toContain(GUIDANCE[task].text);
    }
    // A shared piece is used as written; a tone says only which tone it is.
    expect(catalog.find((entry) => entry.key === "tone:WARM")!.fixed).toBe("Tone: Warm.");
    expect(catalog.find((entry) => entry.key === "house-style")!.fixed).toBe("");
  });

  it("shows the fixed part as the settings make it: strict or not, and the language to write in", () => {
    const fixed = (strict: boolean, language: string | null) => promptCatalog({}, { strict, language }).find((entry) => entry.key === "tailor-resume")!.fixed;
    expect(fixed(true, null)).not.toBe(fixed(false, null));
    expect(fixed(true, "German")).toContain("German");
    expect(fixed(true, null)).not.toContain("German");
  });

  it("has the user's text where they changed it, and says when Dossier's own has moved on since (P5)", () => {
    const catalog = promptCatalog(
      {
        "write-cover-letter": { text: "Three short paragraphs.", from: GUIDANCE["write-cover-letter"].version },
        // Made from a version before the one this build has.
        "house-style": { text: "British spelling.", from: GUIDANCE["house-style"].version - 1 },
        // An emptied text is no change.
        "write-email": { text: "   ", from: 1 },
      },
      settings,
    );
    const of = (key: string) => catalog.find((entry) => entry.key === key)!;
    expect(of("write-cover-letter")).toMatchObject({ mine: { text: "Three short paragraphs." }, stale: false, own: GUIDANCE["write-cover-letter"].text });
    expect(of("house-style")).toMatchObject({ mine: { text: "British spelling." }, stale: true });
    expect(of("write-email")).toMatchObject({ mine: null, stale: false });
  });

  it("counts the changed ones, and those to look at again", () => {
    expect(changedPrompts({})).toEqual({ changed: 0, stale: 0 });
    expect(
      changedPrompts({
        "write-cover-letter": { text: "Three short paragraphs.", from: GUIDANCE["write-cover-letter"].version },
        "house-style": { text: "British spelling.", from: GUIDANCE["house-style"].version - 1 },
        "write-email": { text: "", from: 1 },
        // Something an older or newer version kept, which this one doesn't know.
        "no-such-prompt": { text: "Hello.", from: 1 },
      }),
    ).toEqual({ changed: 2, stale: 1 });
  });
});
