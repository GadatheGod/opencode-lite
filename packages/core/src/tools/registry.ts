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

  async execute(name: string, params: Record<string, unknown>): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return { id: `err_${name}`, content: `Unknown tool: ${name}`, isError: true };
    }
    try {
      const content = await tool.execute(params);
      return { id: `result_${name}`, content };
    } catch (err: any) {
      return { id: `err_${name}`, content: `Tool error: ${err.message}`, isError: true };
    }
  }

  getAll(): Map<string, ToolFunction> {
    return this.tools;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }
}
