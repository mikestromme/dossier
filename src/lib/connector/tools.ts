import "server-only";

import { McpServer, type CallToolResult, type RegisteredTool } from "@modelcontextprotocol/server";
import { z } from "zod";

import { ApplicationStatus, DocumentKind } from "@/generated/prisma/enums";
import { approveCandidate } from "@/lib/agent/draft";
import { isAiUsable } from "@/lib/ai/config";
import { profileForPrompt } from "@/lib/ai/tasks/prompt-parts";
import { factorsFrom } from "@/lib/ai/tasks/score-posting";
import { unitsSchema } from "@/lib/application-data";
import { documentLabels } from "@/lib/document-labels";
import { profileOfApplication, readFrozenCopy } from "@/lib/frozen-copy";
import { partOfUnit, titleLineOf, type TitleLine } from "@/lib/own-edits";
import type { ProfileData } from "@/lib/profile";
import { titleLineText } from "@/lib/profile-update";
import { fitFromAnswers } from "@/lib/fit";
import { countryCodeFor, countryName } from "@/lib/job-search/countries";
import { fullText } from "@/lib/job-search/find";
import { sourceInfo } from "@/lib/job-search/sources";
import {
  DEFAULT_FILTERS,
  DEFAULT_RADIUS_KM,
  DISMISS_REASON_MAX,
  EXPERIENCE_LEVELS,
  experienceAskedFor,
  FOUND_BY_AGENT,
  PAY_MIN_MOST,
  payAskedLabel,
  POSTED_WITHIN,
  postingText,
  RADII_KM,
  type ExperienceLevel,
  type FoundPosting,
  type PostedWithin,
  type SearchQuery,
  type ShownPosting,
} from "@/lib/job-search/search";
import { createTrackedApplication } from "@/lib/application-create";
import { getJob, startJob } from "@/lib/jobs/runner";
import { withoutPrivateParts } from "@/lib/letter-frame";
import { fitEstimateOf } from "@/lib/fit-estimate";
import { coverageOf, fitWords } from "@/lib/posting-coverage";
import { FETCH_MESSAGES, fetchPosting } from "@/lib/posting-fetch";
import { saveScore } from "@/lib/posting-scores";
import { listLibrary, postingsOfSearch } from "@/lib/library";
import { loadSearch, runSearch, showMoreFor } from "@/lib/posting-searches";
import { dismissPosting, foundFromPosting, savePosting, storePosting } from "@/lib/postings";
import { prisma } from "@/lib/prisma";
import { loadProfile } from "@/lib/profile-data";
import { withoutSectionsOff } from "@/lib/resume-sections";
import { loadSettings } from "@/lib/settings-data";
import { levelsProblem, listProfiles, loadProfileLevels, loadProfileSettings, loadProfileWorkplace, profileNamed } from "@/lib/profiles";
import { LOCATION_FITS, SENIORITY_FITS } from "@/lib/scoring/factors";
import { MAX_LINES } from "@/lib/scoring/posting-lines";
import { EDUCATION_LEVELS, EXTRA_LEVELS, LOCATION_OPTIONS, REQUIREMENT_KINDS, SENIORITY_OPTIONS, seniorityAndLocation, WORK_LEVELS } from "@/lib/scoring/questions";
import { statusInfo } from "@/lib/status";
import { applyStatusChange } from "@/lib/status-changes";
import { appVersion } from "@/lib/version";

import { connectorDraftJob } from "./draft";
import { howToWrite } from "./how-to-write";
import { readPastedPosting } from "./handoff";
import {
  reviseWrittenApplication,
  saveWrittenApplication,
  sectionsForClaude,
  WRITTEN_IN_CLAUDE,
  writtenDetailsSchema,
  writtenLetterSchema,
  writtenMatchSchema,
  writtenResumeSchema,
} from "./write";

// The Claude connector's tools (#221, src/app/api/mcp), adapted from Anirudh
// Sharma's fork of Dossier: search for jobs, read the profile and the
// applications, save applications and fit scores, and move applications
// along. Like the AI features, they never send anything, and no tool
// deletes or archives. Contact details, private notes and the letter's
// sender and signature stay out of what Claude is given.

const text = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const failure = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true });

const POSTED = POSTED_WITHIN.map((option) => option.value) as [PostedWithin, ...PostedWithin[]];
const LEVELS = EXPERIENCE_LEVELS.map((option) => option.value) as [ExperienceLevel, ...ExperienceLevel[]];

/** A posting as Claude sees it in a list: numbered, without its whole text. */
function postingLine(posting: ShownPosting | FoundPosting, number: number) {
  const state = "state" in posting ? posting.state : null;
  return {
    number,
    title: posting.title,
    company: posting.company,
    place: posting.place,
    remote: posting.remote,
    salary: posting.salary || undefined,
    posted: posting.postedAt?.slice(0, 10),
    via: posting.via || undefined,
    url: posting.url || undefined,
    saved: state?.saved || undefined,
    // For mark_postings and the other tools that take one (E38-3).
    posting_id: state?.postingId ?? undefined,
    found_on: state && state.foundOn.length > 0 ? state.foundOn.map((entry) => sourceInfo(entry.portal).name) : undefined,
    dismissed: state?.dismissed || undefined,
    applied: state?.applicationId ? true : undefined,
    fit: state?.score ?? undefined,
    snippet: posting.description.replace(/\s+/g, " ").slice(0, 280),
  };
}

/** "product designer in Berlin (remote only, entry level)": what search_jobs searched. */
function searchedLine(query: SearchQuery, country: string): string {
  const level = EXPERIENCE_LEVELS.find((option) => option.value === experienceAskedFor(query));
  const pay = payAskedLabel(query);
  const notes = [query.remoteOnly ? "remote only" : "", level ? level.label.toLowerCase() : "", pay ? `${pay.charAt(0).toLowerCase()}${pay.slice(1)}` : ""].filter(Boolean);
  return `${query.keywords} in ${query.place || country}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
}

/** The text of a tailored document's parts, in order. */
function documentText(units: unknown): string {
  const parsed = unitsSchema.safeParse(units);
  if (!parsed.success) return "";
  return withoutPrivateParts(parsed.data)
    .map((unit) => `## ${unit.label || unit.id}\n${unit.text}`)
    .join("\n\n");
}

/**
 * A tailored resume as text, as it is now (E36-12): the name and headline it
 * shows, then each part with its id, its title line as this resume has it,
 * and its text. A part only this resume has says so. Contact details, links
 * and credential IDs are left out.
 */
function resumeText(units: unknown, profile: ProfileData, added: readonly string[], language: string): string {
  const parsed = unitsSchema.safeParse(units);
  if (!parsed.success) return "";
  const labels = documentLabels(language);
  const header = [`# ${profile.basics.name.trim()}`, profile.basics.headline.trim()].filter((line) => line.replace("#", "").trim()).join("\n");
  const parts = parsed.data.map((unit) => {
    const line = titleLineOf(profile, unit.id);
    // A publication's or a line's title line is its link alone.
    const title = line && line.kind !== "publication" && line.kind !== "custom-line" ? titleLineText({ ...line, ...("link" in line ? { link: "" } : {}), ...("credentialId" in line ? { credentialId: "" } : {}) } as TitleLine, labels) : "";
    const own = added.includes(partOfUnit(unit.id)) ? " (added on this resume: the profile doesn't have it)" : "";
    return [`## ${unit.label || unit.id} [${unit.id}]${own}`, title, unit.text].filter(Boolean).join("\n");
  });
  return [header, ...parts].filter(Boolean).join("\n\n");
}

/** Where a posting comes from, in a tool's input. */
const postingSource = {
  posting_id: z.string().max(100).optional().describe("A posting Dossier handed over, by its posting_id"),
  paste_id: z.string().max(100).optional().describe("A pasted posting Dossier handed over, by its paste_id"),
  search_id: z.string().max(100).optional().describe("A search from search_jobs"),
  number: z.number().int().min(1).optional().describe("The posting's number in that search"),
  posting_url: z.url({ protocol: /^https?$/ }).max(2000).optional().describe("The posting's web address"),
  posting_text: z.string().max(100_000).optional().describe("The posting's text, pasted"),
};

type PostingSource = { posting_id?: string; paste_id?: string; search_id?: string; number?: number; posting_url?: string; posting_text?: string };

/** A posting mark_postings saves or dismisses (E38-3), by its id or its number in a search; it isn't fetched. */
async function markedPosting(ref: { posting_id?: string; search_id?: string; number?: number }): Promise<{ posting: FoundPosting } | { error: string }> {
  if (ref.posting_id) {
    const row = await prisma.posting.findUnique({ where: { id: ref.posting_id } });
    return row ? { posting: foundFromPosting(row) } : { error: "That posting is no longer in Dossier." };
  }
  if (ref.search_id && ref.number) {
    const found = (await postingsOfSearch(ref.search_id))[ref.number - 1];
    return found ? { posting: found } : { error: "There's no such posting in that search. Use a number from search_jobs." };
  }
  return { error: "Give its posting_id, or search_id and number." };
}

/** Where an application stands when track_application adds it (E38-2): not sent yet, or any later status. */
const TRACK_STANDS = ["not_sent", "sent", "screening", "interview", "offer", "accepted", "rejected", "declined"] as const;

/**
 * The posting an application only tracked is kept with (E38-2): what there is of it, text or not, and the Positions
 * posting it links to. Nothing is fetched or read: it isn't written from.
 */
async function trackedPosting(source: PostingSource): Promise<{ text: string; url: string; postingId: string | null; title?: string; company?: string } | { error: string }> {
  if (source.posting_id) {
    const row = await prisma.posting.findUnique({ where: { id: source.posting_id } });
    if (!row) return { error: "That posting is no longer in Dossier. Open it again from Positions." };
    const found = foundFromPosting(row);
    return { text: found.description.trim() ? postingText(found) : "", url: found.url, postingId: row.id, title: found.title, company: found.company };
  }
  if (source.search_id) {
    const found = source.number ? (await postingsOfSearch(source.search_id))[source.number - 1] : undefined;
    if (!found) return { error: "There's no such posting in that search. Use a number from search_jobs." };
    return { text: found.description.trim() ? postingText(found) : "", url: found.url, postingId: (await storePosting(found)).id, title: found.title, company: found.company };
  }
  if (source.paste_id) {
    const pasted = await readPastedPosting(source.paste_id);
    if (!pasted) return { error: "That pasted posting is no longer kept. Give its link as posting_url, or its text as posting_text." };
    return { text: pasted.text, url: pasted.url, postingId: null };
  }
  return { text: source.posting_text?.trim() ?? "", url: source.posting_url ?? "", postingId: null };
}
type ResolvedPosting = { text: string; url: string; postingId: string | null; title?: string; company?: string; place?: string };

/** The whole text of a posting from a search, one handed over, a link or pasted text, or what's wrong. */
async function resolvePosting(source: PostingSource): Promise<ResolvedPosting | { error: string }> {
  if (source.posting_id) {
    const row = await prisma.posting.findUnique({ where: { id: source.posting_id } });
    if (!row) return { error: "That posting is no longer in Dossier. Open it again from Positions." };
    const found = foundFromPosting(row);
    const description = found.complete ? found.description : ((await fullText(found)) ?? found.description);
    if (!description.trim()) return { error: "That posting has no text to write from. Give its link as posting_url instead." };
    return { text: postingText({ ...found, description }), url: found.url, postingId: row.id, title: found.title, company: found.company, place: found.place };
  }
  if (source.paste_id) {
    const pasted = await readPastedPosting(source.paste_id);
    if (!pasted) return { error: "That pasted posting is no longer kept. Paste it into New application again, or here as posting_text." };
    return { text: pasted.text, url: pasted.url, postingId: null };
  }
  if (source.search_id) {
    // Numbered in the order the search found them, as search_jobs listed them (E22-5).
    const kept = await postingsOfSearch(source.search_id);
    const found = source.number ? kept[source.number - 1] : undefined;
    if (!found) return { error: "There's no such posting in that search. Use a number from search_jobs." };
    const description = (await fullText(found)) ?? found.description;
    if (!description.trim()) return { error: "That posting has no text to write from. Give its link as posting_url instead." };
    return {
      text: postingText({ ...found, description }),
      url: found.url,
      postingId: (await storePosting(found)).id,
      title: found.title,
      company: found.company,
      place: found.place,
    };
  }
  // Pasted text is used as it is, with its link kept: a page Dossier can't read, such as one behind a sign-in, mustn't fail it.
  if (source.posting_text?.trim()) return { text: source.posting_text.trim(), url: source.posting_url ?? "", postingId: null };
  if (source.posting_url) {
    const fetched = await fetchPosting(source.posting_url);
    if (!fetched.ok) return { error: `${fetched.error} Paste the posting's text as posting_text instead.` };
    // Menus or links rather than a posting (#232): nothing to write from.
    if (fetched.doubtful) return { error: `${FETCH_MESSAGES.doubtful} Paste the posting's text as posting_text instead.` };
    return { text: fetched.text, url: fetched.url, postingId: null };
  }
  return { error: "Give posting_id, paste_id, search_id and number, posting_url, or posting_text." };
}

/** Which of the user's profiles a tool reads (E24-6), by name or id. */
const profileInput = z.string().max(200).optional().describe("The profile's name, as get_profile lists them; the first profile when left out");

// save_job_scores takes the answers Dossier's scoring models give (E25-1), so
// a score written in Claude chat counts requirements like any other.
const scale = (levels: readonly { means: string }[]) => levels.map((level, index) => `${index}: ${level.means}`).join(" ");
const choices = (options: Record<string, { means: string }>) =>
  Object.entries(options)
    .map(([value, { means }]) => `"${value}": ${means}`)
    .join(" ");
const reason = z.string().max(300).describe("One short sentence to the user (\"You…\"), pointing at the posting and the profile");
const levelAnswer = (levels: readonly { means: string }[]) => z.object({ level: z.number().int().min(0).max(levels.length - 1).describe(scale(levels)), reason });
const answersSchema = z.object({
  requirements: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(300).describe("One thing the posting asks of applicants, copied word for word from the posting"),
        must_have: z.boolean().describe(`true for ${REQUIREMENT_KINDS.must.means} false for ${REQUIREMENT_KINDS.nice.means}`),
        covered: z.boolean().describe("Whether the profile shows it, anywhere in it, directly or clearly, never a stretch"),
        evidence: z.string().max(120).optional().describe("When covered: the part of the profile that shows it, in a few words, such as \"Senior Designer at Acme\" or \"Figma (skill)\""),
        skill: z.string().max(60).optional().describe("The one skill, tool or language it's about, as the user would list it, such as \"Kubernetes\"; left out when it's about something else, such as years or a degree"),
      }),
    )
    .max(MAX_LINES)
    .describe("Each requirement once. Leave out what isn't asked of applicants, such as the company, the team, the job's tasks, benefits, pay or how to apply."),
  work: levelAnswer(WORK_LEVELS).describe("How close the profile's paid work is to the job's day-to-day work"),
  extra: levelAnswer(EXTRA_LEVELS).describe("How much the profile's projects, volunteering, certifications, publications and other activities support it for the job"),
  education: levelAnswer(EDUCATION_LEVELS).describe("How well the profile's education meets what the posting asks for"),
  seniority: z.object({ fit: z.enum(SENIORITY_FITS).describe(choices(SENIORITY_OPTIONS)), reason }).describe("The job's level against jobsItsFor from get_profile"),
  location: z.object({ fit: z.enum(LOCATION_FITS).describe(choices(LOCATION_OPTIONS)), reason }).describe("Whether the user can work where and how the job is, by whereItWantsToWork from get_profile"),
  thin: z.boolean().default(false).describe("true when the posting is too short or too vague to tell what it requires of applicants"),
});

/**
 * Dossier as an MCP server, for one request; `origin` is the address links in
 * answers point to. A read-only personal token (E38-5) gets only the tools
 * that read: the others are neither listed nor called.
 */
export function createDossierServer(origin: string, { readOnly = false }: { readOnly?: boolean } = {}): McpServer {
  const linkTo = (path: string) => `${origin}${path}`;
  const tools: RegisteredTool[] = [];
  const server = new McpServer(
    { name: "dossier", title: "Dossier", version: appVersion },
    {
      instructions:
        "Dossier is the user's own job search app: their profiles (one per kind of job they look for), tailored resumes and cover letters, and every application tracked. " +
        "Search jobs with search_jobs (in the profile's city and country unless the user says otherwise), " +
        "and when the user wants to know which fit best, score them against the profile and save the scores with save_job_scores. " +
        "To draft an application, you write it yourself: call get_profile and get_posting, write a tailored resume and cover letter " +
        "from facts in the profile only (never invent experience, employers, numbers or degrees; say what's missing instead) " +
        "and the way howToWrite in get_profile's answer says, which is how the user wants them written, " +
        "show the user a short summary, then save it with save_application. Read or update applications with the other tools. " +
        "Nothing is ever sent for the user: drafts wait in Dossier for them to review and download as PDFs.",
    },
  );

  tools.push(
    server.registerTool(
      "get_profile",
      {
        title: "Read the profile",
        description:
          "The user's profile in Dossier: headline, summary, facts about them, skills, languages, experience, projects, education, certifications, publications and sections they made (otherSections), with the ids save_application uses. Contact details and links are left out. " +
          "Once the user has chosen the levels it's for, it also has those levels, the years of paid work and where it wants to work, which save_job_scores judges against. " +
          "howToWrite is how the user wants a resume and a cover letter written: their lengths, structure, tone and style. Follow it when you write or change one. " +
          "The user can have several profiles, one per kind of job; the answer names them all. Without profile it's the first.",
        inputSchema: z.object({ profile: profileInput }),
        annotations: { readOnlyHint: true },
      },
      async (input) => {
        const chosen = await profileNamed(input.profile);
        if ("error" in chosen) return failure(chosen.error);
        const [profile, own, all, levels, { workplace }, settings] = await Promise.all([
          loadProfile(chosen.id),
          loadProfileSettings(chosen.id),
          listProfiles(),
          loadProfileLevels(chosen.id),
          loadProfileWorkplace(chosen.id),
          loadSettings(),
        ]);
        // What save_job_scores judges seniority and location against, as Dossier's scoring models read it.
        const target = levels ? seniorityAndLocation({ data: profile, levels, workplace }) : null;
        const onResumes = withoutSectionsOff(profile, own.resumeSections);
        // The user's own sections with their items' ids, which save_application's section_items takes (E36-14).
        const otherSections = sectionsForClaude(onResumes);
        return text({
          profile: chosen.name,
          ...(all.length > 1 ? { profiles: all.map((entry) => entry.name) } : {}),
          ...JSON.parse(profileForPrompt(onResumes)),
          ...(otherSections.length > 0 ? { otherSections } : {}),
          ...(target ? { jobsItsFor: target.seniority.levels, yearsOfPaidWork: target.seniority.yearsOfPaidWork, whereItWantsToWork: target.location } : {}),
          // The guidance from Settings → Prompts for the two documents (E39-5), in the tone a saved letter gets.
          howToWrite: howToWrite(settings.guidance, settings.defaultTone),
          link: linkTo(`/profile?profile=${chosen.id}`),
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "search_jobs",
      {
        title: "Search for jobs",
        description:
          "Searches every job portal switched on in Settings → Job search that lists jobs in the country, and keeps what they find in Positions. A portal that limits searches, such as JSearch, counts it as one of them. " +
          "Returns a search_id and numbered postings; pass both to get_posting, save_job_scores or save_application, or the search_id to more_jobs.",
        inputSchema: z.object({
          keywords: z.string().trim().min(1).max(200).describe("Job title, skill or company, e.g. 'product designer'"),
          place: z.string().max(200).optional().describe("City or region. Defaults to the profile's city. Use '' for the whole country."),
          country: z.string().max(60).optional().describe("Country name or ISO code, e.g. 'Germany' or 'de'. Defaults to the profile's country."),
          remote_only: z.boolean().optional().describe("Only remote postings."),
          radius_km: z.literal(RADII_KM).optional(),
          posted_within: z.enum(POSTED).optional().describe("any, day, 3days, week or month. Defaults to month."),
          experience: z
            .enum(LEVELS)
            .optional()
            .describe(
              "The experience level, as the Level in Positions' search: any, intern, junior (entry level), mid, senior or lead. Defaults to any. " +
                "Postings for another level are left out, so a page can come back short: more_jobs has the next.",
            ),
          pay_min: z
            .number()
            .int()
            .positive()
            .max(PAY_MIN_MOST)
            .optional()
            .describe(
              "The least it should pay: an amount a year, in the currency of the country searched (EUR for Germany). Postings whose range starts under it are left out and never reach Positions. " +
                "Postings that say no salary, or pay in another currency, are kept: nothing is converted.",
            ),
        }),
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      async (input) => {
        const { basics } = await loadProfile();
        const country = countryCodeFor(input.country ?? basics.country) || (input.country?.trim().length === 2 ? input.country.trim().toLowerCase() : "");
        if (!country) return failure("Say which country to search in, e.g. country: 'Germany'.");
        const remoteOnly = input.remote_only ?? false;
        const query: SearchQuery = {
          keywords: input.keywords,
          place: remoteOnly ? "" : (input.place ?? basics.city).trim(),
          country,
          radiusKm: input.radius_km ?? DEFAULT_RADIUS_KM,
          remoteOnly,
          postedWithin: input.posted_within ?? "month",
          // Left out rather than "any", as Find jobs does (public issue 100).
          ...(input.experience ? { experience: input.experience } : {}),
          ...(input.pay_min ? { payMin: input.pay_min } : {}),
        };
        const ran = await runSearch(query, { wait: true });
        if (!ran.ok) return failure(ran.message);
        const search = await loadSearch(ran.id);
        if (!search) return failure("The search ran, but couldn't be read back. Try again.");
        return text({
          search_id: search.id,
          searched: searchedLine(query, countryName(country)),
          found: search.postings.length,
          // Employers on the user's list in Settings → Job search (#236): never kept, so there's nothing to score.
          left_out_by_employer_list: search.portals.reduce((sum, portal) => sum + (portal.employers ?? 0), 0) || undefined,
          more_available: search.next !== null,
          postings: search.postings.map((posting, index) => postingLine(posting, index + 1)),
          link: linkTo(`/jobs?search=${search.id}`),
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "more_jobs",
      {
        title: "Show more jobs",
        description: "The next page of a search from search_jobs, from the portals that have more. A portal that limits searches counts it as one of them.",
        inputSchema: z.object({ search_id: z.string().min(1).max(100) }),
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      async ({ search_id }) => {
        const before = await prisma.postingSearch.findUnique({ where: { id: search_id }, select: { found: true } });
        if (!before) return failure("That search is no longer kept. Search again.");
        const more = await showMoreFor(search_id, { wait: true });
        if (!more.ok) return failure(more.message);
        return text({
          search_id,
          added: more.postings.length,
          more_available: more.next !== null,
          postings: more.postings.map((posting, index) => postingLine(posting, before.found + index + 1)),
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "list_agent_candidates",
      {
        title: "List what the job agent found",
        description:
          "Lists the postings the job agent found, as Positions keeps them, best fit first: each one's posting_id, how many of its requirements the profile covers with the reasons, " +
          "its fit estimate out of 100 when the scoring engine added it up, the agent searches that found it, and the application_id of its draft when there is one. " +
          "Pass posting_id to get_posting, save_job_scores or save_application. Reads only.",
        inputSchema: z.object({
          limit: z.number().int().min(1).max(50).optional().describe("Maximum candidates to return (default 20, up to 50)"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ limit }) => {
        const { postings, total } = await listLibrary({ ...DEFAULT_FILTERS, found: FOUND_BY_AGENT, sort: "fit" });
        return text({
          total,
          candidates: postings.slice(0, limit ?? 20).map((posting) => {
            const applicationId = posting.state.applicationId ?? posting.state.agent?.applicationId ?? undefined;
            const fit = posting.state.score;
            // Coverage leads, as on every screen since 1.15; the estimate is a second reading (#530).
            const coverage = fit ? coverageOf(fit) : null;
            return {
              posting_id: posting.state.postingId,
              title: posting.title,
              company: posting.company,
              place: posting.place,
              remote: posting.remote,
              salary: posting.salary || undefined,
              url: posting.url || undefined,
              covers: coverage && coverage.total > 0 ? `${coverage.hit} of ${coverage.total} requirements` : undefined,
              fit: coverage ? fitWords(coverage) : undefined,
              fit_estimate: fitEstimateOf(fit)?.score,
              reasons: fit?.reasons.length ? fit.reasons : undefined,
              red_flags: fit?.redFlags.length ? fit.redFlags : undefined,
              searches: posting.state.agentSearches.length ? posting.state.agentSearches : undefined,
              status: posting.state.agent?.status ?? (posting.state.saved ? "SAVED" : posting.state.dismissed ? "DISMISSED" : "OPEN"),
              application_id: applicationId,
              application_link: applicationId ? linkTo(`/applications/${applicationId}`) : undefined,
            };
          }),
          link: linkTo("/jobs?found=agent"),
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "save_job_scores",
      {
        title: "Save fit scores for postings",
        description:
          "Saves how well postings fit a profile (from a search_jobs search by number, or handed over by posting_id), so Positions shows how many of each posting's requirements the profile covers, with the reasons. " +
          "Read the profile with get_profile first, and the whole posting with get_posting when the snippet is too short to judge. " +
          "For each posting, answer the questions Dossier's scoring models answer: each requirement, whether it's a must-have and whether the profile shows it; then work, extra activities, education, seniority and location. Dossier adds the answers up. " +
          "Never invent experience, and never use age, gender, nationality or any other protected characteristic.",
        inputSchema: z.object({
          search_id: z.string().max(100).optional().describe("The search the numbered postings are from"),
          scores: z
            .array(
              answersSchema.extend({
                number: z.number().int().min(1).optional().describe("The posting's number in the search"),
                posting_id: z.string().max(100).optional().describe("Instead of a number: a posting Dossier handed over"),
              }),
            )
            .min(1)
            .max(50),
          profile: profileInput.describe("The profile from get_profile the scores are against; the first when left out"),
        }),
        annotations: { readOnlyHint: false, idempotentHint: true },
      },
      async ({ search_id, scores, profile }) => {
        // Each posting keeps a score per profile (E25-5).
        const chosen = await profileNamed(profile);
        if ("error" in chosen) return failure(chosen.error);
        // As in Dossier, nothing scores against a profile until the user has chosen its levels (E24-3).
        const waiting = await levelsProblem(chosen.id);
        if (waiting) return failure(`${waiting.message} Ask the user to choose them in Profile → Jobs it's for: ${linkTo(waiting.href)}`);
        const search = search_id ? await prisma.postingSearch.findUnique({ where: { id: search_id }, select: { id: true } }) : null;
        if (search_id && !search) return failure("That search is no longer kept. Search again.");
        const kept = search ? await postingsOfSearch(search.id) : [];
        const saved: { number?: number; posting_id?: string; title: string; covered: string; fit: string }[] = [];
        const missing: (number | string)[] = [];
        for (const entry of scores) {
          const row = entry.posting_id ? await prisma.posting.findUnique({ where: { id: entry.posting_id } }) : null;
          const posting = row ? foundFromPosting(row) : entry.number ? kept[entry.number - 1] : undefined;
          if (!posting) {
            missing.push(entry.posting_id ?? entry.number ?? "?");
            continue;
          }
          // The requirements stand in for the posting's numbered lines, which the AI model answers by number.
          const requirements = entry.requirements.map((requirement, line) => ({
            line,
            kind: requirement.must_have ? ("must" as const) : ("nice" as const),
            covered: requirement.covered,
            evidence: requirement.evidence ?? "",
            skill: requirement.skill ?? "",
          }));
          const fit = fitFromAnswers(factorsFrom({ ...entry, requirements }, entry.requirements.map((requirement) => requirement.text)));
          await saveScore(posting, fit, WRITTEN_IN_CLAUDE, chosen.id);
          const coverage = coverageOf(fit);
          saved.push({ number: entry.number, posting_id: entry.posting_id, title: posting.title, covered: `${coverage.hit} of ${coverage.total}`, fit: fitWords(coverage) });
        }
        return text({ saved, not_found: missing.length > 0 ? missing : undefined, link: linkTo(search_id ? `/jobs?search=${search_id}` : "/jobs?view=saved") });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "list_applications",
      {
        title: "List applications",
        description: "The user's applications in Dossier, newest activity first, with their status. Optionally only one status.",
        inputSchema: z.object({
          status: z.enum(ApplicationStatus).optional().describe("DRAFT, SENT, SCREENING, INTERVIEW, OFFER, ACCEPTED, REJECTED or DECLINED"),
          include_archived: z.boolean().optional(),
          limit: z.number().int().min(1).max(100).optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ status, include_archived, limit }) => {
        const rows = await prisma.application.findMany({
          where: { awaitingReview: false, ...(status ? { status } : {}), ...(include_archived ? {} : { archivedAt: null }) },
          orderBy: { updatedAt: "desc" },
          take: limit ?? 30,
          select: { id: true, title: true, company: true, role: true, location: true, status: true, updatedAt: true, postingUrl: true },
        });
        return text(
          rows.map((row) => ({
            id: row.id,
            title: row.title,
            company: row.company,
            role: row.role,
            location: row.location,
            status: statusInfo(row.status).label,
            updated: row.updatedAt.toISOString().slice(0, 10),
            posting: row.postingUrl || undefined,
            link: linkTo(`/applications/${row.id}`),
          })),
        );
      },
    ),
  );

  tools.push(
    server.registerTool(
      "get_application",
      {
        title: "Read an application",
        description:
          "One application with its posting, how the profile matches it, and the tailored resume and cover letter as text, as they are now: " +
          "each part of the resume with its id in brackets and its title line, and a note on a part the user added that the profile doesn't have. Private notes and contact details are left out.",
        inputSchema: z.object({ id: z.string().min(1).max(100) }),
        annotations: { readOnlyHint: true },
      },
      async ({ id }) => {
        const application = await prisma.application.findUnique({
          where: { id, awaitingReview: false },
          select: {
            id: true,
            title: true,
            company: true,
            role: true,
            location: true,
            mode: true,
            salary: true,
            status: true,
            postingUrl: true,
            postingText: true,
            match: true,
            language: true,
            frozen: true,
            profileId: true,
            documents: { select: { kind: true, units: true } },
          },
        });
        if (!application) return failure("That application no longer exists.");
        const doc = (kind: DocumentKind) => documentText(application.documents.find((document) => document.kind === kind)?.units);
        // The resume as edited: its title lines and its own parts are in its copy of the profile, once it has one.
        const profile = await profileOfApplication(application.frozen, application.profileId);
        const resume = resumeText(application.documents.find((document) => document.kind === DocumentKind.RESUME)?.units, profile, readFrozenCopy(application.frozen)?.added ?? [], application.language || "English");
        return text({
          id: application.id,
          title: application.title,
          company: application.company,
          role: application.role,
          location: application.location,
          mode: application.mode,
          salary: application.salary,
          status: statusInfo(application.status).label,
          posting_url: application.postingUrl || undefined,
          posting: application.postingText.slice(0, 20_000),
          match: application.match,
          resume,
          cover_letter: doc(DocumentKind.COVER_LETTER),
          link: linkTo(`/applications/${application.id}`),
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "get_posting",
      {
        title: "Read a posting",
        description:
          "The whole text of a job posting, from a search (search_id and number), one Dossier handed over (posting_id or paste_id) or a link (posting_url), to write an application from or score.",
        inputSchema: z.object({
          posting_id: postingSource.posting_id,
          paste_id: postingSource.paste_id,
          search_id: postingSource.search_id,
          number: postingSource.number,
          posting_url: postingSource.posting_url,
        }),
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async (input) => {
        const posting = await resolvePosting(input);
        if ("error" in posting) return failure(posting.error);
        return text({ url: posting.url || undefined, title: posting.title, company: posting.company, place: posting.place, text: posting.text });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "save_application",
      {
        title: "Save an application you wrote",
        description:
          "Saves a tailored resume and cover letter you wrote as a Draft application in Dossier, where the user can review, edit and download them as PDFs. " +
          "Give the posting (posting_id or paste_id when Dossier handed it over, search_id and number, posting_url or posting_text), its details, the resume (by the ids from get_profile) and the letter. " +
          "You choose what goes on the resume: list the projects that fit this job, and with section_items the items of the user's own sections that do. " +
          "A project you don't list, and an item you don't list once you give section_items, isn't on the resume: Dossier keeps it under “Left out”, where the user can put it back. " +
          "Every role stays, with its own bullets when you don't list it, so the work history has no gaps. " +
          "Only use facts from the profile. Nothing is sent. To change an application already saved, use update_application instead of saving it again.",
        inputSchema: z.object({
          ...postingSource,
          details: writtenDetailsSchema,
          resume: writtenResumeSchema,
          cover_letter: writtenLetterSchema,
          match: writtenMatchSchema.describe("What the posting asks for and whether the profile covers it, partly covers it, or has a gap; Dossier shows it as the application's match"),
          note: z.string().max(2000).optional().describe("What the user asked to stress, kept with the application"),
          profile: profileInput.describe("The profile from get_profile the resume was written from; the first when left out"),
        }),
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      async ({ details, resume, cover_letter, match, note, profile, ...source }) => {
        const chosen = await profileNamed(profile);
        if ("error" in chosen) return failure(chosen.error);
        const posting = await resolvePosting(source);
        if ("error" in posting) return failure(posting.error);
        const saved = await saveWrittenApplication({
          profileId: chosen.id,
          posting: posting.text.slice(0, 100_000),
          postingUrl: posting.url.slice(0, 2000),
          postingId: posting.postingId,
          details,
          resume,
          letter: cover_letter,
          match,
          note: note ?? "",
        });
        return text({
          application_id: saved.applicationId,
          status: "Draft",
          link: linkTo(`/applications/${saved.applicationId}`),
          check_these: saved.unverified.length > 0 ? saved.unverified : undefined,
          next: saved.unverified.length > 0 ? "Dossier marked names or numbers it couldn't find in the profile or posting; tell the user to check them." : undefined,
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "update_application",
      {
        title: "Change a draft application",
        description:
          "Replaces the resume, the cover letter or the match of a Draft application, for changes the user asks for after save_application. " +
          "Read it with get_application first and keep what the user changed by hand. Give only the parts that change, each whole, in save_application's form; the rest stays. " +
          "In a resume, a role, project or degree you don't name stays as it is; one the user added to this resume goes by the id get_application shows after its kind (experience:…, project:…, education:…). " +
          "Nothing is added to or removed from the documents: that's the user's to do in Dossier. " +
          "Only a Draft can be changed. Only use facts from the profile. Nothing is sent.",
        inputSchema: z.object({
          application_id: z.string().min(1).max(100),
          change: z.string().trim().min(1).max(200).describe("What the user asked to change, in a few words, e.g. 'Shorter first bullet'; shown in the document's history"),
          resume: writtenResumeSchema.optional(),
          cover_letter: writtenLetterSchema.optional(),
          // Without save_application's default: a match left out stays as it is.
          match: writtenMatchSchema.unwrap().optional(),
        }),
        annotations: { readOnlyHint: false, idempotentHint: true },
      },
      async ({ application_id, change, resume, cover_letter, match }) => {
        if (!resume && !cover_letter && !match) return failure("Give the resume, cover_letter or match to change.");
        const revised = await reviseWrittenApplication(application_id, { resume, letter: cover_letter, match, change });
        if ("error" in revised) return failure(revised.error);
        return text({
          application_id,
          status: "Draft",
          link: linkTo(`/applications/${application_id}`),
          check_these: revised.unverified.length > 0 ? revised.unverified : undefined,
          next: revised.unverified.length > 0 ? "Dossier marked names or numbers it couldn't find in the profile or posting; tell the user to check them." : undefined,
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "draft_application",
      {
        title: "Have Dossier draft an application",
        description:
          "Has Dossier's own AI model draft the application, only when an AI provider is set up in Dossier's settings. " +
          "Without one, write it yourself with get_profile, get_posting and save_application. Takes one to three minutes: follow it with check_draft.",
        inputSchema: z.object({
          ...postingSource,
          note: z.string().max(2000).optional().describe("Anything the documents should stress, in the user's words"),
          profile: profileInput.describe("The profile to write it from; the first when left out"),
        }),
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      async ({ note, profile, ...source }) => {
        if (!(await isAiUsable())) {
          return failure("Dossier has no AI model of its own set up. Write the application yourself: get_profile, get_posting, then save_application.");
        }
        const chosen = await profileNamed(profile);
        if ("error" in chosen) return failure(chosen.error);
        const posting = await resolvePosting(source);
        if ("error" in posting) return failure(posting.error);
        const jobId = await startJob(connectorDraftJob, {
          posting: posting.text.slice(0, 100_000),
          postingUrl: posting.url.slice(0, 2000),
          note: note ?? "",
          postingId: posting.postingId,
          profileId: chosen.id,
        });
        return text({ draft_id: jobId, status: "started", next: "Call check_draft with this draft_id in a minute or so." });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "check_draft",
      {
        title: "Check a draft",
        description: "How a draft from draft_application is coming along; once done, the new application's id and link.",
        inputSchema: z.object({ draft_id: z.string().min(1).max(100) }),
        annotations: { readOnlyHint: true },
      },
      async ({ draft_id }) => {
        const job = await getJob(draft_id);
        if (!job || job.type !== connectorDraftJob.type) return failure("There's no such draft.");
        if (job.status === "FAILED") return failure(job.error ?? "The draft couldn't be written.");
        if (job.status !== "DONE") return text({ draft_id, status: "working", step: job.step ?? "Starting", next: "Check again in a little while." });
        const result = connectorDraftJob.result.safeParse(job.result);
        if (!result.success) return failure("The draft finished, but its application couldn't be found.");
        return text({ draft_id, status: "done", application_id: result.data.applicationId, link: linkTo(`/applications/${result.data.applicationId}`) });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "mark_postings",
      {
        title: "Save or dismiss postings",
        description:
          "Saves postings to Positions' Saved, or dismisses them, as Positions' own buttons do, by their number in a search from search_jobs or more_jobs or by posting_id. " +
          "A dismissed posting stays out of later searches and the job agent's finds, and its text is cleared; the user can bring it back from Positions' Dismissed tab, and its text is fetched again when it's opened. " +
          "A dismissal can carry a short reason, such as 'agency role', which the Dismissed tab shows and bringing it back clears. " +
          "Nothing is deleted. Up to 20 at a time.",
        inputSchema: z.object({
          action: z.enum(["save", "dismiss"]),
          postings: z
            .array(
              z.object({
                posting_id: z.string().max(100).optional(),
                search_id: z.string().max(100).optional(),
                number: z.number().int().min(1).optional(),
                reason: z.string().max(DISMISS_REASON_MAX).optional().describe("Why this one is dismissed, in place of the reason for all"),
              }),
            )
            .min(1)
            .max(20)
            .describe("Each by posting_id, or by search_id and its number in that search"),
          reason: z.string().max(DISMISS_REASON_MAX).optional().describe("Why they're dismissed, a few words; only with dismiss"),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      },
      async ({ action, postings, reason }) => {
        const changed: { posting_id: string; title: string; company: string; reason?: string }[] = [];
        const problems: string[] = [];
        for (const [index, ref] of postings.entries()) {
          const found = await markedPosting(ref);
          if ("error" in found) {
            problems.push(`Posting ${index + 1}: ${found.error}`);
            continue;
          }
          if (action === "save") await savePosting(found.posting);
          else await dismissPosting(found.posting, ref.reason ?? reason ?? "");
          const row = await prisma.posting.findUniqueOrThrow({
            where: { source_externalId: { source: found.posting.source, externalId: found.posting.externalId } },
            select: { id: true, dismissReason: true },
          });
          changed.push({ posting_id: row.id, title: found.posting.title, company: found.posting.company, reason: row.dismissReason || undefined });
        }
        if (changed.length === 0) return failure(problems.join(" "));
        return text({
          [action === "save" ? "saved" : "dismissed"]: changed,
          problems: problems.length > 0 ? problems : undefined,
          undo: action === "dismiss" ? "Each can be brought back from the Dismissed tab in Positions." : undefined,
          link: linkTo(action === "save" ? "/jobs?show=saved" : "/jobs?show=dismissed"),
        });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "track_application",
      {
        title: "Add an application without documents",
        description:
          "Adds an application to keep track of, at any stage, as New application's Just track it does: no resume or cover letter is written, and Dossier's AI isn't used. " +
          "Give the company or the role, where it stands (not_sent for one the user hasn't applied to yet, or a later status), the day it was sent when it was, and the posting when there is one " +
          "(posting_id, search_id and number, paste_id, posting_url or posting_text; none is fetched). One started from a posting in Positions shows there as applied for. " +
          "To have documents written, use save_application or draft_application instead.",
        inputSchema: z.object({
          company: z.string().trim().max(200).optional().describe("The employer; the posting's when left out"),
          role: z.string().trim().max(200).optional().describe("The job's title; the posting's when left out"),
          stands: z.enum(TRACK_STANDS).describe("not_sent (a Draft), sent, screening, interview, offer, accepted, rejected or declined"),
          sent_on: z.iso.date().optional().describe("The day it was sent, 2026-12-01; needed unless it's not_sent"),
          apply_by: z.iso.date().optional().describe("The day to apply by, for one not sent yet"),
          note: z.string().max(5000).optional().describe("A private note to keep with it"),
          ...postingSource,
          profile: profileInput,
        }),
        annotations: { readOnlyHint: false, openWorldHint: false },
      },
      async ({ company, role, stands, sent_on, apply_by, note, profile, ...source }) => {
        const chosen = await profileNamed(profile);
        if ("error" in chosen) return failure(chosen.error);
        const posting = await trackedPosting(source);
        if ("error" in posting) return failure(posting.error);
        const named = { company: company?.trim() || posting.company?.trim() || "", role: role?.trim() || posting.title?.trim() || "" };
        if (!named.company && !named.role) return failure("Give the company or the role.");
        const status = stands === "not_sent" ? ApplicationStatus.DRAFT : (stands.toUpperCase() as ApplicationStatus);
        if (status !== ApplicationStatus.DRAFT) {
          if (!sent_on) return failure("Give the day it was sent as sent_on, or stands: not_sent.");
          // A day ahead allows for time zones east of the server's.
          if (Date.parse(`${sent_on}T00:00:00Z`) > Date.now() + 24 * 60 * 60 * 1000) return failure("The day it was sent can't be in the future.");
        }
        const applicationId = await createTrackedApplication({
          ...named,
          posting: posting.text,
          postingUrl: posting.url,
          status,
          sentOn: status === ApplicationStatus.DRAFT ? null : sent_on,
          deadline: status === ApplicationStatus.DRAFT ? (apply_by ?? null) : null,
          note: note ?? "",
          profileId: chosen.id,
          postingId: posting.postingId,
        });
        return text({ application_id: applicationId, status: statusInfo(status).label, documents: "none", link: linkTo(`/applications/${applicationId}`) });
      },
    ),
  );

  tools.push(
    server.registerTool(
      "set_application_status",
      {
        title: "Move an application",
        description: "Changes an application's status, e.g. to SENT once the user has applied, or INTERVIEW. It only records the change; nothing is sent.",
        inputSchema: z.object({ id: z.string().min(1).max(100), status: z.enum(ApplicationStatus) }),
        annotations: { readOnlyHint: false, idempotentHint: true },
      },
      async ({ id, status }) => {
        // A job agent draft waiting for review is approved first, as moving it on the Agent screen does.
        if (status !== ApplicationStatus.DRAFT) {
          const pending = await prisma.agentCandidate.findFirst({ where: { applicationId: id, application: { awaitingReview: true } }, select: { id: true } });
          if (pending) await approveCandidate(pending.id);
        }
        const result = await applyStatusChange(prisma, id, status);
        if (result.outcome === "not-found") return failure("That application no longer exists.");
        return text({ id, status: statusInfo(status).label, changed: result.outcome !== "unchanged" });
      },
    ),
  );

  // A read-only personal token (E38-5): only the tools marked as reading, so one that writes can't be called.
  if (readOnly) for (const tool of tools) if (tool.annotations?.readOnlyHint !== true) tool.remove();
  return server;
}
