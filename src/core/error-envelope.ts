import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ToolHandler } from './tool-registry.js';
import { readOsDriveFreeBytes } from '../platform/os-free-space.js';

export type PhotoshopErrorCode =
  | 'no_active_document'
  | 'no_active_layer'
  | 'layer_not_found'
  | 'document_not_found'
  | 'invalid_arguments'
  | 'selection_required'
  | 'version_unsupported'
  | 'generative_unavailable'
  | 'generative_timeout'
  | 'generative_credits_exhausted'
  | 'generative_no_selection'
  | 'extendscript_timeout'
  | 'scratch_disk_full'
  | 'artboard_not_found'
  | 'uxp_bridge_unavailable'
  | 'extendscript_runtime_error'
  | 'file_not_found'
  | 'font_not_found'
  | 'not_text_layer'
  | 'unsupported_color_mode'
  | 'no_base_layer_below'
  | 'not_clipping'
  | 'uac_elevation_mismatch'
  | 'photoshop_unreachable'
  | 'automation_permission_denied'
  | 'photoshop_app_not_resolved'
  | 'unknown';

export interface PhotoshopErrorEnvelope {
  ok: false;
  code: PhotoshopErrorCode;
  message: string;
  suggested_next_tool?: string;
  suggested_args?: Record<string, unknown>;
}

export const PHOTOSHOP_MIN_FREE_BYTES = 10 * 1024 * 1024 * 1024;
const SCRATCH_DISK_FULL_PATTERN =
  /scratch disks are full|scratch disk is full|scratch disk full|scratch disk low|not enough space on the scratch disk|\(number:\s*-25010\)/i;

const ERROR_PATTERNS: Array<{
  pattern: RegExp;
  code: PhotoshopErrorCode;
  suggested_next_tool?: string;
}> = [
  { pattern: /document_not_found/i, code: 'document_not_found', suggested_next_tool: 'photoshop_list_documents' },
  { pattern: /no active document|no documents/i, code: 'no_active_document', suggested_next_tool: 'photoshop_get_state' },
  { pattern: /no active layer|layer not found/i, code: 'layer_not_found', suggested_next_tool: 'photoshop_get_layers' },
  { pattern: /no base layer below|nothing to clip/i, code: 'no_base_layer_below', suggested_next_tool: 'photoshop_get_layers' },
  { pattern: /not clipping|not a clipping mask/i, code: 'not_clipping', suggested_next_tool: 'photoshop_get_layers' },
  { pattern: /ActiveX component can't create object|\(429\)|Access is denied|-2147024891/i, code: 'uac_elevation_mismatch', suggested_next_tool: 'photoshop_ping' },
  {
    pattern: /script execution timeout|script timed out|waiting in the execution queue|appleevent timed out|ETIMEDOUT/i,
    code: 'extendscript_timeout',
    suggested_next_tool: 'photoshop_ping',
  },
  { pattern: /artboard_not_found|artboard not found|no artboard/i, code: 'artboard_not_found', suggested_next_tool: 'photoshop_list_artboards' },
  { pattern: /generative.*timeout|generative.*timed out/i, code: 'generative_timeout', suggested_next_tool: 'photoshop_get_preview' },
  { pattern: /generative_no_selection|selection required for generative/i, code: 'generative_no_selection', suggested_next_tool: 'photoshop_select_rectangle' },
  { pattern: /generative.*credit|quota|sign in/i, code: 'generative_credits_exhausted', suggested_next_tool: 'photoshop_get_capabilities' },
  { pattern: /uxp.?bridge|neural filter.*bridge/i, code: 'uxp_bridge_unavailable', suggested_next_tool: 'photoshop_get_capabilities' },
  { pattern: /version_unsupported|not supported.*version/i, code: 'version_unsupported', suggested_next_tool: 'photoshop_get_capabilities' },
  { pattern: /generative/i, code: 'generative_unavailable', suggested_next_tool: 'photoshop_get_capabilities' },
  { pattern: /not a text layer/i, code: 'not_text_layer', suggested_next_tool: 'photoshop_create_text_layer' },
  { pattern: /file not found|does not exist/i, code: 'file_not_found' },
  { pattern: /color mode/i, code: 'unsupported_color_mode', suggested_next_tool: 'photoshop_get_document_info' },
  { pattern: /selection/i, code: 'selection_required', suggested_next_tool: 'photoshop_get_state' },
  { pattern: /syntax error|error 8:/i, code: 'extendscript_runtime_error', suggested_next_tool: 'photoshop_get_state' },
];

export function classifyError(message: string): PhotoshopErrorEnvelope {
  if (SCRATCH_DISK_FULL_PATTERN.test(message)) {
    return {
      ok: false,
      code: 'scratch_disk_full',
      message: `${message} Free disk space on the primary scratch drive (C:\\ on Windows) and restart Photoshop.`,
    };
  }
  if (/font_not_found/i.test(message)) {
    return {
      ok: false,
      code: 'font_not_found',
      message: `${message} Call photoshop_list_fonts to pick an installed postScriptName, or install a .ttf/.otf with photoshop_install_font.`,
      suggested_next_tool: 'photoshop_list_fonts',
    };
  }
  if (/\(-1743\)/.test(message)) {
    return {
      ok: false,
      code: 'automation_permission_denied',
      message: `${message} Grant Automation permission for Adobe Photoshop in macOS Privacy & Security.`,
      suggested_next_tool: 'photoshop_ping',
    };
  }
  if (/\((?:-600|-609|-10810|-10822|-10827)\)/.test(message)) {
    return {
      ok: false,
      code: 'photoshop_unreachable',
      message: `${message} Ensure Adobe Photoshop is running in the same user session.`,
      suggested_next_tool: 'photoshop_ping',
    };
  }

  for (const rule of ERROR_PATTERNS) {
    if (rule.pattern.test(message)) {
      const extra =
        rule.code === 'uac_elevation_mismatch'
          ? ' Ensure Adobe Photoshop and Antigravity run at the same UAC privilege level (neither or both as Administrator), and verify Photoshop COM registration.'
          : '';
      return {
        ok: false,
        code: rule.code,
        message: `${message}${extra}`,
        ...(rule.suggested_next_tool ? { suggested_next_tool: rule.suggested_next_tool } : {}),
      };
    }
  }

  return {
    ok: false,
    code: message.includes('ERROR:') ? 'extendscript_runtime_error' : 'unknown',
    message,
    suggested_next_tool: 'photoshop_get_state',
  };
}

export function envelopeToToolResult(envelope: PhotoshopErrorEnvelope): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
    isError: true,
  };
}

export function buildEnvelopeFromError(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return envelopeToToolResult(classifyError(message));
}

async function applyScratchDiskAndTimeoutHints(
  toolName: string,
  result: CallToolResult
): Promise<CallToolResult> {
  const text = result.content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
  if (!text) return result;

  try {
    const parsed = JSON.parse(text) as PhotoshopErrorEnvelope;
    if (parsed.ok !== false || parsed.code !== 'extendscript_timeout') return result;

    const freeBytes = await readOsDriveFreeBytes().catch(() => null);
    if (freeBytes !== null && freeBytes < PHOTOSHOP_MIN_FREE_BYTES) {
      const freeGb = (freeBytes / (1024 * 1024 * 1024)).toFixed(1);
      return envelopeToToolResult({
        ok: false,
        code: 'scratch_disk_full',
        message: `Scripting timed out and primary OS drive has only ${freeGb} GB free (below Photoshop's 10 GB minimum).`,
      });
    }

    if (toolName === 'photoshop_execute_script') {
      return envelopeToToolResult({
        ...parsed,
        message: `${parsed.message} Retry once with a higher timeout_ms (up to 600000), or call photoshop_ping to verify Photoshop finished.`,
        suggested_next_tool: 'photoshop_execute_script',
        suggested_args: { timeout_ms: 180000 },
      });
    }
  } catch {
    // Non-JSON text error
  }
  return result;
}

export function wrapToolHandler(toolName: string, handler: ToolHandler): ToolHandler {
  return async (args) => {
    try {
      const result = await handler(args);
      if (result.isError) {
        return await applyScratchDiskAndTimeoutHints(toolName, result);
      }
      return result;
    } catch (error) {
      return await applyScratchDiskAndTimeoutHints(toolName, buildEnvelopeFromError(error));
    }
  };
}
