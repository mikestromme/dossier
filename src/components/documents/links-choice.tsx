"use client";

import { useId } from "react";

import { SegmentedControl } from "@/components/ui/segmented-control";
import { linksAs, type LinksAs, type SectionLayout } from "@/lib/resume-sections";

const OPTIONS: readonly { value: LinksAs; label: string }[] = [
  { value: "label", label: "Label" },
  { value: "address", label: "Short address" },
];

/**
 * How a resume shows the links in its contact details (E36-2, public issues
 * 87 and 140): as what each is called, or as its short address, for job
 * sites that read only a PDF's visible text. Either way it opens the link.
 */
export function LinksChoice({ value, onChange }: { value: SectionLayout["links"]; onChange: (links: SectionLayout["links"]) => void }) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="text-label text-muted">
        Show links as
      </span>
      <SegmentedControl
        size="sm"
        aria-labelledby={labelId}
        aria-describedby={hintId}
        options={OPTIONS}
        value={linksAs({ links: value })}
        onValueChange={(next) => onChange(next === "address" ? "ADDRESS" : undefined)}
      />
      <p id={hintId} className="text-label text-pretty text-muted">
        “GitHub”, or “github.com/name”. Both open the link. Some job sites read only the text of a PDF, where the address says more.
      </p>
    </div>
  );
}
