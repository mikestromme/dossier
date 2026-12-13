import "server-only";

import { AiProvider } from "@/generated/prisma/enums";
import { env, type Env } from "@/lib/env";
import { decryptSecret, SCORING_AI_KEY, SecretUnreadable, secretState, type SecretKind } from "@/lib/secrets";
import type { SettingsData } from "@/lib/settings";
import { loadSettings } from "@/lib/settings-data";

import { API_KEY_UNREADABLE, ApiKeyUnreadable, apiKeyState, decryptApiKey } from "./api-key";
import type { Thinking } from "./provider-options";
import { DEFAULT_TIMEOUT_SECONDS, type AiSettingsView, type KeyState } from "./provider-options";

// Which provider to use and how to reach it (E6-1): what's saved in Settings,
// or else the DOSSIER_AI_* variables, or else the defaults below.

export type AiConfig = {
  provider: AiProvider;
  baseUrl: string;
  model: string | null;
  apiKey: string | null;
  /** Why the saved key can't be used, e.g. DOSSIER_SECRET changed. */
  apiKeyProblem: string | null;
  timeoutMs: number;
  /** Whether the model may think first (E37-7); missing is as the server decides. */
  thinking?: Thinking;
};

const PROVIDER_DEFAULTS: Record<AiProvider, { baseUrl: string; model: string | null; timeoutSeconds: number }> = {
  [AiProvider.LOCAL]: { baseUrl: "http://localhost:11434", model: null, timeoutSeconds: DEFAULT_TIMEOUT_SECONDS.local },
  [AiProvider.OPENAI]: { baseUrl: "https://api.openai.com/v1", model: null, timeoutSeconds: DEFAULT_TIMEOUT_SECONDS.hosted },
  [AiProvider.ANTHROPIC]: { baseUrl: "https://api.anthropic.com", model: "claude-sonnet-5-5", timeoutSeconds: DEFAULT_TIMEOUT_SECONDS.hosted },
  [AiProvider.MISTRAL]: { baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-2603", timeoutSeconds: DEFAULT_TIMEOUT_SECONDS.hosted },
  [AiProvider.LMSTUDIO]: { baseUrl: "http://host.docker.internal:1234", model: null, timeoutSeconds: DEFAULT_TIMEOUT_SECONDS.local },
};

const FROM_ENV: Record<NonNullable<Env["DOSSIER_AI_PROVIDER"]>, AiProvider> = {
  local: AiProvider.LOCAL,
  openai: AiProvider.OPENAI,
  anthropic: AiProvider.ANTHROPIC,
  mistral: AiProvider.MISTRAL,
  lmstudio: AiProvider.LMSTUDIO,
};

type SavedSettings = {
  provider: AiProvider | null;
  baseUrl: string | null;
  model: string | null;
  apiKeyEnc: string | null;
  /** Missing in tests that predate it. */
  aiTimeoutSeconds?: number | null;
  aiThinking?: Thinking;
};

type AiEnv = Pick<
  Env,
  "DOSSIER_AI_PROVIDER" | "DOSSIER_AI_URL" | "DOSSIER_AI_MODEL" | "DOSSIER_AI_KEY" | "DOSSIER_AI_TIMEOUT_SECONDS"
>;

/**
 * Settings win once a provider is saved there; until then the environment
 * decides. The two are never mixed, except that an env key still serves a
 * saved provider of the same kind, on the same server, that has no key of
 * its own. A timeout saved in Settings counts for any provider, before
 * DOSSIER_AI_TIMEOUT_SECONDS.
 */
export function resolveAiConfig(saved: SavedSettings | null, source: AiEnv, secret?: string): AiConfig {
  const envProvider = source.DOSSIER_AI_PROVIDER ? FROM_ENV[source.DOSSIER_AI_PROVIDER] : null;
  const useSaved = Boolean(saved?.provider);
  const provider = (useSaved ? saved!.provider : envProvider) ?? AiProvider.LOCAL;
  const defaults = PROVIDER_DEFAULTS[provider];

  let apiKey: string | null = null;
  let apiKeyProblem: string | null = null;
  if (useSaved && saved!.apiKeyEnc) {
    try {
      apiKey = decryptApiKey(saved!.apiKeyEnc, secret);
    } catch (error) {
      if (!(error instanceof ApiKeyUnreadable)) throw error;
      apiKeyProblem = API_KEY_UNREADABLE;
    }
  } else if (!useSaved || (envProvider === provider && sameServer(provider, saved!.baseUrl, source.DOSSIER_AI_URL))) {
    apiKey = source.DOSSIER_AI_KEY ?? null;
  }

  return {
    provider,
    baseUrl: (useSaved ? saved!.baseUrl : source.DOSSIER_AI_URL) || defaults.baseUrl,
    model: (useSaved ? saved!.model : source.DOSSIER_AI_MODEL) || defaults.model,
    apiKey,
    apiKeyProblem,
    // Settings → AI provider's timeout, whichever provider (public issue 118).
    timeoutMs: (saved?.aiTimeoutSeconds ?? source.DOSSIER_AI_TIMEOUT_SECONDS ?? defaults.timeoutSeconds) * 1000,
    // And its Thinking setting (E37-7), which the providers it doesn't apply to leave aside.
    ...(saved?.aiThinking === "off" ? { thinking: "off" as const } : {}),
  };
}

/**
 * Whether two addresses of a provider are the same server (scheme, host and
 * port), so a key for one may go to the other: another path is the same
 * server, another host isn't. Empty means the provider's default address.
 */
export function sameServer(provider: AiProvider, a: string | null | undefined, b: string | null | undefined): boolean {
  const origin = (address: string | null | undefined) => {
    const url = address?.trim() || PROVIDER_DEFAULTS[provider].baseUrl;
    return URL.canParse(url) ? new URL(url).origin : null;
  };
  const left = origin(a);
  return left !== null && left === origin(b);
}

/**
 * What a model of its own can be set for (E37-6; public issue 170, from AbineshDev01's pull request 171): scoring,
 * for now. Each purpose keeps its own provider, address, model and key in the settings, the key encrypted for it
 * only, and uses the main provider while it has none. Another purpose, such as the job agent's drafts, is one more
 * entry here with its four settings: resolving, loading, the settings view and the key's ending all go by purpose.
 */
export const AI_PURPOSES = {
  scoring: { provider: "scoringProvider", baseUrl: "scoringBaseUrl", model: "scoringModel", key: "scoringApiKeyEnc", secret: SCORING_AI_KEY },
} as const satisfies Record<string, { provider: keyof SettingsData; baseUrl: keyof SettingsData; model: keyof SettingsData; key: keyof SettingsData; secret: SecretKind }>;
export type AiPurpose = keyof typeof AI_PURPOSES;

/** The settings a purpose's own provider is kept in. */
type PurposeSettings<P extends AiPurpose = AiPurpose> = Pick<SettingsData, (typeof AI_PURPOSES)[P]["provider" | "baseUrl" | "model" | "key"]>;

/** A purpose's own provider as saved; its provider is null while it uses the main one. */
export function savedFor(purpose: AiPurpose, saved: PurposeSettings): { provider: AiProvider | null; baseUrl: string | null; model: string | null; apiKeyEnc: string | null } {
  const names = AI_PURPOSES[purpose];
  return { provider: saved[names.provider], baseUrl: saved[names.baseUrl], model: saved[names.model], apiKeyEnc: saved[names.key] };
}

/**
 * The provider a purpose uses: the one saved for it, else the main one. Its
 * own provider never takes the main provider's key, so DOSSIER_AI_KEY can't
 * reach another server, and shares the main timeout.
 */
export function resolveAiConfigFor(purpose: AiPurpose, saved: PurposeSettings, main: AiConfig, secret?: string): AiConfig {
  const own = savedFor(purpose, saved);
  if (!own.provider) return main;
  const defaults = PROVIDER_DEFAULTS[own.provider];
  let apiKey: string | null = null;
  let apiKeyProblem: string | null = null;
  if (own.apiKeyEnc) {
    try {
      apiKey = decryptSecret(AI_PURPOSES[purpose].secret, own.apiKeyEnc, secret);
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error;
      apiKeyProblem = API_KEY_UNREADABLE;
    }
  }
  // The timeout and the Thinking setting are the main provider's: they're about how Dossier asks, not whom.
  return { provider: own.provider, baseUrl: own.baseUrl || defaults.baseUrl, model: own.model || defaults.model, apiKey, apiKeyProblem, timeoutMs: main.timeoutMs, ...(main.thinking ? { thinking: main.thinking } : {}) };
}

/** The AI configuration in effect right now. */
export async function loadAiConfig(): Promise<AiConfig> {
  return resolveAiConfig(await loadSettings(), env);
}

/**
 * The AI settings as the settings screen shows them: what's in effect,
 * whether it comes from Settings or DOSSIER_AI_*, and never the key.
 */
export async function loadAiSettingsView(): Promise<AiSettingsView> {
  const saved = await loadSettings();
  const config = resolveAiConfig(saved, env);
  const model = config.model ?? "";
  const test = saved.aiTest;
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    model,
    keyState: keyStateOf(saved, config),
    keyEnding: keyEnding(saved),
    // The last connection test, if it tested what's chosen now (E34-1).
    test: test && test.provider === config.provider && test.baseUrl === config.baseUrl && test.model === model ? { at: test.at, ok: test.ok, seconds: test.seconds, error: test.error } : null,
    timeoutSeconds: saved.aiTimeoutSeconds,
    envTimeoutSeconds: env.DOSSIER_AI_TIMEOUT_SECONDS ?? null,
    thinking: saved.aiThinking,
  };
}

/** The configuration a purpose uses: its own provider if one is set, else the main one. */
export async function loadAiConfigFor(purpose: AiPurpose): Promise<AiConfig> {
  const saved = await loadSettings();
  return resolveAiConfigFor(purpose, saved, resolveAiConfig(saved, env));
}

/** A purpose's own provider as the settings screen shows it, or null while it has none. No connection test is kept for it. */
export async function loadAiSettingsViewFor(purpose: AiPurpose): Promise<AiSettingsView | null> {
  const saved = await loadSettings();
  const own = savedFor(purpose, saved);
  if (!own.provider) return null;
  const config = resolveAiConfigFor(purpose, saved, resolveAiConfig(saved, env));
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model ?? "",
    keyState: secretState(AI_PURPOSES[purpose].secret, own.apiKeyEnc),
    keyEnding: keyEndingFor(purpose, own.apiKeyEnc),
    test: null,
    timeoutSeconds: saved.aiTimeoutSeconds,
    envTimeoutSeconds: env.DOSSIER_AI_TIMEOUT_SECONDS ?? null,
  };
}

/** Like keyEnding, for the key of a purpose's own provider. */
export function keyEndingFor(purpose: AiPurpose, stored: string | null): string | null {
  if (!stored) return null;
  try {
    const key = decryptSecret(AI_PURPOSES[purpose].secret, stored);
    return key.length >= 12 ? key.slice(-4) : null;
  } catch {
    return null;
  }
}

/**
 * A saved key's last four characters (ST4), decrypted here so the key
 * itself never leaves the server; null when none is saved, it can't be
 * read, or it's too short to show any of.
 */
export function keyEnding(saved: { provider: AiProvider | null; apiKeyEnc: string | null }): string | null {
  if (!saved.provider || !saved.apiKeyEnc) return null;
  try {
    const key = decryptApiKey(saved.apiKeyEnc);
    return key.length >= 12 ? key.slice(-4) : null;
  } catch {
    return null;
  }
}

/** Whether a key is in play for the provider in effect, and where it comes from. */
export function keyStateOf(saved: { provider: AiProvider | null; apiKeyEnc: string | null } | null, config: AiConfig): KeyState {
  if (saved?.provider && saved.apiKeyEnc) return apiKeyState(saved.apiKeyEnc);
  return config.apiKey ? "env" : "none";
}

/** Whether an AI provider has been chosen, in Settings or with DOSSIER_AI_PROVIDER. */
export async function isAiConfigured(): Promise<boolean> {
  if (env.DOSSIER_AI_PROVIDER) return true;
  return Boolean((await loadSettings()).provider);
}

/**
 * Whether Dossier's own AI model can be called: a provider with its model,
 * and a key for the hosted ones that always need one. Without it, and with
 * the Claude connector on, the AI buttons hand the work to Claude chat
 * (src/lib/connector/handoff.ts, #221).
 */
export async function isAiUsable(): Promise<boolean> {
  if (!(await isAiConfigured())) return false;
  const config = await loadAiConfig();
  if (!config.model || config.apiKeyProblem) return false;
  const needsKey = config.provider === AiProvider.ANTHROPIC || config.provider === AiProvider.MISTRAL;
  return !needsKey || Boolean(config.apiKey);
}
