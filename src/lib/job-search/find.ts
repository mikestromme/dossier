import "server-only";

import { credentialsFor, enabledPortals, loadJobSearchConfig, requestContext } from "./config";
import { loadSettings } from "@/lib/settings-data";

import { excludedEmployer } from "./employers";
import { JobSearchError } from "./errors";
import { postingDetails, searchPostings } from "./index";
import { isJobSource, type FoundPosting, type JobSource, type SearchPage, type SearchProblem, type SearchQuery } from "./search";

// Asking a job source from Find jobs (E14-6): a page of postings, or what
// went wrong in words for the screen. Kept searches are in
// src/lib/posting-searches.ts.

/**
 * One page for `query` from `source`, the one chosen in Settings unless
 * given (a kept search goes on with the source it ran on).
 */
export async function askSource(
  query: SearchQuery,
  { source, next = null }: { source?: JobSource; next?: string | null } = {},
): Promise<({ ok: true; source: JobSource } & SearchPage) | SearchProblem> {
  const config = await loadJobSearchConfig();
  const from = source ?? enabledPortals(config)[0];
  if (!from) return { ok: false, problem: "off", message: "Switch on a portal in Settings → Job search first." };
  if (!query.country) return { ok: false, problem: "no-country", message: "Choose a country to search in." };
  try {
    const page = await searchPostings(from, credentialsFor(config, from), query, next, requestContext(from));
    // Employers the user leaves out (#236) never enter Positions, so nothing is scored for them. Applied here, to what
    // the portal answered or the cache kept, so a change to the list counts from the next search on.
    const { excludedEmployers } = await loadSettings();
    const postings = excludedEmployers.length > 0 ? page.postings.filter((posting) => !excludedEmployer(posting.company, excludedEmployers)) : page.postings;
    const employers = page.postings.length - postings.length;
    return { ok: true, source: from, ...page, postings, ...(employers > 0 ? { employers } : {}) };
  } catch (error) {
    if (error instanceof JobSearchError) return { ok: false, problem: error.problem, message: error.message };
    throw error;
  }
}

/**
 * The whole text of a posting, from its own source (which may no longer be
 * the one chosen, for a saved posting); null when it can't be had.
 */
export async function fullText(posting: FoundPosting): Promise<string | null> {
  if (posting.complete) return posting.description;
  // Read first: it makes the portals the user added known (E23-3). A source that's no longer listed (#269) can't be asked.
  const config = await loadJobSearchConfig();
  if (!isJobSource(posting.source)) return null;
  try {
    return await postingDetails(posting.source, credentialsFor(config, posting.source), posting, requestContext(posting.source));
  } catch (error) {
    if (error instanceof JobSearchError) return null;
    throw error;
  }
}
