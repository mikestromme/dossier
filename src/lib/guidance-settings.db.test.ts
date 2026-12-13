import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestClient, resetDatabase } from "@/test/db";

const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});

const { GUIDANCE, GUIDANCE_MAX } = await import("@/lib/ai/guidance");
const { loadTaskOptions } = await import("@/lib/ai/task-options");
const { GuidanceTooLong, restoreGuidance, saveGuidance } = await import("./guidance-settings");
const { loadSettings } = await import("./settings-data");

const prisma = () => db.client!;
beforeEach(() => resetDatabase(prisma()));
afterAll(() => prisma().$disconnect());

describe("changed guidance (E39-2)", () => {
  it("is a setting, one set for the install, with the version of Dossier's own text it was made from", async () => {
    expect(await saveGuidance("write-cover-letter", "  Two short paragraphs, no more.  ")).toBe(true);
    expect(await saveGuidance("house-style", "British spelling.")).toBe(true);
    expect((await loadSettings()).guidance).toEqual({
      "write-cover-letter": { text: "Two short paragraphs, no more.", from: GUIDANCE["write-cover-letter"].version },
      "house-style": { text: "British spelling.", from: GUIDANCE["house-style"].version },
    });
    // One row in Settings, like any other.
    expect(await prisma().setting.count({ where: { key: "guidance" } })).toBe(1);
  });

  it("is what every writing task is run with, and nothing when nothing was changed", async () => {
    expect((await loadTaskOptions()).guidance).toEqual({});
    await saveGuidance("tailor-resume", "One bullet per role.");
    await saveGuidance("tone:WARM", "Like a note to a friend.");
    expect((await loadTaskOptions()).guidance).toEqual({ "tailor-resume": "One bullet per role.", "tone:WARM": "Like a note to a friend." });
  });

  it("refuses a text over the limit, with why, and keeps what was there", async () => {
    await saveGuidance("write-email", "One paragraph.");
    const long = "x".repeat(GUIDANCE_MAX + 1);
    await expect(saveGuidance("write-email", long)).rejects.toBeInstanceOf(GuidanceTooLong);
    await expect(saveGuidance("write-email", long)).rejects.toThrow("That's 4,001 characters. Keep it under 4,000");
    expect((await loadTaskOptions()).guidance).toEqual({ "write-email": "One paragraph." });
    // Right at the limit is fine.
    expect(await saveGuidance("write-email", "x".repeat(GUIDANCE_MAX))).toBe(true);
  });

  it("goes back to Dossier's own for a text that's empty or says the same, and with Restore default", async () => {
    await saveGuidance("daily-note", "Three words at most.");
    expect(await saveGuidance("daily-note", "   ")).toBe(false);
    expect((await loadSettings()).guidance).toEqual({});
    expect(await saveGuidance("daily-note", ` ${GUIDANCE["daily-note"].text} `)).toBe(false);
    expect((await loadSettings()).guidance).toEqual({});

    await saveGuidance("daily-note", "Three words at most.");
    await saveGuidance("answer-question", "One sentence.");
    await restoreGuidance("daily-note");
    expect((await loadTaskOptions()).guidance).toEqual({ "answer-question": "One sentence." });
    // Restoring what wasn't changed changes nothing.
    await restoreGuidance("daily-note");
    expect((await loadTaskOptions()).guidance).toEqual({ "answer-question": "One sentence." });
  });

  it("ignores a stored text for a prompt this version doesn't have, and one that doesn't read", async () => {
    await prisma().setting.create({ data: { key: "guidance", value: JSON.stringify({ "write-poem": { text: "Rhyme.", from: 1 }, "write-email": { text: "One paragraph.", from: 1 } }) } });
    expect((await loadTaskOptions()).guidance).toEqual({ "write-email": "One paragraph." });
    await prisma().setting.update({ where: { key: "guidance" }, data: { value: "not json" } });
    expect((await loadTaskOptions()).guidance).toEqual({});
  });
});
