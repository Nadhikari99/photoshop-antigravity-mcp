import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';

export type ToolResult = CallToolResult;
export type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

export interface ToolDefinition {
  tool: Tool;
  handler: ToolHandler;
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(name: string, definition: ToolDefinition): void {
    if (this.tools.has(name)) {
      throw new Error(`Duplicate MCP tool name: ${name}`);
    }
    this.tools.set(name, definition);
  }

  list(): Tool[] {
    return Array.from(this.tools.values()).map((d) => d.tool);
  }

  count(): number {
    return this.tools.size;
  }

  async execute(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const def = this.tools.get(name);
    if (!def) {
      throw new Error(`Tool not found: ${name}`);
    }
    return def.handler(args);
  }
}
