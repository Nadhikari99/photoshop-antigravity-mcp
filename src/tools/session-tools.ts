import { readFile, unlink } from 'node:fs/promises';
import { ES_ARTBOARD_HELPERS, ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import { ExtendScriptPhotoshopAPI } from '../api/photoshop-api.js';
import { envelopeToToolResult } from '../core/error-envelope.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import { resolvePhotoshopCapabilities } from '../platform/capabilities.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { DEFAULT_SCRIPT_TIMEOUT_MS } from '../platform/script-timeout.js';
import { parseSnippetResult, runSnippet, toolFailure } from './tool-shared.js';

const PREVIEW_MAX_BYTES = 4 * 1024 * 1024;

export function createSessionTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_ping',
        description:
          'Verify Photoshop is installed, running, and responsive without launching it. Call once at session start or after a timeout.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => pingPhotoshop(connection),
    },
    {
      tool: {
        name: 'photoshop_get_version',
        description: 'Return the detected Adobe Photoshop version string and installation path.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        try {
          const info = await connection.resolvePhotoshopInfo();
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  { ok: true, version: info?.version ?? 'Unknown', path: info?.path ?? null },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_get_capabilities',
        description:
          'Return version-aware feature flags (Select Subject v2, Firefly Generative Fill/Expand/Upscale, Sky Replacement, UXP Neural Filters bridge status).',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => {
        try {
          const version = await connection.getVersion();
          const caps = await resolvePhotoshopCapabilities(version);
          return { content: [{ type: 'text', text: JSON.stringify(caps, null, 2) }] };
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_get_state',
        description:
          'Return a lightweight JSON snapshot of open documents, active document dimensions/color mode, top-level layers, active layer bounds, artboards, and selection bounds.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => getState(connection),
    },
    {
      tool: {
        name: 'photoshop_get_preview',
        description:
          'Render the active document as a JPEG image block (max_dimension_px default 1024) so you can visually inspect layout, typography, contrast, and alignment.',
        inputSchema: {
          type: 'object',
          properties: {
            max_dimension_px: {
              type: 'number',
              description: 'Maximum long edge in pixels (default 1024)',
              default: 1024,
            },
            quality: {
              type: 'number',
              description: 'JPEG quality 1-12 (default 8)',
              minimum: 1,
              maximum: 12,
              default: 8,
            },
          },
        },
      },
      handler: async (args) => getPreview(connection, args),
    },
  ];
}

async function pingPhotoshop(connection: PhotoshopConnection): Promise<ToolResult> {
  const installed = await connection.ping();
  if (!installed) {
    return envelopeToToolResult({
      ok: false,
      code: 'photoshop_unreachable',
      message: 'Adobe Photoshop was not found. Set PHOTOSHOP_PATH to Photoshop.exe and retry.',
    });
  }

  try {
    const api = new ExtendScriptPhotoshopAPI(connection);
    const raw = await api.executeScript(
      'return { docs: app.documents.length, appVersion: String(app.version) };',
      DEFAULT_SCRIPT_TIMEOUT_MS,
      { launch: false }
    );
    const parsed = parseSnippetResult(raw);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              message: 'Successfully connected to Adobe Photoshop',
              app_version: parsed?.appVersion ?? (await connection.getVersion()),
              open_documents: parsed?.docs ?? 0,
            },
            null,
            2
          ),
        },
      ],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/photoshop is not running/i.test(message)) {
      return envelopeToToolResult({
        ok: false,
        code: 'photoshop_unreachable',
        message: 'Photoshop is installed but not currently running. Open Photoshop and call photoshop_ping again.',
        suggested_next_tool: 'photoshop_ping',
      });
    }
    return toolFailure(error, 'photoshop_ping');
  }
}

async function getState(connection: PhotoshopConnection): Promise<ToolResult> {
  const script = `
    ${ES_CORE_HELPERS}
    ${ES_ARTBOARD_HELPERS}
    var context = __mcp_getContextInfo();
    if (context.hasDocument && context.document) {
      var doc = app.activeDocument;
      try { context.document.saved = doc.saved; } catch (e0) {}
      try { context.document.path = doc.fullName.fsName; } catch (e1) {}
      try { context.document.bitsPerChannel = String(doc.bitsPerChannel); } catch (e2) {}
      context.document.layers = [];
      var limit = Math.min(doc.layers.length, 40);
      for (var i = 0; i < limit; i++) {
        var lyr = doc.layers[i];
        var entry = { id: lyr.id, name: String(lyr.name), kind: String(lyr.kind || lyr.typename), visible: lyr.visible };
        context.document.layers.push(entry);
      }
      var abs = __mcp_listArtboards();
      context.document.artboards = abs;
      context.document.artboardCount = abs.length;
    }
    context.documents = [];
    var activeId = context.document ? context.document.id : null;
    for (var d = 0; d < app.documents.length; d++) {
      var od = app.documents[d];
      var dInfo = { id: od.id, name: String(od.name), width: od.width.as('px'), height: od.height.as('px'), is_active: activeId === od.id };
      try { dInfo.saved = od.saved; } catch (eS) {}
      context.documents.push(dInfo);
    }
    return context;
  `;

  try {
    const raw = await runSnippet(connection, script);
    const parsed = parseSnippetResult(raw);
    return { content: [{ type: 'text', text: JSON.stringify(parsed ?? raw, null, 2) }] };
  } catch (err) {
    return toolFailure(err);
  }
}

async function getPreview(
  connection: PhotoshopConnection,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const maxDim =
    typeof args.max_dimension_px === 'number' && Number.isFinite(args.max_dimension_px)
      ? Math.max(128, Math.min(4096, Math.round(args.max_dimension_px)))
      : 1024;
  const quality =
    typeof args.quality === 'number' && Number.isFinite(args.quality)
      ? Math.max(1, Math.min(12, Math.round(args.quality)))
      : 8;

  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var w = doc.width.as('px');
    var h = doc.height.as('px');
    var scale = (w > ${maxDim} || h > ${maxDim}) ? (${maxDim} / Math.max(w, h)) : 1;
    var dup = doc.duplicate('__mcp_preview__', true);
    if (scale < 1) {
      dup.resizeImage(UnitValue(Math.round(w * scale), 'px'), UnitValue(Math.round(h * scale), 'px'), doc.resolution, ResampleMethod.BICUBIC);
    }
    var tmpFile = new File(Folder.temp.fsName + '/ps-preview-' + (new Date().getTime()) + '.jpg');
    var opts = new JPEGSaveOptions();
    opts.quality = ${quality};
    opts.embedColorProfile = true;
    opts.formatOptions = FormatOptions.STANDARDBASELINE;
    dup.flatten();
    dup.saveAs(tmpFile, opts, true);
    dup.close(SaveOptions.DONOTSAVECHANGES);
    var layerNames = [];
    for (var i = 0; i < Math.min(doc.layers.length, 40); i++) layerNames.push(String(doc.layers[i].name));
    return {
      path: tmpFile.fsName,
      width: Math.round(w * scale),
      height: Math.round(h * scale),
      documentId: doc.id,
      documentName: String(doc.name),
      documentWidth: Math.round(w),
      documentHeight: Math.round(h),
      colorMode: String(doc.mode),
      layers: layerNames
    };
  `;

  let tempPath: string | undefined;
  try {
    const raw = await runSnippet(connection, script);
    const payload = parseSnippetResult(raw);
    if (!payload || typeof payload.path !== 'string') {
      return toolFailure(new Error('Preview script returned no file path'));
    }
    tempPath = payload.path;
    const buffer = await readFile(tempPath);
    if (buffer.byteLength > PREVIEW_MAX_BYTES) {
      return toolFailure(
        new Error(`Preview exceeds ${PREVIEW_MAX_BYTES} bytes (${buffer.byteLength}). Reduce max_dimension_px or quality.`)
      );
    }
    return {
      content: [
        { type: 'image', data: buffer.toString('base64'), mimeType: 'image/jpeg' },
        { type: 'text', text: JSON.stringify({ ok: true, ...payload, bytes: buffer.byteLength }, null, 2) },
      ],
    };
  } catch (err) {
    return toolFailure(err);
  } finally {
    if (tempPath) {
      await unlink(tempPath).catch(() => undefined);
    }
  }
}
