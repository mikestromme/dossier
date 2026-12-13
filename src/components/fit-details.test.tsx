import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { fitFromAnswers } from "@/lib/fit";

import { FitDetails } from "./fit-details";

const fit = fitFromAnswers({
  requirements: [
    { text: "Kubernetes", mustHave: true, covered: false, evidence: null },
    ...["Figma", "Design systems", "Research", "Prototyping", "Workshops", "B2B", "Payments", "SQL", "Mentoring"].map((text) => ({ text, mustHave: true, covered: true, evidence: null })),
  ],
  work: { value: 1, reason: "You've designed payments tools at Northwind." },
  extra: { value: 1, reason: "Your design system project." },
  education: { value: 1, reason: "Your degree meets it." },
  seniority: { fit: "fits", reason: "Senior, as your levels say." },
  location: { fit: "fits", reason: "Amsterdam is within 50 km." },
  thin: false,
});

describe("FitDetails (E25-6, E32-2)", () => {
  it("shows the requirements covered, the fit estimate with what it adds up from, and each part of the fit as a reason (#530)", () => {
    render(<FitDetails fit={fit} note="Scored against Design" />);
    expect(screen.getByRole("img", { name: "9 of 10 requirements covered" })).toBeInTheDocument();
    // A must-have missing keeps it from Strong.
    expect(screen.getByText("Good fit")).toBeInTheDocument();
    expect(screen.getByText(/^9 of 10 requirements covered · Scored against Design$/)).toBeInTheDocument();

    // The estimate: the engine's total, labelled as the model's estimate, never a chance of anything.
    const estimate = screen.getByRole("region", { name: "Fit estimate" });
    expect(estimate).toHaveTextContent("Fit estimate69 out of 100");
    expect(estimate).toHaveTextContent("The scoring model's estimate of how well the posting fits your profile");
    expect(estimate.textContent).not.toMatch(/chance|probab|likel/i);
    expect(within(estimate).getAllByRole("listitem").map((part) => part.textContent)).toEqual([
      "Requirements 32/35",
      "Work experience 25/25",
      "Seniority 15/15",
      "Location 10/10",
      "Education 10/10",
      "Extra activities 5/5",
      "Capped at 69: “Kubernetes” is a must-have you don't show.",
    ]);

    // The reasons, without the cap, which the estimate says with its number.
    const reasons = screen.getAllByRole("list").find((list) => list.getAttribute("aria-label") === null)!;
    expect(within(reasons).getAllByRole("listitem").map((line) => line.textContent)).toEqual([
      "✓In favour: Requirements: You show 9 of 10 must-haves.",
      "✓In favour: Work experience: You've designed payments tools at Northwind.",
      "✓In favour: Seniority: Senior, as your levels say.",
      "✓In favour: Location: Amsterdam is within 50 km.",
      "✓In favour: Education: Your degree meets it.",
      "✓In favour: Extra activities: Your design system project.",
    ]);
  });

  it("says which parts it couldn't judge, and shows no cap when none held it down", () => {
    const unjudged = fitFromAnswers({
      requirements: [],
      work: { value: 0.5, reason: "Some." },
      extra: { value: 0, reason: "None." },
      education: { value: 1, reason: "Yes." },
      seniority: { fit: "below", reason: "A step below." },
      location: { fit: "fits", reason: "Remote." },
      thin: false,
    });
    render(<FitDetails fit={unjudged} />);
    const estimate = screen.getByRole("region", { name: "Fit estimate" });
    expect(within(estimate).getAllByRole("listitem").map((part) => part.textContent)).toEqual([
      "Requirements: couldn't be judged",
      "Work experience 13/25",
      "Seniority 8/15",
      "Location 10/10",
      "Education 10/10",
      "Extra activities 0/5",
    ]);
    expect(estimate).toHaveTextContent(`${unjudged.score} out of 100`);
  });

  it("shows no estimate for an older score, even one with a breakdown", () => {
    render(<FitDetails fit={fit} older />);
    expect(screen.queryByRole("region", { name: "Fit estimate" })).not.toBeInTheDocument();
    // So the cap is a reason again.
    expect(screen.getByText("“Kubernetes” is a must-have you don't show.")).toBeInTheDocument();
  });

  it("shows the reasons of a score without a breakdown, without their points, and says when it's an older one", () => {
    render(<FitDetails fit={{ score: 72, reasons: ["Requirements 30/35: Knows Figma."], redFlags: ["Capped at 69: Dutch is required."], breakdown: null }} older />);
    // Without a breakdown there's nothing to add up, so no estimate.
    expect(screen.queryByRole("region", { name: "Fit estimate" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((line) => line.textContent)).toEqual(["✓In favour: Requirements: Knows Figma.", "–Against: Dutch is required."]);
    expect(screen.getByText("The posting lists none to check")).toBeInTheDocument();
    expect(screen.getByText(/An older score/)).toBeInTheDocument();
  });
});
