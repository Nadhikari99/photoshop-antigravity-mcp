import { ES_ARTBOARD_HELPERS, ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { resolveExportPath } from '../utils/export-paths.js';
import { jsString, jsStringLiteral } from '../utils/js-string.js';
import { clampInt, parseRgb, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

const CANVAS_PRESETS: Record<string, { width: number; height: number; resolution: number }> = {
  youtube_thumbnail: { width: 1280, height: 720, resolution: 72 },
  poster_a4: { width: 2480, height: 3508, resolution: 300 },
  poster_a3: { width: 3508, height: 4961, resolution: 300 },
  poster_18x24: { width: 2700, height: 3600, resolution: 150 },
  instagram_post: { width: 1080, height: 1080, resolution: 72 },
  instagram_portrait: { width: 1080, height: 1350, resolution: 72 },
  instagram_story: { width: 1080, height: 1920, resolution: 72 },
  x_post: { width: 1600, height: 900, resolution: 72 },
  presentation_16_9: { width: 1920, height: 1080, resolution: 72 },
};

export function createDocumentTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_create_document',
        description:
          'Create a new Photoshop document from a design preset (youtube_thumbnail, poster_a4, poster_a3, poster_18x24, instagram_post, instagram_portrait, instagram_story, x_post, presentation_16_9) or custom pixel width/height.',
        inputSchema: {
          type: 'object',
          properties: {
            preset: {
              type: 'string',
              enum: Object.keys(CANVAS_PRESETS),
              description: 'Optional canvas preset (sets width, height, and DPI automatically)',
            },
            width: { type: 'number', description: 'Width in pixels (required if no preset)', minimum: 1 },
            height: { type: 'number', description: 'Height in pixels (required if no preset)', minimum: 1 },
            resolution: { type: 'number', description: 'DPI resolution (default 72, or preset DPI)', default: 72 },
            color_mode: { type: 'string', enum: ['RGB', 'CMYK', 'GRAYSCALE'], default: 'RGB' },
            fill: { type: 'string', enum: ['white', 'transparent', 'background_color'], default: 'white' },
            name: { type: 'string', description: 'Document name' },
            background_rgb: {
              type: 'object',
              description: 'Optional RGB background color { r, g, b } (fills canvas if provided)',
              properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } },
            },
          },
        },
      },
      handler: async (args) => createDocument(connection, args),
    },
    {
      tool: {
        name: 'photoshop_open_image',
        description: 'Open an image or PSD file on disk as a new active Photoshop document.',
        inputSchema: {
          type: 'object',
          properties: {
            file_path: { type: 'string', description: 'Absolute path to the image or PSD file' },
          },
          required: ['file_path'],
        },
      },
      handler: async (args) => openImage(connection, args),
    },
    {
      tool: {
        name: 'photoshop_place_image',
        description:
          'Place an image file as a Smart Object layer into the active document at canvas top-left (x, y) pixels, with optional target width/height scaling.',
        inputSchema: {
          type: 'object',
          properties: {
            file_path: { type: 'string', description: 'Absolute path to the image file' },
            x: { type: 'number', description: 'Canvas X for top-left (default 0)', default: 0 },
            y: { type: 'number', description: 'Canvas Y for top-left (default 0)', default: 0 },
            max_width: { type: 'number', description: 'Optional max width in pixels (scales proportionally)' },
            max_height: { type: 'number', description: 'Optional max height in pixels (scales proportionally)' },
            layer_name: { type: 'string', description: 'Optional layer name override' },
          },
          required: ['file_path'],
        },
      },
      handler: async (args) => placeImage(connection, args),
    },
    {
      tool: {
        name: 'photoshop_list_documents',
        description: 'List all currently open Photoshop document tabs with id, name, dimensions, saved flag, and active status.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => listDocuments(connection),
    },
    {
      tool: {
        name: 'photoshop_set_active_document',
        description: 'Switch the active document tab by document_id, zero-based tab index, or document_name.',
        inputSchema: {
          type: 'object',
          properties: {
            document_id: { type: 'number', description: 'Document id from photoshop_list_documents' },
            index: { type: 'number', description: 'Zero-based tab index' },
            document_name: { type: 'string', description: 'Document name' },
          },
        },
      },
      handler: async (args) => setActiveDocument(connection, args),
    },
    {
      tool: {
        name: 'photoshop_get_document_info',
        description: 'Return dimensions, resolution, color mode, saved state, and layer count of the active document.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => getDocumentInfo(connection),
    },
    {
      tool: {
        name: 'photoshop_resize_image',
        description: 'Resize the entire document image dimensions in pixels.',
        inputSchema: {
          type: 'object',
          properties: {
            width: { type: 'number', minimum: 1, description: 'Target width in pixels' },
            height: { type: 'number', minimum: 1, description: 'Target height in pixels (omit to preserve aspect ratio)' },
            resolution: { type: 'number', minimum: 1, description: 'Optional new DPI' },
          },
          required: ['width'],
        },
      },
      handler: async (args) => resizeImage(connection, args),
    },
    {
      tool: {
        name: 'photoshop_crop_document',
        description: 'Crop the active document to pixel bounds [left, top, right, bottom].',
        inputSchema: {
          type: 'object',
          properties: {
            left: { type: 'number' },
            top: { type: 'number' },
            right: { type: 'number' },
            bottom: { type: 'number' },
          },
          required: ['left', 'top', 'right', 'bottom'],
        },
      },
      handler: async (args) => cropDocument(connection, args),
    },
    {
      tool: {
        name: 'photoshop_save_document',
        description: 'Save the active document as PSD, JPEG, or PNG. Defaults to ~/.photoshop-antigravity-mcp/exports/ if path is omitted.',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Optional absolute file path' },
            format: { type: 'string', enum: ['PSD', 'JPEG', 'PNG'], default: 'PSD' },
            quality: { type: 'number', minimum: 1, maximum: 12, default: 10 },
          },
        },
      },
      handler: async (args) => saveDocument(connection, args),
    },
    {
      tool: {
        name: 'photoshop_export_as',
        description: 'Export a copy of the active document (or a specific artboard_id) as PNG, JPEG, WEBP, or AVIF without altering the open document.',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Optional absolute file path' },
            format: { type: 'string', enum: ['PNG', 'JPEG', 'WEBP', 'AVIF'], default: 'PNG' },
            quality: { type: 'number', minimum: 0, maximum: 100, default: 85 },
            artboard_id: { type: 'number', description: 'Optional artboard id to export only that board' },
          },
        },
      },
      handler: async (args) => exportAs(connection, args),
    },
    {
      tool: {
        name: 'photoshop_close_document',
        description: 'Close the active (or document_id-pinned) document.',
        inputSchema: {
          type: 'object',
          properties: {
            save: { type: 'boolean', default: false },
          },
        },
      },
      handler: async (args) => closeDocument(connection, args),
    },
  ];
}

async function createDocument(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const presetKey = typeof args.preset === 'string' ? args.preset : undefined;
  const preset = presetKey ? CANVAS_PRESETS[presetKey] : undefined;
  const width = typeof args.width === 'number' && args.width > 0 ? Math.round(args.width) : preset?.width;
  const height = typeof args.height === 'number' && args.height > 0 ? Math.round(args.height) : preset?.height;
  if (!width || !height) {
    return toolFailure(new Error('Provide either a valid preset or positive width and height.'));
  }
  const resolution =
    typeof args.resolution === 'number' && args.resolution > 0 ? Math.round(args.resolution) : (preset?.resolution ?? 72);
  const modeMap: Record<string, string> = {
    RGB: 'NewDocumentMode.RGB',
    CMYK: 'NewDocumentMode.CMYK',
    GRAYSCALE: 'NewDocumentMode.GRAYSCALE',
  };
  const mode = modeMap[String(args.color_mode ?? 'RGB').toUpperCase()] ?? 'NewDocumentMode.RGB';
  const fillMap: Record<string, string> = {
    white: 'DocumentFill.WHITE',
    transparent: 'DocumentFill.TRANSPARENT',
    background_color: 'DocumentFill.BACKGROUNDCOLOR',
  };
  const fill = fillMap[String(args.fill ?? 'white')] ?? 'DocumentFill.WHITE';
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : (presetKey ?? 'Untitled');
  const bgRgb = args.background_rgb ? parseRgb(args.background_rgb) : null;

  const script = `
    ${ES_CORE_HELPERS}
    var doc = app.documents.add(
      UnitValue(${width}, 'px'),
      UnitValue(${height}, 'px'),
      ${resolution},
      ${jsStringLiteral(name)},
      ${mode},
      ${fill}
    );
    ${bgRgb ? `
    try {
      if (doc.activeLayer.isBackgroundLayer) doc.activeLayer.isBackgroundLayer = false;
      doc.selection.selectAll();
      doc.selection.fill(__mcp_solidColorObj(${bgRgb.r}, ${bgRgb.g}, ${bgRgb.b}));
      doc.selection.deselect();
    } catch (eBg) {}
    ` : ''}
    return {
      id: doc.id,
      name: String(doc.name),
      width: doc.width.as('px'),
      height: doc.height.as('px'),
      resolution: doc.resolution
    };
  `;
  try {
    const raw = await runSnippet(connection, script);
    const parsed = parseSnippetResult(raw);
    return toolSuccess(`Created document "${name}" (${width}x${height}px @ ${resolution}dpi)`, parsed ?? { raw });
  } catch (err) {
    return toolFailure(err);
  }
}

async function openImage(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const filePath = String(args.file_path ?? '').trim();
  if (!filePath) return toolFailure(new Error('file_path is required'));
  const script = `
    var f = new File(${jsStringLiteral(filePath)});
    if (!f.exists) throw new Error('File not found: ' + ${jsStringLiteral(filePath)});
    var doc = app.open(f);
    return { id: doc.id, name: String(doc.name), width: doc.width.as('px'), height: doc.height.as('px') };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Opened ${filePath}`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function placeImage(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const filePath = String(args.file_path ?? '').trim();
  if (!filePath) return toolFailure(new Error('file_path is required'));
  const x = typeof args.x === 'number' && Number.isFinite(args.x) ? args.x : 0;
  const y = typeof args.y === 'number' && Number.isFinite(args.y) ? args.y : 0;
  const maxW = typeof args.max_width === 'number' && args.max_width > 0 ? args.max_width : null;
  const maxH = typeof args.max_height === 'number' && args.max_height > 0 ? args.max_height : null;
  const layerName = typeof args.layer_name === 'string' && args.layer_name.trim() ? args.layer_name.trim() : null;

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var f = new File(${jsStringLiteral(filePath)});
    if (!f.exists) throw new Error('File not found: ' + ${jsStringLiteral(filePath)});
    var desc = new ActionDescriptor();
    desc.putPath(cTID('null'), f);
    desc.putEnumerated(cTID('FTcs'), cTID('QCSt'), cTID('Qcsa'));
    var off = new ActionDescriptor();
    off.putUnitDouble(cTID('Hrzn'), cTID('#Pxl'), 0);
    off.putUnitDouble(cTID('Vrtc'), cTID('#Pxl'), 0);
    desc.putObject(cTID('Ofst'), cTID('Ofst'), off);
    executeAction(cTID('Plc '), desc, DialogModes.NO);

    var lyr = app.activeDocument.activeLayer;
    ${layerName ? `lyr.name = ${jsStringLiteral(layerName)};` : ''}
    var b = __mcp_layerBoundsPx(lyr);
    ${maxW !== null || maxH !== null ? `
    var curW = Math.max(1, b.width);
    var curH = Math.max(1, b.height);
    var scaleRatio = 1;
    ${maxW !== null ? `scaleRatio = Math.min(scaleRatio, ${maxW} / curW);` : ''}
    ${maxH !== null ? `scaleRatio = Math.min(scaleRatio, ${maxH} / curH);` : ''}
    if (scaleRatio !== 1) {
      var pct = scaleRatio * 100;
      lyr.resize(pct, pct, AnchorPosition.TOPLEFT);
      b = __mcp_layerBoundsPx(lyr);
    }
    ` : ''}
    lyr.translate(${x} - b.left, ${y} - b.top);
    b = __mcp_layerBoundsPx(lyr);
    return { layerName: String(lyr.name), layerId: lyr.id, bounds: b };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Placed image at (${x}, ${y})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function listDocuments(connection: PhotoshopConnection): Promise<ToolResult> {
  const script = `
    ${ES_CORE_HELPERS}
    ${ES_ARTBOARD_HELPERS}
    var out = [];
    var activeId = app.documents.length > 0 ? app.activeDocument.id : null;
    for (var i = 0; i < app.documents.length; i++) {
      var d = app.documents[i];
      var item = {
        id: d.id,
        index: i,
        name: String(d.name),
        width: d.width.as('px'),
        height: d.height.as('px'),
        resolution: d.resolution,
        is_active: activeId === d.id
      };
      try { item.saved = d.saved; } catch (eS) {}
      try { item.path = d.fullName.fsName; } catch (eP) {}
      out.push(item);
    }
    return { count: out.length, documents: out };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Listed ${parsed?.count ?? 0} open document(s)`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function setActiveDocument(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const docId = typeof args.document_id === 'number' ? Math.trunc(args.document_id) : null;
  const idx = typeof args.index === 'number' ? Math.trunc(args.index) : null;
  const docName = typeof args.document_name === 'string' ? args.document_name : null;

  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var target = null;
    ${docId !== null ? `
    for (var i = 0; i < app.documents.length; i++) {
      if (app.documents[i].id === ${docId}) { target = app.documents[i]; break; }
    }` : idx !== null ? `
    if (${idx} >= 0 && ${idx} < app.documents.length) target = app.documents[${idx}];
    ` : docName !== null ? `
    for (var i = 0; i < app.documents.length; i++) {
      if (String(app.documents[i].name) === ${jsStringLiteral(docName)}) { target = app.documents[i]; break; }
    }` : ''}
    if (!target) throw new Error('document_not_found');
    app.activeDocument = target;
    return { id: target.id, name: String(target.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Activated document "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err, 'photoshop_list_documents');
  }
}

async function getDocumentInfo(connection: PhotoshopConnection): Promise<ToolResult> {
  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var d = app.activeDocument;
    var info = {
      id: d.id,
      name: String(d.name),
      width: d.width.as('px'),
      height: d.height.as('px'),
      resolution: d.resolution,
      colorMode: String(d.mode),
      bitsPerChannel: String(d.bitsPerChannel),
      layerCount: d.layers.length
    };
    try { info.saved = d.saved; } catch (eS) {}
    try { info.path = d.fullName.fsName; } catch (eP) {}
    return info;
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess('Retrieved document info', parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function resizeImage(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const width = clampInt(args.width, 1, 30000, 1024);
  const height = typeof args.height === 'number' && args.height > 0 ? Math.round(args.height) : null;
  const res = typeof args.resolution === 'number' && args.resolution > 0 ? Math.round(args.resolution) : null;
  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var d = app.activeDocument;
    var targetH = ${height !== null ? height : 'Math.round(d.height.as("px") * (' + width + ' / d.width.as("px")))'};
    d.resizeImage(UnitValue(${width}, 'px'), UnitValue(targetH, 'px'), ${res !== null ? res : 'd.resolution'}, ResampleMethod.BICUBIC);
    return { width: d.width.as('px'), height: d.height.as('px'), resolution: d.resolution };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Resized image to ${parsed?.width}x${parsed?.height}px`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function cropDocument(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const l = Number(args.left);
  const t = Number(args.top);
  const r = Number(args.right);
  const b = Number(args.bottom);
  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var d = app.activeDocument;
    d.crop([UnitValue(${l}, 'px'), UnitValue(${t}, 'px'), UnitValue(${r}, 'px'), UnitValue(${b}, 'px')]);
    return { width: d.width.as('px'), height: d.height.as('px') };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Cropped document to ${parsed?.width}x${parsed?.height}px`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function saveDocument(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const format = String(args.format ?? 'PSD').toUpperCase();
  const ext = format === 'JPEG' ? 'jpg' : format.toLowerCase();
  const path = resolveExportPath(typeof args.path === 'string' ? args.path : undefined, ext);
  const quality = clampInt(args.quality, 1, 12, 10);

  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var d = app.activeDocument;
    var f = new File(${jsStringLiteral(path)});
    if (${jsStringLiteral(format)} === 'JPEG') {
      var j = new JPEGSaveOptions();
      j.quality = ${quality};
      j.embedColorProfile = true;
      d.saveAs(f, j, true);
    } else if (${jsStringLiteral(format)} === 'PNG') {
      var p = new PNGSaveOptions();
      p.compression = 9;
      d.saveAs(f, p, true);
    } else {
      var ps = new PhotoshopSaveOptions();
      ps.embedColorProfile = true;
      d.saveAs(f, ps, true);
    }
    return { path: f.fsName, format: ${jsStringLiteral(format)} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Saved ${format} to ${parsed?.path ?? path}`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function exportAs(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const format = (['PNG', 'JPEG', 'WEBP', 'AVIF'].includes(String(args.format).toUpperCase())
    ? String(args.format).toUpperCase()
    : 'PNG') as 'PNG' | 'JPEG' | 'WEBP' | 'AVIF';
  const ext = format === 'JPEG' ? 'jpg' : format.toLowerCase();
  const path = resolveExportPath(typeof args.path === 'string' ? args.path : undefined, ext);
  const quality = clampInt(args.quality, 0, 100, 85);
  const artboardId = typeof args.artboard_id === 'number' ? Math.trunc(args.artboard_id) : null;

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_ARTBOARD_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var openedDup = false;
    ${artboardId !== null ? `
    var ab = __mcp_findArtboard(${artboardId}, null);
    if (!ab || ab.ambiguous) return { ok: false, code: 'artboard_not_found', message: 'Artboard not found: ${artboardId}' };
    doc = __mcp_duplicateCropToArtboard(ab);
    openedDup = true;
    ` : ''}
    var outFile = new File(${jsStringLiteral(path)});
    var res = __mcp_exportDoc(doc, outFile, ${jsStringLiteral(format)}, ${quality});
    if (openedDup) { try { doc.close(SaveOptions.DONOTSAVECHANGES); } catch (eC) {} }
    if (res.ok === false) return res;
    return { ok: true, path: outFile.fsName, format: ${jsStringLiteral(format)}, method: res.method };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    if (parsed?.ok === false) {
      return toolFailure(new Error(String(parsed.message ?? 'Export failed')));
    }
    return toolSuccess(`Exported ${format} to ${parsed?.path ?? path}`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function closeDocument(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const save = args.save === true;
  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var name = String(app.activeDocument.name);
    app.activeDocument.close(${save ? 'SaveOptions.SAVECHANGES' : 'SaveOptions.DONOTSAVECHANGES'});
    return { closed: true, name: name };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Closed document "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
