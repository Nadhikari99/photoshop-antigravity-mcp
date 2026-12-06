import { ES_CORE_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createSelectionMaskTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_get_selection_bounds',
        description: 'Return active selection pixel bounds (left, top, right, bottom, width, height) or hasSelection=false.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => runSel(connection, `
        ${ES_CORE_HELPERS}
        if (app.documents.length === 0) throw new Error('No active document');
        if (!__mcp_hasSelection()) return { hasSelection: false, bounds: null };
        var b = app.activeDocument.selection.bounds;
        var l = b[0].as('px'), t = b[1].as('px'), r = b[2].as('px'), bt = b[3].as('px');
        return { hasSelection: true, bounds: { left: l, top: t, right: r, bottom: bt, width: r - l, height: bt - t } };
      `, 'Checked selection bounds'),
    },
    {
      tool: {
        name: 'photoshop_select_shape',
        description: 'Create a rectangular or elliptical pixel selection at [x, y, width, height] with replace/add/subtract/intersect mode.',
        inputSchema: {
          type: 'object',
          properties: {
            shape: { type: 'string', enum: ['rectangle', 'ellipse'], default: 'rectangle' },
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number', minimum: 1 },
            height: { type: 'number', minimum: 1 },
            mode: { type: 'string', enum: ['replace', 'add', 'subtract', 'intersect'], default: 'replace' },
          },
          required: ['x', 'y', 'width', 'height'],
        },
      },
      handler: async (args) => selectShape(connection, args),
    },
    {
      tool: {
        name: 'photoshop_selection_command',
        description: 'Run a selection action: select_all, deselect, invert, expand, contract, feather, or select_subject.',
        inputSchema: {
          type: 'object',
          properties: {
            command: {
              type: 'string',
              enum: ['select_all', 'deselect', 'invert', 'expand', 'contract', 'feather', 'select_subject'],
            },
            pixels: { type: 'number', minimum: 1, description: 'Required for expand, contract, feather', default: 5 },
          },
          required: ['command'],
        },
      },
      handler: async (args) => selectionCommand(connection, args),
    },
    {
      tool: {
        name: 'photoshop_content_aware_fill',
        description: 'Fill the current pixel selection using Photoshop Content-Aware Fill.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => runSel(connection, `
        ${ES_CORE_HELPERS}
        if (app.documents.length === 0) throw new Error('No active document');
        if (!__mcp_hasSelection()) throw new Error('Active selection required');
        var desc = new ActionDescriptor();
        desc.putEnumerated(cTID('Usng'), cTID('FlCn'), sTID('contentAware'));
        desc.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100);
        desc.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
        executeAction(cTID('Fl  '), desc, DialogModes.NO);
        return { filled: true };
      `, 'Applied Content-Aware Fill'),
    },
    {
      tool: {
        name: 'photoshop_manage_layer_mask',
        description: 'Create, apply, or delete a layer mask on the active layer (create uses selection if present, or reveal_all/hide_all).',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['create_reveal_selection', 'create_reveal_all', 'create_hide_all', 'apply', 'delete'] },
          },
          required: ['action'],
        },
      },
      handler: async (args) => manageMask(connection, String(args.action ?? 'create_reveal_all')),
    },
    {
      tool: {
        name: 'photoshop_apply_gradient_mask',
        description: 'Add/paint a smooth linear fade gradient on the active layer mask along a direction.',
        inputSchema: {
          type: 'object',
          properties: {
            direction: { type: 'string', enum: ['top_to_bottom', 'bottom_to_top', 'left_to_right', 'right_to_left'], default: 'bottom_to_top' },
            start_percent: { type: 'number', minimum: 0, maximum: 100, default: 55 },
            end_percent: { type: 'number', minimum: 0, maximum: 100, default: 100 },
          },
        },
      },
      handler: async (args) => applyGradientMask(connection, args),
    },
    {
      tool: {
        name: 'photoshop_set_clipping_mask',
        description: 'Clip or unclip the active (or named) layer to the layer directly below it.',
        inputSchema: {
          type: 'object',
          properties: {
            clipped: { type: 'boolean', default: true },
            layer_name: { type: 'string' },
          },
        },
      },
      handler: async (args) => setClippingMask(connection, args),
    },
  ];
}

async function runSel(connection: PhotoshopConnection, script: string, summary: string): Promise<ToolResult> {
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(summary, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function selectShape(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const shape = args.shape === 'ellipse' ? 'ellipse' : 'rectangle';
  const x = Number(args.x);
  const y = Number(args.y);
  const w = Math.max(1, Number(args.width));
  const h = Math.max(1, Number(args.height));
  const mode = String(args.mode ?? 'replace');
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var desc = new ActionDescriptor();
    var ref = new ActionReference();
    ref.putProperty(cTID('Chnl'), cTID('fsel'));
    desc.putReference(cTID('null'), ref);
    var rect = new ActionDescriptor();
    rect.putUnitDouble(cTID('Top '), cTID('#Pxl'), ${y});
    rect.putUnitDouble(cTID('Left'), cTID('#Pxl'), ${x});
    rect.putUnitDouble(cTID('Btom'), cTID('#Pxl'), ${y + h});
    rect.putUnitDouble(cTID('Rght'), cTID('#Pxl'), ${x + w});
    desc.putObject(cTID('T   '), cTID(${shape === 'ellipse' ? "'Elps'" : "'Rctn'"}), rect);
    desc.putBoolean(cTID('AntA'), true);
    var eventId = ${mode === 'add' ? "cTID('AddT')" : mode === 'subtract' ? "cTID('SbtF')" : mode === 'intersect' ? "cTID('IntW')" : "cTID('setd')"};
    executeAction(eventId, desc, DialogModes.NO);
    return { shape: ${jsStringLiteral(shape)}, bounds: { x: ${x}, y: ${y}, width: ${w}, height: ${h} } };
  `;
  return runSel(connection, script, `Selected ${shape} (${w}x${h} at ${x},${y})`);
}

async function selectionCommand(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const cmd = String(args.command ?? '');
  const px = clampInt(args.pixels, 1, 500, 5);
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var cmd = ${jsStringLiteral(cmd)};
    if (cmd === 'select_all') doc.selection.selectAll();
    else if (cmd === 'deselect') doc.selection.deselect();
    else if (cmd === 'invert') doc.selection.invert();
    else if (cmd === 'expand') doc.selection.expand(UnitValue(${px}, 'px'));
    else if (cmd === 'contract') doc.selection.contract(UnitValue(${px}, 'px'));
    else if (cmd === 'feather') doc.selection.feather(UnitValue(${px}, 'px'));
    else if (cmd === 'select_subject') {
      try { doc.selection.selectSubject(); }
      catch (e) {
        var d = new ActionDescriptor();
        d.putBoolean(sTID('sampleAllLayers'), false);
        executeAction(sTID('autoCutout'), d, DialogModes.NO);
      }
    }
    return { command: cmd, hasSelection: __mcp_hasSelection() };
  `;
  return runSel(connection, script, `Executed selection command: ${cmd}`);
}

async function manageMask(connection: PhotoshopConnection, action: string): Promise<ToolResult> {
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    __mcp_unlockBackgroundIfNeeded();
    var act = ${jsStringLiteral(action)};
    if (act === 'delete') {
      var delDesc = new ActionDescriptor();
      var delRef = new ActionReference();
      delRef.putEnumerated(cTID('Chnl'), cTID('Chnl'), cTID('Msk '));
      delDesc.putReference(cTID('null'), delRef);
      executeAction(cTID('Dlt '), delDesc, DialogModes.NO);
    } else if (act === 'apply') {
      var appDesc = new ActionDescriptor();
      var appRef = new ActionReference();
      appRef.putEnumerated(cTID('Chnl'), cTID('Chnl'), cTID('Msk '));
      appDesc.putReference(cTID('null'), appRef);
      appDesc.putBoolean(cTID('Aply'), true);
      executeAction(cTID('Dlt '), appDesc, DialogModes.NO);
    } else {
      var mode = act === 'create_hide_all' ? 'hideAll' : (act === 'create_reveal_selection' && __mcp_hasSelection() ? 'revealSelection' : 'revealAll');
      var desc = new ActionDescriptor();
      desc.putClass(sTID('new'), sTID('channel'));
      var atRef = new ActionReference();
      atRef.putEnumerated(sTID('channel'), sTID('channel'), sTID('mask'));
      desc.putReference(sTID('at'), atRef);
      desc.putEnumerated(sTID('using'), sTID('userMaskEnabled'), sTID(mode));
      executeAction(sTID('make'), desc, DialogModes.NO);
    }
    return { action: act, layerName: String(app.activeDocument.activeLayer.name) };
  `;
  return runSel(connection, script, `Mask action completed: ${action}`);
}

async function applyGradientMask(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const dir = String(args.direction ?? 'bottom_to_top');
  const startPct = clampInt(args.start_percent, 0, 100, 55);
  const endPct = clampInt(args.end_percent, 0, 100, 100);
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    __mcp_unlockBackgroundIfNeeded();
    var hasM = false;
    try {
      var r = new ActionReference();
      r.putProperty(cTID('Prpr'), cTID('UsrM'));
      r.putEnumerated(cTID('Lyr '), cTID('Ordn'), cTID('Trgt'));
      var gd = executeActionGet(r);
      hasM = gd.hasKey(cTID('UsrM'));
    } catch (e) {}
    if (!hasM) {
      var mk = new ActionDescriptor();
      mk.putClass(sTID('new'), sTID('channel'));
      var atRef = new ActionReference();
      atRef.putEnumerated(sTID('channel'), sTID('channel'), sTID('mask'));
      mk.putReference(sTID('at'), atRef);
      mk.putEnumerated(sTID('using'), sTID('userMaskEnabled'), sTID('revealAll'));
      executeAction(sTID('make'), mk, DialogModes.NO);
    }
    var selRef = new ActionReference();
    selRef.putEnumerated(cTID('Chnl'), cTID('Chnl'), cTID('Msk '));
    var selDesc = new ActionDescriptor();
    selDesc.putReference(cTID('null'), selRef);
    selDesc.putBoolean(cTID('MkVs'), false);
    executeAction(cTID('slct'), selDesc, DialogModes.NO);

    var w = doc.width.as('px'), h = doc.height.as('px');
    var s = ${startPct} / 100.0, e = ${endPct} / 100.0;
    var fx = w * 0.5, fy = h * s, tx = w * 0.5, ty = h * e;
    if (${jsStringLiteral(dir)} === 'top_to_bottom') { fy = h * (1 - s); ty = h * (1 - e); }
    else if (${jsStringLiteral(dir)} === 'left_to_right') { fx = w * s; tx = w * e; fy = h * 0.5; ty = h * 0.5; }
    else if (${jsStringLiteral(dir)} === 'right_to_left') { fx = w * (1 - s); tx = w * (1 - e); fy = h * 0.5; ty = h * 0.5; }

    function pt(x, y) { var d = new ActionDescriptor(); d.putUnitDouble(cTID('Hrzn'), cTID('#Pxl'), x); d.putUnitDouble(cTID('Vrtc'), cTID('#Pxl'), y); return d; }
    function gStop(loc, val) {
      var st = new ActionDescriptor(); st.putInteger(cTID('Lctn'), loc); st.putInteger(cTID('Mdpn'), 50);
      var gr = new ActionDescriptor(); gr.putDouble(cTID('Gry '), val);
      st.putObject(cTID('Clr '), cTID('Grsc'), gr); st.putEnumerated(cTID('Type'), cTID('Clry'), cTID('UsrS'));
      return st;
    }
    var ga = new ActionDescriptor();
    ga.putObject(cTID('From'), cTID('Pnt '), pt(fx, fy));
    ga.putObject(cTID('T   '), cTID('Pnt '), pt(tx, ty));
    ga.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
    ga.putEnumerated(cTID('Type'), cTID('GrdT'), cTID('Lnr '));
    ga.putBoolean(cTID('Dthr'), true);
    var grad = new ActionDescriptor();
    grad.putString(cTID('Nm  '), 'Black, White');
    grad.putEnumerated(cTID('GrdF'), cTID('GrdF'), cTID('CstS'));
    grad.putDouble(cTID('Intr'), 4096.0);
    var cl = new ActionList();
    cl.putObject(cTID('Clrt'), gStop(0, 100.0));
    cl.putObject(cTID('Clrt'), gStop(4096, 0.0));
    grad.putList(cTID('Clrs'), cl);
    var tl = new ActionList();
    var t0 = new ActionDescriptor(); t0.putInteger(cTID('Lctn'), 0); t0.putInteger(cTID('Mdpn'), 50); t0.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100); tl.putObject(cTID('TrnS'), t0);
    var t1 = new ActionDescriptor(); t1.putInteger(cTID('Lctn'), 4096); t1.putInteger(cTID('Mdpn'), 50); t1.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100); tl.putObject(cTID('TrnS'), t1);
    grad.putList(cTID('Trns'), tl);
    ga.putObject(cTID('Grad'), cTID('Grdn'), grad);
    executeAction(cTID('Grdn'), ga, DialogModes.NO);
    return { applied: true, direction: ${jsStringLiteral(dir)} };
  `;
  return runSel(connection, script, `Applied gradient mask (${dir})`);
}

async function setClippingMask(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const clipped = args.clipped !== false;
  const layerName = typeof args.layer_name === 'string' ? args.layer_name : null;
  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    var l = app.activeDocument.activeLayer;
    l.grouped = ${clipped ? 'true' : 'false'};
    return { layerName: String(l.name), clipped: !!l.grouped };
  `;
  return runSel(connection, script, `${clipped ? 'Created' : 'Released'} clipping mask`);
}
