import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { PhotoshopConnection } from '../platform/connection.js';
import { ensureUxpBridgeServer, shutdownUxpBridgeServer } from '../platform/uxp-bridge-server.js';
import { createAiTools } from '../tools/ai-tools.js';
import { createArtboardTools } from '../tools/artboard-tools.js';
import { createDocumentTools } from '../tools/document-tools.js';
import { createFilterAdjustmentTools } from '../tools/filter-adjustment-tools.js';
import { createHistoryScriptTools } from '../tools/history-script-tools.js';
import { createLayerTools } from '../tools/layer-tools.js';
import { createRecipeTools } from '../tools/recipes/index.js';
import { createSelectionMaskTools } from '../tools/selection-mask-tools.js';
import { createSessionTools } from '../tools/session-tools.js';
import { createSmartObjectTools } from '../tools/smart-object-tools.js';
import { createStyleTools } from '../tools/style-tools.js';
import { createTextTools } from '../tools/text-tools.js';
import { createTransformLayoutTools } from '../tools/transform-layout-tools.js';
import { createVectorFillTools } from '../tools/vector-fill-tools.js';
import { Logger } from '../utils/logger.js';
import { withOptionalDocumentId, wrapDocumentIdHandler } from './document-target.js';
import { wrapToolHandler } from './error-envelope.js';
import { buildPhotoshopInstructions } from './instructions.js';
import { withToolAnnotations } from './tool-annotations.js';
import { ToolDefinition, ToolRegistry } from './tool-registry.js';

export class PhotoshopMCPServer {
  private readonly server: Server;
  private readonly logger = new Logger('PhotoshopMCPServer');
  private readonly registry = new ToolRegistry();
  private readonly connection = new PhotoshopConnection();

  constructor(version = '1.0.0') {
    this.server = new Server(
      { name: 'photoshop-antigravity-mcp', version },
      {
        capabilities: { tools: {} },
        instructions: buildPhotoshopInstructions(),
      }
    );

    this.connection.hydrateFromCache();
    this.registerTools();
    this.setupHandlers();
  }

  private registerOne(def: ToolDefinition): void {
    const tool = withToolAnnotations(withOptionalDocumentId(def.tool));
    this.registry.register(tool.name, {
      tool,
      handler: wrapToolHandler(tool.name, wrapDocumentIdHandler(tool.name, def.handler)),
    });
  }

  private registerAll(defs: ToolDefinition[]): void {
    for (const def of defs) this.registerOne(def);
  }

  private registerTools(): void {
    void ensureUxpBridgeServer().catch((err) => {
      this.logger.debug('UXP bridge server not started:', err);
    });

    this.registerAll(createSessionTools(this.connection));
    this.registerAll(createDocumentTools(this.connection));
    this.registerAll(createArtboardTools(this.connection));
    this.registerAll(createLayerTools(this.connection));
    this.registerAll(createTransformLayoutTools(this.connection));
    this.registerAll(createVectorFillTools(this.connection));
    this.registerAll(createStyleTools(this.connection));
    this.registerAll(createTextTools(this.connection));
    this.registerAll(createSelectionMaskTools(this.connection));
    this.registerAll(createFilterAdjustmentTools(this.connection));
    this.registerAll(createSmartObjectTools(this.connection));
    this.registerAll(createAiTools(this.connection));
    this.registerAll(createHistoryScriptTools(this.connection));
    this.registerAll(createRecipeTools(this.connection));

    this.logger.info(`Registered ${this.registry.count()} Antigravity Photoshop tools`);
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return { tools: this.registry.list() };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const name = request.params.name;
      const args = (request.params.arguments as Record<string, unknown>) || {};
      return this.registry.execute(name, args);
    });
  }

  getRegistry(): ToolRegistry {
    return this.registry;
  }

  async start(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    this.logger.info('Photoshop Antigravity MCP connected via stdio');
  }

  async stop(): Promise<void> {
    await shutdownUxpBridgeServer();
    this.logger.info('Photoshop Antigravity MCP stopped');
  }
}
