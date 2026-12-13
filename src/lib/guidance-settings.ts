import "server-only";

import { GUIDANCE, GUIDANCE_MAX, type GuidanceKey } from "@/lib/ai/guidance";
import { loadSettings, saveSettings } from "@/lib/settings-data";

// The guidance the user changed (E39-2), in Settings: one set for the
// install. A text that says what Dossier's own says, or nothing, isn't a
// change, and isn't kept.

/** A changed text is too long to keep (plan, P6). */
export class GuidanceTooLong extends Error {
  constructor(public readonly length: number) {
    super(`That's ${length.toLocaleString("en-US")} characters. Keep it under ${GUIDANCE_MAX.toLocaleString("en-US")}, so the prompt still fits a small model with your profile and the posting.`);
  }
}

/**
 * Keeps the user's text for a prompt's guidance, with the version of
 * Dossier's own it was made from. Says whether it's a change: a text that's
 * empty or the same as Dossier's own goes back to it.
 */
export async function saveGuidance(key: GuidanceKey, text: string): Promise<boolean> {
  const own = text.trim();
  if (own.length > GUIDANCE_MAX) throw new GuidanceTooLong(own.length);
  if (!own || own === GUIDANCE[key].text.trim()) {
    await restoreGuidance(key);
    return false;
  }
  const { guidance } = await loadSettings();
  await saveSettings({ guidance: { ...guidance, [key]: { text: own, from: GUIDANCE[key].version } } });
  return true;
}

/** "Restore default": Dossier's own text again, as it is in this version. */
export async function restoreGuidance(key: GuidanceKey): Promise<void> {
  const { guidance } = await loadSettings();
  if (!(key in guidance)) return;
  const rest = Object.fromEntries(Object.entries(guidance).filter(([entry]) => entry !== key));
  await saveSettings({ guidance: rest });
}
