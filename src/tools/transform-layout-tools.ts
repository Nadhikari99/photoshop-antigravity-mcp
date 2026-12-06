import { ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampNum, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createTransformLayoutTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_move_layer',
        description: 'Move the active (or named) layer by (delta_x, delta_y) pixels, OR place its top-left/center at absolute canvas (x, y).',
        inputSchema: {
          type: 'object',
          properties: {
            layer_name: { type: 'string' },
            delta_x: { type: 'number', description: 'Relative X offset in px' },
            delta_y: { type: 'number', description: 'Relative Y offset in px' },
            x: { type: 'number', description: 'Absolute target X in px (used if delta_x omitted)' },
            y: { type: 'number', description: 'Absolute target Y in px (used if delta_y omitted)' },
            anchor: { type: 'string', enum: ['top_left', 'center'], default: 'top_left' },
          },
        },
      },
      handler: async (args) => moveLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_scale_layer',
        description: 'Scale the active layer by percentage (100 = unchanged) or fit_to_document.',
        inputSchema: {
          type: 'object',
          properties: {
            scale_percent: { type: 'number', minimum: 1 },
            width_percent: { type: 'number', minimum: 1 },
            height_percent: { type: 'number', minimum: 1 },
            fit_to_document: { type: 'boolean', description: 'If true, scales to fit or fill canvas instead of scale_percent' },
            fill_document: { type: 'boolean', default: false, description: 'Cover entire canvas (may crop) when fit_to_document=true' },
            center_anchor: { type: 'boolean', default: true },
          },
        },
      },
      handler: async (args) => scaleLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_rotate_or_flip_layer',
        description: 'Rotate the active layer by degrees, or flip horizontal / vertical.',
        inputSchema: {
          type: 'object',
          properties: {
            degrees: { type: 'number', description: 'Clockwise rotation degrees' },
            flip: { type: 'string', enum: ['horizontal', 'vertical'] },
          },
        },
      },
      handler: async (args) => rotateOrFlip(connection, args),
    },
    {
      tool: {
        name: 'photoshop_align_layers',
        description:
          'Align one or more layers (or the active layer) to the canvas, selection, or safe-margin box: left, center_x, right, top, center_y, bottom, or center.',
        inputSchema: {
          type: 'object',
          properties: {
            alignment: {
              type: 'string',
              enum: ['left', 'center_x', 'right', 'top', 'center_y', 'bottom', 'center'],
            },
            layer_names: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional list of layer names (defaults to active layer)',
            },
            relative_to: { type: 'string', enum: ['canvas', 'selection', 'margin'], default: 'canvas' },
            margin_px: { type: 'number', minimum: 0, default: 48, description: 'Inset margin in px when relative_to=margin' },
          },
          required: ['alignment'],
        },
      },
      handler: async (args) => alignLayers(connection, args),
    },
    {
      tool: {
        name: 'photoshop_distribute_layers',
        description: 'Evenly distribute 3 or more named layers horizontally or vertically by their centers or spacing.',
        inputSchema: {
          type: 'object',
          properties: {
            layer_names: { type: 'array', items: { type: 'string' }, minItems: 3 },
            axis: { type: 'string', enum: ['horizontal', 'vertical'] },
          },
          required: ['layer_names', 'axis'],
        },
      },
      handler: async (args) => distributeLayers(connection, args),
    },
    {
      tool: {
        name: 'photoshop_add_guides',
        description:
          'Add non-printing Photoshop ruler guides: margins, uniform grid (rows/cols), youtube_safe_zone (bottom-right timestamp + edge margins), or explicit horizontal/vertical positions.',
        inputSchema: {
          type: 'object',
          properties: {
            preset: { type: 'string', enum: ['margins', 'grid', 'rule_of_thirds', 'youtube_safe_zone', 'custom'] },
            margin_px: { type: 'number', minimum: 0, default: 60 },
            rows: { type: 'number', minimum: 1, maximum: 24, default: 3 },
            cols: { type: 'number', minimum: 1, maximum: 24, default: 3 },
            horizontal_px: { type: 'array', items: { type: 'number' } },
            vertical_px: { type: 'array', items: { type: 'number' } },
            clear_existing: { type: 'boolean', default: false },
          },
          required: ['preset'],
        },
      },
      handler: async (args) => addGuides(connection, args),
    },
  ];
}

async function moveLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const layerName = typeof args.layer_name === 'string' && args.layer_name.trim() ? args.layer_name.trim() : null;
  const dx = typeof args.delta_x === 'number' ? args.delta_x : null;
  const dy = typeof args.delta_y === 'number' ? args.delta_y : null;
  const absX = typeof args.x === 'number' ? args.x : null;
  const absY = typeof args.y === 'number' ? args.y : null;
  const anchor = args.anchor === 'center' ? 'center' : 'top_left';

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    var l = app.activeDocument.activeLayer;
    var b = __mcp_layerBoundsPx(l);
    var moveX = ${dx !== null ? dx : 0};
    var moveY = ${dy !== null ? dy : 0};
    ${dx === null && absX !== null ? `moveX = ${absX} - (${anchor === 'center' ? '(b.left + b.width / 2)' : 'b.left'});` : ''}
    ${dy === null && absY !== null ? `moveY = ${absY} - (${anchor === 'center' ? '(b.top + b.height / 2)' : 'b.top'});` : ''}
    l.translate(moveX, moveY);
    return { layerName: String(l.name), bounds: __mcp_layerBoundsPx(l) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Moved layer "${parsed?.layerName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function scaleLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const fitDoc = args.fit_to_document === true;
  const fillDoc = args.fill_document === true;
  const anchor = args.center_anchor === false ? 'AnchorPosition.TOPLEFT' : 'AnchorPosition.MIDDLECENTER';
  const wp = typeof args.width_percent === 'number' ? args.width_percent : clampNum(args.scale_percent, 1, 5000, 100);
  const hp = typeof args.height_percent === 'number' ? args.height_percent : clampNum(args.scale_percent, 1, 5000, 100);

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var l = doc.activeLayer;
    if (${fitDoc ? 'true' : 'false'}) {
      var b = __mcp_layerBoundsPx(l);
      var cw = doc.width.as('px'), ch = doc.height.as('px');
      var lw = Math.max(1, b.width), lh = Math.max(1, b.height);
      var ratio = ${fillDoc ? 'Math.max(cw / lw, ch / lh)' : 'Math.min(cw / lw, ch / lh)'};
      var pct = ratio * 100;
      l.resize(pct, pct, AnchorPosition.MIDDLECENTER);
      var nb = __mcp_layerBoundsPx(l);
      l.translate((cw / 2) - (nb.left + nb.width / 2), (ch / 2) - (nb.top + nb.height / 2));
    } else {
      l.resize(${wp}, ${hp}, ${anchor});
    }
    return { layerName: String(l.name), bounds: __mcp_layerBoundsPx(l) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Scaled layer "${parsed?.layerName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function rotateOrFlip(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const deg = typeof args.degrees === 'number' && Number.isFinite(args.degrees) ? args.degrees : null;
  const flip = args.flip === 'horizontal' || args.flip === 'vertical' ? args.flip : null;
  if (deg === null && flip === null) return toolFailure(new Error('Provide degrees or flip'));

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var l = app.activeDocument.activeLayer;
    ${deg !== null ? `l.rotate(${deg}, AnchorPosition.MIDDLECENTER);` : ''}
    ${flip === 'horizontal' ? `l.resize(-100, 100, AnchorPosition.MIDDLECENTER);` : ''}
    ${flip === 'vertical' ? `l.resize(100, -100, AnchorPosition.MIDDLECENTER);` : ''}
    return { layerName: String(l.name), bounds: __mcp_layerBoundsPx(l) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Transformed layer "${parsed?.layerName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function alignLayers(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const alignment = String(args.alignment ?? 'center');
  const rel = String(args.relative_to ?? 'canvas');
  const margin = Math.max(0, Number(args.margin_px ?? 48));
  const names = Array.isArray(args.layer_names)
    ? args.layer_names.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : [];

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var refL = 0, refT = 0, refR = doc.width.as('px'), refB = doc.height.as('px');
    if (${jsStringLiteral(rel)} === 'selection' && __mcp_hasSelection()) {
      var sb = doc.selection.bounds;
      refL = sb[0].as('px'); refT = sb[1].as('px'); refR = sb[2].as('px'); refB = sb[3].as('px');
    } else if (${jsStringLiteral(rel)} === 'margin') {
      refL += ${margin}; refT += ${margin}; refR -= ${margin}; refB -= ${margin};
    }
    var refCx = (refL + refR) / 2, refCy = (refT + refB) / 2;

    var names = ${JSON.stringify(names)};
    var targets = [];
    if (names.length === 0) {
      targets.push(doc.activeLayer);
    } else {
      for (var i = 0; i < names.length; i++) {
        var found = __mcp_findLayer(doc, names[i]);
        if (found) targets.push(found);
      }
    }
    if (targets.length === 0) throw new Error('No matching layers found to align');

    var al = ${jsStringLiteral(alignment)};
    var moved = [];
    for (var t = 0; t < targets.length; t++) {
      var l = targets[t];
      var b = __mcp_layerBoundsPx(l);
      var dx = 0, dy = 0;
      if (al === 'left') dx = refL - b.left;
      else if (al === 'right') dx = refR - b.right;
      else if (al === 'center_x' || al === 'center') dx = refCx - (b.left + b.width / 2);
      if (al === 'top') dy = refT - b.top;
      else if (al === 'bottom') dy = refB - b.bottom;
      else if (al === 'center_y' || al === 'center') dy = refCy - (b.top + b.height / 2);
      l.translate(dx, dy);
      moved.push({ name: String(l.name), bounds: __mcp_layerBoundsPx(l) });
    }
    return { alignment: al, aligned: moved };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Aligned layer(s) (${alignment})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function distributeLayers(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const names = Array.isArray(args.layer_names)
    ? args.layer_names.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : [];
  if (names.length < 3) return toolFailure(new Error('Provide at least 3 layer_names to distribute'));
  const axis = args.axis === 'vertical' ? 'vertical' : 'horizontal';

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var names = ${JSON.stringify(names)};
    var items = [];
    for (var i = 0; i < names.length; i++) {
      var l = __mcp_findLayer(doc, names[i]);
      if (!l) throw new Error('Layer not found: ' + names[i]);
      var b = __mcp_layerBoundsPx(l);
      items.push({ layer: l, cx: b.left + b.width / 2, cy: b.top + b.height / 2 });
    }
    var horiz = ${axis === 'horizontal' ? 'true' : 'false'};
    items.sort(function(a, b) { return horiz ? (a.cx - b.cx) : (a.cy - b.cy); });
    var start = horiz ? items[0].cx : items[0].cy;
    var end = horiz ? items[items.length - 1].cx : items[items.length - 1].cy;
    var step = (end - start) / (items.length - 1);
    for (var j = 1; j < items.length - 1; j++) {
      var target = start + step * j;
      if (horiz) items[j].layer.translate(target - items[j].cx, 0);
      else items[j].layer.translate(0, target - items[j].cy);
    }
    return { distributed: items.length, axis: ${jsStringLiteral(axis)} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Distributed ${names.length} layers (${axis})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function addGuides(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const preset = String(args.preset ?? 'margins');
  const margin = Math.max(0, Number(args.margin_px ?? 60));
  const rows = Math.max(1, Math.min(24, Math.round(Number(args.rows ?? 3))));
  const cols = Math.max(1, Math.min(24, Math.round(Number(args.cols ?? 3))));
  const hPos = Array.isArray(args.horizontal_px) ? args.horizontal_px.filter((n): n is number => typeof n === 'number') : [];
  const vPos = Array.isArray(args.vertical_px) ? args.vertical_px.filter((n): n is number => typeof n === 'number') : [];
  const clear = args.clear_existing === true;

  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    if (${clear ? 'true' : 'false'}) { try { doc.guides.removeAll(); } catch (eC) {} }
    var w = doc.width.as('px'), h = doc.height.as('px');
    var added = 0;
    function addH(y) { doc.guides.add(Direction.HORIZONTAL, UnitValue(y, 'px')); added++; }
    function addV(x) { doc.guides.add(Direction.VERTICAL, UnitValue(x, 'px')); added++; }
    var p = ${jsStringLiteral(preset)};
    if (p === 'margins') {
      addV(${margin}); addV(w - ${margin}); addH(${margin}); addH(h - ${margin});
    } else if (p === 'rule_of_thirds') {
      addV(w / 3); addV((w * 2) / 3); addH(h / 3); addH((h * 2) / 3);
    } else if (p === 'grid') {
      for (var c = 1; c < ${cols}; c++) addV((w * c) / ${cols});
      for (var r = 1; r < ${rows}; r++) addH((h * r) / ${rows});
    } else if (p === 'youtube_safe_zone') {
      addV(64); addV(w - 64); addH(48); addH(h - 48);
      // Bottom-right YouTube duration pill occlusion zone (~220x80px)
      addV(w - 240); addH(h - 95);
    } else {
      var hs = ${JSON.stringify(hPos)};
      var vs = ${JSON.stringify(vPos)};
      for (var hi = 0; hi < hs.length; hi++) addH(hs[hi]);
      for (var vi = 0; vi < vs.length; vi++) addV(vs[vi]);
    }
    return { preset: p, guides_added: added };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Added ${parsed?.guides_added ?? 0} guide(s) (${preset})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
