import { FACTORS, type Breakdown } from "@/lib/scoring/factors";

// The fit estimate (#530, public issue 173; plan F3, decided 13 December):
// the scoring engine's total out of 100, back as a second reading beside the
// coverage ring, which stays the main one. It's the scoring model's estimate
// of how well a posting fits the profile, added up from the parts below it.
// Coverage still sorts Best fit and sets the job agent's cut-off.
//
// Only a score the engine added up has one: a score from before 1.15, or one
// without its breakdown, and Startups' keyword match aren't comparable, and
// show none.

export type FitEstimate = { score: number; breakdown: Breakdown };

/** The estimate of a fit, or null for one that has none to show. */
export function fitEstimateOf(fit: { score: number; breakdown?: Breakdown | null; older?: boolean } | null | undefined): FitEstimate | null {
  if (!fit || fit.older || !fit.breakdown || !Number.isFinite(fit.score)) return null;
  return { score: Math.round(Math.min(100, Math.max(0, fit.score))), breakdown: fit.breakdown };
}

/** One part of what the estimate adds up from: "Requirements 31/35", or one that couldn't be judged. */
export type EstimatePart = { label: string; points: number | null; max: number };

/** Each part's points out of its weight, in the engine's order; a part it couldn't judge has no points. */
export function estimateParts({ factors }: Breakdown): EstimatePart[] {
  return FACTORS.flatMap(({ id, label, weight }) => {
    const line = factors.find((factor) => factor.factor === id);
    if (!line) return [];
    return [line.max === 0 ? { label, points: null, max: weight } : { label, points: Math.round(line.points), max: line.max }];
  });
}

/** "Requirements 31/35", or "Location: couldn't be judged". */
export const partText = (part: EstimatePart) => (part.points === null ? `${part.label}: couldn't be judged` : `${part.label} ${part.points}/${part.max}`);

/** What the estimate is, in words for its label: never a chance of anything. */
export const ESTIMATE_LABEL = "Fit estimate";
export const ESTIMATE_ABOUT = "The scoring model's estimate of how well the posting fits your profile, added up from the parts below. Coverage, beside it, is what sorts and filters.";

/** The amounts Positions' "Estimate" filter offers. */
export const ESTIMATE_STEPS = [50, 60, 70, 80, 90] as const;
