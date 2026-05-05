import { ToolFunction, ToolDefinition, ToolResult } from "../types.js";

export class ToolRegistry {
  private tools = new Map<string, ToolFunction>();

  register(tool: ToolFunction): void {
    this.tools.set(tool.definition.name, tool);
  }

  unregister(name: string): void {
    this.tools.delete(name);
  }

  getDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values()).map(t => t.definition);
  }

  async execute(name: string, params: Record<string, unknown>, toolCallId?: string): Promise<ToolResult> {
    const id = toolCallId || `result_${name}`;
    const tool = this.tools.get(name);
    if (!tool) {
      return { id, content: `Unknown tool: ${name}`, isError: true };
    }
    try {
      const content = await tool.execute(params);
      return { id, content };
    } catch (err: any) {
      return { id, content: `Tool error: ${err.message}`, isError: true };
    }
  }

  getAll(): Map<string, ToolFunction> {
    return this.tools;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }
}
