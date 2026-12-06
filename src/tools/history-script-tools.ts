import { ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { BATCH_SCRIPT_TIMEOUT_MS, resolveScriptTimeoutMs } from '../platform/script-timeout.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createHistoryScriptTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_undo',
        description: 'Undo N steps in the active document history (default 1).',
        inputSchema: {
          type: 'object',
          properties: { steps: { type: 'number', minimum: 1, maximum: 50, default: 1 } },
        },
      },
      handler: async (args) => stepHistory(connection, -clampInt(args.steps, 1, 50, 1)),
    },
    {
      tool: {
        name: 'photoshop_redo',
        description: 'Redo N steps in the active document history (default 1).',
        inputSchema: {
          type: 'object',
          properties: { steps: { type: 'number', minimum: 1, maximum: 50, default: 1 } },
        },
      },
      handler: async (args) => stepHistory(connection, clampInt(args.steps, 1, 50, 1)),
    },
    {
      tool: {
        name: 'photoshop_get_history',
        description: 'List history states and the active history index of the active document.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        const script = `
          if (app.documents.length === 0) throw new Error('No active document');
          var d = app.activeDocument;
          var states = [];
          var activeIdx = -1;
          for (var i = 0; i < d.historyStates.length; i++) {
            states.push(String(d.historyStates[i].name));
            if (d.historyStates[i] === d.activeHistoryState) activeIdx = i;
          }
          return { count: states.length, activeIndex: activeIdx, states: states };
        `;
        try {
          const parsed = parseSnippetResult(await runSnippet(connection, script));
          return toolSuccess('Retrieved document history', parsed);
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_play_action',
        description: 'Play a saved Photoshop Action from an Action Set in the Actions panel.',
        inputSchema: {
          type: 'object',
          properties: {
            action_name: { type: 'string' },
            action_set_name: { type: 'string' },
          },
          required: ['action_name', 'action_set_name'],
        },
      },
      handler: async (args) => {
        const actionName = String(args.action_name ?? '');
        const setName = String(args.action_set_name ?? '');
        const script = `
          app.doAction(${jsStringLiteral(actionName)}, ${jsStringLiteral(setName)});
          return { played: true, action: ${jsStringLiteral(actionName)}, set: ${jsStringLiteral(setName)} };
        `;
        try {
          const parsed = parseSnippetResult(await runSnippet(connection, script));
          return toolSuccess(`Played action "${actionName}"`, parsed);
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_execute_script',
        description:
          'Execute custom ExtendScript (JSX) inside Photoshop (runs inside an IIFE with Units.PIXELS & DialogModes.NO; always use an explicit `return` statement to pass results back).',
        inputSchema: {
          type: 'object',
          properties: {
            code: { type: 'string', description: 'ExtendScript body (use explicit return)' },
            timeout_ms: { type: 'number', minimum: 1000, maximum: 600000 },
          },
          required: ['code'],
        },
      },
      handler: async (args) => {
        const code = String(args.code ?? '');
        if (!code.trim()) return toolFailure(new Error('code is required'));
        const timeoutMs = resolveScriptTimeoutMs(typeof args.timeout_ms === 'number' ? args.timeout_ms : undefined);
        try {
          const raw = await runSnippet(connection, code, timeoutMs);
          return toolSuccess('Executed custom ExtendScript', { result: parseSnippetResult(raw) ?? raw });
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_image_stack',
        description: 'Stack multiple image files into a Smart Object and blend using Median/Mean/Maximum/Minimum (e.g., remove moving people with Median).',
        inputSchema: {
          type: 'object',
          properties: {
            file_paths: { type: 'array', items: { type: 'string' }, minItems: 2 },
            mode: { type: 'string', enum: ['median', 'mean', 'minimum', 'maximum'], default: 'median' },
          },
          required: ['file_paths'],
        },
      },
      handler: async (args) => {
        const files = Array.isArray(args.file_paths) ? args.file_paths.filter((x): x is string => typeof x === 'string') : [];
        if (files.length < 2) return toolFailure(new Error('Provide at least 2 file_paths'));
        const mode = String(args.mode ?? 'median');
        const script = `
          ${ES_CORE_HELPERS}
          var files = ${JSON.stringify(files)};
          var base = null;
          for (var i = 0; i < files.length; i++) {
            var f = new File(files[i]);
            if (!f.exists) throw new Error('File not found: ' + files[i]);
            var d = app.open(f);
            if (!base) { base = d; }
            else {
              d.selection.selectAll();
              d.activeLayer.copy();
              base.paste();
              d.close(SaveOptions.DONOTSAVECHANGES);
            }
          }
          app.activeDocument = base;
          var selDesc = new ActionDescriptor();
          var selRef = new ActionReference();
          selRef.putEnumerated(cTID('Lyr '), cTID('Ordn'), cTID('Trgt'));
          selDesc.putReference(cTID('null'), selRef);
          executeAction(sTID('selectAllLayers'), selDesc, DialogModes.NO);
          executeAction(sTID('newPlacedLayer'), undefined, DialogModes.NO);
          var setDesc = new ActionDescriptor();
          var setRef = new ActionReference();
          setRef.putEnumerated(cTID('Lyr '), cTID('Ordn'), cTID('Trgt'));
          setDesc.putReference(cTID('null'), setRef);
          var smart = new ActionDescriptor();
          smart.putEnumerated(sTID('stackMode'), sTID('stackMode'), sTID(${jsStringLiteral(mode)}));
          setDesc.putObject(cTID('T   '), sTID('smartObject'), smart);
          executeAction(cTID('setd'), setDesc, DialogModes.NO);
          return { stacked: true, count: files.length, mode: ${jsStringLiteral(mode)} };
        `;
        try {
          const parsed = parseSnippetResult(await runSnippet(connection, script, BATCH_SCRIPT_TIMEOUT_MS));
          return toolSuccess(`Stacked ${files.length} images (${mode})`, parsed);
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
  ];
}

async function stepHistory(connection: PhotoshopConnection, delta: number): Promise<ToolResult> {
  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var d = app.activeDocument;
    var cur = -1;
    for (var i = 0; i < d.historyStates.length; i++) {
      if (d.historyStates[i] === d.activeHistoryState) { cur = i; break; }
    }
    var target = Math.max(0, Math.min(d.historyStates.length - 1, cur + (${delta})));
    d.activeHistoryState = d.historyStates[target];
    return { previousIndex: cur, activeIndex: target, stateName: String(d.activeHistoryState.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`${delta < 0 ? 'Undo' : 'Redo'} -> "${parsed?.stateName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
