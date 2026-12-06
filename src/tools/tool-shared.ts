import { ExtendScriptPhotoshopAPI } from '../api/photoshop-api.js';
import { classifyError, envelopeToToolResult } from '../core/error-envelope.js';
import type { ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { parseExtendScriptPayload } from '../utils/extendscript-result.js';
import { jsString } from '../utils/js-string.js';

export async function runSnippet(
  connection: PhotoshopConnection,
  script: string,
  timeoutMs?: number
): Promise<unknown> {
  const api = new ExtendScriptPhotoshopAPI(connection);
  return api.executeScript(script, timeoutMs);
}

export function parseSnippetResult(raw: unknown): Record<string, unknown> | undefined {
  const parsed = parseExtendScriptPayload(raw);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return undefined;
}

export function toolSuccess(
  summary: string,
  details?: Record<string, unknown>,
  nextSuggestedTool?: string
): ToolResult {
  const payload: Record<string, unknown> = { ok: true, summary };
  if (details && Object.keys(details).length > 0) payload.details = details;
  if (nextSuggestedTool) payload.next_suggested_tool = nextSuggestedTool;
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

export function toolFailure(
  error: unknown,
  fallbackNextTool?: string
): ToolResult {
  const message = error instanceof Error ? error.message : String(error);
  const env = classifyError(message);
  if (!env.suggested_next_tool && fallbackNextTool) {
    env.suggested_next_tool = fallbackNextTool;
  }
  return envelopeToToolResult(env);
}

export function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, n));
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNum(value, min, max, fallback));
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function parseRgb(raw: unknown, fallback: RgbColor = { r: 0, g: 0, b: 0 }): RgbColor {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  return {
    r: clampInt(obj.r ?? obj.red, 0, 255, fallback.r),
    g: clampInt(obj.g ?? obj.green, 0, 255, fallback.g),
    b: clampInt(obj.b ?? obj.blue, 0, 255, fallback.b),
  };
}

/**
 * Wrap a multi-step ExtendScript body in a single Photoshop history state (`suspendHistory`)
 * so one Undo reverts the entire recipe.
 */
export async function executeRecipe(
  connection: PhotoshopConnection,
  historyName: string,
  body: string,
  timeoutMs = 120_000
): Promise<ToolResult> {
  const script = `
    if (app.documents.length === 0) {
      return { ok: false, code: 'no_active_document', message: 'No active document', suggested_next_tool: 'photoshop_get_state' };
    }
    var __mcp_recipeResult = null;
    var __mcp_recipeError = null;
    function __mcp_runRecipeBody() {
      try {
        __mcp_recipeResult = (function() {
          ${body}
        })();
      } catch (e) {
        __mcp_recipeError = e && e.message ? String(e.message) : String(e);
      }
    }
    try {
      app.activeDocument.suspendHistory("${jsString(historyName)}", "__mcp_runRecipeBody()");
    } catch (eSus) {
      if (!__mcp_recipeResult && !__mcp_recipeError) {
        __mcp_recipeError = eSus && eSus.message ? String(eSus.message) : String(eSus);
      }
    }
    if (__mcp_recipeError) {
      return { ok: false, code: 'extendscript_runtime_error', message: __mcp_recipeError, suggested_next_tool: 'photoshop_get_state' };
    }
    return __mcp_recipeResult || { ok: true, summary: "${jsString(historyName)} completed", undo_history_states_consumed: 1 };
  `;

  try {
    const raw = await runSnippet(connection, script, timeoutMs);
    const parsed = parseSnippetResult(raw);
    if (!parsed) {
      return toolFailure(new Error(`Unparseable recipe result: ${String(raw)}`));
    }
    if (parsed.ok === false) {
      return envelopeToToolResult({
        ok: false,
        code: (typeof parsed.code === 'string' ? parsed.code : 'extendscript_runtime_error') as never,
        message: String(parsed.message || `${historyName} failed`),
        ...(typeof parsed.suggested_next_tool === 'string'
          ? { suggested_next_tool: parsed.suggested_next_tool }
          : {}),
      });
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(parsed, null, 2) }],
    };
  } catch (error) {
    return toolFailure(error);
  }
}
