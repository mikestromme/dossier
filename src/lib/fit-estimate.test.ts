import { describe, expect, it } from "vitest";

import { fitFromAnswers } from "@/lib/fit";

import { estimateParts, fitEstimateOf, partText } from "./fit-estimate";

const answers = {
  requirements: [{ text: "Figma", mustHave: true, covered: true, evidence: null }],
  work: { value: 1, reason: "" },
  extra: { value: 1, reason: "" },
  education: { value: 1, reason: "" },
  seniority: { fit: "fits" as const, reason: "" },
  location: { fit: "cannot" as const, reason: "Too far." },
  thin: false,
};

describe("the fit estimate (#530)", () => {
  it("is the engine's total, for a score it added up", () => {
    const fit = fitFromAnswers(answers);
    expect(fitEstimateOf(fit)).toEqual({ score: fit.score, breakdown: fit.breakdown });
    // Capped at 49: the location can't work.
    expect(fit.score).toBe(49);
    expect(fit.breakdown!.cap).toMatchObject({ at: 49 });
  });

  it("is none for a score without its breakdown, one from before the engine, or none at all", () => {
    expect(fitEstimateOf({ score: 72, breakdown: null })).toBeNull();
    expect(fitEstimateOf({ score: 72 })).toBeNull();
    expect(fitEstimateOf({ ...fitFromAnswers(answers), older: true })).toBeNull();
    expect(fitEstimateOf(null)).toBeNull();
    expect(fitEstimateOf(undefined)).toBeNull();
  });

  it("stays a whole number within 0 to 100", () => {
    const { breakdown } = fitFromAnswers(answers);
    expect(fitEstimateOf({ score: 71.6, breakdown })?.score).toBe(72);
    expect(fitEstimateOf({ score: 140, breakdown })?.score).toBe(100);
    expect(fitEstimateOf({ score: -3, breakdown })?.score).toBe(0);
    expect(fitEstimateOf({ score: Number.NaN, breakdown })).toBeNull();
  });

  it("gives each part's points out of its weight, in the engine's order, and says which it couldn't judge", () => {
    const parts = estimateParts(fitFromAnswers({ ...answers, requirements: [] }).breakdown!);
    expect(parts.map(partText)).toEqual(["Requirements: couldn't be judged", "Work experience 25/25", "Seniority 15/15", "Location 0/10", "Education 10/10", "Extra activities 5/5"]);
  });
});
