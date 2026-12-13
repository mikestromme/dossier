import { describe, expect, it } from "vitest";

import { GUIDANCE, guidanceFor, markedOwn, withOwnGuidance, WRITING_TASKS } from "./guidance";

describe("the guidance the user can change (E39-1)", () => {
  it("is for the ten prompts that write, and none of the five that read or judge", () => {
    expect(WRITING_TASKS).toEqual(["tailor-resume", "write-cover-letter", "write-email", "regenerate-unit", "refine-chat", "answer-question", "write-message", "draft-reply", "prepare-interview", "daily-note"]);
    for (const reading of ["extract-posting", "extract-profile", "classify-reply", "guess-levels", "score-posting"]) expect(GUIDANCE).not.toHaveProperty(reading);
  });

  it("has the tones, the creativity levels, the house style and what a letter is for once each, shared", () => {
    expect(Object.keys(GUIDANCE).filter((key) => !(WRITING_TASKS as readonly string[]).includes(key)).sort()).toEqual(
      ["creativity:BALANCED", "creativity:EXPRESSIVE", "creativity:FAITHFUL", "house-style", "letter-approach", "tone:DIRECT", "tone:FORMAL", "tone:WARM"].sort(),
    );
  });

  it("gives every default a version and a text that fits the limit a changed one will have", () => {
    for (const [key, { version, text }] of Object.entries(GUIDANCE)) {
      expect(version, key).toBeGreaterThanOrEqual(1);
      expect(text.trim().length, key).toBeGreaterThan(10);
      expect(text.length, key).toBeLessThan(4000);
    }
  });

  it("is the user's text where they changed it, and Dossier's own otherwise", () => {
    expect(guidanceFor("house-style")).toBe(GUIDANCE["house-style"].text);
    expect(guidanceFor("house-style", {})).toBe(GUIDANCE["house-style"].text);
    expect(guidanceFor("house-style", { "house-style": "  British spelling.  " })).toBe("British spelling.");
    // An emptied text is no guidance at all, so Dossier's stands.
    expect(guidanceFor("house-style", { "house-style": "   " })).toBe(GUIDANCE["house-style"].text);
    expect(guidanceFor("tone:WARM", { "house-style": "British spelling." })).toBe(GUIDANCE["tone:WARM"].text);
  });

  it("marks a prompt's version as written with the user's own guidance, and reads the mark (E39-4)", () => {
    expect(markedOwn("write-cover-letter@8")).toBe("write-cover-letter@8+own");
    expect(markedOwn("write-cover-letter@8+own")).toBe("write-cover-letter@8+own");
    expect(withOwnGuidance("write-cover-letter@8+own")).toBe(true);
    expect(withOwnGuidance("write-cover-letter@8")).toBe(false);
    expect(withOwnGuidance("")).toBe(false);
    expect(withOwnGuidance(null)).toBe(false);
    expect(withOwnGuidance(undefined)).toBe(false);
  });
});
