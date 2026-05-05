export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  parameters: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, ToolParameter>;
}

export interface ToolParameter {
  type: string;
  description?: string;
  enum?: string[];
  required?: boolean;
}

export interface ToolFunction {
  definition: ToolDefinition;
  execute: (params: Record<string, unknown>) => Promise<string>;
  planOnly?: boolean;
}

export interface LLMResponse {
  text: string;
  toolCalls: ToolCall[];
}

export interface ChatClient {
  chat(messages: ChatMessage[], tools: ToolDefinition[]): AsyncIterable<LLMResponse>;
}

export type ProviderName = "openai" | "anthropic" | "ollama" | "llamacpp";

export interface Config {
  provider: ProviderName;
  model: string;
  apiKey?: string;
  apiUrl?: string;
  skillsDir?: string;
  mcpServers?: Record<string, McpServerConfig>;
  customTools?: CustomToolConfig[];
}

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface CustomToolConfig {
  name: string;
  description: string;
  parameters: Record<string, ToolParameter>;
  script: string;
}

export type Mode = "plan" | "build";
