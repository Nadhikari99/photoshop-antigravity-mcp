import { ES_CORE_HELPERS, ES_TEXT_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import { installUserFont } from '../platform/install-font.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, clampNum, parseRgb, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

const JUSTIFICATIONS = [
  'LEFT', 'CENTER', 'RIGHT', 'LEFTJUSTIFIED', 'CENTERJUSTIFIED', 'RIGHTJUSTIFIED', 'FULLYJUSTIFIED',
] as const;

const WARP_STYLES = [
  'none', 'arc', 'arc_lower', 'arc_upper', 'arch', 'bulge', 'shell_lower', 'shell_upper',
  'flag', 'wave', 'fish', 'rise', 'fisheye', 'inflate', 'squeeze', 'twist',
] as const;

const WARP_TO_PS_ENUM: Record<string, string> = {
  none: 'warpNone',
  arc: 'warpArc',
  arc_lower: 'warpArcLower',
  arc_upper: 'warpArcUpper',
  arch: 'warpArch',
  bulge: 'warpBulge',
  shell_lower: 'warpShellLower',
  shell_upper: 'warpShellUpper',
  flag: 'warpFlag',
  wave: 'warpWave',
  fish: 'warpFish',
  rise: 'warpRise',
  fisheye: 'warpFisheye',
  inflate: 'warpInflate',
  squeeze: 'warpSqueeze',
  twist: 'warpTwist',
};

export function createTextTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_list_fonts',
        description: 'List installed Photoshop fonts ({ name, postScriptName, family, style }) with optional substring filter.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            limit: { type: 'number', minimum: 1, maximum: 1000, default: 200 },
          },
        },
      },
      handler: async (args) => listFonts(connection, args),
    },
    {
      tool: {
        name: 'photoshop_install_font',
        description: 'Install a local .ttf/.otf/.ttc/.otc font for the current user and reload Photoshop fonts immediately.',
        inputSchema: {
          type: 'object',
          properties: { file_path: { type: 'string' } },
          required: ['file_path'],
        },
      },
      handler: async (args) => installFont(connection, args),
    },
    {
      tool: {
        name: 'photoshop_create_text_layer',
        description:
          'Create a text layer with font, size, RGB color, tracking, leading, alignment, uppercase, faux_bold, or paragraph box width/height.',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            x: { type: 'number', default: 100 },
            y: { type: 'number', default: 100 },
            font_size: { type: 'number', minimum: 1, default: 48 },
            font_name: { type: 'string', description: 'Display or PostScript font name (e.g. Impact, Arial-BoldMT)' },
            red: { type: 'number', minimum: 0, maximum: 255, default: 255 },
            green: { type: 'number', minimum: 0, maximum: 255, default: 255 },
            blue: { type: 'number', minimum: 0, maximum: 255, default: 255 },
            tracking: { type: 'number', minimum: -1000, maximum: 10000 },
            leading: { type: 'number', minimum: 0.1 },
            kind: { type: 'string', enum: ['point', 'paragraph'] },
            box_width: { type: 'number', minimum: 1 },
            box_height: { type: 'number', minimum: 1 },
            alignment: { type: 'string', enum: [...JUSTIFICATIONS] },
            uppercase: { type: 'boolean' },
            faux_bold: { type: 'boolean' },
            faux_italic: { type: 'boolean' },
            layer_name: { type: 'string' },
          },
          required: ['text'],
        },
      },
      handler: async (args) => createTextLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_set_text_style',
        description: 'Update text content, font, size, color, tracking, leading, alignment, uppercase, or paragraph box on the active text layer.',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            font_name: { type: 'string' },
            font_size: { type: 'number', minimum: 1 },
            red: { type: 'number', minimum: 0, maximum: 255 },
            green: { type: 'number', minimum: 0, maximum: 255 },
            blue: { type: 'number', minimum: 0, maximum: 255 },
            tracking: { type: 'number', minimum: -1000, maximum: 10000 },
            leading: { type: 'number', minimum: 0.1 },
            kind: { type: 'string', enum: ['point', 'paragraph'] },
            box_width: { type: 'number', minimum: 1 },
            box_height: { type: 'number', minimum: 1 },
            alignment: { type: 'string', enum: [...JUSTIFICATIONS] },
            uppercase: { type: 'boolean' },
            faux_bold: { type: 'boolean' },
            faux_italic: { type: 'boolean' },
          },
        },
      },
      handler: async (args) => setTextStyle(connection, args),
    },
    {
      tool: {
        name: 'photoshop_set_text_ranges',
        description: 'Style specific character ranges [from, to) inside a single text layer (mixed fonts, sizes, or highlight colors on one line).',
        inputSchema: {
          type: 'object',
          properties: {
            ranges: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                properties: {
                  from: { type: 'number', minimum: 0 },
                  to: { type: 'number', minimum: 1 },
                  font_name: { type: 'string' },
                  font_size: { type: 'number', minimum: 1 },
                  red: { type: 'number', minimum: 0, maximum: 255 },
                  green: { type: 'number', minimum: 0, maximum: 255 },
                  blue: { type: 'number', minimum: 0, maximum: 255 },
                  tracking: { type: 'number' },
                },
                required: ['from', 'to'],
              },
            },
          },
          required: ['ranges'],
        },
      },
      handler: async (args) => setTextRanges(connection, args),
    },
    {
      tool: {
        name: 'photoshop_set_text_warp',
        description: 'Apply Photoshop Text Warp (arc, arch, bulge, flag, wave, rise, inflate, etc.) to the active text layer for dynamic poster/thumbnail headlines.',
        inputSchema: {
          type: 'object',
          properties: {
            style: { type: 'string', enum: [...WARP_STYLES], default: 'arc' },
            bend: { type: 'number', minimum: -100, maximum: 100, default: 25 },
            horizontal_distortion: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            vertical_distortion: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            orientation: { type: 'string', enum: ['horizontal', 'vertical'], default: 'horizontal' },
          },
          required: ['style'],
        },
      },
      handler: async (args) => setTextWarp(connection, args),
    },
  ];
}

async function listFonts(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  const limit = clampInt(args.limit, 1, 1000, 200);
  const script = `
    var q = ${jsStringLiteral(query)};
    var lim = ${limit};
    var out = [];
    for (var i = 0; i < app.fonts.length; i++) {
      var f = app.fonts[i];
      var name = '', ps = '', fam = '', sty = '';
      try { name = String(f.name || ''); } catch (e0) {}
      try { ps = String(f.postScriptName || ''); } catch (e1) {}
      try { fam = String(f.family || ''); } catch (e2) {}
      try { sty = String(f.style || ''); } catch (e3) {}
      if (q && (name + ' ' + ps + ' ' + fam).toLowerCase().indexOf(q) < 0) continue;
      out.push({ name: name, postScriptName: ps, family: fam, style: sty });
      if (out.length >= lim) break;
    }
    return { total: app.fonts.length, returned: out.length, fonts: out };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Listed ${parsed?.returned ?? 0} font(s)`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function installFont(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const filePath = String(args.file_path ?? '').trim();
  if (!filePath) return toolFailure(new Error('file_path is required'));
  try {
    const installed = await installUserFont(filePath);
    let refreshed = false;
    try {
      await runSnippet(connection, 'app.refreshFonts(); return { ok: true };');
      refreshed = true;
    } catch {
      refreshed = false;
    }
    return toolSuccess(`Installed font (${installed.postScriptNames.join(', ') || installed.installedPath})`, {
      ...installed,
      fonts_refreshed: refreshed,
    });
  } catch (err) {
    return toolFailure(err);
  }
}

function extractTextStyleOpts(args: Record<string, unknown>): Record<string, unknown> {
  const opts: Record<string, unknown> = {};
  if (typeof args.font_name === 'string' && args.font_name.trim()) opts.fontName = args.font_name.trim();
  if (typeof args.font_size === 'number' && args.font_size > 0) opts.fontSize = args.font_size;
  if (typeof args.red === 'number' && typeof args.green === 'number' && typeof args.blue === 'number') {
    const rgb = parseRgb(args);
    opts.red = rgb.r; opts.green = rgb.g; opts.blue = rgb.b;
  }
  if (typeof args.tracking === 'number') opts.tracking = clampNum(args.tracking, -1000, 10000, 0);
  if (typeof args.leading === 'number' && args.leading > 0) opts.leading = args.leading;
  if (args.kind === 'point' || args.kind === 'paragraph') opts.kind = args.kind;
  if (typeof args.box_width === 'number' && args.box_width > 0) opts.boxWidth = args.box_width;
  if (typeof args.box_height === 'number' && args.box_height > 0) opts.boxHeight = args.box_height;
  if (typeof args.alignment === 'string') opts.alignment = args.alignment;
  if (typeof args.uppercase === 'boolean') opts.uppercase = args.uppercase;
  if (typeof args.faux_bold === 'boolean') opts.fauxBold = args.faux_bold;
  if (typeof args.faux_italic === 'boolean') opts.fauxItalic = args.faux_italic;
  return opts;
}

async function createTextLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const text = String(args.text ?? '');
  const x = typeof args.x === 'number' ? args.x : 100;
  const y = typeof args.y === 'number' ? args.y : 100;
  const opts = extractTextStyleOpts({
    red: 255, green: 255, blue: 255, font_size: 48,
    ...args,
  });
  const layerName = typeof args.layer_name === 'string' && args.layer_name.trim() ? args.layer_name.trim() : null;

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_TEXT_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var l = doc.artLayers.add();
    l.kind = LayerKind.TEXT;
    l.textItem.contents = ${jsStringLiteral(text)};
    l.textItem.position = [${x}, ${y}];
    __mcp_applyTextStyle(l.textItem, ${JSON.stringify(opts)});
    ${layerName ? `l.name = ${jsStringLiteral(layerName)};` : ''}
    return { id: l.id, layerName: String(l.name), bounds: __mcp_layerBoundsPx(l) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created text layer "${parsed?.layerName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function setTextStyle(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const opts = extractTextStyleOpts(args);
  const newText = typeof args.text === 'string' ? args.text : null;

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_TEXT_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var l = app.activeDocument.activeLayer;
    if (l.kind !== LayerKind.TEXT) throw new Error('Active layer is not a text layer');
    ${newText !== null ? `l.textItem.contents = ${jsStringLiteral(newText)};` : ''}
    __mcp_applyTextStyle(l.textItem, ${JSON.stringify(opts)});
    return { layerName: String(l.name), bounds: __mcp_layerBoundsPx(l) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Updated text layer "${parsed?.layerName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function setTextRanges(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const ranges = Array.isArray(args.ranges) ? args.ranges : [];
  if (ranges.length === 0) return toolFailure(new Error('ranges array is required'));

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_TEXT_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var l = app.activeDocument.activeLayer;
    if (l.kind !== LayerKind.TEXT) throw new Error('Active layer is not a text layer');
    var ref = new ActionReference();
    ref.putEnumerated(cTID('TxLr'), cTID('Ordn'), cTID('Trgt'));
    var getD = new ActionDescriptor();
    getD.putReference(cTID('null'), ref);
    var textDesc = executeAction(cTID('getd'), getD, DialogModes.NO);
    var list = textDesc.hasKey(cTID('TxtS')) ? textDesc.getList(cTID('TxtS')) : new ActionList();
    var ranges = ${JSON.stringify(ranges)};
    for (var i = 0; i < ranges.length; i++) {
      var r = ranges[i];
      var rDesc = new ActionDescriptor();
      rDesc.putInteger(cTID('From'), Math.max(0, Math.round(r.from)));
      rDesc.putInteger(cTID('T   '), Math.max(1, Math.round(r.to)));
      var ts = new ActionDescriptor();
      if (r.font_name) {
        var ps = resolveFontPostScriptName(r.font_name);
        if (!ps) throw new Error('font_not_found: ' + r.font_name);
        ts.putString(sTID('fontPostScriptName'), ps);
      }
      if (typeof r.font_size === 'number') ts.putUnitDouble(cTID('Sz  '), cTID('#Pnt'), r.font_size);
      if (typeof r.red === 'number' && typeof r.green === 'number' && typeof r.blue === 'number') {
        ts.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(r.red, r.green, r.blue));
      }
      if (typeof r.tracking === 'number') ts.putInteger(cTID('Trck'), r.tracking);
      rDesc.putObject(cTID('TxtS'), cTID('TxtS'), ts);
      list.putObject(cTID('Txtt'), rDesc);
    }
    var setD = new ActionDescriptor();
    setD.putReference(cTID('null'), ref);
    var tObj = new ActionDescriptor();
    tObj.putString(cTID('Txt '), l.textItem.contents);
    tObj.putList(cTID('Txtt'), list);
    setD.putObject(cTID('T   '), cTID('TxLr'), tObj);
    executeAction(cTID('setd'), setD, DialogModes.NO);
    return { layerName: String(l.name), ranges_applied: ranges.length };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Applied ${ranges.length} text range(s)`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function setTextWarp(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const styleKey = String(args.style ?? 'arc');
  const warpEnum = WARP_TO_PS_ENUM[styleKey] ?? 'warpArc';
  const bend = clampNum(args.bend, -100, 100, 25);
  const hDist = clampNum(args.horizontal_distortion, -100, 100, 0);
  const vDist = clampNum(args.vertical_distortion, -100, 100, 0);
  const orient = args.orientation === 'vertical' ? 'Vrtc' : 'Hrzn';

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var l = app.activeDocument.activeLayer;
    if (l.kind !== LayerKind.TEXT) throw new Error('Active layer is not a text layer');

    var desc = new ActionDescriptor();
    var ref = new ActionReference();
    ref.putEnumerated(cTID('TxLr'), cTID('Ordn'), cTID('Trgt'));
    desc.putReference(cTID('null'), ref);

    var toDesc = new ActionDescriptor();
    var warpDesc = new ActionDescriptor();
    warpDesc.putEnumerated(sTID('warpStyle'), sTID('warpStyle'), sTID(${jsStringLiteral(warpEnum)}));
    warpDesc.putDouble(sTID('warpValue'), ${bend});
    warpDesc.putDouble(sTID('warpPerspective'), ${hDist});
    warpDesc.putDouble(sTID('warpPerspectiveOther'), ${vDist});
    warpDesc.putEnumerated(sTID('warpRotate'), cTID('Ornt'), cTID(${jsStringLiteral(orient)}));
    toDesc.putObject(sTID('warp'), sTID('warp'), warpDesc);

    desc.putObject(cTID('T   '), cTID('TxLr'), toDesc);
    executeAction(cTID('setd'), desc, DialogModes.NO);
    return { layerName: String(l.name), style: ${jsStringLiteral(styleKey)}, bend: ${bend} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Applied text warp "${styleKey}" (bend=${bend})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
