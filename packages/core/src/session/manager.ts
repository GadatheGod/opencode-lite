import { ChatMessage, ToolCall, ToolResult, Mode } from "../types.js";

const DEFAULT_SYSTEM = `You are a helpful AI coding agent. You help users write code, debug issues, and answer questions about their codebase.

Capabilities:
- Read, write, and edit files
- Execute shell commands
- Search files by pattern (glob) and content (grep)
- Work with git repositories

Guidelines:
- Be concise in your responses
- Ask clarifying questions when requirements are unclear
- Explain non-trivial commands before running them
- Match existing code style when editing
- Run lint/typecheck commands after making code changes if available`;

export class Session {
  private messages: ChatMessage[] = [];
  private systemPrompt = DEFAULT_SYSTEM;
  private toolResults: Map<string, string> = new Map();
  public mode: Mode = "build";

  setSystemPrompt(extra: string): void {
    this.systemPrompt = DEFAULT_SYSTEM + "\n\n" + extra;
  }

  getSystemMessage(): ChatMessage {
    let prompt = this.systemPrompt;
    if (this.mode === "plan") {
      prompt += `\n\nYou are in PLAN mode. You may NOT modify files, write files, or execute destructive commands. Your job is to analyze the codebase and propose a plan. Use read, glob, and grep tools freely. Do NOT use write, edit, or bash (unless asking for permission first).`;
    }
    return { role: "system", content: prompt };
  }

  addUserMessage(content: string): void {
    this.messages.push({ role: "user", content });
  }

  addAssistantMessage(content: string, toolCalls?: ToolCall[]): void {
    this.messages.push({ role: "assistant", content, toolCalls: toolCalls || [] });
  }

  addToolResults(results: ToolResult[]): void {
    for (const r of results) {
      this.messages.push({ role: "tool", content: r.content, toolCallId: r.id });
      this.toolResults.set(r.id, r.content);
    }
  }

  getMessages(): ChatMessage[] {
    return [this.getSystemMessage(), ...this.messages];
  }

  getHistory(): ChatMessage[] {
    return [...this.messages];
  }

  undo(): boolean {
    if (this.messages.length === 0) return false;

    // Remove trailing tool results
    while (this.messages.length && this.messages[this.messages.length - 1].role === "tool") {
      this.messages.pop();
    }
    // Remove assistant message
    if (this.messages.length && this.messages[this.messages.length - 1].role === "assistant") {
      this.messages.pop();
    }

    return true;
  }

  clear(): void {
    this.messages = [];
    this.toolResults.clear();
  }

  getLastUserMessage(): string | null {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i].role === "user") return this.messages[i].content;
    }
    return null;
  }

  getMessageCount(): number {
    return this.messages.length;
  }
}
