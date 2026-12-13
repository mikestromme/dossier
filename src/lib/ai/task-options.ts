import "server-only";

import { loadSettings } from "@/lib/settings-data";

import { changedGuidance } from "./guidance";

import type { TaskOptions } from "./tasks";

/** The AI behaviour saved in Settings (SET-3, SET-4, SET-7), for running a task, with the guidance the user changed (E39-2). */
export async function loadTaskOptions(): Promise<Omit<TaskOptions, "signal">> {
  const { creativity, strict, docLanguage, guidance } = await loadSettings();
  // Null follows the posting's language.
  return { creativity, strict, language: docLanguage, guidance: changedGuidance(guidance) };
}
