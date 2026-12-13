import { AiProvider } from "@/generated/prisma/enums";

import { AiError } from "./errors";
import type { AIProvider } from "./provider";
import { providerOption } from "./provider-options";

// "Couldn't reach the server" reads as if Dossier itself were down (public
// issue 184). When the AI provider can't be reached, the message names it
// and its address, and says where to change it. The words are Dossier's own:
// nothing the server said, or failed to say, is repeated.

/** An address as people know it: no key or password in it, no query, no trailing slash. */
export function shownAddress(baseUrl: string): string {
  if (!URL.canParse(baseUrl)) return baseUrl.trim().replace(/\/+$/, "");
  const url = new URL(baseUrl);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

const WHAT_TO_CHECK: Record<AiProvider, string> = {
  [AiProvider.LOCAL]: "Check that Ollama or llama.cpp is running there",
  [AiProvider.LMSTUDIO]: "Check that its server is running (Developer tab) and, with Dossier in Docker, that Serve on Local Network is on",
  [AiProvider.OPENAI]: "Check the address and that the server is running",
  [AiProvider.ANTHROPIC]: "Check that Dossier's server can reach the internet",
  [AiProvider.MISTRAL]: "Check that Dossier's server can reach the internet",
};

/** "your Local model", "LM Studio", "the OpenAI-compatible server", "Anthropic". */
const CALLED: Record<AiProvider, string> = {
  [AiProvider.LOCAL]: "your Local model",
  [AiProvider.LMSTUDIO]: providerOption(AiProvider.LMSTUDIO).name,
  [AiProvider.OPENAI]: "the OpenAI-compatible server",
  [AiProvider.ANTHROPIC]: providerOption(AiProvider.ANTHROPIC).name,
  [AiProvider.MISTRAL]: providerOption(AiProvider.MISTRAL).name,
};

/** What to say when `provider` at `baseUrl` can't be reached. */
export function unreachableMessage(provider: AiProvider, baseUrl: string): string {
  return `Couldn't reach ${CALLED[provider]} at ${shownAddress(baseUrl)}. ${WHAT_TO_CHECK[provider]}, or pick another provider in Settings → AI provider.`;
}

/** `provider`, saying which provider and address it is when it can't be reached. */
export function namedWhenUnreachable(provider: AIProvider, which: AiProvider, baseUrl: string): AIProvider {
  const named = (error: unknown): never => {
    throw error instanceof AiError && error.kind === "unreachable" ? new AiError("unreachable", unreachableMessage(which, baseUrl), error.detail) : error;
  };
  return {
    kind: provider.kind,
    model: provider.model,
    complete: ((request: Parameters<AIProvider["complete"]>[0]) => provider.complete(request).catch(named)) as AIProvider["complete"],
    listModels: (signal) => provider.listModels(signal).catch(named),
    test: (signal) => provider.test(signal).catch(named),
  };
}
