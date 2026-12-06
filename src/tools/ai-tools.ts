import { ES_CORE_HELPERS, ES_GENERATIVE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import { resolvePhotoshopCapabilities } from '../platform/capabilities.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { GENERATIVE_SCRIPT_TIMEOUT_MS } from '../platform/script-timeout.js';
import { invokeNeuralFilter, type NeuralFilterKind } from '../platform/uxp-bridge-client.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

const NEURAL_FILTERS: NeuralFilterKind[] = [
  'skin_smoothing',
  'harmonize',
  'depth_blur',
  'super_zoom',
  'colorize',
];

export function createAiTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_generative_fill',
        description: 'Fill the active pixel selection with Adobe Firefly Generative Fill.',
        inputSchema: {
          type: 'object',
          properties: { prompt: { type: 'string', description: 'What to generate inside the selection' } },
          required: ['prompt'],
        },
      },
      handler: async (args) => runGen(connection, `
        ${ES_CORE_HELPERS}
        ${ES_GENERATIVE_HELPERS}
        if (app.documents.length === 0) throw new Error('No active document');
        var doc = app.activeDocument;
        if (!__mcp_hasSelection()) throw new Error('generative_no_selection: Create a pixel selection first');
        var base = __mcp_historyIndex(doc);
        var act = __mcp_syntheticFill(doc, ${jsStringLiteral(String(args.prompt ?? ''))}, 'in_painting');
        var wait = __mcp_waitGenerativeComplete(doc, base, 90000);
        try { doc.selection.deselect(); } catch (eD) {}
        return { action_id: act, wait: wait };
      `, 'Generative Fill completed'),
    },
    {
      tool: {
        name: 'photoshop_generative_remove',
        description: 'Remove distractions/objects in the selection (or auto-selected subject) using Firefly Remove.',
        inputSchema: {
          type: 'object',
          properties: {
            feather_px: { type: 'number', minimum: 0, maximum: 20, default: 0 },
            auto_select_subject: { type: 'boolean', default: false },
          },
        },
      },
      handler: async (args) => {
        const feather = clampInt(args.feather_px, 0, 20, 0);
        const autoSub = args.auto_select_subject === true;
        return runGen(connection, `
          ${ES_CORE_HELPERS}
          ${ES_GENERATIVE_HELPERS}
          if (app.documents.length === 0) throw new Error('No active document');
          var doc = app.activeDocument;
          if (!__mcp_hasSelection() && ${autoSub ? 'true' : 'false'}) {
            try { doc.selection.selectSubject(); } catch (eS) {}
          }
          if (!__mcp_hasSelection()) throw new Error('generative_no_selection: Selection required');
          if (${feather} > 0) doc.selection.feather(UnitValue(${feather}, 'px'));
          var base = __mcp_historyIndex(doc);
          var act = __mcp_syntheticFill(doc, 'remove the selected object', 'in_painting');
          var wait = __mcp_waitGenerativeComplete(doc, base, 90000);
          try { doc.selection.deselect(); } catch (eD) {}
          return { action_id: act, wait: wait };
        `, 'Generative Remove completed');
      },
    },
    {
      tool: {
        name: 'photoshop_generative_expand',
        description: 'Outpaint / expand the canvas beyond its edges with Firefly Generative Expand.',
        inputSchema: {
          type: 'object',
          properties: {
            prompt: { type: 'string', default: 'extend the background naturally' },
            direction: { type: 'string', enum: ['left', 'right', 'top', 'bottom', 'all'], default: 'all' },
          },
        },
      },
      handler: async (args) => {
        const prompt = String(args.prompt ?? 'extend the background naturally');
        const dir = String(args.direction ?? 'all');
        return runGen(connection, `
          ${ES_CORE_HELPERS}
          ${ES_GENERATIVE_HELPERS}
          if (app.documents.length === 0) throw new Error('No active document');
          var doc = app.activeDocument;
          var base = __mcp_historyIndex(doc);
          var d = new ActionDescriptor();
          try { d.putString(sTID('prompt'), ${jsStringLiteral(prompt)}); } catch (eP) {}
          try { d.putString(sTID('direction'), ${jsStringLiteral(dir)}); } catch (eD) {}
          executeAction(sTID('generativeExpand'), d, DialogModes.NO);
          return { wait: __mcp_waitGenerativeComplete(doc, base, 110000) };
        `, 'Generative Expand completed');
      },
    },
    {
      tool: {
        name: 'photoshop_generative_upscale',
        description: 'Upscale the active document (2x or 4x) with Adobe Generative Upscale (PS 2025+).',
        inputSchema: {
          type: 'object',
          properties: { target_scale: { type: 'number', enum: [2, 4], default: 2 } },
        },
      },
      handler: async (args) => {
        const scale = args.target_scale === 4 ? 4 : 2;
        return runGen(connection, `
          ${ES_CORE_HELPERS}
          ${ES_GENERATIVE_HELPERS}
          if (app.documents.length === 0) throw new Error('No active document');
          var doc = app.activeDocument;
          var base = __mcp_historyIndex(doc);
          var d = new ActionDescriptor();
          try { d.putInteger(sTID('scale'), ${scale}); } catch (eS) {}
          executeAction(sTID('generativeUpscale'), d, DialogModes.NO);
          return { scale: ${scale}, wait: __mcp_waitGenerativeComplete(doc, base, 110000) };
        `, `Generative Upscale (${scale}x) completed`);
      },
    },
    {
      tool: {
        name: 'photoshop_sky_replacement',
        description: 'Replace the sky using Photoshop native AI Sky Replacement.',
        inputSchema: {
          type: 'object',
          properties: { sky_image_path: { type: 'string', description: 'Optional path to custom sky image' } },
        },
      },
      handler: async (args) => {
        const skyPath = typeof args.sky_image_path === 'string' ? args.sky_image_path : '';
        return runGen(connection, `
          ${ES_CORE_HELPERS}
          ${ES_GENERATIVE_HELPERS}
          if (app.documents.length === 0) throw new Error('No active document');
          var doc = app.activeDocument;
          var base = __mcp_historyIndex(doc);
          var d = new ActionDescriptor();
          ${skyPath ? `
          var sf = new File(${jsStringLiteral(skyPath)});
          if (sf.exists) { try { d.putPath(sTID('skyImage'), sf); } catch (eP) {} }
          ` : ''}
          executeAction(sTID('skyReplacement'), d, DialogModes.NO);
          return { wait: __mcp_waitGenerativeComplete(doc, base, 110000) };
        `, 'Sky Replacement completed');
      },
    },
    {
      tool: {
        name: 'photoshop_generate_image',
        description: 'Generate an image from a text prompt using Photoshop Firefly text-to-image (creates document if none open).',
        inputSchema: {
          type: 'object',
          properties: {
            prompt: { type: 'string' },
            width: { type: 'number', default: 1024 },
            height: { type: 'number', default: 1024 },
          },
          required: ['prompt'],
        },
      },
      handler: async (args) => {
        const prompt = String(args.prompt ?? '');
        const w = clampInt(args.width, 256, 4096, 1024);
        const h = clampInt(args.height, 256, 4096, 1024);
        return runGen(connection, `
          ${ES_CORE_HELPERS}
          ${ES_GENERATIVE_HELPERS}
          var doc = app.documents.length === 0
            ? app.documents.add(UnitValue(${w}, 'px'), UnitValue(${h}, 'px'), 72, 'Generated', NewDocumentMode.RGB, DocumentFill.WHITE)
            : app.activeDocument;
          var base = __mcp_historyIndex(doc);
          var act = '';
          try { act = __mcp_syntheticFill(doc, ${jsStringLiteral(prompt)}, 'text_to_image'); }
          catch (e1) {
            doc.selection.selectAll();
            act = __mcp_syntheticFill(doc, ${jsStringLiteral(prompt)}, 'in_painting');
          }
          return { action_id: act, wait: __mcp_waitGenerativeComplete(doc, base, 110000) };
        `, 'Firefly Generate Image completed');
      },
    },
    {
      tool: {
        name: 'photoshop_neural_filter',
        description: 'Run a Photoshop Neural Filter (skin_smoothing, harmonize, depth_blur, super_zoom, colorize) via the companion UXP bridge plugin.',
        inputSchema: {
          type: 'object',
          properties: {
            filter: { type: 'string', enum: NEURAL_FILTERS },
            smoothness: { type: 'number', minimum: 0, maximum: 100, default: 50 },
            blur: { type: 'number', minimum: 0, maximum: 100, default: 50 },
            reference_layer_id: { type: 'number' },
          },
          required: ['filter'],
        },
      },
      handler: async (args) => runNeural(connection, args),
    },
  ];
}

async function runGen(connection: PhotoshopConnection, script: string, summary: string): Promise<ToolResult> {
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script, GENERATIVE_SCRIPT_TIMEOUT_MS));
    return toolSuccess(summary, parsed, 'photoshop_get_preview');
  } catch (err) {
    return toolFailure(err, 'photoshop_get_capabilities');
  }
}

async function runNeural(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const version = await connection.getVersion();
  const caps = await resolvePhotoshopCapabilities(version);
  if (!caps.features.neural_filters) {
    return toolFailure(
      new Error('uxp_bridge_unavailable: Load uxp-plugin/ via Adobe UXP Developer Tools and open the MCP Bridge panel.'),
      'photoshop_get_capabilities'
    );
  }
  const filter = String(args.filter ?? '') as NeuralFilterKind;
  if (!NEURAL_FILTERS.includes(filter)) {
    return toolFailure(new Error(`filter must be one of: ${NEURAL_FILTERS.join(', ')}`));
  }
  const res = await invokeNeuralFilter(filter, {
    smoothness: clampInt(args.smoothness, 0, 100, 50),
    blur: clampInt(args.blur, 0, 100, 50),
    ...(typeof args.reference_layer_id === 'number' ? { reference_layer_id: args.reference_layer_id } : {}),
  });
  if (!res.ok) return toolFailure(new Error(res.error ?? 'Neural filter failed'));
  return toolSuccess(`Applied Neural Filter "${filter}"`, { filter, data: res.data }, 'photoshop_get_preview');
}
