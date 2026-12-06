import { AsyncLocalStorage } from 'node:async_hooks';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ToolHandler } from './tool-registry.js';

const targetDocumentId = new AsyncLocalStorage<number | undefined>();

export const DOCUMENT_ID_SCHEMA_EXCLUDES = new Set([
  'photoshop_ping',
  'photoshop_get_version',
  'photoshop_get_capabilities',
  'photoshop_list_documents',
  'photoshop_set_active_document',
  'photoshop_create_document',
  'photoshop_open_image',
  'photoshop_recipe_create_poster',
  'photoshop_recipe_youtube_thumbnail',
  'photoshop_recipe_batch_watermark',
  'photoshop_recipe_batch_mockup_replace',
  'photoshop_image_stack',
]);

export const DOCUMENT_ID_PROPERTY = {
  type: 'number',
  description:
    'Optional Photoshop document id from photoshop_get_state or photoshop_list_documents. ' +
    'Omit (or pass 0) to target the currently active document.',
} as const;

export function runWithDocumentId<T>(documentId: number | undefined, fn: () => T): T {
  return targetDocumentId.run(documentId, fn);
}

export function getTargetDocumentId(): number | undefined {
  return targetDocumentId.getStore();
}

export function parseDocumentIdArg(args: Record<string, unknown> | undefined): number | undefined {
  const raw = args?.document_id;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const id = Math.trunc(raw);
  return id > 0 ? id : undefined;
}

export function wrapDocumentIdHandler(toolName: string, handler: ToolHandler): ToolHandler {
  return async (args) => {
    const documentId = DOCUMENT_ID_SCHEMA_EXCLUDES.has(toolName)
      ? undefined
      : parseDocumentIdArg(args);
    return runWithDocumentId(documentId, () => handler(args));
  };
}

type ObjectSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  [key: string]: unknown;
};

/**
 * Attach an optional `document_id` (plain `type: 'number'`, never in `required[]`)
 * for strict Antigravity/Gemini JSON Schema compatibility.
 */
export function withOptionalDocumentId(tool: Tool): Tool {
  if (DOCUMENT_ID_SCHEMA_EXCLUDES.has(tool.name)) return tool;
  const schema = tool.inputSchema as ObjectSchema | undefined;
  if (!schema || schema.type !== 'object') return tool;
  const properties = schema.properties ?? {};
  if (properties.document_id) return tool;

  return {
    ...tool,
    inputSchema: {
      ...schema,
      type: 'object',
      properties: {
        ...properties,
        document_id: { ...DOCUMENT_ID_PROPERTY },
      },
    },
  };
}

export function documentGuardScript(documentId: number): string {
  const id = Math.trunc(documentId);
  return `
    (function() {
      var __mcp_targetDocId = ${id};
      if (app.documents.length === 0) return;
      var __mcp_found = false;
      for (var __mcp_di = 0; __mcp_di < app.documents.length; __mcp_di++) {
        if (app.documents[__mcp_di].id === __mcp_targetDocId) {
          app.activeDocument = app.documents[__mcp_di];
          __mcp_found = true;
          break;
        }
      }
      if (!__mcp_found) {
        throw new Error('document_not_found: no open document with id ' + __mcp_targetDocId);
      }
    })();
  `;
}
