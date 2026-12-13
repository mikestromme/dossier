import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentKind } from "@/generated/prisma/enums";
import { trimmedSchema, unitsSchema } from "@/lib/application-data";
import { GUIDANCE } from "@/lib/ai/guidance";
import { askSource } from "@/lib/job-search/find";
import type { FoundPosting } from "@/lib/job-search/search";
import { startJob } from "@/lib/jobs/runner";
import { keepFound } from "@/lib/library";
import { copyProfile } from "@/lib/profiles";
import { saveSettings } from "@/lib/settings-data";
import { createTestClient, resetDatabase, TEST_PROFILE_ID } from "@/test/db";

import { seedBuiltIns } from "../../../prisma/seed/built-ins";
import { seedDemo } from "../../../prisma/seed/demo";

import { handOffPastedPosting } from "./handoff";
import { createPersonalToken, revokePersonalToken, TOKEN_PREFIX } from "./personal-tokens";
import { challengeOf, exchangeCode, issueCode, registerClient } from "./oauth";

// The Claude connector's tools (#221), called as Claude calls them, through
// /api/mcp, against the test database with the demo data.

const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});
vi.mock("@/lib/env", () => ({ env: { DOSSIER_SECRET: "s".repeat(40), DOSSIER_PASSWORD: "argon2id:m=19456,t=2,p=1:c2FsdA:aGFzaA" } }));
const fake = vi.hoisted(() => ({ aiUsable: false, fetched: { ok: true, text: "Fetched posting text", url: "https://jobs.example/fetched" } as Record<string, unknown> }));
vi.mock("@/lib/ai/config", () => ({ isAiUsable: async () => fake.aiUsable }));
vi.mock("@/lib/posting-fetch", () => ({ fetchPosting: vi.fn(async () => fake.fetched) }));
vi.mock("@/lib/job-search/find", () => ({
  fullText: vi.fn(async () => "The whole posting from its source"),
  askSource: vi.fn(async () => ({ ok: true, source: "JSEARCH", postings: [found("p3", "Page two posting")], next: null })),
}));
vi.mock("@/lib/jobs/runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/jobs/runner")>()),
  startJob: vi.fn(async () => "draft-job"),
}));

import { POST } from "@/app/api/mcp/route";

const prisma = () => db.client!;
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

function found(id: string, title: string, complete = true) {
  return {
    source: "JSEARCH" as const,
    externalId: id,
    title,
    company: "Acme",
    place: "Berlin",
    remote: null,
    salary: "",
    postedAt: null,
    url: `https://jobs.example/${id}`,
    via: "",
    description: complete ? `${title}: Figma, design systems.` : "The start",
    complete,
  };
}

let token = "";
beforeEach(async () => {
  await resetDatabase(prisma());
  await seedBuiltIns(prisma());
  await seedDemo(prisma(), { now: new Date("2026-10-23T09:00:00Z") });
  await saveSettings({ connectorEnabledAt: "2026-10-23T09:00:00.000Z", strict: false });
  fake.aiUsable = false;
  fake.fetched = { ok: true, text: "Fetched posting text", url: "https://jobs.example/fetched" };
  const clientId = await registerClient({ name: "Claude", redirectUris: [CLAUDE] });
  const verifier = "v".repeat(50);
  const code = await issueCode({ clientId, redirectUri: CLAUDE, codeChallenge: challengeOf(verifier), resource: "" });
  token = (await exchangeCode({ code, clientId, redirectUri: CLAUDE, verifier })).access_token;
});
afterAll(() => prisma().$disconnect());

/** Calls a tool; its text answer, parsed when it's JSON, and whether it's an error. */
async function tool(name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string; json: Record<string, unknown> & unknown[] }> {
  const response = await POST(
    new Request("https://dossier.example/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const { result } = JSON.parse(body.trimStart().startsWith("{") ? body : body.split("\n").find((line) => line.startsWith("data: "))!.slice(6));
  const text = result.content[0].text as string;
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // A plain message.
  }
  return { isError: result.isError ?? false, text, json: json as Record<string, unknown> & unknown[] };
}

/** Everything the app is told about the tools: each one's description and what it takes, as one text. */
async function toolTexts(): Promise<string> {
  const response = await POST(
    new Request("https://dossier.example/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );
  const body = await response.text();
  const { result } = JSON.parse(body.trimStart().startsWith("{") ? body : body.split("\n").find((line) => line.startsWith("data: "))!.slice(6));
  return JSON.stringify(result.tools);
}

/** A kept search with what it found, in the library as a search keeps it (E22-5). */
const storeSearch = async (postings: unknown[]) => {
  const search = await prisma().postingSearch.create({
    data: {
      source: "JSEARCH",
      query: { keywords: "designer", place: "Berlin", country: "de", radiusKm: 25, remoteOnly: false, postedWithin: "any" },
      portals: [{ id: "JSEARCH", status: "done", found: postings.length, next: "page:2", message: null }],
      found: postings.length,
    },
  });
  await keepFound(search.id, "JSEARCH", postings as FoundPosting[]);
  return search;
};

/** save_job_scores' answers about one posting: one requirement, covered. */
const answers = {
  requirements: [{ text: "Go in production", must_have: true, covered: true, evidence: "Engineer at Northwind" }],
  work: { level: 3, reason: "" },
  extra: { level: 1, reason: "" },
  education: { level: 2, reason: "" },
  seniority: { fit: "fits", reason: "" },
  location: { fit: "fits", reason: "" },
};

describe("the Claude connector's tools (#221)", () => {
  it("lists the applications, newest first, by status, and reads one without notes, sender or signature", async () => {
    const all = await tool("list_applications");
    expect(all.json.length).toBeGreaterThan(3);
    expect(all.json[0]).toMatchObject({ status: expect.any(String), link: expect.stringMatching(/^https:\/\/dossier\.example\/applications\//) });
    const drafts = await tool("list_applications", { status: "DRAFT", limit: 2 });
    expect(drafts.json.every((row) => (row as { status: string }).status === "Draft")).toBe(true);

    const ledgerly = await prisma().application.findFirstOrThrow({ where: { company: "Ledgerly" }, include: { documents: true } });
    await prisma().note.create({ data: { applicationId: ledgerly.id, body: "Private: salary floor 80k" } });
    const one = await tool("get_application", { id: ledgerly.id });
    expect(one.json).toMatchObject({ id: ledgerly.id, company: "Ledgerly", link: `https://dossier.example/applications/${ledgerly.id}` });
    expect(one.json.resume).toContain("## Summary");
    expect(one.text).not.toContain("Private: salary floor");
    expect(one.json.cover_letter).not.toContain("## Sender");
    expect(one.json.cover_letter).not.toContain("## Signature");
    expect(await tool("get_application", { id: "gone" })).toMatchObject({ isError: true, text: "That application no longer exists." });
  });

  it("moves an application along, approving a job agent draft first", async () => {
    const ledgerly = await prisma().application.findFirstOrThrow({ where: { company: "Ledgerly" } });
    await prisma().application.update({ where: { id: ledgerly.id }, data: { status: "DRAFT", awaitingReview: true } });
    await prisma().agentCandidate.create({ data: { source: "JSEARCH", externalId: "agent-1", dedupeKey: "agent-1", status: "DRAFTED", applicationId: ledgerly.id } });
    expect((await tool("set_application_status", { id: ledgerly.id, status: "SENT" })).json).toEqual({ id: ledgerly.id, status: "Sent", changed: true });
    expect(await prisma().application.findUniqueOrThrow({ where: { id: ledgerly.id } })).toMatchObject({ status: "SENT", awaitingReview: false });
    expect((await tool("set_application_status", { id: ledgerly.id, status: "SENT" })).json).toMatchObject({ changed: false });
    expect(await tool("set_application_status", { id: "gone", status: "SENT" })).toMatchObject({ isError: true });
  });

  it("reads a posting from wherever Claude got it", async () => {
    const search = await storeSearch([found("p1", "Product Designer"), found("p2", "Brand Designer", false)]);
    expect((await tool("get_posting", { search_id: search.id, number: 1 })).json).toMatchObject({ title: "Product Designer", url: "https://jobs.example/p1" });
    expect((await tool("get_posting", { search_id: search.id, number: 2 })).json.text).toContain("The whole posting from its source");
    expect(await tool("get_posting", { search_id: search.id, number: 9 })).toMatchObject({ isError: true });

    const row = await prisma().posting.create({ data: { source: "JSEARCH", externalId: "p9", title: "UX Writer", company: "Acme", description: "The start", complete: false } });
    expect((await tool("get_posting", { posting_id: row.id })).json).toMatchObject({ title: "UX Writer", text: expect.stringContaining("The whole posting from its source") });
    expect(await tool("get_posting", { posting_id: "gone" })).toMatchObject({ isError: true, text: "That posting is no longer in Dossier. Open it again from Positions." });

    const chat = await handOffPastedPosting({ text: "Pasted: Senior Designer at Acme", url: "https://jobs.example/pasted" });
    const pasteId = /paste_id "([^"]+)"/.exec(new URL(chat).searchParams.get("q")!)![1];
    expect((await tool("get_posting", { paste_id: pasteId })).json).toMatchObject({ text: "Pasted: Senior Designer at Acme", url: "https://jobs.example/pasted" });
    expect(await tool("get_posting", { paste_id: "00000000-0000-0000-0000-000000000000" })).toMatchObject({ isError: true });

    expect((await tool("get_posting", { posting_url: "https://jobs.example/fetched" })).json).toMatchObject({ text: "Fetched posting text" });
    fake.fetched = { ok: false, error: "That page couldn't be reached." };
    expect((await tool("get_posting", { posting_url: "https://jobs.example/broken" })).text).toBe("That page couldn't be reached. Paste the posting's text as posting_text instead.");
    expect(await tool("get_posting")).toMatchObject({ isError: true, text: "Give posting_id, paste_id, search_id and number, posting_url, or posting_text." });
  });

  it("saves an application Claude wrote, linked to the posting it came from", async () => {
    const search = await storeSearch([found("p1", "Product Designer")]);
    const profile = await prisma().experience.findFirstOrThrow({ orderBy: { sort: "asc" } });
    const saved = await tool("save_application", {
      search_id: search.id,
      number: 1,
      details: { company: "Acme", role: "Product Designer", location: "Berlin" },
      resume: { summary: "Designer who ships calm products.", roles: [{ id: profile.id, bullets: ["Led the payments redesign"] }], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
      match: [{ requirement: "Figma", result: "covered" }],
    });
    expect(saved.json).toMatchObject({ status: "Draft", application_id: expect.any(String) });
    const id = saved.json.application_id as string;
    expect(await prisma().application.findUniqueOrThrow({ where: { id } })).toMatchObject({ company: "Acme", status: "DRAFT", postingUrl: "https://jobs.example/p1" });
    expect((await prisma().posting.findFirstOrThrow({ where: { externalId: "p1" } })).applicationId).toBe(id);

    // A link Dossier can't read doesn't stop pasted text, and the link is kept.
    fake.fetched = { ok: false, error: "That page couldn't be reached." };
    const pasted = await tool("save_application", {
      posting_url: "https://jobs.example/sign-in-only",
      posting_text: "Product Designer at Acme",
      details: { company: "Acme", role: "Product Designer" },
      resume: { summary: "Designer who ships calm products.", roles: [], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
    });
    expect(pasted.json).toMatchObject({ status: "Draft" });
    expect(await prisma().application.findUniqueOrThrow({ where: { id: pasted.json.application_id as string } })).toMatchObject({
      postingUrl: "https://jobs.example/sign-in-only",
    });

    expect(await tool("save_application", { details: { company: "Acme", role: "Designer" }, resume: { summary: "", roles: [], skills: [] }, cover_letter: { paragraphs: [{ text: "Hi" }] } })).toMatchObject({
      isError: true,
    });
  });

  it("changes a saved Draft in place, and refuses one that was sent", async () => {
    const saved = await tool("save_application", {
      posting_text: "Product Designer at Acme",
      details: { company: "Acme", role: "Product Designer" },
      resume: { summary: "Designer who ships calm products.", roles: [], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
      match: [{ requirement: "Figma", result: "covered" }],
    });
    const id = saved.json.application_id as string;

    const updated = await tool("update_application", { application_id: id, change: "Warmer summary", resume: { summary: "Designer who ships warm products.", roles: [], skills: ["Figma"] } });
    expect(updated.json).toMatchObject({ application_id: id, status: "Draft" });
    expect((await tool("get_application", { id })).json.resume).toContain("Designer who ships warm products.");
    expect(await prisma().application.count({ where: { company: "Acme" } })).toBe(1);
    // A part left out stays as it was.
    expect((await prisma().application.findUniqueOrThrow({ where: { id } })).match).toMatchObject({ items: [{ requirement: "Figma" }] });

    expect(await tool("update_application", { application_id: id, change: "Nothing" })).toMatchObject({ isError: true });
    await tool("set_application_status", { id, status: "SENT" });
    expect((await tool("update_application", { application_id: id, change: "Too late", match: [] })).text).toContain("Only a Draft");
  });

  it("keeps a project it doesn't list off the resume, under Left out, and every role on it (E36-14)", async () => {
    const [tokens] = await prisma().project.findMany({ where: { profileId: TEST_PROFILE_ID }, orderBy: { sort: "asc" } });
    await prisma().project.create({ data: { profileId: TEST_PROFILE_ID, id: "zine", name: "Photo zine", bullets: "Printed a zine of film photographs", sort: 9 } });
    const roles = await prisma().experience.count({ where: { profileId: TEST_PROFILE_ID } });
    const saved = await tool("save_application", {
      posting_text: "Product Designer at Acme, for its design system",
      details: { company: "Acme", role: "Product Designer" },
      // One of two projects, and none of the roles.
      resume: { summary: "Designer who ships calm products.", roles: [], projects: [{ id: tokens.id, bullets: ["Built a token pipeline for Acme-sized design systems"] }], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
    });
    const id = saved.json.application_id as string;
    const resume = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: id, kind: DocumentKind.RESUME } }, include: { versions: true } });
    const units = unitsSchema.parse(resume.units);
    expect(units.filter((unit) => unit.id.startsWith("project:")).map((unit) => [unit.id, unit.text])).toEqual([[`project:${tokens.id}`, "Built a token pipeline for Acme-sized design systems"]]);
    // Roles are never left off: unlisted, each stays with its own bullets.
    expect(units.filter((unit) => unit.id.startsWith("experience:"))).toHaveLength(roles);
    // The other project waits under Left out, in the profile's words, and the first version knows.
    expect(trimmedSchema.parse(resume.trimmed)).toEqual([{ kind: "unit", lessRelevant: true, index: expect.any(Number), unit: { id: "project:zine", label: "Photo zine project", text: "Printed a zine of film photographs" } }]);
    expect(resume.versions[0].state).toMatchObject({ trimmed: [{ unit: { id: "project:zine" } }] });
    // Claude reads the resume without it, and the opening message says so.
    expect((await tool("get_application", { id })).json.resume).not.toContain("Photo zine");
    const [message] = await prisma().chatMessage.findMany({ where: { applicationId: id } });
    expect(message.text).toContain("Left out one project that fits this job less.");

    // With no project listed, none is on the resume.
    const none = await tool("save_application", {
      posting_text: "Researcher at Northwind",
      details: { company: "Northwind", role: "Researcher" },
      resume: { summary: "Researcher.", roles: [], skills: [] },
      cover_letter: { paragraphs: [{ text: "Hello Northwind." }] },
    });
    const bare = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: none.json.application_id as string, kind: DocumentKind.RESUME } } });
    expect(unitsSchema.parse(bare.units).some((unit) => unit.id.startsWith("project:"))).toBe(false);
    expect(trimmedSchema.parse(bare.trimmed).map((cut) => (cut.kind === "unit" ? cut.unit.id : ""))).toEqual([`project:${tokens.id}`, "project:zine"]);
  });

  it("takes the items of the user's own sections that belong on the resume, and leaves the others out (E36-14)", async () => {
    await prisma().customSection.create({
      data: {
        profileId: TEST_PROFILE_ID,
        id: "awards",
        title: "Awards",
        format: "LINES",
        countsAs: "EXTRA_ACTIVITIES",
        items: { create: [{ id: "a1", title: "Best payments product", sort: 0 }, { id: "a2", title: "Chess club champion", sort: 1 }, { id: "a3", title: "Photo of the year", sort: 2 }] },
      },
    });
    await prisma().customSection.create({
      data: { profileId: TEST_PROFILE_ID, id: "interests", title: "Interests", format: "INLINE", countsAs: "EXTRA_ACTIVITIES", items: { create: [{ id: "i1", title: "Climbing", sort: 0 }, { id: "i2", title: "Chess", sort: 1 }] } },
    });
    // get_profile gives each item its id; an inline section's items are one line, so they have none.
    expect((await tool("get_profile")).json.otherSections).toEqual([
      { title: "Awards", items: [{ id: "a1", text: "Best payments product" }, { id: "a2", text: "Chess club champion" }, { id: "a3", text: "Photo of the year" }] },
      { title: "Interests", items: ["Climbing", "Chess"] },
    ]);

    const application = { posting_text: "Product Designer at Acme", details: { company: "Acme", role: "Product Designer" }, cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] } };
    const customIds = async (saved: { json: Record<string, unknown> }) => {
      const resume = await prisma().document.findUniqueOrThrow({ where: { applicationId_kind: { applicationId: saved.json.application_id as string, kind: DocumentKind.RESUME } } });
      return {
        on: unitsSchema.parse(resume.units).map((unit) => unit.id).filter((unitId) => unitId.startsWith("custom-")),
        out: trimmedSchema.parse(resume.trimmed ?? []).flatMap((cut) => (cut.kind === "unit" && cut.unit.id.startsWith("custom-") ? [[cut.unit.id, cut.lessRelevant]] : [])),
      };
    };
    // Without section_items, every item stays, as before.
    expect(await customIds(await tool("save_application", { ...application, resume: { summary: "Designer.", roles: [], skills: [] } }))).toEqual({
      on: ["custom-line:a1", "custom-line:a2", "custom-line:a3", "custom-inline:interests"],
      out: [],
    });
    // With it, the ones it doesn't list wait under Left out; the inline section stays whole.
    expect(await customIds(await tool("save_application", { ...application, resume: { summary: "Designer.", roles: [], skills: [], section_items: ["a1", "nope"] } }))).toEqual({
      on: ["custom-line:a1", "custom-inline:interests"],
      out: [["custom-line:a2", true], ["custom-line:a3", true]],
    });
  });

  it("saves and dismisses postings as Positions does, by number or posting_id, and a dismissal can be undone (E38-3)", async () => {
    const search = await storeSearch([found("s1", "Product Designer"), found("s2", "Brand Designer"), found("s3", "Motion Designer")]);
    const third = await prisma().posting.findFirstOrThrow({ where: { externalId: "s3" } });
    const saved = await tool("mark_postings", { action: "save", postings: [{ search_id: search.id, number: 1 }, { posting_id: third.id }] });
    expect(saved.json).toMatchObject({ saved: [{ title: "Product Designer" }, { posting_id: third.id, title: "Motion Designer" }], link: "https://dossier.example/jobs?show=saved" });
    expect((await prisma().posting.findMany({ where: { savedAt: { not: null } }, select: { externalId: true }, orderBy: { externalId: "asc" } })).map((row) => row.externalId)).toEqual(["s1", "s3"]);

    const dismissed = await tool("mark_postings", { action: "dismiss", postings: [{ search_id: search.id, number: 2 }, { posting_id: "gone" }], reason: "agency role" });
    expect(dismissed.json).toMatchObject({
      dismissed: [{ title: "Brand Designer", reason: "agency role" }],
      problems: ["Posting 2: That posting is no longer in Dossier."],
      undo: "Each can be brought back from the Dismissed tab in Positions.",
      link: "https://dossier.example/jobs?show=dismissed",
    });
    // As Positions dismisses: kept, out of searches, its text cleared. Nothing was deleted.
    expect(await prisma().posting.findFirstOrThrow({ where: { externalId: "s2" } })).toMatchObject({ dismissedAt: expect.any(Date), dismissReason: "agency role", description: "", savedAt: null });
    expect(await prisma().posting.count()).toBeGreaterThanOrEqual(3);
    // Another search that turns it up again says so.
    const another = await storeSearch([found("s1", "Product Designer")]);
    vi.mocked(askSource).mockResolvedValueOnce({ ok: true, source: "JSEARCH", postings: [found("s2", "Brand Designer")], next: null });
    expect((await tool("more_jobs", { search_id: another.id })).json.postings).toMatchObject([{ title: "Brand Designer", dismissed: true }]);
    const { unmarkPosting } = await import("@/lib/postings");
    await unmarkPosting({ source: "JSEARCH", externalId: "s2" }, "dismissed", { saved: false });
    expect(await prisma().posting.findFirstOrThrow({ where: { externalId: "s2" } })).toMatchObject({ dismissedAt: null, dismissReason: "" });

    // A reason of each one's own goes before the one for all (E38-4).
    const each = await tool("mark_postings", { action: "dismiss", postings: [{ search_id: search.id, number: 1, reason: "too junior" }, { posting_id: third.id }], reason: "not for me" });
    expect(each.json).toMatchObject({ dismissed: [{ title: "Product Designer", reason: "too junior" }, { title: "Motion Designer", reason: "not for me" }] });
    expect(await tool("mark_postings", { action: "dismiss", postings: [{ posting_id: third.id }], reason: "x".repeat(201) })).toMatchObject({ isError: true });

    expect(await tool("mark_postings", { action: "dismiss", postings: [{ posting_id: "gone" }] })).toMatchObject({ isError: true, text: "Posting 1: That posting is no longer in Dossier." });
    expect(await tool("mark_postings", { action: "save", postings: [{ search_id: search.id }] })).toMatchObject({ isError: true });
    expect(await tool("mark_postings", { action: "delete", postings: [{ posting_id: third.id }] })).toMatchObject({ isError: true });
  });

  it("adds an application to keep track of, not sent yet, without documents or the AI (E38-2)", async () => {
    fake.aiUsable = false;
    const added = await tool("track_application", { company: "Harbour Freight", role: "Service Designer", stands: "not_sent", apply_by: "2027-01-15", note: "Ask about research.", posting_url: "https://jobs.example/harbour" });
    expect(added.isError).toBe(false);
    expect(added.json).toMatchObject({ status: "Draft", documents: "none", link: expect.stringMatching(/^https:\/\/dossier\.example\/applications\//) });
    const application = await prisma().application.findUniqueOrThrow({ where: { id: added.json.application_id as string }, include: { documents: true, notes: true } });
    expect(application).toMatchObject({ status: "DRAFT", company: "Harbour Freight", role: "Service Designer", postingUrl: "https://jobs.example/harbour", deadline: new Date("2027-01-15T00:00:00Z"), extractedWith: null, sentAt: null });
    expect(application.documents).toEqual([]);
    expect(application.notes.map((note) => note.body)).toEqual(["Ask about research."]);
  });

  it("adds one already sent, counted from the day it was, from a search's posting, which shows as applied for (E38-2)", async () => {
    const search = await storeSearch([found("t1", "Product Designer")]);
    const added = await tool("track_application", { stands: "interview", sent_on: "2026-10-01", search_id: search.id, number: 1 });
    expect(added.json).toMatchObject({ status: "Interview" });
    const application = await prisma().application.findUniqueOrThrow({ where: { id: added.json.application_id as string }, include: { events: { orderBy: { at: "asc" } } } });
    // The posting's title and company, when not given.
    expect(application).toMatchObject({ company: "Acme", role: "Product Designer", status: "INTERVIEW", sentAt: new Date("2026-10-01T12:00:00Z") });
    expect(application.events.map((event) => event.to)).toEqual(["SENT", "INTERVIEW"]);
    expect((await prisma().posting.findFirstOrThrow({ where: { externalId: "t1" } })).applicationId).toBe(application.id);
  });

  it("has the checks Just track it has (E38-2)", async () => {
    expect(await tool("track_application", { stands: "sent", sent_on: "2026-10-01" })).toMatchObject({ isError: true, text: "Give the company or the role." });
    expect(await tool("track_application", { company: "Acme", stands: "sent" })).toMatchObject({ isError: true, text: "Give the day it was sent as sent_on, or stands: not_sent." });
    expect(await tool("track_application", { company: "Acme", stands: "sent", sent_on: "2999-01-01" })).toMatchObject({ isError: true, text: "The day it was sent can't be in the future." });
    expect(await tool("track_application", { company: "Acme", stands: "not_sent", posting_url: "javascript:alert(1)" })).toMatchObject({ isError: true });
    expect(await tool("track_application", { company: "Acme", stands: "maybe" })).toMatchObject({ isError: true });
    expect(await tool("track_application", { company: "Acme", stands: "not_sent", posting_id: "gone" })).toMatchObject({ isError: true });
    expect(await prisma().application.count({ where: { company: "Acme" } })).toBe(0);
  });

  it("says in save_application what happens to what it doesn't list (E36-14)", async () => {
    const texts = await toolTexts();
    expect(texts).toContain("A project you don't list, and an item you don't list once you give section_items, isn't on the resume");
    expect(texts).toContain("Every role stays, with its own bullets when you don't list it");
    expect(texts).toContain("section_items");
  });

  it("keeps what was left out of the resume out when it changes a Draft", async () => {
    const seeded = await prisma().project.findFirstOrThrow({ where: { profileId: TEST_PROFILE_ID } });
    const saved = await tool("save_application", {
      posting_text: "Product Designer at Acme",
      details: { company: "Acme", role: "Product Designer" },
      resume: { summary: "Designer who ships calm products.", roles: [], projects: [{ id: seeded.id, bullets: ["Built the tokens."] }], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
    });
    const id = saved.json.application_id as string;
    const where = { applicationId_kind: { applicationId: id, kind: DocumentKind.RESUME } };
    // "Leave out" on a project, as the application page does it.
    const units = unitsSchema.parse((await prisma().document.findUniqueOrThrow({ where })).units);
    const index = units.findIndex((unit) => unit.id.startsWith("project:"));
    expect(index).toBeGreaterThanOrEqual(0);
    const [project] = units.splice(index, 1);
    await prisma().document.update({ where, data: { units, trimmed: [{ kind: "unit", unit: project, index, byHand: true }] } });

    const projectId = project.id.slice("project:".length);
    await tool("update_application", {
      application_id: id,
      change: "Warmer summary",
      resume: { summary: "Designer who ships warm products.", roles: [], projects: [{ id: projectId, bullets: ["Rewrote the checkout."] }], skills: ["Figma"] },
    });

    const after = await prisma().document.findUniqueOrThrow({ where });
    expect(unitsSchema.parse(after.units).map((unit) => unit.id)).not.toContain(project.id);
    // Listed once, and Put back brings the revised part.
    expect(trimmedSchema.parse(after.trimmed)).toEqual([{ kind: "unit", unit: expect.objectContaining({ id: project.id, text: expect.stringContaining("Rewrote the checkout.") }), index, byHand: true }]);
  });

  it("reads a resume as it was edited, and keeps its own parts, their text and their order when it changes one (E36-12)", async () => {
    const saved = await tool("save_application", {
      posting_text: "Product Designer at Acme",
      details: { company: "Acme", role: "Product Designer" },
      resume: { summary: "Designer who ships calm products.", roles: [], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
    });
    const id = saved.json.application_id as string;
    const where = { applicationId_kind: { applicationId: id, kind: DocumentKind.RESUME } };
    const { changeOwnCopy } = await import("@/lib/frozen-copy");
    const before = unitsSchema.parse((await prisma().document.findUniqueOrThrow({ where })).units);
    const [first, second] = before.filter((unit) => unit.id.startsWith("experience:"));
    const firstId = first.id.slice("experience:".length);

    // By hand, in Dossier: a title line, a role of the resume's own, its place above the others, and a certification's text.
    await changeOwnCopy(
      id,
      (profile) => ({
        ...profile,
        experience: [...profile.experience.map((role) => (role.id === firstId ? { ...role, role: "Principal Designer" } : role)), { ...profile.experience[0], id: "own-1", role: "Mentor", company: "Design Guild", descriptor: "", bullets: "Mentored four designers", skillIds: [] }],
      }),
      { edited: [first.id], added: ["experience:own-1"] },
    );
    const own = { id: "experience:own-1", label: "Design Guild role", text: "Mentored four designers" };
    const edited = before.map((unit) => (unit.id.startsWith("certification:") ? { ...unit, text: "Accessibility Specialist (edited here)" } : unit));
    const at = edited.findIndex((unit) => unit.id === first.id);
    await prisma().document.update({ where, data: { units: [...edited.slice(0, at), own, ...edited.slice(at)] } });

    const read = (await tool("get_application", { id })).json.resume as string;
    // Each part with its id; the title line as this resume has it; the part only it has, said so.
    expect(read).toContain(`## ${first.label} [${first.id}]\nPrincipal Designer, `);
    expect(read).toContain("## Design Guild role [experience:own-1] (added on this resume: the profile doesn't have it)\nMentor, Design Guild");
    expect(read).toContain("Mentored four designers");
    expect(read).not.toMatch(/@example\.com|\+31/);

    // A change to the added role and the summary: everything else is as it was, where it was.
    const resume = { summary: "Designer and mentor who ships calm products.", roles: [{ id: "own-1", bullets: ["Mentored four designers through their first year"] }], skills: ["Figma"] };
    expect((await tool("update_application", { application_id: id, change: "More on the mentoring", resume })).json).toMatchObject({ status: "Draft" });
    const after = unitsSchema.parse((await prisma().document.findUniqueOrThrow({ where })).units);
    expect(after.map((unit) => unit.id)).toEqual([...edited.slice(0, at), own, ...edited.slice(at)].map((unit) => unit.id));
    expect(after.find((unit) => unit.id === "experience:own-1")?.text).toBe("Mentored four designers through their first year");
    expect(after.find((unit) => unit.id === second.id)?.text).toBe(second.text);
    expect(after.find((unit) => unit.id.startsWith("certification:"))?.text).toBe("Accessibility Specialist (edited here)");
    expect(after.find((unit) => unit.id === "summary")?.text).toBe("Designer and mentor who ships calm products.");
    // Its own copy of the profile still has the title line and the role.
    const copy = (await prisma().application.findUniqueOrThrow({ where: { id } })).frozen as { added: string[]; profile: { experience: { id: string; role: string }[] } };
    expect(copy.added).toEqual(["experience:own-1"]);
    expect(copy.profile.experience.find((role) => role.id === firstId)?.role).toBe("Principal Designer");
  });

  it("no longer lists bullets taken off to fit the page once the changed resume has them again", async () => {
    const saved = await tool("save_application", {
      posting_text: "Product Designer at Acme",
      details: { company: "Acme", role: "Product Designer" },
      resume: { summary: "Designer who ships calm products.", roles: [], skills: ["Figma"] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
    });
    const id = saved.json.application_id as string;
    const where = { applicationId_kind: { applicationId: id, kind: DocumentKind.RESUME } };
    // Fit to one page took a role's last line off, and a line no role has any more.
    const units = unitsSchema.parse((await prisma().document.findUniqueOrThrow({ where })).units);
    const role = units.find((unit) => unit.id.startsWith("experience:") && unit.text.includes("\n"))!;
    const last = role.text.split("\n").at(-1)!;
    role.text = role.text.split("\n").slice(0, -1).join("\n");
    const gone = { kind: "bullets" as const, unitId: role.id, label: role.label, lines: ["A line from an older profile."] };
    await prisma().document.update({ where, data: { units, trimmed: [{ kind: "bullets", unitId: role.id, label: role.label, lines: [last] }, gone] } });

    // A change that doesn't name the role leaves it as it is (E36-12): the line stays off, and stays listed.
    const resume = { summary: "Designer who ships warm products.", roles: [], skills: ["Figma"] };
    await tool("update_application", { application_id: id, change: "Warmer summary", resume });
    const kept = await prisma().document.findUniqueOrThrow({ where });
    expect(unitsSchema.parse(kept.units).find((unit) => unit.id === role.id)?.text).toBe(role.text);
    expect(trimmedSchema.parse(kept.trimmed)).toHaveLength(2);

    // One that writes the role with the line has it on the resume again: Put back would add it twice.
    const withRole = { ...resume, roles: [{ id: role.id.slice("experience:".length), bullets: [...role.text.split("\n"), last] }] };
    await tool("update_application", { application_id: id, change: "The role in full", resume: withRole });
    const after = await prisma().document.findUniqueOrThrow({ where });
    expect(unitsSchema.parse(after.units).find((unit) => unit.id === role.id)?.text).toContain(last);
    expect(trimmedSchema.parse(after.trimmed)).toEqual([gone]);

    await prisma().document.update({ where, data: { trimmed: [{ kind: "bullets", unitId: role.id, label: role.label, lines: [last] }] } });
    await tool("update_application", { application_id: id, change: "Warmer still", resume });
    expect((await prisma().document.findUniqueOrThrow({ where })).trimmed).toBeNull();
  });

  it("has Dossier's own model draft one only when there is one, and says how it's coming along", async () => {
    expect((await tool("draft_application", { posting_text: "Designer at Acme" })).text).toContain("save_application");
    fake.aiUsable = true;
    expect((await tool("draft_application", { posting_text: "Designer at Acme", note: "Stress Figma" })).json).toMatchObject({ draft_id: "draft-job", status: "started" });
    expect(await tool("draft_application", {})).toMatchObject({ isError: true });

    expect(await tool("check_draft", { draft_id: "nope" })).toMatchObject({ isError: true, text: "There's no such draft." });
    const job = await prisma().job.create({ data: { type: "connector-draft", status: "RUNNING", step: "Writing the cover letter", input: {} } });
    expect((await tool("check_draft", { draft_id: job.id })).json).toMatchObject({ status: "working", step: "Writing the cover letter" });
    await prisma().job.update({ where: { id: job.id }, data: { status: "FAILED", error: "The model didn't answer." } });
    expect(await tool("check_draft", { draft_id: job.id })).toMatchObject({ isError: true, text: "The model didn't answer." });
    const ledgerly = await prisma().application.findFirstOrThrow({ where: { company: "Ledgerly" } });
    await prisma().job.update({ where: { id: job.id }, data: { status: "DONE", error: null, result: { applicationId: ledgerly.id } } });
    expect((await tool("check_draft", { draft_id: job.id })).json).toMatchObject({ status: "done", application_id: ledgerly.id });
  });

  it("hands over how the user wants the resume and the letter written, with the profile (E39-5)", async () => {
    // Dossier's own guidance while nothing is changed, in the tone a saved letter gets.
    const own = (await tool("get_profile")).json.howToWrite as Record<string, string>;
    expect(own).toEqual({
      about: expect.stringContaining("How the user wants their resume and cover letter written."),
      resume: GUIDANCE["tailor-resume"].text,
      coverLetter: GUIDANCE["write-cover-letter"].text,
      whatACoverLetterIsFor: GUIDANCE["letter-approach"].text,
      tone: `Warm. ${GUIDANCE["tone:WARM"].text}`,
      style: GUIDANCE["house-style"].text,
    });
    expect(own.about).toContain("the rule to use only facts from the profile");

    // The user's own, where they changed it, and the tone they chose.
    await saveSettings({
      defaultTone: "FORMAL",
      guidance: {
        "write-cover-letter": { text: "Two short paragraphs, under 120 words.", from: 1 },
        "tone:FORMAL": { text: "Plain and respectful.", from: 1 },
        "house-style": { text: "British spelling.", from: 1 },
        // Another prompt's guidance isn't Claude's to have.
        "write-email": { text: "Three lines.", from: 1 },
      },
    });
    const changed = (await tool("get_profile")).json.howToWrite as Record<string, string>;
    expect(changed).toMatchObject({
      resume: GUIDANCE["tailor-resume"].text,
      coverLetter: "Two short paragraphs, under 120 words.",
      whatACoverLetterIsFor: GUIDANCE["letter-approach"].text,
      tone: "Formal. Plain and respectful.",
      style: "British spelling.",
    });
    expect(JSON.stringify(changed)).not.toContain("Three lines.");
  });

  it("says in the tools where the lengths come from, and none of its own (E39-5)", async () => {
    const texts = await toolTexts();
    for (const length of ["3–4 paragraphs", "200–300 words", "2–5", "2–3 sentences"]) expect(texts).not.toContain(length);
    expect(texts).toContain("howToWrite.resume");
    expect(texts).toContain("howToWrite.coverLetter");
    expect(texts).toContain("howToWrite is how the user wants a resume and a cover letter written");
  });

  it("reads and writes from the profile asked for by name, or the first (E24-6)", async () => {
    const backend = await copyProfile(TEST_PROFILE_ID, "Backend");
    const first = await prisma().profile.findUniqueOrThrow({ where: { id: TEST_PROFILE_ID } });
    await prisma().profile.update({ where: { id: backend }, data: { headline: "Backend engineer" } });

    expect((await tool("get_profile")).json).toMatchObject({
      profile: first.name,
      profiles: [first.name, "Backend"],
      // What save_job_scores judges seniority and location against.
      jobsItsFor: "Senior to Lead or director",
      whereItWantsToWork: { waysOfWorking: ["On-site", "Hybrid", "Remote"] },
      link: `https://dossier.example/profile?profile=${TEST_PROFILE_ID}`,
    });
    expect((await tool("get_profile", { profile: "backend" })).json).toMatchObject({ profile: "Backend", headline: "Backend engineer", link: `https://dossier.example/profile?profile=${backend}` });
    expect((await tool("get_profile", { profile: backend })).json).toMatchObject({ profile: "Backend" });
    expect(await tool("get_profile", { profile: "Frontend" })).toMatchObject({ isError: true, text: `There's no profile called "Frontend". The profiles are: "${first.name}", "Backend".` });

    const role = await prisma().experience.findFirstOrThrow({ where: { profileId: backend }, orderBy: { sort: "asc" } });
    const saved = await tool("save_application", {
      posting_text: "Backend Engineer at Acme",
      details: { company: "Acme", role: "Backend Engineer" },
      resume: { summary: "Engineer who ships calm systems.", roles: [{ id: role.id, bullets: ["Ran the payments platform"] }], skills: [] },
      cover_letter: { paragraphs: [{ text: "I'd like to help Acme." }] },
      profile: "Backend",
    });
    expect(await prisma().application.findUniqueOrThrow({ where: { id: saved.json.application_id as string } })).toMatchObject({ profileId: backend });
    expect(await tool("save_application", { posting_text: "x", details: { company: "A", role: "B" }, resume: { summary: "", roles: [], skills: [] }, cover_letter: { paragraphs: [{ text: "Hi" }] }, profile: "Frontend" })).toMatchObject({
      isError: true,
    });

    // Scores are kept per profile (E25-5).
    const search = await storeSearch([found("p1", "Backend Engineer")]);
    expect((await tool("save_job_scores", { search_id: search.id, scores: [{ number: 1, ...answers }], profile: "Backend" })).isError).toBe(false);
    expect(await prisma().postingScore.findMany({ select: { externalId: true, profileId: true } })).toEqual([{ externalId: "p1", profileId: backend }]);

    fake.aiUsable = true;
    await tool("draft_application", { posting_text: "Backend Engineer at Acme", profile: "Backend" });
    expect(vi.mocked(startJob)).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ profileId: backend }));
    await tool("draft_application", { posting_text: "Backend Engineer at Acme" });
    expect(vi.mocked(startJob)).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ profileId: TEST_PROFILE_ID }));
  });

  it("shows more of a search, and scores postings handed over by id", async () => {
    const search = await storeSearch([found("p1", "Product Designer"), found("p2", "Brand Designer")]);
    const more = (await tool("more_jobs", { search_id: search.id })).json;
    expect(more).toMatchObject({ added: 1, postings: [{ number: 3, title: "Page two posting" }] });
    // Each line has its posting_id and where it was found, for the other tools (E38-3).
    expect((more.postings as object[])[0]).toMatchObject({ posting_id: expect.any(String), found_on: ["JSearch"] });
    expect((more.postings as object[])[0]).not.toHaveProperty("dismissed");
    expect(await tool("more_jobs", { search_id: "gone" })).toMatchObject({ isError: true, text: "That search is no longer kept. Search again." });

    const row = await prisma().posting.create({ data: { source: "JSEARCH", externalId: "p7", title: "Design Lead", company: "Acme" } });
    expect((await tool("save_job_scores", { scores: [{ posting_id: row.id, ...answers }] })).json).toMatchObject({
      saved: [{ posting_id: row.id, covered: "1 of 1", fit: "Strong fit" }],
      link: "https://dossier.example/jobs?view=saved",
    });
    expect(await tool("save_job_scores", { search_id: "gone", scores: [{ number: 1, ...answers }] })).toMatchObject({ isError: true });

    // As in Dossier, nothing is scored against a profile whose levels aren't chosen (E24-3).
    await prisma().profile.update({ where: { id: TEST_PROFILE_ID }, data: { levelFrom: null, levelTo: null } });
    expect(await tool("save_job_scores", { scores: [{ posting_id: row.id, ...answers }] })).toMatchObject({ isError: true, text: expect.stringContaining("Set the levels for") });
    expect((await tool("get_profile")).json).not.toHaveProperty("jobsItsFor");
  });

  it("lists job agent candidates from Positions, best fit first, with search name and draft id (#117)", async () => {
    const agentSearch = await prisma().postingSearch.create({
      data: {
        source: "JSEARCH",
        agentSearchName: "Design roles",
        query: { keywords: "designer", place: "Berlin", country: "de", radiusKm: 25, remoteOnly: false, postedWithin: "any" },
        portals: [{ id: "JSEARCH", status: "done", found: 2, next: null, message: null }],
        found: 2,
      },
    });
    await keepFound(agentSearch.id, "JSEARCH", [found("a1", "Junior Designer"), found("a2", "Staff Designer")]);
    await storeSearch([found("m1", "Manual Search Role")]);

    const [p1, p2] = await Promise.all([
      prisma().posting.findUniqueOrThrow({ where: { source_externalId: { source: "JSEARCH", externalId: "a1" } } }),
      prisma().posting.findUniqueOrThrow({ where: { source_externalId: { source: "JSEARCH", externalId: "a2" } } }),
    ]);
    await prisma().postingScore.createMany({
      data: [
        {
          source: "JSEARCH",
          externalId: "a1",
          profileId: TEST_PROFILE_ID,
          score: 72,
          reasons: ["Figma"],
          redFlags: ["Junior"],
          breakdown: {
            factors: [],
            cap: null,
            requirements: [
              { text: "Figma", mustHave: true, covered: true, evidence: null },
              { text: "Design systems", mustHave: true, covered: false, evidence: null },
            ],
          },
          scoredWith: "test",
        },
        {
          source: "JSEARCH",
          externalId: "a2",
          profileId: TEST_PROFILE_ID,
          score: 92,
          reasons: ["Design systems"],
          redFlags: [],
          breakdown: {
            factors: [],
            cap: null,
            requirements: [
              { text: "Figma", mustHave: true, covered: true, evidence: null },
              { text: "Design systems", mustHave: true, covered: true, evidence: null },
            ],
          },
          scoredWith: "test",
        },
      ],
    });
    const draft = await prisma().application.findFirstOrThrow({ where: { company: "Ledgerly" } });
    await prisma().agentCandidate.create({
      data: { source: "JSEARCH", externalId: "a2", dedupeKey: "a2-key", status: "DRAFTED", applicationId: draft.id },
    });

    const listed = await tool("list_agent_candidates", { limit: 10 });
    expect(listed.isError).toBe(false);
    expect(listed.json).toMatchObject({
      total: 2,
      link: "https://dossier.example/jobs?found=agent",
      candidates: [
        {
          posting_id: p2.id,
          title: "Staff Designer",
          company: "Acme",
          place: "Berlin",
          // Coverage first, with the estimate beside it (E38-1, #530).
          covers: "2 of 2 requirements",
          fit: "Strong fit",
          fit_estimate: 92,
          reasons: ["Design systems"],
          searches: ["Design roles"],
          status: "DRAFTED",
          application_id: draft.id,
          application_link: `https://dossier.example/applications/${draft.id}`,
        },
        {
          posting_id: p1.id,
          title: "Junior Designer",
          covers: "1 of 2 requirements",
          fit: "Good fit",
          fit_estimate: 72,
          reasons: ["Figma"],
          red_flags: ["Junior"],
          searches: ["Design roles"],
          status: "OPEN",
        },
      ],
    });

    // Returned posting_id works directly with get_posting.
    expect((await tool("get_posting", { posting_id: p1.id })).json).toMatchObject({ title: "Junior Designer" });
    // Only the agent's finds: the posting from a search of the user's own isn't listed.
    expect(JSON.stringify(listed.json)).not.toContain("Manual Search Role");
    // No bare number out of 100 without its label.
    expect((listed.json.candidates as object[])[0]).not.toHaveProperty("score");
  });
});

describe("personal tokens at /api/mcp (E38-5)", () => {
  /** One JSON-RPC call with `bearer`: the HTTP status, and the result or error when there's one. */
  async function call(bearer: string, method: string, params: Record<string, unknown> = {}): Promise<{ status: number; result?: Record<string, unknown> & { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[] } }> {
    const response = await POST(
      new Request("https://dossier.example/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const body = await response.text();
    if (response.status !== 200) return { status: response.status };
    const parsed = JSON.parse(body.trimStart().startsWith("{") ? body : body.split("\n").find((line) => line.startsWith("data: "))!.slice(6));
    return { status: response.status, result: parsed.result ?? { isError: true, content: [{ text: parsed.error?.message ?? "" }] } };
  }

  it("lets a script in with a token, as a sign-in does", async () => {
    const { token } = await createPersonalToken({ name: "Morning script", readOnly: false, expiry: 90 });
    const listed = await call(token, "tools/list");
    expect(listed.status).toBe(200);
    expect(listed.result!.tools!.map((entry) => entry.name)).toContain("set_application_status");
    const ledgerly = await prisma().application.findFirstOrThrow({ where: { company: "Ledgerly" } });
    const moved = await call(token, "tools/call", { name: "set_application_status", arguments: { id: ledgerly.id, status: "SCREENING" } });
    expect(moved.result!.isError ?? false).toBe(false);
    expect((await prisma().application.findUniqueOrThrow({ where: { id: ledgerly.id } })).status).toBe("SCREENING");
    expect((await prisma().personalToken.findFirstOrThrow()).lastUsedAt).toEqual(expect.any(Date));
  });

  it("gives a read-only token only the tools that read: one that writes isn't listed, and can't be called", async () => {
    const { token } = await createPersonalToken({ name: "Dashboard", readOnly: true, expiry: 30 });
    const names = (await call(token, "tools/list")).result!.tools!.map((entry) => entry.name).sort();
    expect(names).toEqual(["check_draft", "get_application", "get_posting", "get_profile", "list_agent_candidates", "list_applications"]);
    expect((await call(token, "tools/call", { name: "list_applications", arguments: {} })).result!.isError ?? false).toBe(false);

    const ledgerly = await prisma().application.findFirstOrThrow({ where: { company: "Ledgerly" } });
    const refused = await call(token, "tools/call", { name: "set_application_status", arguments: { id: ledgerly.id, status: "CLOSED" } });
    expect(refused.result!.isError).toBe(true);
    expect((await prisma().application.findUniqueOrThrow({ where: { id: ledgerly.id } })).status).not.toBe("CLOSED");
    // An app that signed in still gets every tool.
    expect(JSON.parse(await toolTexts()).map((entry: { name: string }) => entry.name)).toContain("set_application_status");
  });

  it("refuses a token once revoked or expired, and answers 404 while the connector is off", async () => {
    const { token, view } = await createPersonalToken({ name: "Script", readOnly: false, expiry: 30 });
    expect((await call(token, "tools/list")).status).toBe(200);

    await saveSettings({ connectorEnabledAt: null });
    expect((await call(token, "tools/list")).status).toBe(404);
    await saveSettings({ connectorEnabledAt: "2026-12-13T09:00:00.000Z" });
    expect((await call(token, "tools/list")).status).toBe(200);

    await prisma().personalToken.update({ where: { id: view.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await call(token, "tools/list")).status).toBe(401);
    await prisma().personalToken.update({ where: { id: view.id }, data: { expiresAt: null } });
    expect((await call(token, "tools/list")).status).toBe(200);
    await revokePersonalToken(view.id);
    expect((await call(token, "tools/list")).status).toBe(401);
    // Something that only looks like one.
    expect((await call(`${TOKEN_PREFIX}made-up`, "tools/list")).status).toBe(401);
  });
});
