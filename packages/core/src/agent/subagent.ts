import { ChatClient, ChatMessage, ToolDefinition, ToolCall } from "../types.js";
import { Session } from "../session/manager.js";
import { ToolRegistry } from "../tools/registry.js";

export interface SubAgentResult {
  agentName: string;
  text: string;
  toolCalls: ToolCall[];
  messages: ChatMessage[];
}

export class SubAgent {
  private session: Session;

  constructor(
    private client: ChatClient,
    private tools: ToolRegistry,
    private name: string,
    systemPrompt?: string,
  ) {
    this.session = new Session();
    if (systemPrompt) {
      this.session.setSystemPrompt(systemPrompt);
    }
  }

  async run(prompt: string, maxIterations = 5): Promise<SubAgentResult> {
    this.session.addUserMessage(prompt);

    let iterations = 0;
    let lastText = "";
    let lastToolCalls: ToolCall[] = [];

    while (iterations < maxIterations) {
      iterations++;

      const definitions = this.getFilteredDefinitions();
      let currentText = "";
      let toolCalls: ToolCall[] = [];

      for await (const chunk of this.client.chat(this.session.getMessages(), definitions)) {
        currentText = chunk.text;
        toolCalls = chunk.toolCalls;
      }

      lastText = currentText;
      lastToolCalls = toolCalls;
      this.session.addAssistantMessage(currentText, toolCalls);

      if (toolCalls.length === 0) break;

       const results = [];
      for (const tc of toolCalls) {
        const result = await this.tools.execute(tc.name, tc.parameters, tc.id);
        results.push(result);
      }
      this.session.addToolResults(results);
    }

    return {
      agentName: this.name,
      text: lastText,
      toolCalls: lastToolCalls,
      messages: this.session.getHistory(),
    };
  }

  private getFilteredDefinitions(): ToolDefinition[] {
    return this.tools.getDefinitions();
  }

  getMessages(): ChatMessage[] {
    return this.session.getHistory();
  }

  getName(): string {
    return this.name;
  }
}

// Predefined sub-agent configurations
export const AGENT_TEMPLATES = {
  general: {
    name: "general",
    systemPrompt: `You are a general-purpose sub-agent. You handle complex, multi-step tasks that require research and execution. You have access to all tools. Be thorough but efficient.`,
  },
  explore: {
    name: "explore",
    systemPrompt: `You are an exploration sub-agent. Your job is to quickly search and analyze codebases. Use glob and grep tools extensively. Return concise findings. Do NOT modify files.`,
  },
};

export async function runSubAgent(
  client: ChatClient,
  tools: ToolRegistry,
  template: keyof typeof AGENT_TEMPLATES | { name: string; systemPrompt?: string },
  prompt: string,
  maxIterations?: number,
): Promise<SubAgentResult> {
  const config = typeof template === "string" ? AGENT_TEMPLATES[template] : template;
  const agent = new SubAgent(client, tools, config.name, config.systemPrompt);
  return agent.run(prompt, maxIterations);
}

export async function runParallelAgents(
  client: ChatClient,
  tools: ToolRegistry,
  tasks: Array<{ template: keyof typeof AGENT_TEMPLATES | { name: string; systemPrompt?: string }; prompt: string }>,
): Promise<SubAgentResult[]> {
  const promises = tasks.map(task =>
    runSubAgent(client, tools, task.template, task.prompt)
  );
  return Promise.all(promises);
}
