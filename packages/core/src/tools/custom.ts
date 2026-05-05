import { ToolFunction, CustomToolConfig, Mode } from "../types.js";

export class CustomToolLoader {
  private tools: Map<string, ToolFunction> = new Map();

  register(config: CustomToolConfig): void {
    const toolFn: ToolFunction = {
      definition: {
        name: config.name,
        description: config.description,
        parameters: config.parameters,
      },
      execute: async (params: Record<string, unknown>) => {
        try {
          const fn = new Function("params", `return (${config.script});`);
          const result = await fn(params);
          return result !== undefined && result !== null ? JSON.stringify(result) : "";
        } catch (err: any) {
          throw new Error(`Custom tool "${config.name}" error: ${err.message}`);
        }
      },
    };
    this.tools.set(config.name, toolFn);
  }

  registerMany(configs: CustomToolConfig[]): void {
    for (const config of configs) {
      this.register(config);
    }
  }

  toToolFunctions(): ToolFunction[] {
    return Array.from(this.tools.values());
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  getAll(): Map<string, ToolFunction> {
    return this.tools;
  }
}

// Filter tools based on current mode
export function filterToolsByMode(
  toolFunctions: ToolFunction[],
  mode: Mode,
): ToolFunction[] {
  if (mode === "build") return toolFunctions;

  const blockedTools = new Set(["write", "edit", "bash", "rm", "delete"]);
  return toolFunctions.filter(t => !blockedTools.has(t.definition.name));
}
