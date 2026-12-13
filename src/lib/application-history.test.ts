import { describe, expect, it } from "vitest";

import { historyFeed, type MessageRow, type VersionRow } from "./application-history";

const at = (seconds: number) => new Date(Date.UTC(2026, 10, 16, 10, 0, seconds));
const version = (id: string, document: VersionRow["document"], cause: VersionRow["cause"], seconds: number, detail = ""): VersionRow => ({ id, document, cause, detail, createdAt: at(seconds) });
const message = (id: string, role: MessageRow["role"], text: string, seconds: number, extra: Partial<MessageRow> = {}): MessageRow => ({
  id,
  role,
  text,
  hasEdits: false,
  writtenWith: null,
  createdAt: at(seconds),
  ...extra,
});

describe("historyFeed (E30-11)", () => {
  it("lists changes across both documents, newest first, numbered in each and with the one before", () => {
    const feed = historyFeed({
      versions: [
        version("r1", "RESUME", "WRITTEN", 0),
        version("l1", "COVER_LETTER", "WRITTEN", 0),
        version("r2", "RESUME", "REGENERATED", 30, "Summary"),
        version("l2", "COVER_LETTER", "REGENERATED", 40, "the letter, in Dutch and a formal tone"),
      ],
      messages: [],
    });
    expect(feed.map((entry) => entry.kind === "change" && [entry.text, entry.why, entry.versions.map((v) => `${v.document} v${v.number} after ${v.previousId}`)])).toEqual([
      ["Rewrote the letter, in Dutch and a formal tone", "Regenerated", ["COVER_LETTER v2 after l1"]],
      ["Rewrote “Summary”", "Regenerated", ["RESUME v2 after r1"]],
      ["Wrote the resume and cover letter", "Tailoring", ["RESUME v1 after null", "COVER_LETTER v1 after null"]],
    ]);
  });

  it("says a change made by hand in the words it was saved with (E36-9)", () => {
    const feed = historyFeed({
      versions: [
        version("r1", "RESUME", "WRITTEN", 0),
        version("r2", "RESUME", "BY_HAND", 30, "Added the Design Guild role"),
        version("l1", "COVER_LETTER", "BY_HAND", 40, "Moved the opening paragraph"),
        version("r3", "RESUME", "BY_HAND", 50),
      ],
      messages: [],
    });
    expect(feed.map((entry) => entry.kind === "change" && [entry.text, entry.why, entry.versions.map((v) => v.previousId)])).toEqual([
      ["Changed by hand", "By hand", ["r2"]],
      ["Moved the opening paragraph", "By hand", [null]],
      ["Added the Design Guild role", "By hand", ["r1"]],
      ["Wrote the resume", "Tailoring", [null]],
    ]);
  });

  it("reads a change asked for in the chat as the AI's reply, one entry for both documents", () => {
    const feed = historyFeed({
      versions: [version("r1", "RESUME", "REFINED", 10, "Mention payments"), version("l1", "COVER_LETTER", "REFINED", 10, "Mention payments")],
      messages: [message("m1", "USER", "Mention payments", 5), message("m2", "AI", "Moved payments into the first sentence.\n\nAnything else?", 10, { hasEdits: true })],
    });
    expect(feed).toEqual([
      expect.objectContaining({
        kind: "change",
        text: "Moved payments into the first sentence.",
        why: "Asked",
        versions: [expect.objectContaining({ id: "r1" }), expect.objectContaining({ id: "l1" })],
        // Its own Undo, for documents without an earlier version.
        messageId: "m2",
      }),
    ]);
  });

  it("keeps the questions answered in Ask, which made no version", () => {
    const feed = historyFeed({
      versions: [version("r1", "RESUME", "WRITTEN", 0)],
      messages: [message("m1", "USER", "What matters most?", 20), message("m2", "AI", "Design systems.", 25, { writtenWith: "answer-question@1" })],
    });
    expect(feed[0]).toEqual({ kind: "answer", id: "m2", at: at(25).toISOString(), question: "What matters most?", text: "Design systems." });
    expect(feed).toHaveLength(2);
  });

  it("says which changes the AI wrote with the user's own guidance (E39-4)", () => {
    const feed = historyFeed({
      versions: [
        { ...version("r1", "RESUME", "WRITTEN", 0), writtenWith: "tailor-resume@11" },
        // Written together: the letter's prompt had the user's guidance, the resume's didn't.
        { ...version("l1", "COVER_LETTER", "WRITTEN", 1), writtenWith: "write-cover-letter@8+own" },
        { ...version("r2", "RESUME", "REGENERATED", 30, "Summary"), writtenWith: "regenerate-unit@7+own" },
        { ...version("r3", "RESUME", "REGENERATED", 60, "Skills"), writtenWith: "regenerate-unit@7" },
        // By hand, and one from before 1.16: no prompt wrote them.
        version("r4", "RESUME", "BY_HAND", 90, "Edited the summary"),
        { ...version("r5", "RESUME", "REFINED", 120, "Shorter"), writtenWith: null },
      ],
      messages: [],
    });
    expect(feed.map((entry) => [entry.id, entry.kind === "change" && entry.ownGuidance === true])).toEqual([
      ["r5", false],
      ["r4", false],
      ["r3", false],
      ["r2", true],
      ["r1", true],
    ]);
    expect(feed.find((entry) => entry.id === "r3")).not.toHaveProperty("ownGuidance");
  });

  it("keeps Ask's answers whatever the mark on what wrote them (E39-4)", () => {
    const feed = historyFeed({
      versions: [],
      messages: [message("m1", "USER", "What matters most?", 20), message("m2", "AI", "Design systems.", 25, { writtenWith: "answer-question@2+own" })],
    });
    expect(feed).toEqual([{ kind: "answer", id: "m2", at: at(25).toISOString(), question: "What matters most?", text: "Design systems." }]);
  });
});
