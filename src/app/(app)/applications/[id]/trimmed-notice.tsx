"use client";

import type { Trimmed } from "@/lib/application-data";

/** "Studio Brik role" or "1 bullet from the Fieldnote role" */
function describe(item: Trimmed[number]): string {
  if (item.kind === "unit") return item.unit.label;
  const count = item.lines.length;
  return `${count} ${count === 1 ? "bullet" : "bullets"} from the ${item.label}`;
}

/** Whether the page limit left it out (E10-10), rather than "Leave out" (#217) or tailoring (E36-13). */
const byPageLimit = (item: Trimmed[number]) => item.kind === "bullets" || (!item.byHand && !item.lessRelevant);
/** Whether tailoring left it out, as one of more projects or items than a resume carries (E36-13). */
const lessRelevant = (item: Trimmed[number]) => item.kind === "unit" && item.lessRelevant === true;

/**
 * What was left out of the resume, each with "Put back": by hand (#217),
 * when it was tailored, as less relevant to the job (E36-13), or to fit the
 * page limit of earlier versions (E10-10). Each says which, unless they're
 * all the page limit's.
 */
export function TrimmedNotice({ items, onPutBack, of = "resume" }: { items: Trimmed; onPutBack: (index: number) => void; /** The document they were left out of: a letter's parts are only ever left out by hand (E36-8). */ of?: "resume" | "letter" }) {
  const allByPageLimit = items.every(byPageLimit);
  return (
    <div role="note" className="flex flex-col gap-1.5 rounded-card border border-line-card bg-card px-4 py-3 text-meta">
      <p className="text-muted">{allByPageLimit ? "Left out to fit the page limit:" : `Left out of this ${of}:`}</p>
      <ul className="flex flex-col gap-1">
        {items.map((item, index) => (
          <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="text-ink">
              {describe(item)}
              {!allByPageLimit && byPageLimit(item) && <span className="text-muted"> · to fit the page limit</span>}
              {lessRelevant(item) && <span className="text-muted"> · fits this job less</span>}
            </span>
            <button
              type="button"
              aria-label={`Put back the ${describe(item)}`.replace("the 1 bullet", "1 bullet")}
              onClick={() => onPutBack(index)}
              className="text-muted underline underline-offset-2 hover:text-ink"
            >
              Put back
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
