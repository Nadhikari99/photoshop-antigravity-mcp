import { ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, parseRgb, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

const BLEND_MODES = [
  'NORMAL', 'DISSOLVE', 'DARKEN', 'MULTIPLY', 'COLORBURN', 'LINEARBURN', 'DARKERCOLOR',
  'LIGHTEN', 'SCREEN', 'COLORDODGE', 'LINEARDODGE', 'LIGHTERCOLOR', 'OVERLAY',
  'SOFTLIGHT', 'HARDLIGHT', 'VIVIDLIGHT', 'LINEARLIGHT', 'PINLIGHT', 'HARDMIX',
  'DIFFERENCE', 'EXCLUSION', 'SUBTRACT', 'DIVIDE', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY',
] as const;

export function createLayerTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_get_layers',
        description: 'List layers (including nested group children) with id, name, kind, visibility, opacity, blend mode, and pixel bounds.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => getLayers(connection),
    },
    {
      tool: {
        name: 'photoshop_create_layer',
        description: 'Create a new empty raster layer above the active layer.',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string', description: 'Layer name' } },
        },
      },
      handler: async (args) => createLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_create_group',
        description: 'Create a layer group (LayerSet) and optionally move listed layer names inside it.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Group name', default: 'Group' },
            layer_names: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional existing layer names to place into the new group',
            },
          },
        },
      },
      handler: async (args) => createGroup(connection, args),
    },
    {
      tool: {
        name: 'photoshop_select_layer',
        description: 'Select the active layer by exact name (searches nested groups too) or layer id.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Exact layer name' },
            layer_id: { type: 'number', description: 'Layer id' },
          },
        },
      },
      handler: async (args) => selectLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_rename_layer',
        description: 'Rename the active layer.',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
      },
      handler: async (args) => renameLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_duplicate_layer',
        description: 'Duplicate the active layer (or a named layer) with an optional new name.',
        inputSchema: {
          type: 'object',
          properties: {
            layer_name: { type: 'string', description: 'Optional layer to duplicate (defaults to active)' },
            new_name: { type: 'string' },
          },
        },
      },
      handler: async (args) => duplicateLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_delete_layer',
        description: 'Delete the active layer (or a named layer).',
        inputSchema: {
          type: 'object',
          properties: { layer_name: { type: 'string' } },
        },
      },
      handler: async (args) => deleteLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_set_layer_properties',
        description: 'Set opacity (0-100), blend_mode, visible, and/or locked on the active layer (or named layer) in a single call.',
        inputSchema: {
          type: 'object',
          properties: {
            layer_name: { type: 'string', description: 'Optional target layer name' },
            opacity: { type: 'number', minimum: 0, maximum: 100 },
            blend_mode: { type: 'string', enum: [...BLEND_MODES] },
            visible: { type: 'boolean' },
            locked: { type: 'boolean' },
          },
        },
      },
      handler: async (args) => setLayerProperties(connection, args),
    },
    {
      tool: {
        name: 'photoshop_reorder_layer',
        description: 'Move the active layer to top, bottom, up one step, down one step, or before/after a target layer.',
        inputSchema: {
          type: 'object',
          properties: {
            placement: { type: 'string', enum: ['top', 'bottom', 'up', 'down', 'before', 'after'] },
            target_layer_name: { type: 'string', description: 'Required for before/after placement' },
          },
          required: ['placement'],
        },
      },
      handler: async (args) => reorderLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_fill_layer',
        description: 'Fill the active pixel layer (or current selection) with a solid RGB color.',
        inputSchema: {
          type: 'object',
          properties: {
            red: { type: 'number', minimum: 0, maximum: 255 },
            green: { type: 'number', minimum: 0, maximum: 255 },
            blue: { type: 'number', minimum: 0, maximum: 255 },
          },
          required: ['red', 'green', 'blue'],
        },
      },
      handler: async (args) => fillLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_fill_gradient',
        description: 'Paint a two-color linear gradient onto the active pixel layer.',
        inputSchema: {
          type: 'object',
          properties: {
            from_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } }, required: ['r', 'g', 'b'] },
            to_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } }, required: ['r', 'g', 'b'] },
            direction: { type: 'string', enum: ['left_to_right', 'right_to_left', 'top_to_bottom', 'bottom_to_top'], default: 'top_to_bottom' },
          },
          required: ['from_rgb', 'to_rgb'],
        },
      },
      handler: async (args) => fillGradient(connection, args),
    },
    {
      tool: {
        name: 'photoshop_rasterize_layer',
        description: 'Rasterize the active text, shape, or Smart Object layer.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => runSimpleLayerAction(connection, `
        if (app.documents.length === 0) throw new Error('No active document');
        var l = app.activeDocument.activeLayer;
        if (l.isBackgroundLayer) { l.isBackgroundLayer = false; }
        else { l.rasterize(RasterizeType.ENTIRELAYER); }
        return { layerName: String(app.activeDocument.activeLayer.name) };
      `, 'Rasterized layer'),
    },
    {
      tool: {
        name: 'photoshop_merge_visible',
        description: 'Merge all visible layers in the active document.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => runSimpleLayerAction(connection, `
        if (app.documents.length === 0) throw new Error('No active document');
        app.activeDocument.mergeVisibleLayers();
        return { layerCount: app.activeDocument.layers.length };
      `, 'Merged visible layers'),
    },
    {
      tool: {
        name: 'photoshop_flatten_image',
        description: 'Flatten all layers into a single Background layer.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => runSimpleLayerAction(connection, `
        if (app.documents.length === 0) throw new Error('No active document');
        app.activeDocument.flatten();
        return { flattened: true };
      `, 'Flattened image'),
    },
  ];
}

async function runSimpleLayerAction(connection: PhotoshopConnection, script: string, summary: string): Promise<ToolResult> {
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(summary, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function getLayers(connection: PhotoshopConnection): Promise<ToolResult> {
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    function walk(container, depth) {
      var list = [];
      for (var i = 0; i < container.layers.length; i++) {
        var l = container.layers[i];
        var item = {
          id: l.id,
          name: String(l.name),
          kind: l.typename === 'LayerSet' ? 'GROUP' : String(l.kind),
          visible: l.visible,
          opacity: Math.round(l.opacity),
          depth: depth
        };
        try { item.blendMode = String(l.blendMode); } catch (eB) {}
        try { item.bounds = __mcp_layerBoundsPx(l); } catch (eBnd) {}
        list.push(item);
        if (l.typename === 'LayerSet') {
          var children = walk(l, depth + 1);
          for (var c = 0; c < children.length; c++) list.push(children[c]);
        }
      }
      return list;
    }
    var layers = walk(doc, 0);
    return { count: layers.length, activeLayer: doc.activeLayer ? doc.activeLayer.name : null, layers: layers };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Found ${parsed?.count ?? 0} layer(s)`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function createLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : null;
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var lyr = app.activeDocument.artLayers.add();
    ${name ? `lyr.name = ${jsStringLiteral(name)};` : ''}
    return { id: lyr.id, name: String(lyr.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created layer "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function createGroup(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Group';
  const layerNames = Array.isArray(args.layer_names)
    ? args.layer_names.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : [];
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var grp = doc.layerSets.add();
    grp.name = ${jsStringLiteral(name)};
    var targets = ${JSON.stringify(layerNames)};
    var moved = [];
    for (var i = 0; i < targets.length; i++) {
      var l = __mcp_findLayer(doc, targets[i]);
      if (l && l !== grp) {
        try { l.move(grp, ElementPlacement.INSIDE); moved.push(targets[i]); } catch (eM) {}
      }
    }
    return { id: grp.id, name: String(grp.name), moved_layers: moved };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created group "${name}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function selectLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const name = typeof args.name === 'string' ? args.name : null;
  const id = typeof args.layer_id === 'number' ? Math.trunc(args.layer_id) : null;
  if (!name && id === null) return toolFailure(new Error('Provide name or layer_id'));

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${id !== null ? `
    __mcp_selectLayerById(${id});
    ` : `
    var res = __mcp_activateLayerByName(${jsStringLiteral(name!)});
    if (!res.ok) throw new Error(res.message);
    `}
    var l = app.activeDocument.activeLayer;
    var out = { id: l.id, name: String(l.name), kind: String(l.kind || l.typename) };
    try { out.bounds = __mcp_layerBoundsPx(l); } catch (eB) {}
    return out;
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Selected layer "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err, 'photoshop_get_layers');
  }
}

async function renameLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const name = String(args.name ?? '').trim();
  if (!name) return toolFailure(new Error('name is required'));
  return runSimpleLayerAction(connection, `
    if (app.documents.length === 0) throw new Error('No active document');
    app.activeDocument.activeLayer.name = ${jsStringLiteral(name)};
    return { name: String(app.activeDocument.activeLayer.name) };
  `, `Renamed layer to "${name}"`);
}

async function duplicateLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const layerName = typeof args.layer_name === 'string' ? args.layer_name : null;
  const newName = typeof args.new_name === 'string' && args.new_name.trim() ? args.new_name.trim() : null;
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    var dup = app.activeDocument.activeLayer.duplicate();
    ${newName ? `dup.name = ${jsStringLiteral(newName)};` : ''}
    app.activeDocument.activeLayer = dup;
    return { id: dup.id, name: String(dup.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Duplicated layer "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function deleteLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const layerName = typeof args.layer_name === 'string' ? args.layer_name : null;
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    var deletedName = String(app.activeDocument.activeLayer.name);
    app.activeDocument.activeLayer.remove();
    return { deleted: deletedName };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Deleted layer "${parsed?.deleted ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function setLayerProperties(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const layerName = typeof args.layer_name === 'string' ? args.layer_name : null;
  const opacity = typeof args.opacity === 'number' ? clampInt(args.opacity, 0, 100, 100) : null;
  const blend = typeof args.blend_mode === 'string' ? args.blend_mode.toUpperCase() : null;
  const visible = typeof args.visible === 'boolean' ? args.visible : null;
  const locked = typeof args.locked === 'boolean' ? args.locked : null;

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    var l = app.activeDocument.activeLayer;
    ${opacity !== null ? `l.opacity = ${opacity};` : ''}
    ${blend ? `if (BlendMode[${jsStringLiteral(blend)}]) l.blendMode = BlendMode[${jsStringLiteral(blend)}];` : ''}
    ${visible !== null ? `l.visible = ${visible ? 'true' : 'false'};` : ''}
    ${locked !== null ? `l.allLocked = ${locked ? 'true' : 'false'};` : ''}
    return { name: String(l.name), opacity: Math.round(l.opacity), visible: l.visible, blendMode: String(l.blendMode) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Updated properties on "${parsed?.name ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function reorderLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const placement = String(args.placement ?? 'top');
  const target = typeof args.target_layer_name === 'string' ? args.target_layer_name : null;

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var l = doc.activeLayer;
    var p = ${jsStringLiteral(placement)};
    if (p === 'top') {
      l.move(doc.layers[0], ElementPlacement.PLACEBEFORE);
    } else if (p === 'bottom') {
      var last = doc.layers[doc.layers.length - 1];
      if (last.isBackgroundLayer && doc.layers.length > 1) {
        l.move(doc.layers[doc.layers.length - 2], ElementPlacement.PLACEAFTER);
      } else {
        l.move(last, ElementPlacement.PLACEAFTER);
      }
    } else if (p === 'up' || p === 'down') {
      var stack = l.parent.layers;
      for (var i = 0; i < stack.length; i++) {
        if (stack[i] === l) {
          if (p === 'up' && i > 0) l.move(stack[i - 1], ElementPlacement.PLACEBEFORE);
          if (p === 'down' && i < stack.length - 1) l.move(stack[i + 1], ElementPlacement.PLACEAFTER);
          break;
        }
      }
    } else if (p === 'before' || p === 'after') {
      if (!${target ? 'true' : 'false'}) throw new Error('target_layer_name is required for before/after');
      var t = __mcp_findLayer(doc, ${jsStringLiteral(target ?? '')});
      if (!t) throw new Error('Layer not found: ' + ${jsStringLiteral(target ?? '')});
      l.move(t, p === 'before' ? ElementPlacement.PLACEBEFORE : ElementPlacement.PLACEAFTER);
    }
    return { layerName: String(l.name), placement: p };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Reordered layer (${placement})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function fillLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const r = clampInt(args.red, 0, 255, 0);
  const g = clampInt(args.green, 0, 255, 0);
  const b = clampInt(args.blue, 0, 255, 0);
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var l = doc.activeLayer;
    if (l.kind === LayerKind.TEXT) throw new Error('Cannot fill text layer; use set_text_style or rasterize first.');
    var hadSel = __mcp_hasSelection();
    if (!hadSel) doc.selection.selectAll();
    doc.selection.fill(__mcp_solidColorObj(${r}, ${g}, ${b}));
    if (!hadSel) doc.selection.deselect();
    return { layerName: String(l.name), rgb: { r: ${r}, g: ${g}, b: ${b} } };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Filled layer with rgb(${r}, ${g}, ${b})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function fillGradient(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const from = parseRgb(args.from_rgb, { r: 20, g: 20, b: 40 });
  const to = parseRgb(args.to_rgb, { r: 80, g: 120, b: 220 });
  const dir = String(args.direction ?? 'top_to_bottom');
  const axes: Record<string, [number, number, number, number]> = {
    left_to_right: [0, 50, 100, 50],
    right_to_left: [100, 50, 0, 50],
    top_to_bottom: [50, 0, 50, 100],
    bottom_to_top: [50, 100, 50, 0],
  };
  const [fx, fy, tx, ty] = axes[dir] ?? axes.top_to_bottom;

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    __mcp_unlockBackgroundIfNeeded();
    var w = doc.width.as('px'), h = doc.height.as('px');
    var hadSel = __mcp_hasSelection();
    if (!hadSel) doc.selection.selectAll();
    function pt(x, y) { var d = new ActionDescriptor(); d.putUnitDouble(cTID('Hrzn'), cTID('#Pxl'), x); d.putUnitDouble(cTID('Vrtc'), cTID('#Pxl'), y); return d; }
    function stop(loc, rgb) {
      var s = new ActionDescriptor();
      s.putInteger(cTID('Lctn'), loc); s.putInteger(cTID('Mdpn'), 50);
      s.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(rgb.r, rgb.g, rgb.b));
      s.putEnumerated(cTID('Type'), cTID('Clry'), cTID('UsrS'));
      return s;
    }
    var g = new ActionDescriptor();
    g.putObject(cTID('From'), cTID('Pnt '), pt(w * ${fx / 100}, h * ${fy / 100}));
    g.putObject(cTID('T   '), cTID('Pnt '), pt(w * ${tx / 100}, h * ${ty / 100}));
    g.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
    g.putEnumerated(cTID('Type'), cTID('GrdT'), cTID('Lnr '));
    g.putBoolean(cTID('Dthr'), true);
    var gd = new ActionDescriptor();
    gd.putString(cTID('Nm  '), 'Custom');
    gd.putEnumerated(cTID('GrdF'), cTID('GrdF'), cTID('CstS'));
    gd.putDouble(cTID('Intr'), 4096.0);
    var cl = new ActionList();
    cl.putObject(cTID('Clrt'), stop(0, { r: ${from.r}, g: ${from.g}, b: ${from.b} }));
    cl.putObject(cTID('Clrt'), stop(4096, { r: ${to.r}, g: ${to.g}, b: ${to.b} }));
    gd.putList(cTID('Clrs'), cl);
    var tl = new ActionList();
    var t0 = new ActionDescriptor(); t0.putInteger(cTID('Lctn'), 0); t0.putInteger(cTID('Mdpn'), 50); t0.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100); tl.putObject(cTID('TrnS'), t0);
    var t1 = new ActionDescriptor(); t1.putInteger(cTID('Lctn'), 4096); t1.putInteger(cTID('Mdpn'), 50); t1.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100); tl.putObject(cTID('TrnS'), t1);
    gd.putList(cTID('Trns'), tl);
    g.putObject(cTID('Grad'), cTID('Grdn'), gd);
    executeAction(cTID('Grdn'), g, DialogModes.NO);
    if (!hadSel) try { doc.selection.deselect(); } catch (eD) {}
    return { filled: true, direction: ${jsStringLiteral(dir)} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Applied linear gradient (${dir})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
