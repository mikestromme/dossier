import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json, stubFetch } from "@/lib/ai/test-http";
import { clearJobSearchCache } from "@/lib/job-search/cache";
import { EMPTY_QUERY, type FoundPosting } from "@/lib/job-search/search";
import { encryptSecret, JOB_SOURCE_KEY, TYPESAFE_KEY } from "@/lib/secrets";
import { saveSettings } from "@/lib/settings-data";
import { createTestClient, resetDatabase, TEST_PROFILE_ID } from "@/test/db";
import { jsearchV2LastPage } from "@/test/job-search-fixtures";

import {
  addPositionByHand,
  dismissFoundPosting,
  loadFullText,
  removeJobSearch,
  restorePosting,
  runJobSearch,
  savePostingForLater,
  showMorePostings,
  startApplicationFrom,
  startScoringPosting,
  unsavePosting,
} from "./actions";

// The actions run against the test database, signed in.
const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ persistent: false, issuedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }),
}));
vi.mock("@/lib/env", () => ({ env: { DOSSIER_SECRET: "a".repeat(32) } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const ai = vi.hoisted(() => ({ ready: true }));
vi.mock("@/lib/ai/config", () => ({ isAiConfigured: async () => ai.ready, isAiUsable: async () => ai.ready }));
vi.mock("@/lib/jobs/runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/jobs/runner")>()),
  startJob: vi.fn(async () => "score-job"),
}));
const prisma = () => db.client!;

const posting: FoundPosting = {
  source: "JSEARCH",
  externalId: "job-1",
  title: "UX Researcher",
  company: "Northwind Studio",
  place: "Berlin",
  remote: true,
  salary: "",
  postedAt: null,
  url: "https://jobs.example/1",
  via: "Indeed",
  description: "The whole posting.",
  complete: true,
};
const query = { ...EMPTY_QUERY, keywords: "researcher", country: "de" };

beforeEach(async () => {
  ai.ready = true;
  await resetDatabase(prisma());
  clearJobSearchCache();
  await saveSettings({ jobSource: "JSEARCH", jsearchKeyEnc: encryptSecret(JOB_SOURCE_KEY, "ak_test") });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => prisma().$disconnect());

describe("Find jobs actions", () => {
  it("runs a search and keeps it, adds its next page, and removes it (E14-10)", async () => {
    stubFetch(() => json({ ...jsearchV2LastPage, data: { ...jsearchV2LastPage.data, cursor: "MORE" } }));
    const run = await runJobSearch({ query });
    expect(run).toEqual({ ok: true, data: { ok: true, id: expect.any(String) } });
    const id = run.ok && run.data.ok ? run.data.id : "";

    stubFetch(() => json(jsearchV2LastPage));
    expect(await showMorePostings({ searchId: id })).toEqual({ ok: true, data: { ok: true, postings: [], next: null } });

    expect(await removeJobSearch({ id })).toEqual({ ok: true, data: null, toast: "Search removed. Saved postings from it stay in Saved." });
    expect(await prisma().postingSearch.count()).toBe(0);
  });

  it("says why a search didn't run", async () => {
    expect(await runJobSearch({ query: { ...query, country: "" } })).toMatchObject({ ok: true, data: { ok: false, problem: "no-country" } });
    expect(await runJobSearch({ query: { ...query, radiusKm: 33 as never } })).toMatchObject({ ok: false });
  });

  it("saves, dismisses and brings back a posting, with a toast where one helps", async () => {
    expect(await savePostingForLater({ posting })).toEqual({ ok: true, data: { postingId: expect.any(String) }, toast: "Saved for later." });
    expect(await dismissFoundPosting({ posting })).toEqual({ ok: true, data: { wasSaved: true } });
    expect(await restorePosting({ source: "JSEARCH", externalId: "job-1", saved: true })).toEqual({ ok: true, data: null });
    expect(await prisma().posting.findFirstOrThrow()).toMatchObject({ savedAt: expect.any(Date), dismissedAt: null });
    expect(await unsavePosting({ source: "JSEARCH", externalId: "job-1" })).toEqual({ ok: true, data: null, toast: "Removed from Saved." });
    // It stays in the library (E22-5), neither saved nor dismissed, and seen.
    expect(await prisma().posting.findFirstOrThrow()).toMatchObject({ savedAt: null, dismissedAt: null, seenAt: expect.any(Date) });
  });

  it("refuses postings with links that aren't web addresses", async () => {
    expect(await savePostingForLater({ posting: { ...posting, url: "javascript:alert(1)" } })).toMatchObject({ ok: false });
  });

  it("gives a complete posting's text back as it is", async () => {
    expect(await loadFullText({ posting })).toEqual({ ok: true, data: { text: "The whole posting." } });
  });

  it("keeps the posting when an application is started from it, with whatever text there is", async () => {
    const started = await startApplicationFrom({ posting });
    expect(started).toEqual({ ok: true, data: { postingId: expect.any(String) } });
    expect(await prisma().posting.findUniqueOrThrow({ where: { id: started.ok ? started.data.postingId : "" } })).toMatchObject({
      description: "The whole posting.",
      complete: true,
      savedAt: null,
      applicationId: null,
    });

    // Only the start, and no way to get the rest: kept as it is.
    const partial = { ...posting, externalId: "job-2", description: "The start…", complete: false };
    await saveSettings({ jsearchKeyEnc: null });
    const second = await startApplicationFrom({ posting: partial });
    expect(await prisma().posting.findUniqueOrThrow({ where: { id: second.ok ? second.data.postingId : "" } })).toMatchObject({
      description: "The start…",
      complete: false,
    });
  });
});

describe("Add a position (E40-2)", () => {
  const position = { title: "Service Designer", company: "Harbour Freight", url: "jobs.example/harbour/42", place: "Rotterdam", salary: "EUR 60,000 a year", description: "" };

  it("keeps it under Saved as added by you, with nothing sent to an AI model", async () => {
    ai.ready = false;
    const added = await addPositionByHand(position);
    if (!added.ok) throw new Error(added.error);
    expect(added).toMatchObject({ data: { again: false }, toast: "Added to Saved." });
    const row = await prisma().posting.findUniqueOrThrow({ where: { id: added.data.id } });
    expect(row).toMatchObject({
      source: "ADDED",
      title: "Service Designer",
      company: "Harbour Freight",
      place: "Rotterdam",
      url: "https://jobs.example/harbour/42",
      salary: "EUR 60,000 a year",
      salaryMin: 60000,
      description: "",
      complete: false,
      savedAt: expect.any(Date),
      matchCompany: expect.stringContaining("harbour"),
    });
    // Nothing started, so nothing went to a model: no job, and no score.
    expect(await prisma().job.count()).toBe(0);
    expect(await prisma().postingScore.count()).toBe(0);
  });

  it("keeps the same position once: by its link, or without one by its title, company and place", async () => {
    const first = await addPositionByHand(position);
    const again = await addPositionByHand({ ...position, title: "Service Designer (m/f/d)", url: "https://www.jobs.example/harbour/42?utm_source=x" });
    expect(again).toMatchObject({ data: { id: first.ok ? first.data.id : "", again: true }, toast: "That position is already in Saved." });
    const plain = { ...position, url: "" };
    const one = await addPositionByHand(plain);
    const two = await addPositionByHand({ ...plain, title: " service  designer ", company: "HARBOUR FREIGHT" });
    expect(two.ok && one.ok && two.data.id === one.data.id).toBe(true);
    expect(await prisma().posting.count({ where: { source: "ADDED" } })).toBe(2);
  });

  it("asks for a title or a company, and a link that's a web address", async () => {
    expect(await addPositionByHand({ ...position, title: " ", company: "" })).toMatchObject({ ok: false, error: "Give the title or the company." });
    expect(await addPositionByHand({ ...position, url: "javascript:alert(1)" })).toMatchObject({ ok: false, error: "That link isn't a web address." });
  });

  it("can become an application like any other posting, without asking a portal for its text", async () => {
    const added = await addPositionByHand(position);
    const row = await prisma().posting.findUniqueOrThrow({ where: { id: added.ok ? added.data.id : "" } });
    const requests = stubFetch(() => json({}));
    const started = await startApplicationFrom({ posting: { source: "ADDED", externalId: row.externalId, title: row.title, company: row.company, place: row.place, remote: null, salary: row.salary, postedAt: null, url: row.url, via: "", description: "", complete: false } });
    expect(started).toMatchObject({ ok: true, data: { postingId: row.id } });
    expect(requests).toHaveLength(0);
    // Still under Saved, as it was.
    expect((await prisma().posting.findUniqueOrThrow({ where: { id: row.id } })).savedAt).not.toBeNull();
  });
});

describe("Score (#208)", () => {
  it("scores a posting in the background, and follows a scoring already under way", async () => {
    const { startJob } = await import("@/lib/jobs/runner");
    expect(await startScoringPosting({ posting })).toEqual({ ok: true, data: { jobId: "score-job" } });
    expect(startJob).toHaveBeenLastCalledWith(expect.objectContaining({ type: "posting-score" }), { posting }, { key: "posting-score:JSEARCH:job-1" });
    const running = await prisma().job.create({ data: { type: "posting-score", key: "posting-score:JSEARCH:job-1", status: "RUNNING", input: { posting } } });
    expect(await startScoringPosting({ posting })).toEqual({ ok: true, data: { jobId: running.id } });
  });

  it("waits until the profile's levels are chosen, saying where to choose them (E24-3)", async () => {
    await prisma().profile.update({ where: { id: TEST_PROFILE_ID }, data: { levelFrom: null, levelTo: null } });
    expect(await startScoringPosting({ posting })).toEqual({
      ok: true,
      data: { setLevels: { profileId: TEST_PROFILE_ID, name: "My profile", message: "Set the levels for “My profile” first.", href: `/profile?section=target&profile=${TEST_PROFILE_ID}` } },
    });
  });

  it("says when there's no AI provider to score with", async () => {
    ai.ready = false;
    expect(await startScoringPosting({ posting })).toEqual({ ok: false, error: "Choose an AI provider in Settings → AI provider first." });
  });

  it("hands it to a Claude chat instead, with the connector on (#221)", async () => {
    ai.ready = false;
    await saveSettings({ connectorEnabledAt: "2026-10-23T09:00:00.000Z" });
    const result = await startScoringPosting({ posting });
    const stored = await prisma().posting.findFirstOrThrow({ where: { externalId: "job-1" } });
    expect(result).toMatchObject({ ok: true, data: { handoff: expect.stringMatching(/^https:\/\/claude\.ai\/new\?q=/) } });
    expect(decodeURIComponent((result as { data: { handoff: string } }).data.handoff)).toContain(`posting_id "${stored.id}"`);
  });

  it("scores with Jev once Settings → Scoring chose it, never handing off to Claude (#274)", async () => {
    const { startJob } = await import("@/lib/jobs/runner");
    ai.ready = false;
    await saveSettings({ scorer: "JEV", connectorEnabledAt: "2026-10-23T09:00:00.000Z" });
    expect(await startScoringPosting({ posting })).toEqual({ ok: false, error: "Enter your TypeSafe key in Settings → Scoring first." });

    await saveSettings({ typesafeKeyEnc: encryptSecret(TYPESAFE_KEY, "ts_secret") });
    expect(await startScoringPosting({ posting })).toEqual({ ok: true, data: { jobId: "score-job" } });
    expect(startJob).toHaveBeenLastCalledWith(expect.objectContaining({ type: "posting-score" }), { posting }, { key: "posting-score:JSEARCH:job-1" });
  });
});
