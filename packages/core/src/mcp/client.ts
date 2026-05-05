import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolFunction, McpServerConfig, ToolDefinition } from "../types.js";

interface MCPToolInfo {
  server: string;
  name: string;
  definition: ToolDefinition;
}

export class MCPClient {
  private transports = new Map<string, StdioClientTransport>();
  private clients = new Map<string, Client>();
  private tools = new Map<string, MCPToolInfo>();

  async connect(config: McpServerConfig, serverName: string): Promise<void> {
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args || [],
      env: config.env ? { ...process.env, ...config.env } : undefined,
    });

    const client = new Client(
      { name: "opencode-lite", version: "0.1.0" },
      { capabilities: {} }
    );

    await client.connect(transport);
    this.transports.set(serverName, transport);
    this.clients.set(serverName, client);

    // Discover tools from this server
    const toolsResponse = await client.listTools();
    for (const tool of toolsResponse.tools) {
      const mcpTool: MCPToolInfo = {
        server: serverName,
        name: tool.name,
        definition: {
          name: `${serverName}_${tool.name}`,
          description: `[${serverName}] ${tool.description || "No description"}`,
          parameters: (tool.inputSchema?.properties as Record<string, ToolDefinition["parameters"][string]>) || {},
        },
      };
      this.tools.set(mcpTool.definition.name, mcpTool);
    }
  }

  async disconnect(serverName: string): Promise<void> {
    const client = this.clients.get(serverName);
    if (client) {
      await client.close();
      this.clients.delete(serverName);
    }
    const transport = this.transports.get(serverName);
    if (transport) {
      await transport.close();
      this.transports.delete(serverName);
    }
    // Remove tools from this server
    for (const [key, tool] of this.tools.entries()) {
      if (tool.server === serverName) {
        this.tools.delete(key);
      }
    }
  }

  async disconnectAll(): Promise<void> {
    const names = Array.from(this.clients.keys());
    for (const name of names) {
      await this.disconnect(name);
    }
  }

  getToolDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values()).map(t => t.definition);
  }

  async executeTool(name: string, params: Record<string, unknown>): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`MCP tool not found: ${name}`);

    const client = this.clients.get(tool.server);
    if (!client) throw new Error(`MCP client not connected: ${tool.server}`);

    const result = await client.callTool({
      name: tool.name,
      arguments: params as Record<string, unknown>,
    });

    return result.content
      .map((c: any) => c.text || String(c))
      .join("\n") || "(no output)";
  }

  toToolFunctions(): ToolFunction[] {
    const self = this;
    return Array.from(this.tools.values()).map(tool => ({
      definition: tool.definition,
      execute: async (params: Record<string, unknown>) => {
        return self.executeTool(tool.definition.name, params);
      },
    }));
  }

  isConnected(serverName?: string): boolean {
    if (serverName) return this.clients.has(serverName);
    return this.clients.size > 0;
  }

  getConnectedServers(): string[] {
    return Array.from(this.clients.keys());
  }

  getToolCount(): number {
    return this.tools.size;
  }
}
