import { ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createSmartObjectTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_convert_to_smart_object',
        description: 'Convert the active (or named) layer to a non-destructive Smart Object.',
        inputSchema: { type: 'object', properties: { layer_name: { type: 'string' } } },
      },
      handler: async (args) => smartOp(connection, 'convert', args),
    },
    {
      tool: {
        name: 'photoshop_replace_smart_object',
        description: 'Replace the contents of a Smart Object layer with an image/PSD file (ideal for mockups).',
        inputSchema: {
          type: 'object',
          properties: {
            file_path: { type: 'string', description: 'Absolute path to replacement asset' },
            layer_name: { type: 'string', description: 'Optional Smart Object layer name' },
          },
          required: ['file_path'],
        },
      },
      handler: async (args) => smartOp(connection, 'replace', args),
    },
    {
      tool: {
        name: 'photoshop_edit_smart_object',
        description: 'Open the embedded .psb contents of a Smart Object for direct editing.',
        inputSchema: { type: 'object', properties: { layer_name: { type: 'string' } } },
      },
      handler: async (args) => smartOp(connection, 'edit', args),
    },
    {
      tool: {
        name: 'photoshop_duplicate_smart_object',
        description: 'Create an independent Smart Object copy (New Smart Object via Copy) that does not share embedded edits.',
        inputSchema: { type: 'object', properties: { layer_name: { type: 'string' } } },
      },
      handler: async (args) => smartOp(connection, 'copy', args),
    },
  ];
}

async function smartOp(
  connection: PhotoshopConnection,
  op: 'convert' | 'replace' | 'edit' | 'copy',
  args: Record<string, unknown>
): Promise<ToolResult> {
  const layerName = typeof args.layer_name === 'string' && args.layer_name.trim() ? args.layer_name.trim() : null;
  const filePath = typeof args.file_path === 'string' ? args.file_path.trim() : '';
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    var l = app.activeDocument.activeLayer;
    var op = ${jsStringLiteral(op)};
    if (op === 'convert') {
      if (l.isBackgroundLayer) l.isBackgroundLayer = false;
      if (l.kind !== LayerKind.SMARTOBJECT) executeAction(sTID('newPlacedLayer'), undefined, DialogModes.NO);
    } else {
      if (l.kind !== LayerKind.SMARTOBJECT) throw new Error('Layer "' + l.name + '" is not a Smart Object');
      if (op === 'replace') {
        var f = new File(${jsStringLiteral(filePath)});
        if (!f.exists) throw new Error('File not found: ' + ${jsStringLiteral(filePath)});
        var d = new ActionDescriptor();
        d.putPath(cTID('null'), f);
        d.putInteger(cTID('PgNm'), 1);
        executeAction(sTID('placedLayerReplaceContents'), d, DialogModes.NO);
      } else if (op === 'edit') {
        executeAction(sTID('placedLayerEditContents'), new ActionDescriptor(), DialogModes.NO);
      } else if (op === 'copy') {
        executeAction(sTID('placedLayerMakeCopy'), undefined, DialogModes.NO);
      }
    }
    return { op: op, layerName: String(app.activeDocument.activeLayer.name), docName: String(app.activeDocument.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Smart Object ${op} succeeded`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
