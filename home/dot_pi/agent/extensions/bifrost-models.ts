import { readFileSync } from "node:fs";

// Pi has no built-in gateway discovery, so list the Bifrost key's models here.
// Chezmoi renders the key into Pi's private models.json, so this file holds no secret.
const config = JSON.parse(readFileSync(new URL("../models.json", import.meta.url), "utf8"));
const { apiKey, baseUrl } = config.providers.bifrost;
// Bifrost prices in USD per token. Pi uses USD per million tokens.
const perMillion = (value = "0") => Number(value) * 1_000_000;

const load = async (signal: AbortSignal) => {
  const response = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  });
  if (!response.ok) throw new Error(`bifrost models: ${response.status}`);
  const { data } = await response.json();
  // Virtual keys also grant each cloud rule's fallback targets; list only the cloud/ and local/ aliases.
  return data
    .filter((model) => model.id.startsWith("cloud/") || model.id.startsWith("local/"))
    .map((model) => ({
      id: model.id,
      name: model.normalized_name ?? model.name ?? model.id,
      reasoning: true,
      // Local Qwen rejects Pi's default level, medium. Without it, Pi uses high.
      thinkingLevelMap: model.id.startsWith("local/") ? { medium: null } : undefined,
      input: ["text", "image"].filter(
        (kind) => model.architecture?.input_modalities?.includes(kind) ?? kind === "text",
      ),
      cost: {
        input: perMillion(model.pricing?.prompt),
        output: perMillion(model.pricing?.completion),
        cacheRead: perMillion(model.pricing?.input_cache_read),
        cacheWrite: perMillion(model.pricing?.input_cache_write),
      },
      contextWindow: model.context_length ?? 131_072,
      maxTokens: model.max_output_tokens ?? 65_536,
    }));
};

export default async function (pi) {
  const models = await load(AbortSignal.timeout(5000)).catch((error) => {
    console.error(error);
    return [];
  });
  pi.registerProvider("bifrost", {
    name: "Bifrost",
    baseUrl,
    apiKey,
    api: "openai-completions",
    models,
    refreshModels: ({ allowNetwork, signal }) => (allowNetwork ? load(signal) : models),
  });
}
