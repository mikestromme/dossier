import "server-only";

import type { AiProvider } from "@/generated/prisma/enums";
import { applySecretChange, secretState } from "@/lib/secrets";
import type { SettingsData } from "@/lib/settings";
import { loadSettings, saveSettings } from "@/lib/settings-data";

import { AI_PURPOSES, keyEndingFor, loadAiConfigFor, sameServer, savedFor, type AiPurpose } from "./config";
import { AiError } from "./errors";
import { createProvider } from "./index";

// Saving, listing and testing the provider a purpose has for itself (E37-6;
// public issue 170, from AbineshDev01's pull request 171), by purpose, so
// Settings' actions for scoring are one line each and another purpose gets
// the same with no new mechanism. Its key follows the main one's rules: kept
// for another path or model on the same server, removed for another host or
// provider, and never shown again.

type KeyChange = { action: "set"; value: string } | { action: "clear" };

/** Whether a purpose's key is saved, and its last four characters. */
async function keyOf(purpose: AiPurpose) {
  const { apiKeyEnc } = savedFor(purpose, await loadSettings());
  return { keyState: secretState(AI_PURPOSES[purpose].secret, apiKeyEnc), keyEnding: keyEndingFor(purpose, apiKeyEnc) };
}

/** Saves a purpose's own provider, or turns it off with null, which forgets its address, model and key. */
export async function saveProviderFor(purpose: AiPurpose, { provider, baseUrl, model }: { provider: AiProvider | null; baseUrl: string; model: string }) {
  const names = AI_PURPOSES[purpose];
  const current = savedFor(purpose, await loadSettings());
  const keepsKey = provider !== null && current.provider === provider && sameServer(provider, current.baseUrl, baseUrl);
  await saveSettings({
    [names.provider]: provider,
    [names.baseUrl]: provider && baseUrl ? baseUrl : null,
    [names.model]: provider && model ? model : null,
    ...(keepsKey ? {} : { [names.key]: null }),
  } as Partial<SettingsData>);
  const keyRemoved = provider !== null && current.provider === provider && !keepsKey && current.apiKeyEnc !== null;
  return { ...(await keyOf(purpose)), ...(keyRemoved ? { keyRemoved } : {}) };
}

/** Saves the key of a purpose's own provider, encrypted for it only, or removes it. A key means the purpose has its own provider. */
export async function saveKeyFor(purpose: AiPurpose, { provider, change }: { provider: AiProvider; change: KeyChange }) {
  const names = AI_PURPOSES[purpose];
  const current = savedFor(purpose, await loadSettings());
  await saveSettings({
    [names.key]: applySecretChange(names.secret, current.apiKeyEnc, change),
    ...(current.provider ? {} : { [names.provider]: provider }),
  } as Partial<SettingsData>);
  return keyOf(purpose);
}

/** The models the server of a purpose's provider offers. */
export async function listModelsFor(purpose: AiPurpose) {
  try {
    const provider = createProvider(await loadAiConfigFor(purpose));
    return { models: await provider.listModels(AbortSignal.timeout(15_000)), problem: null };
  } catch (error) {
    if (error instanceof AiError) return { models: [], problem: error.message };
    throw error;
  }
}

/** "Test connection" for a purpose's provider; unlike the main one's, nothing is kept. */
export async function testConnectionFor(purpose: AiPurpose, timeoutMs: number) {
  const at = new Date().toISOString();
  try {
    const config = await loadAiConfigFor(purpose);
    const { model, latencyMs } = await createProvider({ ...config, timeoutMs: Math.min(config.timeoutMs, timeoutMs) }).test();
    return { connected: true as const, model, seconds: Math.round(latencyMs / 100) / 10, at };
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    return { connected: false as const, message: error.message, at };
  }
}
