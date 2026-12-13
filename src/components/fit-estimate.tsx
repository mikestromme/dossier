import { cn } from "@/lib/cn";
import { ESTIMATE_ABOUT, ESTIMATE_LABEL, estimateParts, partText, type FitEstimate } from "@/lib/fit-estimate";

/**
 * The fit estimate in a list's row (#530): the number under the coverage
 * ring, small and muted, since coverage is the main reading. Its name says
 * what it is.
 */
export function FitEstimateBadge({ score, className }: { score: number; className?: string }) {
  return (
    <span title={`${ESTIMATE_LABEL}: ${score} out of 100`} className={cn("font-mono text-[11px] leading-none text-muted tabular-nums", className)}>
      <span aria-hidden="true">{score}</span>
      {/* One piece of text, so it's read whole, and after what comes before it in a row's name. */}
      <span className="sr-only">{`. ${ESTIMATE_LABEL}: ${score} out of 100`}</span>
    </span>
  );
}

/**
 * The fit estimate in a posting's details (#530): the number out of 100,
 * labelled as the scoring model's estimate, each part's points out of its
 * weight, a part it couldn't judge saying so, and the cap that held it down.
 */
export function FitEstimateDetails({ estimate }: { estimate: FitEstimate }) {
  const parts = estimateParts(estimate.breakdown);
  const { cap } = estimate.breakdown;
  return (
    <section aria-label={ESTIMATE_LABEL} className="flex flex-col gap-1.5 rounded-control border border-line-card px-3 py-2.5">
      <p className="flex items-baseline gap-2 text-meta text-muted">
        <span className="text-label font-medium text-ink">{ESTIMATE_LABEL}</span>
        <span>
          <span className="font-mono text-[13px] font-medium text-ink tabular-nums">{estimate.score}</span> out of 100
        </span>
      </p>
      <p className="text-label text-pretty text-muted">{ESTIMATE_ABOUT}</p>
      <ul aria-label="What it adds up from" className="flex flex-wrap gap-x-3 gap-y-1 text-label text-ink tabular-nums">
        {parts.map((part) => (
          <li key={part.label} className={cn(part.points === null && "text-muted")}>
            {partText(part)}
          </li>
        ))}
        {cap && <li className="basis-full text-warning">{`Capped at ${cap.at}: ${cap.reason}`}</li>}
      </ul>
    </section>
  );
}
