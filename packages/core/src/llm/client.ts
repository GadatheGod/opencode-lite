import { ChatClient, ChatMessage, ToolDefinition, LLMResponse, Config } from "../types.js";
import { createOpenAIProvider } from "./openai.js";
import { createAnthropicProvider } from "./anthropic.js";

const DEFAULT_MODELS: Record<string, string> = {
  openai: "gpt-4o",
  anthropic: "claude-sonnet-4-20250514",
};

export async function createClient(config: Config): Promise<ChatClient> {
  const model = config.model || DEFAULT_MODELS[config.provider];

  switch (config.provider) {
    case "openai":
      return createOpenAIProvider(model, config.apiKey, config.apiUrl);
    case "anthropic":
      return createAnthropicProvider(model, config.apiKey);
    default:
      throw new Error(`Unknown provider: ${config.provider}`);
  }
}

export function getDefaultModel(provider: string): string {
  return DEFAULT_MODELS[provider] || "gpt-4o";
}
