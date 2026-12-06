/**
 * Shared ExtendScript / Action Manager building blocks for Photoshop 2012–2027+.
 * Assumes outer IIFE forces Units.PIXELS, TypeUnits.POINTS, DialogModes.NO.
 */

export const ES_CORE_HELPERS = `
function cTID(s) { return app.charIDToTypeID(s); }
function sTID(s) { return app.stringIDToTypeID(s); }
function __mcp_s2t(s) { return app.stringIDToTypeID(s); }
function __mcp_c2t(s) { return app.charIDToTypeID(s); }

function __mcp_amNumber(desc, key) {
  try { return desc.getDouble(key); } catch (e1) {}
  try { return desc.getUnitDoubleValue(key); } catch (e2) {}
  return 0;
}

function __mcp_unlockBackgroundIfNeeded() {
  try {
    var bg = app.activeDocument.backgroundLayer;
    if (bg) bg.isBackgroundLayer = false;
  } catch (eBg) {}
}

function __mcp_rgbDesc(r, g, b) {
  var c = new ActionDescriptor();
  c.putDouble(cTID('Rd  '), r);
  c.putDouble(cTID('Grn '), g);
  c.putDouble(cTID('Bl  '), b);
  return c;
}

function __mcp_solidColorObj(r, g, b) {
  var sc = new SolidColor();
  sc.rgb.red = r;
  sc.rgb.green = g;
  sc.rgb.blue = b;
  return sc;
}

function __mcp_findLayer(container, name) {
  for (var i = 0; i < container.layers.length; i++) {
    var l = container.layers[i];
    if (l.name === name) return l;
  }
  for (var j = 0; j < container.layerSets.length; j++) {
    var nested = __mcp_findLayer(container.layerSets[j], name);
    if (nested) return nested;
  }
  return null;
}

function __mcp_activateLayerByName(layerName) {
  var doc = app.activeDocument;
  if (!layerName) {
    if (!doc.activeLayer) {
      return { ok: false, code: 'layer_not_found', message: 'No active layer' };
    }
    return { ok: true, layer: doc.activeLayer };
  }
  var target = __mcp_findLayer(doc, layerName);
  if (!target) {
    return {
      ok: false,
      code: 'layer_not_found',
      message: 'Layer not found: ' + layerName,
      suggested_next_tool: 'photoshop_get_layers'
    };
  }
  doc.activeLayer = target;
  return { ok: true, layer: target };
}

function __mcp_selectLayerById(id) {
  var desc = new ActionDescriptor();
  var ref = new ActionReference();
  ref.putIdentifier(sTID('layer'), id);
  desc.putReference(cTID('null'), ref);
  desc.putBoolean(cTID('MkVs'), false);
  executeAction(cTID('slct'), desc, DialogModes.NO);
}

function __mcp_layerBoundsPx(layer) {
  var b = layer.bounds;
  var left = b[0].as('px');
  var top = b[1].as('px');
  var right = b[2].as('px');
  var bottom = b[3].as('px');
  return {
    left: left,
    top: top,
    right: right,
    bottom: bottom,
    width: right - left,
    height: bottom - top
  };
}

function __mcp_hasSelection() {
  try {
    var ref = new ActionReference();
    ref.putProperty(sTID('property'), sTID('selection'));
    ref.putEnumerated(cTID('Dcmn'), cTID('Ordn'), cTID('Trgt'));
    var docDesc = executeActionGet(ref);
    return docDesc.hasKey(sTID('selection'));
  } catch (e) {
    try { return app.activeDocument.selection.bounds != null; } catch (e2) { return false; }
  }
}

function __mcp_getContextInfo() {
  var context = {
    hasDocument: false,
    openDocumentCount: 0,
    document: null,
    activeLayer: null,
    hasSelection: false,
    selectionBounds: null
  };
  try { context.openDocumentCount = app.documents.length; } catch (e0) {}
  if (app.documents.length === 0) return context;

  var doc = app.activeDocument;
  context.hasDocument = true;
  context.document = {
    id: doc.id,
    name: String(doc.name),
    width: doc.width.as('px'),
    height: doc.height.as('px'),
    resolution: doc.resolution,
    colorMode: String(doc.mode),
    layerCount: doc.layers.length
  };
  try {
    if (doc.activeLayer) {
      var lyr = doc.activeLayer;
      var activeInfo = {
        id: lyr.id,
        name: String(lyr.name),
        kind: String(lyr.kind || lyr.typename),
        visible: lyr.visible,
        opacity: Math.round(lyr.opacity),
        isBackground: false
      };
      try { activeInfo.isBackground = !!lyr.isBackgroundLayer; } catch (eBg) {}
      try { activeInfo.bounds = __mcp_layerBoundsPx(lyr); } catch (eB) {}
      context.activeLayer = activeInfo;
    }
  } catch (eL) {}
  try {
    if (__mcp_hasSelection()) {
      var sb = doc.selection.bounds;
      context.hasSelection = true;
      context.selectionBounds = {
        left: sb[0].as('px'),
        top: sb[1].as('px'),
        right: sb[2].as('px'),
        bottom: sb[3].as('px')
      };
    }
  } catch (eS) {}
  return context;
}
`;

export const ES_TEXT_HELPERS = `
function resolveFontPostScriptName(name) {
  if (!name) return null;
  for (var i = 0; i < app.fonts.length; i++) {
    var f = app.fonts[i];
    try {
      if (f.postScriptName === name || f.name === name) return f.postScriptName;
    } catch (e) {}
  }
  var lower = String(name).toLowerCase();
  for (var j = 0; j < app.fonts.length; j++) {
    var f2 = app.fonts[j];
    try {
      if (String(f2.name).toLowerCase() === lower || String(f2.postScriptName).toLowerCase() === lower) {
        return f2.postScriptName;
      }
    } catch (e2) {}
  }
  return null;
}

function __mcp_applyTextStyle(t, opts) {
  if (!opts) return;
  if (typeof opts.fontName === 'string' && opts.fontName) {
    var psFont = resolveFontPostScriptName(opts.fontName);
    if (!psFont) throw new Error('font_not_found: ' + opts.fontName);
    t.font = psFont;
  }
  if (typeof opts.fontSize === 'number') t.size = opts.fontSize;
  if (typeof opts.red === 'number' && typeof opts.green === 'number' && typeof opts.blue === 'number') {
    t.color = __mcp_solidColorObj(opts.red, opts.green, opts.blue);
  }
  if (typeof opts.tracking === 'number') t.tracking = opts.tracking;
  if (typeof opts.autoLeading === 'boolean') {
    t.useAutoLeading = opts.autoLeading;
  }
  if (typeof opts.leading === 'number') {
    t.useAutoLeading = false;
    t.leading = opts.leading;
  }
  if (opts.kind === 'paragraph' || typeof opts.boxWidth === 'number' || typeof opts.boxHeight === 'number') {
    t.kind = TextType.PARAGRAPHTEXT;
    if (typeof opts.boxWidth === 'number') t.width = UnitValue(opts.boxWidth, 'px');
    if (typeof opts.boxHeight === 'number') t.height = UnitValue(opts.boxHeight, 'px');
  } else if (opts.kind === 'point') {
    t.kind = TextType.POINTTEXT;
  }
  if (typeof opts.alignment === 'string' && Justification[opts.alignment]) {
    t.justification = Justification[opts.alignment];
  }
  if (typeof opts.uppercase === 'boolean') {
    t.capitalization = opts.uppercase ? TextCase.ALLCAPS : TextCase.NORMAL;
  }
  if (typeof opts.fauxBold === 'boolean') {
    t.fauxBold = opts.fauxBold;
  }
  if (typeof opts.fauxItalic === 'boolean') {
    t.fauxItalic = opts.fauxItalic;
  }
}
`;

export const ES_GRADIENT_HELPERS = `
function __mcp_buildGradientDesc(name, stops) {
  var grad = new ActionDescriptor();
  grad.putString(cTID('Nm  '), name || 'MCP Gradient');
  grad.putEnumerated(cTID('GrdF'), cTID('GrdF'), cTID('CstS'));
  grad.putDouble(cTID('Intr'), 4096.0);

  var colorList = new ActionList();
  var transList = new ActionList();

  for (var i = 0; i < stops.length; i++) {
    var st = stops[i];
    var loc = Math.max(0, Math.min(4096, Math.round((st.position != null ? st.position : (i / Math.max(1, stops.length - 1))) * 4096)));
    var mid = Math.max(5, Math.min(95, Math.round(st.midpoint != null ? st.midpoint : 50)));

    var cStop = new ActionDescriptor();
    cStop.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(st.r, st.g, st.b));
    cStop.putEnumerated(cTID('Type'), cTID('Clry'), cTID('UsrS'));
    cStop.putInteger(cTID('Lctn'), loc);
    cStop.putInteger(cTID('Mdpn'), mid);
    colorList.putObject(cTID('Clrt'), cStop);

    var tStop = new ActionDescriptor();
    tStop.putUnitDouble(cTID('Opct'), cTID('#Prc'), st.opacity != null ? st.opacity : 100);
    tStop.putInteger(cTID('Lctn'), loc);
    tStop.putInteger(cTID('Mdpn'), mid);
    transList.putObject(cTID('TrnS'), tStop);
  }

  grad.putList(cTID('Clrs'), colorList);
  grad.putList(cTID('Trns'), transList);
  return grad;
}
`;

export const ES_SHAPE_HELPERS = `
function __mcp_createSolidColorFillLayer(r, g, b, name) {
  var desc = new ActionDescriptor();
  var ref = new ActionReference();
  ref.putClass(sTID('contentLayer'));
  desc.putReference(sTID('null'), ref);
  var using = new ActionDescriptor();
  var typeDesc = new ActionDescriptor();
  typeDesc.putObject(sTID('color'), sTID('RGBColor'), __mcp_rgbDesc(r, g, b));
  using.putObject(sTID('type'), sTID('solidColorLayer'), typeDesc);
  desc.putObject(sTID('using'), sTID('contentLayer'), using);
  executeAction(sTID('make'), desc, DialogModes.NO);
  var lyr = app.activeDocument.activeLayer;
  if (name) lyr.name = name;
  return lyr;
}

function __mcp_createGradientFillLayer(opts) {
  var desc = new ActionDescriptor();
  var ref = new ActionReference();
  ref.putClass(sTID('contentLayer'));
  desc.putReference(sTID('null'), ref);

  var using = new ActionDescriptor();
  var gradLayer = new ActionDescriptor();
  gradLayer.putUnitDouble(sTID('angle'), sTID('angleUnit'), opts.angle != null ? opts.angle : 90);
  gradLayer.putEnumerated(sTID('type'), sTID('gradientType'), sTID(opts.gradientType || 'linear'));
  if (opts.scale != null) gradLayer.putUnitDouble(sTID('scale'), sTID('percentUnit'), opts.scale);
  if (opts.reverse) gradLayer.putBoolean(sTID('reverse'), true);
  gradLayer.putBoolean(sTID('dither'), true);
  gradLayer.putObject(sTID('gradient'), sTID('gradientClassEvent'), __mcp_buildGradientDesc(opts.name || 'Gradient', opts.stops));

  using.putObject(sTID('type'), sTID('gradientLayer'), gradLayer);
  desc.putObject(sTID('using'), sTID('contentLayer'), using);
  executeAction(sTID('make'), desc, DialogModes.NO);
  var lyr = app.activeDocument.activeLayer;
  if (opts.name) lyr.name = opts.name;
  return lyr;
}

function __mcp_createShapeLayer(opts) {
  var left = opts.x;
  var top = opts.y;
  var right = opts.x + opts.width;
  var bottom = opts.y + opts.height;

  var desc = new ActionDescriptor();
  var ref = new ActionReference();
  ref.putClass(sTID('contentLayer'));
  desc.putReference(sTID('null'), ref);

  var using = new ActionDescriptor();
  if (opts.fillColor) {
    var solid = new ActionDescriptor();
    solid.putObject(sTID('color'), sTID('RGBColor'), __mcp_rgbDesc(opts.fillColor.r, opts.fillColor.g, opts.fillColor.b));
    using.putObject(sTID('type'), sTID('solidColorLayer'), solid);
  } else {
    var solidFallback = new ActionDescriptor();
    solidFallback.putObject(sTID('color'), sTID('RGBColor'), __mcp_rgbDesc(255, 255, 255));
    using.putObject(sTID('type'), sTID('solidColorLayer'), solidFallback);
  }

  var shapeDesc = new ActionDescriptor();
  var shapeType = opts.shape || 'rectangle';
  if (shapeType === 'ellipse') {
    shapeDesc.putInteger(sTID('unitValueQuadVersion'), 1);
    shapeDesc.putUnitDouble(sTID('top'), sTID('pixelsUnit'), top);
    shapeDesc.putUnitDouble(sTID('left'), sTID('pixelsUnit'), left);
    shapeDesc.putUnitDouble(sTID('bottom'), sTID('pixelsUnit'), bottom);
    shapeDesc.putUnitDouble(sTID('right'), sTID('pixelsUnit'), right);
    using.putObject(sTID('shape'), sTID('ellipse'), shapeDesc);
  } else if (shapeType === 'polygon') {
    shapeDesc.putInteger(sTID('sides'), Math.max(3, Math.round(opts.sides || 6)));
    var center = new ActionDescriptor();
    center.putUnitDouble(sTID('horizontal'), sTID('pixelsUnit'), left + opts.width / 2);
    center.putUnitDouble(sTID('vertical'), sTID('pixelsUnit'), top + opts.height / 2);
    shapeDesc.putObject(sTID('center'), sTID('paint'), center);
    shapeDesc.putUnitDouble(sTID('radius'), sTID('pixelsUnit'), Math.min(opts.width, opts.height) / 2);
    if (opts.starIndent && opts.starIndent > 0 && opts.starIndent < 100) {
      shapeDesc.putUnitDouble(sTID('indentSidesBy'), sTID('percentUnit'), opts.starIndent);
    }
    using.putObject(sTID('shape'), sTID('polygon'), shapeDesc);
  } else {
    var rad = Math.max(0, opts.cornerRadius || 0);
    shapeDesc.putInteger(sTID('unitValueQuadVersion'), 1);
    shapeDesc.putUnitDouble(sTID('top'), sTID('pixelsUnit'), top);
    shapeDesc.putUnitDouble(sTID('left'), sTID('pixelsUnit'), left);
    shapeDesc.putUnitDouble(sTID('bottom'), sTID('pixelsUnit'), bottom);
    shapeDesc.putUnitDouble(sTID('right'), sTID('pixelsUnit'), right);
    if (rad > 0) {
      shapeDesc.putUnitDouble(sTID('topLeft'), sTID('pixelsUnit'), rad);
      shapeDesc.putUnitDouble(sTID('topRight'), sTID('pixelsUnit'), rad);
      shapeDesc.putUnitDouble(sTID('bottomLeft'), sTID('pixelsUnit'), rad);
      shapeDesc.putUnitDouble(sTID('bottomRight'), sTID('pixelsUnit'), rad);
    }
    using.putObject(sTID('shape'), sTID('rectangle'), shapeDesc);
  }

  var strokeDesc = new ActionDescriptor();
  strokeDesc.putInteger(sTID('strokeStyleVersion'), 2);
  strokeDesc.putBoolean(sTID('fillEnabled'), opts.fillEnabled !== false);
  if (opts.strokeColor && opts.strokeWidth > 0) {
    strokeDesc.putBoolean(sTID('strokeEnabled'), true);
    strokeDesc.putUnitDouble(sTID('strokeStyleLineWidth'), sTID('pixelsUnit'), opts.strokeWidth);
    strokeDesc.putUnitDouble(sTID('strokeStyleOpacity'), sTID('percentUnit'), opts.strokeOpacity != null ? opts.strokeOpacity : 100);
    var alignEnum = opts.strokePosition === 'inside' ? 'strokeStyleAlignInside' : (opts.strokePosition === 'center' ? 'strokeStyleAlignCenter' : 'strokeStyleAlignOutside');
    strokeDesc.putEnumerated(sTID('strokeStyleLineAlignment'), sTID('strokeStyleLineAlignment'), sTID(alignEnum));
    var strokeContent = new ActionDescriptor();
    strokeContent.putObject(sTID('color'), sTID('RGBColor'), __mcp_rgbDesc(opts.strokeColor.r, opts.strokeColor.g, opts.strokeColor.b));
    strokeDesc.putObject(sTID('strokeStyleContent'), sTID('solidColorLayer'), strokeContent);
  } else {
    strokeDesc.putBoolean(sTID('strokeEnabled'), false);
  }
  using.putObject(sTID('strokeStyle'), sTID('strokeStyle'), strokeDesc);

  desc.putObject(sTID('using'), sTID('contentLayer'), using);
  executeAction(sTID('make'), desc, DialogModes.NO);

  var lyr = app.activeDocument.activeLayer;
  if (opts.name) lyr.name = opts.name;
  if (typeof opts.opacity === 'number') lyr.opacity = Math.max(0, Math.min(100, opts.opacity));
  return lyr;
}
`;

export const ES_STYLE_HELPERS = `
function __mcp_applyCompositeLayerStyles(opts) {
  var effects = new ActionDescriptor();
  effects.putUnitDouble(cTID('Scl '), cTID('#Prc'), 100);

  if (opts.dropShadow) {
    var ds = opts.dropShadow;
    var fx = new ActionDescriptor();
    fx.putBoolean(cTID('enab'), true);
    fx.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Mltp'));
    fx.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(ds.r, ds.g, ds.b));
    fx.putUnitDouble(cTID('Opct'), cTID('#Prc'), ds.opacity);
    fx.putBoolean(cTID('uglg'), false);
    fx.putUnitDouble(cTID('lagl'), cTID('#Ang'), ds.angle);
    fx.putUnitDouble(cTID('Dstn'), cTID('#Pxl'), ds.distance);
    fx.putUnitDouble(cTID('Ckmt'), cTID('#Pxl'), ds.spread || 0);
    fx.putUnitDouble(cTID('blur'), cTID('#Pxl'), ds.size);
    fx.putUnitDouble(cTID('Nose'), cTID('#Prc'), 0);
    fx.putBoolean(cTID('AntA'), true);
    fx.putBoolean(sTID('layerConceals'), true);
    effects.putObject(cTID('DrSh'), cTID('DrSh'), fx);
  }

  if (opts.innerShadow) {
    var is = opts.innerShadow;
    var isFx = new ActionDescriptor();
    isFx.putBoolean(cTID('enab'), true);
    isFx.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Mltp'));
    isFx.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(is.r, is.g, is.b));
    isFx.putUnitDouble(cTID('Opct'), cTID('#Prc'), is.opacity);
    isFx.putBoolean(cTID('uglg'), false);
    isFx.putUnitDouble(cTID('lagl'), cTID('#Ang'), is.angle);
    isFx.putUnitDouble(cTID('Dstn'), cTID('#Pxl'), is.distance);
    isFx.putUnitDouble(cTID('Ckmt'), cTID('#Pxl'), is.choke || 0);
    isFx.putUnitDouble(cTID('blur'), cTID('#Pxl'), is.size);
    isFx.putBoolean(cTID('AntA'), true);
    effects.putObject(cTID('IrSh'), cTID('IrSh'), isFx);
  }

  if (opts.outerGlow) {
    var og = opts.outerGlow;
    var ogFx = new ActionDescriptor();
    ogFx.putBoolean(cTID('enab'), true);
    ogFx.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Scrn'));
    ogFx.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(og.r, og.g, og.b));
    ogFx.putUnitDouble(cTID('Opct'), cTID('#Prc'), og.opacity);
    ogFx.putUnitDouble(cTID('Ckmt'), cTID('#Pxl'), og.spread || 0);
    ogFx.putUnitDouble(cTID('blur'), cTID('#Pxl'), og.size);
    ogFx.putUnitDouble(cTID('Nose'), cTID('#Prc'), 0);
    ogFx.putUnitDouble(cTID('ShdN'), cTID('#Prc'), 0);
    ogFx.putBoolean(cTID('AntA'), true);
    effects.putObject(cTID('OrGl'), cTID('OrGl'), ogFx);
  }

  if (opts.stroke) {
    var st = opts.stroke;
    var stFx = new ActionDescriptor();
    stFx.putBoolean(cTID('enab'), true);
    var frameStyle = st.position === 'inside' ? 'insetFrame' : (st.position === 'center' ? 'centeredFrame' : 'outsetFrame');
    stFx.putEnumerated(sTID('style'), sTID('frameStyle'), sTID(frameStyle));
    stFx.putEnumerated(sTID('paintType'), sTID('frameFill'), sTID('solidColor'));
    stFx.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
    stFx.putUnitDouble(cTID('Opct'), cTID('#Prc'), st.opacity);
    stFx.putUnitDouble(cTID('Sz  '), cTID('#Pxl'), st.size);
    stFx.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(st.r, st.g, st.b));
    stFx.putBoolean(sTID('overprint'), false);
    effects.putObject(sTID('frameFX'), sTID('frameFX'), stFx);
  }

  if (opts.colorOverlay) {
    var co = opts.colorOverlay;
    var coFx = new ActionDescriptor();
    coFx.putBoolean(cTID('enab'), true);
    coFx.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
    coFx.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(co.r, co.g, co.b));
    coFx.putUnitDouble(cTID('Opct'), cTID('#Prc'), co.opacity);
    effects.putObject(sTID('solidFill'), sTID('solidFill'), coFx);
  }

  if (opts.gradientOverlay) {
    var go = opts.gradientOverlay;
    var goFx = new ActionDescriptor();
    goFx.putBoolean(cTID('enab'), true);
    goFx.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
    goFx.putUnitDouble(cTID('Opct'), cTID('#Prc'), go.opacity);
    goFx.putObject(cTID('Grad'), cTID('Grdn'), __mcp_buildGradientDesc('Overlay Gradient', go.stops));
    goFx.putUnitDouble(cTID('Angl'), cTID('#Ang'), go.angle != null ? go.angle : 90);
    goFx.putEnumerated(cTID('Type'), cTID('GrdT'), sTID(go.gradientType || 'linear'));
    goFx.putBoolean(cTID('Algn'), true);
    goFx.putUnitDouble(cTID('Scl '), cTID('#Prc'), go.scale || 100);
    effects.putObject(sTID('gradientFill'), sTID('gradientFill'), goFx);
  }

  if (opts.bevelEmboss) {
    var bv = opts.bevelEmboss;
    var bvFx = new ActionDescriptor();
    bvFx.putBoolean(cTID('enab'), true);
    bvFx.putEnumerated(cTID('bvlS'), cTID('BESL'), cTID('InrB'));
    bvFx.putEnumerated(cTID('bvlT'), cTID('BSLT'), cTID('SfBl'));
    bvFx.putEnumerated(cTID('bvlD'), cTID('BESD'), cTID('In  '));
    bvFx.putUnitDouble(cTID('srg '), cTID('#Prc'), bv.depth || 100);
    bvFx.putUnitDouble(cTID('blur'), cTID('#Pxl'), bv.size);
    bvFx.putUnitDouble(cTID('Sftn'), cTID('#Pxl'), 0);
    bvFx.putUnitDouble(cTID('lagl'), cTID('#Ang'), bv.angle || 120);
    bvFx.putUnitDouble(cTID('Lald'), cTID('#Ang'), 30);
    bvFx.putEnumerated(cTID('hglM'), cTID('BlnM'), cTID('Scrn'));
    bvFx.putObject(cTID('hglC'), cTID('RGBC'), __mcp_rgbDesc(255, 255, 255));
    bvFx.putUnitDouble(cTID('hglO'), cTID('#Prc'), bv.highlightOpacity != null ? bv.highlightOpacity : 75);
    bvFx.putEnumerated(cTID('sdwM'), cTID('BlnM'), cTID('Mltp'));
    bvFx.putObject(cTID('sdwC'), cTID('RGBC'), __mcp_rgbDesc(0, 0, 0));
    bvFx.putUnitDouble(cTID('sdwO'), cTID('#Prc'), bv.shadowOpacity != null ? bv.shadowOpacity : 65);
    effects.putObject(cTID('ebbl'), cTID('ebbl'), bvFx);
  }

  var desc = new ActionDescriptor();
  var ref = new ActionReference();
  ref.putProperty(cTID('Prpr'), cTID('Lefx'));
  ref.putEnumerated(cTID('Lyr '), cTID('Ordn'), cTID('Trgt'));
  desc.putReference(cTID('null'), ref);
  desc.putObject(cTID('T   '), cTID('Lefx'), effects);
  executeAction(cTID('setd'), desc, DialogModes.NO);
}
`;

export const ES_ARTBOARD_HELPERS = `
function __mcp_isArtboardId(id) {
  try {
    var ref = new ActionReference();
    ref.putProperty(sTID('property'), sTID('artboardEnabled'));
    ref.putIdentifier(sTID('layer'), id);
    var desc = executeActionGet(ref);
    return desc.hasKey(sTID('artboardEnabled')) && desc.getBoolean(sTID('artboardEnabled'));
  } catch (e) {
    return false;
  }
}

function __mcp_activeArtboardId() {
  try {
    var layer = app.activeDocument.activeLayer;
    while (layer) {
      if (layer.typename === 'LayerSet' && __mcp_isArtboardId(layer.id)) return layer.id;
      if (!layer.parent || layer.parent.typename === 'Document') break;
      layer = layer.parent;
    }
  } catch (e) {}
  return null;
}

function __mcp_listArtboards() {
  var artboards = [];
  if (app.documents.length === 0) return artboards;
  var count = 0;
  try {
    var refCount = new ActionReference();
    refCount.putProperty(sTID('property'), sTID('numberOfLayers'));
    refCount.putEnumerated(sTID('document'), sTID('ordinal'), sTID('targetEnum'));
    count = executeActionGet(refCount).getInteger(sTID('numberOfLayers'));
  } catch (e) {
    return artboards;
  }
  var activeId = __mcp_activeArtboardId();
  for (var i = 1; i <= count; i++) {
    try {
      var refAb = new ActionReference();
      refAb.putProperty(sTID('property'), sTID('artboardEnabled'));
      refAb.putIndex(sTID('layer'), i);
      var descAb = executeActionGet(refAb);
      if (!descAb.hasKey(sTID('artboardEnabled')) || !descAb.getBoolean(sTID('artboardEnabled'))) continue;

      var refId = new ActionReference();
      refId.putProperty(sTID('property'), sTID('layerID'));
      refId.putIndex(sTID('layer'), i);
      var id = executeActionGet(refId).getInteger(sTID('layerID'));

      var refName = new ActionReference();
      refName.putProperty(sTID('property'), sTID('name'));
      refName.putIndex(sTID('layer'), i);
      var name = executeActionGet(refName).getString(sTID('name'));

      var refRect = new ActionReference();
      refRect.putProperty(sTID('property'), sTID('artboard'));
      refRect.putIndex(sTID('layer'), i);
      var rect = executeActionGet(refRect).getObjectValue(sTID('artboard')).getObjectValue(sTID('artboardRect'));
      var left = __mcp_amNumber(rect, sTID('left'));
      var top = __mcp_amNumber(rect, sTID('top'));
      var right = __mcp_amNumber(rect, sTID('right'));
      var bottom = __mcp_amNumber(rect, sTID('bottom'));
      artboards.push({
        id: id,
        name: name,
        left: left,
        top: top,
        right: right,
        bottom: bottom,
        width: right - left,
        height: bottom - top,
        is_active: activeId !== null && id === activeId
      });
    } catch (eSkip) {}
  }
  return artboards;
}

function __mcp_findArtboard(artboardId, artboardName) {
  var abs = __mcp_listArtboards();
  if (typeof artboardId === 'number') {
    for (var i = 0; i < abs.length; i++) {
      if (abs[i].id === artboardId) return abs[i];
    }
    return null;
  }
  if (artboardName) {
    var matches = [];
    for (var j = 0; j < abs.length; j++) {
      if (abs[j].name === artboardName) matches.push(abs[j]);
    }
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return { ambiguous: true, count: matches.length, name: artboardName };
  }
  return null;
}

function __mcp_duplicateCropToArtboard(ab) {
  var dup = app.activeDocument.duplicate();
  var w = dup.width.as('px');
  var h = dup.height.as('px');
  var left = Math.max(0, Math.min(w - 1, ab.left));
  var top = Math.max(0, Math.min(h - 1, ab.top));
  var right = Math.max(left + 1, Math.min(w, ab.right));
  var bottom = Math.max(top + 1, Math.min(h, ab.bottom));
  dup.crop([
    new UnitValue(left, 'px'),
    new UnitValue(top, 'px'),
    new UnitValue(right, 'px'),
    new UnitValue(bottom, 'px')
  ]);
  return dup;
}

function __mcp_exportDoc(doc, outFile, format, quality) {
  app.displayDialogs = DialogModes.NO;
  if (format === 'PNG' || format === 'JPEG') {
    var opts = new ExportOptionsSaveForWeb();
    if (format === 'PNG') {
      opts.format = SaveDocumentType.PNG;
      opts.PNG8 = false;
    } else {
      opts.format = SaveDocumentType.JPEG;
      opts.quality = quality;
    }
    doc.exportDocument(outFile, ExportType.SAVEFORWEB, opts);
    return { ok: true, method: 'save_for_web' };
  }
  var saveCandidates = format === 'WEBP' ? ['WebPSaveOptions'] : ['AVIFSaveOptions', 'AvifSaveOptions'];
  var lastError = '';
  for (var c = 0; c < saveCandidates.length; c++) {
    try {
      var opts2 = eval('new ' + saveCandidates[c] + '()');
      try { opts2.quality = quality; } catch (eQ) {}
      doc.saveAs(outFile, opts2, true, Extension.LOWERCASE);
      return { ok: true, method: 'native_save_as' };
    } catch (eSave) {
      lastError = eSave.message || String(eSave);
    }
  }
  return {
    ok: false,
    code: 'version_unsupported',
    message: format + ' export not available in this Photoshop build: ' + lastError,
    suggested_next_tool: 'photoshop_save_document'
  };
}
`;

export const ES_GENERATIVE_HELPERS = `
function __mcp_historyIndex(doc) {
  try {
    if (doc.activeHistoryState && doc.activeHistoryState.index != null) return doc.activeHistoryState.index;
  } catch (e) {}
  try { return doc.historyStates.length; } catch (e2) {}
  return 0;
}

function __mcp_waitGenerativeComplete(doc, baselineHist, maxWaitMs) {
  var waited = 0;
  var step = 500;
  var maxMs = maxWaitMs || 90000;
  while (waited < maxMs) {
    try {
      if (doc.historyStates.length > baselineHist + 1) {
        return { completed: true, waited_ms: waited, history_states: doc.historyStates.length };
      }
    } catch (e) {}
    $.sleep(step);
    waited += step;
  }
  return { completed: false, waited_ms: waited, history_states: doc.historyStates.length };
}

function __mcp_syntheticFill(doc, prompt, workflow) {
  __mcp_unlockBackgroundIfNeeded();
  var text = prompt || '';
  var flow = workflow || 'in_painting';
  var last = '';
  var withOptions = [false, true];
  for (var i = 0; i < withOptions.length; i++) {
    try {
      var desc = new ActionDescriptor();
      var ref = new ActionReference();
      ref.putEnumerated(sTID('document'), sTID('ordinal'), sTID('targetEnum'));
      desc.putReference(sTID('null'), ref);
      try { desc.putInteger(sTID('documentID'), doc.id); } catch (eDoc) {}
      try { desc.putInteger(sTID('layerID'), doc.activeLayer.id); } catch (eLayer) {}
      desc.putString(sTID('prompt'), text);
      desc.putString(sTID('serviceID'), 'clio');
      desc.putEnumerated(sTID('workflowType'), sTID('genWorkflow'), sTID(flow));
      if (withOptions[i]) {
        var clio = new ActionDescriptor();
        clio.putString(sTID('gi_PROMPT'), text);
        clio.putString(sTID('gi_MODE'), flow === 'text_to_image' ? 't2i' : 'ginp');
        var opts = new ActionDescriptor();
        opts.putObject(sTID('clio'), sTID('clio'), clio);
        desc.putObject(sTID('serviceOptionsList'), sTID('null'), opts);
      }
      executeAction(sTID('syntheticFill'), desc, DialogModes.NO);
      return withOptions[i] ? 'syntheticFill_clio' : 'syntheticFill';
    } catch (eFill) {
      last = eFill.message || String(eFill);
    }
  }
  throw new Error(last || 'syntheticFill failed');
}
`;
