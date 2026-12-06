import { ES_ARTBOARD_HELPERS, ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { BATCH_SCRIPT_TIMEOUT_MS } from '../platform/script-timeout.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createArtboardTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_list_artboards',
        description: 'List all artboards in the active document with id, name, pixel bounds, and active flag.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        const script = `
          ${ES_CORE_HELPERS}
          ${ES_ARTBOARD_HELPERS}
          if (app.documents.length === 0) throw new Error('No active document');
          var abs = __mcp_listArtboards();
          return { count: abs.length, artboards: abs };
        `;
        try {
          const parsed = parseSnippetResult(await runSnippet(connection, script));
          return toolSuccess(`${parsed?.count ?? 0} artboard(s)`, parsed);
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_create_artboard',
        description: 'Create an artboard in the active document (auto-placed 32px to the right of existing artboards unless left/top provided).',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', default: 'Artboard' },
            width: { type: 'number', minimum: 1 },
            height: { type: 'number', minimum: 1 },
            left: { type: 'number' },
            top: { type: 'number' },
          },
          required: ['width', 'height'],
        },
      },
      handler: async (args) => createArtboard(connection, args),
    },
    {
      tool: {
        name: 'photoshop_set_active_artboard',
        description: 'Select an artboard by artboard_id or unique name.',
        inputSchema: {
          type: 'object',
          properties: {
            artboard_id: { type: 'number' },
            name: { type: 'string' },
          },
        },
      },
      handler: async (args) => setActiveArtboard(connection, args),
    },
    {
      tool: {
        name: 'photoshop_export_artboards',
        description: 'Export every artboard in the active document to a folder as PNG, JPEG, WEBP, or AVIF.',
        inputSchema: {
          type: 'object',
          properties: {
            folder: { type: 'string', description: 'Absolute output directory' },
            format: { type: 'string', enum: ['PNG', 'JPEG', 'WEBP', 'AVIF'], default: 'PNG' },
            quality: { type: 'number', minimum: 0, maximum: 100, default: 85 },
          },
          required: ['folder'],
        },
      },
      handler: async (args) => exportArtboards(connection, args),
    },
  ];
}

async function createArtboard(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const w = clampInt(args.width, 1, 30000, 1080);
  const h = clampInt(args.height, 1, 30000, 1080);
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Artboard';
  const hasOrigin = typeof args.left === 'number' && typeof args.top === 'number';
  const script = `
    ${ES_CORE_HELPERS}
    ${ES_ARTBOARD_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    __mcp_unlockBackgroundIfNeeded();
    var abs = __mcp_listArtboards();
    var leftPos = ${hasOrigin ? Number(args.left) : '0'};
    var topPos = ${hasOrigin ? Number(args.top) : '0'};
    ${!hasOrigin ? `
    if (abs.length > 0) {
      var maxR = abs[0].right, minT = abs[0].top;
      for (var i = 1; i < abs.length; i++) {
        if (abs[i].right > maxR) maxR = abs[i].right;
        if (abs[i].top < minT) minT = abs[i].top;
      }
      leftPos = maxR + 32;
      topPos = minT;
    }` : ''}
    var desc = new ActionDescriptor();
    var ref = new ActionReference();
    ref.putClass(sTID('artboardSection'));
    desc.putReference(sTID('null'), ref);
    var using = new ActionDescriptor();
    using.putString(cTID('Nm  '), ${jsStringLiteral(name)});
    desc.putObject(cTID('Usng'), sTID('artboardSection'), using);
    var rect = new ActionDescriptor();
    rect.putDouble(sTID('top'), topPos);
    rect.putDouble(sTID('left'), leftPos);
    rect.putDouble(sTID('bottom'), topPos + ${h});
    rect.putDouble(sTID('right'), leftPos + ${w});
    desc.putObject(sTID('artboardRect'), sTID('classFloatRect'), rect);
    executeAction(sTID('make'), desc, DialogModes.NO);
    var lyr = app.activeDocument.activeLayer;
    lyr.name = ${jsStringLiteral(name)};
    return { id: lyr.id, name: String(lyr.name), left: leftPos, top: topPos, width: ${w}, height: ${h} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created artboard "${name}" (${w}x${h})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function setActiveArtboard(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const abId = typeof args.artboard_id === 'number' ? Math.trunc(args.artboard_id) : null;
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : null;
  const script = `
    ${ES_CORE_HELPERS}
    ${ES_ARTBOARD_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var found = __mcp_findArtboard(${abId !== null ? abId : 'null'}, ${name ? jsStringLiteral(name) : 'null'});
    if (!found || found.ambiguous) throw new Error('artboard_not_found');
    __mcp_selectLayerById(found.id);
    return found;
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Selected artboard "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err, 'photoshop_list_artboards');
  }
}

async function exportArtboards(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const folder = String(args.folder ?? '').trim();
  if (!folder) return toolFailure(new Error('folder is required'));
  const format = (['PNG', 'JPEG', 'WEBP', 'AVIF'].includes(String(args.format).toUpperCase())
    ? String(args.format).toUpperCase()
    : 'PNG') as 'PNG' | 'JPEG' | 'WEBP' | 'AVIF';
  const quality = clampInt(args.quality, 0, 100, 85);
  const ext = format === 'JPEG' ? 'jpg' : format.toLowerCase();

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_ARTBOARD_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var abs = __mcp_listArtboards();
    if (abs.length === 0) throw new Error('artboard_not_found: Document has no artboards');
    var outDir = new Folder(${jsStringLiteral(folder)});
    if (!outDir.exists) outDir.create();
    var exported = [];
    for (var i = 0; i < abs.length; i++) {
      var ab = abs[i];
      var safeName = String(ab.name || ('Artboard_' + ab.id)).replace(/[\\\\\\/:*?"<>|]/g, '_');
      var outFile = new File(outDir.fsName + '/' + safeName + '.${ext}');
      var dup = __mcp_duplicateCropToArtboard(ab);
      var res = __mcp_exportDoc(dup, outFile, ${jsStringLiteral(format)}, ${quality});
      dup.close(SaveOptions.DONOTSAVECHANGES);
      if (res.ok !== false) exported.push({ id: ab.id, name: ab.name, path: outFile.fsName });
    }
    return { exported_count: exported.length, exported: exported, folder: outDir.fsName };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script, BATCH_SCRIPT_TIMEOUT_MS));
    return toolSuccess(`Exported ${parsed?.exported_count ?? 0} artboard(s)`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
