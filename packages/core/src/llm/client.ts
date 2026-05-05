import { ChatClient, ChatMessage, ToolDefinition, LLMResponse, Config } from "../types.js";
import { createOpenAIProvider } from "./openai.js";
import { createAnthropicProvider } from "./anthropic.js";

const DEFAULT_MODELS: Record<string, string> = {
  openai: "gpt-4o",
  anthropic: "claude-sonnet-4-20250514",
  ollama: "qwen2.5-coder:32b",
  llamacpp: "default",
};

const DEFAULT_URLS: Record<string, string> = {
  ollama: "http://127.0.0.1:11434/v1/chat/completions",
  llamacpp: "http://127.0.0.1:8080/v1/chat/completions",
};

export async function createClient(config: Config): Promise<ChatClient> {
  const model = config.model || DEFAULT_MODELS[config.provider];

  switch (config.provider) {
    case "openai":
      return createOpenAIProvider(model, config.apiKey, config.apiUrl);
    case "anthropic":
      return createAnthropicProvider(model, config.apiKey);
    case "ollama":
      return createOpenAIProvider(model, undefined, config.apiUrl || DEFAULT_URLS.ollama);
    case "llamacpp":
      return createOpenAIProvider(model, undefined, config.apiUrl || DEFAULT_URLS.llamacpp);
    default:
      throw new Error(`Unknown provider: ${config.provider}`);
  }
}

export function getDefaultModel(provider: string): string {
  return DEFAULT_MODELS[provider] || "gpt-4o";
}
