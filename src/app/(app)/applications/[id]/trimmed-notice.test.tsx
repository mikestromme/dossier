import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Trimmed } from "@/lib/application-data";

import { TrimmedNotice } from "./trimmed-notice";

const unit = (id: string, label: string) => ({ id, label, text: "Text" });

describe("TrimmedNotice", () => {
  it("says which parts tailoring left out as less relevant, next to those left out by hand, each with Put back (E36-13)", async () => {
    const items: Trimmed = [
      { kind: "unit", unit: unit("project:p2", "Photo zine project"), index: 4, lessRelevant: true },
      { kind: "unit", unit: unit("experience:e3", "Studio Brik role"), index: 2, byHand: true },
      { kind: "unit", unit: unit("custom-line:a3", "Photo of the year"), index: 9, lessRelevant: true },
    ];
    const onPutBack = vi.fn();
    render(<TrimmedNotice items={items} onPutBack={onPutBack} />);
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Left out of this resume:");
    expect(within(note).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Photo zine project · fits this job lessPut back", "Studio Brik rolePut back", "Photo of the year · fits this job lessPut back"]);
    await userEvent.click(screen.getByRole("button", { name: "Put back the Photo of the year" }));
    expect(onPutBack).toHaveBeenCalledWith(2);
  });

  it("still says what an older version left out to fit the page limit (E10-10)", () => {
    const { rerender } = render(<TrimmedNotice items={[{ kind: "bullets", unitId: "experience:e1", label: "Fieldnote role", lines: ["A line"] }, { kind: "unit", unit: unit("experience:e3", "Studio Brik role"), index: 2 }]} onPutBack={() => {}} />);
    expect(screen.getByRole("note")).toHaveTextContent("Left out to fit the page limit:");
    // Next to one tailoring left out, each says why.
    rerender(<TrimmedNotice items={[{ kind: "unit", unit: unit("experience:e3", "Studio Brik role"), index: 2 }, { kind: "unit", unit: unit("project:p2", "Photo zine project"), index: 4, lessRelevant: true }]} onPutBack={() => {}} />);
    expect(within(screen.getByRole("note")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Studio Brik role · to fit the page limitPut back", "Photo zine project · fits this job lessPut back"]);
  });
});
