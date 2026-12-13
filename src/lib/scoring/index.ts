import "server-only";

import { AiError } from "@/lib/ai/errors";
import { fitFromAnswers, type PostingFit } from "@/lib/fit";
import { loadSettings, saveSettings } from "@/lib/settings-data";

import { loadScoringConfig, type ScoringConfig } from "./config";
import { SCORING_MODELS } from "./models";
import type { ScoringPosting, ScoringProfile } from "./questions";
import type { Scorer } from "./scorers";

export { loadScoringProfile } from "./profile";

// Scoring a posting against a profile (#208, #274, E25): the scoring model
// Settings → Scoring chose answers the engine's questions, and Dossier adds
// the answers up with the weights and caps (factors.ts). Positions' Score,
// New application's score and the job agent all come here.

/** Scores one posting against one profile; `scoredWith` is kept with the score (PostingScore). */
export type PostingScorer = (posting: ScoringPosting, profile: ScoringProfile, signal: AbortSignal) => Promise<{ data: PostingFit; scoredWith: string }>;

/** Why postings can't be scored, in words, or null when the chosen scoring model is set up. */
export async function scoringProblem(config?: ScoringConfig): Promise<string | null> {
  const settled = config ?? (await loadScoringConfig());
  return SCORING_MODELS[settled.scorer].problem(settled);
}

/**
 * The scoring model Settings → Scoring chose, set up once for any number of
 * postings. Fails as an AiError when it isn't set up.
 */
export async function loadPostingScorer(): Promise<PostingScorer> {
  const config = await loadScoringConfig();
  const answer = await SCORING_MODELS[config.scorer].load(config);
  // Whether the last score failed because its model couldn't be reached (E37-2). Settings says so until a score
  // works again; kept here so a run of scores writes it once, not once a posting.
  let unreachable = (await loadSettings()).scoringUnreachable !== null;
  return async (posting, profile, signal) => {
    try {
      const { answers, scoredWith } = await answer(posting, profile, signal);
      if (unreachable) {
        unreachable = false;
        await saveSettings({ scoringUnreachable: null });
      }
      return { data: fitFromAnswers(answers), scoredWith };
    } catch (error) {
      if (error instanceof AiError && error.kind === "unreachable") {
        unreachable = true;
        await saveSettings({ scoringUnreachable: { at: new Date().toISOString(), message: error.message } });
      }
      throw error;
    }
  };
}

/** "Test connection" for a scoring model (E25-2): one short question, timed. */
export async function testScorer(scorer: Scorer, timeoutMs: number): Promise<{ connected: true; model: string; seconds: number } | { connected: false; message: string }> {
  const config = await loadScoringConfig();
  const problem = await SCORING_MODELS[scorer].problem(config);
  if (problem) return { connected: false, message: problem };
  const started = performance.now();
  try {
    const { model } = await SCORING_MODELS[scorer].test(config, timeoutMs);
    // The model in use answers again: what the last score ran into is over.
    if (scorer === config.scorer) await saveSettings({ scoringUnreachable: null });
    return { connected: true, model, seconds: Math.round((performance.now() - started) / 100) / 10 };
  } catch (error) {
    if (error instanceof AiError) return { connected: false, message: error.message };
    throw error;
  }
}
