import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/toast";
import { GUIDANCE_MAX } from "@/lib/ai/guidance";
import type { PromptEntry } from "@/lib/ai/prompt-catalog";

import { restoreGuidanceText, saveGuidanceText } from "./actions";
import { PromptsSection } from "./prompts-section";

vi.mock("./actions", () => ({ saveGuidanceText: vi.fn(), restoreGuidanceText: vi.fn() }));
vi.mock("@/components/toast", () => ({ toast: vi.fn(), toastResult: (result: unknown) => result }));

const letter: PromptEntry = {
  key: "write-cover-letter",
  group: "prompts",
  name: "The cover letter",
  about: "When a cover letter is written.",
  own: "Three or four paragraphs, about 300 words.",
  version: 2,
  mine: null,
  stale: false,
  fixed: "Answer with the letter's paragraphs.\n\nNever invent a fact.",
};
const houseStyle: PromptEntry = { key: "house-style", group: "shared", name: "House style", about: "For everything the AI writes.", own: "Never use em-dashes.", version: 1, mine: null, stale: false, fixed: "" };
const mine = (text: string, from = 2): PromptEntry => ({ ...letter, mine: { text, from }, stale: from < letter.version });

/** Opens a prompt, which is closed until it's asked for. */
async function open(name: string) {
  const summary = screen.getByText(name).closest("summary")!;
  await userEvent.click(summary);
  return summary.closest("details")!;
}

beforeEach(() => {
  vi.mocked(saveGuidanceText).mockReset().mockResolvedValue({ ok: true, data: { changed: true } });
  vi.mocked(restoreGuidanceText).mockReset().mockResolvedValue({ ok: true, data: null });
  vi.mocked(toast).mockReset();
});

describe("PromptsSection (E39-3)", () => {
  it("lists the prompts by what they write, then the shared pieces, each closed with whether it's changed", () => {
    render(<PromptsSection prompts={[mine("Two paragraphs."), houseStyle]} />);
    expect(screen.getByRole("heading", { name: "Prompts" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "What it writes" })).getByText("The cover letter")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Shared: changed once, for every prompt that uses it" })).getByText("House style")).toBeInTheDocument();
    const [first, second] = screen.getAllByRole("group");
    expect(first).not.toHaveAttribute("open");
    expect(within(first).getByText("Changed")).toBeInTheDocument();
    expect(within(second).queryByText("Changed")).not.toBeInTheDocument();
  });

  it("shows a prompt's guidance to edit, and its fixed part under it, locked, with why", async () => {
    render(<PromptsSection prompts={[letter, houseStyle]} />);
    const details = await open("The cover letter");
    const box = within(details).getByRole("textbox", { name: "How to write it" });
    expect(box).toHaveValue("Three or four paragraphs, about 300 words.");
    expect(within(details).getByText(/This is Dossier’s own text\./)).toBeInTheDocument();
    const fixed = within(details).getByRole("group", { name: "The fixed part of The cover letter" });
    expect(fixed).toHaveTextContent("Answer with the letter's paragraphs. Never invent a fact.");
    expect(within(fixed).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(details).getByText(/^Stays as it is: the answer has to fit what Dossier reads/)).toBeInTheDocument();
    // Nothing to save or to restore yet.
    expect(within(details).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(details).getByRole("button", { name: "Restore default" })).toBeDisabled();

    // A shared piece that's used as written has no fixed part.
    const shared = await open("House style");
    expect(within(shared).getByRole("textbox", { name: "What it says" })).toHaveValue("Never use em-dashes.");
    expect(within(shared).queryByRole("group", { name: /The fixed part/ })).not.toBeInTheDocument();
  });

  it("saves a changed text, marks the prompt changed and offers Restore default", async () => {
    render(<PromptsSection prompts={[letter]} />);
    const details = await open("The cover letter");
    const box = within(details).getByRole("textbox", { name: "How to write it" });
    await userEvent.clear(box);
    await userEvent.type(box, "Two short paragraphs.  ");
    expect(within(details).getByText(/^21 of 4,000 characters\.$/)).toBeInTheDocument();
    await userEvent.click(within(details).getByRole("button", { name: "Save" }));
    expect(saveGuidanceText).toHaveBeenCalledWith({ key: "write-cover-letter", text: "Two short paragraphs.  " });
    await waitFor(() => expect(within(details).getByText("Changed")).toBeInTheDocument());
    expect(box).toHaveValue("Two short paragraphs.");
    expect(toast).toHaveBeenCalledWith("Saved. The cover letter is written your way from now on.");
    expect(within(details).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(details).getByRole("button", { name: "Restore default" })).toBeEnabled();
  });

  it("goes back to Dossier's own when that's what is saved", async () => {
    vi.mocked(saveGuidanceText).mockResolvedValue({ ok: true, data: { changed: false } });
    render(<PromptsSection prompts={[mine("Two paragraphs.")]} />);
    const details = await open("The cover letter");
    const box = within(details).getByRole("textbox", { name: "How to write it" });
    await userEvent.clear(box);
    await userEvent.click(within(details).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(box).toHaveValue("Three or four paragraphs, about 300 words."));
    expect(within(details).queryByText("Changed")).not.toBeInTheDocument();
  });

  it("puts back what was saved with Discard my edits, without saving", async () => {
    render(<PromptsSection prompts={[mine("Two paragraphs.")]} />);
    const details = await open("The cover letter");
    const box = within(details).getByRole("textbox", { name: "How to write it" });
    expect(within(details).queryByRole("button", { name: "Discard my edits" })).not.toBeInTheDocument();
    await userEvent.type(box, " And a third.");
    await userEvent.click(within(details).getByRole("button", { name: "Discard my edits" }));
    expect(box).toHaveValue("Two paragraphs.");
    expect(saveGuidanceText).not.toHaveBeenCalled();
  });

  it("refuses a text over the limit before it's sent, with why", async () => {
    render(<PromptsSection prompts={[letter]} />);
    const details = await open("The cover letter");
    const box = within(details).getByRole("textbox", { name: "How to write it" });
    await userEvent.clear(box);
    await userEvent.click(box);
    await userEvent.paste("a".repeat(GUIDANCE_MAX + 1));
    expect(within(details).getByText(/^Too long: keep it under 4,000 characters/)).toBeInTheDocument();
    expect(box).toBeInvalid();
    expect(within(details).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("restores Dossier's own only after a confirmation that says what happens", async () => {
    render(<PromptsSection prompts={[mine("Two paragraphs.")]} />);
    const details = await open("The cover letter");
    await userEvent.click(within(details).getByRole("button", { name: "Restore default" }));
    const dialog = screen.getByRole("alertdialog", { name: "Restore Dossier’s own text?" });
    expect(dialog).toHaveTextContent("Your text for “The cover letter” is replaced by Dossier’s own, as this version has it.");
    expect(restoreGuidanceText).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(restoreGuidanceText).not.toHaveBeenCalled();
    expect(within(details).getByRole("textbox", { name: "How to write it" })).toHaveValue("Two paragraphs.");

    await userEvent.click(within(details).getByRole("button", { name: "Restore default" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restore default" }));
    expect(restoreGuidanceText).toHaveBeenCalledWith({ key: "write-cover-letter" });
    await waitFor(() => expect(within(details).getByRole("textbox", { name: "How to write it" })).toHaveValue("Three or four paragraphs, about 300 words."));
    expect(within(details).queryByText("Changed")).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("Restored Dossier's own text.");
  });

  it("marks a prompt whose default changed since, shows the new one next to the user's, and Restore default takes it (P5)", async () => {
    render(<PromptsSection prompts={[mine("Two paragraphs.", 1)]} />);
    const details = await open("The cover letter");
    expect(within(details).getByText("Changed · Dossier’s has changed since")).toBeInTheDocument();
    const note = within(details).getByRole("note");
    expect(note).toHaveTextContent("Dossier's own text for this has changed since you edited it. Yours is still the one in use.");
    expect(note).toHaveTextContent("Three or four paragraphs, about 300 words.");
    expect(within(details).getByRole("textbox", { name: "How to write it" })).toHaveValue("Two paragraphs.");

    await userEvent.click(within(details).getByRole("button", { name: "Restore default" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restore default" }));
    await waitFor(() => expect(within(details).getByRole("textbox", { name: "How to write it" })).toHaveValue("Three or four paragraphs, about 300 words."));
    expect(within(details).queryByRole("note")).not.toBeInTheDocument();
  });

  it("keeps the text and the mark when saving fails", async () => {
    vi.mocked(saveGuidanceText).mockResolvedValue({ ok: false, error: "The database isn't answering." });
    render(<PromptsSection prompts={[letter]} />);
    const details = await open("The cover letter");
    const box = within(details).getByRole("textbox", { name: "How to write it" });
    await userEvent.type(box, " More.");
    await userEvent.click(within(details).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(details).getByRole("button", { name: "Save" })).toBeEnabled());
    expect(box).toHaveValue("Three or four paragraphs, about 300 words. More.");
    expect(within(details).queryByText("Changed")).not.toBeInTheDocument();
  });
});
