import type { ReactNode } from "react";

import type { PostingFit } from "@/lib/fit";
import { fitEstimateOf } from "@/lib/fit-estimate";
import { coverageOf, fitWords, withoutPoints } from "@/lib/posting-coverage";
import { FACTORS } from "@/lib/scoring/factors";

import { PreviewReasons } from "./listing";
import { FitEstimateDetails } from "./fit-estimate";
import { ScoreRing } from "./score-ring";

/**
 * How a posting fits one profile (#208, E25-6, E32-2): the requirements it
 * covers as a ring with words, the fit estimate out of 100 with what it adds
 * up from (#530, a second reading since 1.16; coverage stays the first), then
 * each part of the fit as a reason, ✓ in its favour or – against. A score
 * without a breakdown shows its reasons and red flags, and no estimate;
 * `older` says it's from before the breakdown existed.
 */
export function FitDetails({ fit, older = false, note }: { fit: PostingFit; older?: boolean; /** Under the words: "Scored against Product design · Score again". */ note?: ReactNode }) {
  const coverage = coverageOf(fit);
  const { breakdown } = fit;
  const estimate = older ? null : fitEstimateOf(fit);
  const reasons = breakdown
    ? [
        ...breakdown.factors
          .filter((line) => line.max > 0 && line.reason.trim())
          .map((line) => ({ text: `${FACTORS.find((factor) => factor.id === line.factor)!.label}: ${line.reason}`, good: line.points >= line.max / 2 })),
        // The estimate says what capped it, with the number it was capped at.
        ...(breakdown.cap && !estimate ? [{ text: breakdown.cap.reason, good: false }] : []),
      ]
    : [...fit.reasons.map((reason) => ({ text: withoutPoints(reason), good: true })), ...fit.redFlags.map((flag) => ({ text: withoutPoints(flag), good: false }))];
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-3.5">
        <ScoreRing hit={coverage.hit} total={coverage.total} size="lg" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-[15px] font-medium text-ink">{fitWords(coverage)}</p>
          <p className="text-meta text-muted">
            {coverage.total > 0 ? `${coverage.hit} of ${coverage.total} requirements covered` : "The posting lists none to check"}
            {note && <> · {note}</>}
          </p>
        </div>
      </div>
      {estimate && <FitEstimateDetails estimate={estimate} />}
      {reasons.length > 0 && <PreviewReasons reasons={reasons} />}
      {older && <p className="text-meta text-muted">An older score, from before scores showed how they add up. Score it again to see that.</p>}
    </div>
  );
}
