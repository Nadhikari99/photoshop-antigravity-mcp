import { ES_CORE_HELPERS, ES_GRADIENT_HELPERS } from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, clampNum, parseRgb, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createFilterAdjustmentTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_apply_filter',
        description:
          'Apply a filter to the active raster layer: gaussian_blur, sharpen (Unsharp Mask), motion_blur, add_noise, high_pass, or smart_blur.',
        inputSchema: {
          type: 'object',
          properties: {
            filter: {
              type: 'string',
              enum: ['gaussian_blur', 'sharpen', 'motion_blur', 'add_noise', 'high_pass', 'smart_blur'],
            },
            radius: { type: 'number', minimum: 0.1, maximum: 250, default: 5 },
            amount: { type: 'number', minimum: 0, maximum: 500, default: 50, description: 'Used by sharpen / add_noise' },
            angle: { type: 'number', minimum: -360, maximum: 360, default: 0, description: 'Used by motion_blur' },
            threshold: { type: 'number', minimum: 0, maximum: 255, default: 3, description: 'Used by sharpen / smart_blur' },
            monochromatic: { type: 'boolean', default: true, description: 'Used by add_noise' },
          },
          required: ['filter'],
        },
      },
      handler: async (args) => applyFilter(connection, args),
    },
    {
      tool: {
        name: 'photoshop_adjust_pixels',
        description:
          'Apply a direct pixel adjustment to the active layer: brightness_contrast, hue_saturation, auto_levels, auto_contrast, desaturate, or invert.',
        inputSchema: {
          type: 'object',
          properties: {
            adjustment: {
              type: 'string',
              enum: ['brightness_contrast', 'hue_saturation', 'auto_levels', 'auto_contrast', 'desaturate', 'invert'],
            },
            brightness: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            contrast: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            hue: { type: 'number', minimum: -180, maximum: 180, default: 0 },
            saturation: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            lightness: { type: 'number', minimum: -100, maximum: 100, default: 0 },
          },
          required: ['adjustment'],
        },
      },
      handler: async (args) => adjustPixels(connection, args),
    },
    {
      tool: {
        name: 'photoshop_add_adjustment_layer',
        description:
          'Add a non-destructive adjustment layer: curves, levels, hue_saturation, vibrance, exposure, color_balance, photo_filter, gradient_map (with custom shadow/highlight colors), or color_lookup (3D LUT).',
        inputSchema: {
          type: 'object',
          properties: {
            type: {
              type: 'string',
              enum: ['curves', 'levels', 'hue_saturation', 'vibrance', 'exposure', 'color_balance', 'photo_filter', 'gradient_map', 'color_lookup'],
            },
            layer_name: { type: 'string', description: 'Optional layer name' },
            // Curves
            curves_preset: { type: 'string', enum: ['auto_tone', 's_curve', 'matte', 'neutral'], default: 's_curve' },
            // Levels
            black_point: { type: 'number', minimum: 0, maximum: 253, default: 0 },
            midtone_gamma: { type: 'number', minimum: 0.1, maximum: 9.99, default: 1.0 },
            white_point: { type: 'number', minimum: 2, maximum: 255, default: 255 },
            // Hue/Sat
            hue: { type: 'number', minimum: -180, maximum: 180, default: 0 },
            saturation: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            lightness: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            // Vibrance
            vibrance: { type: 'number', minimum: -100, maximum: 100, default: 30 },
            // Exposure
            exposure: { type: 'number', minimum: -20, maximum: 20, default: 0 },
            offset: { type: 'number', minimum: -0.5, maximum: 0.5, default: 0 },
            gamma: { type: 'number', minimum: 0.01, maximum: 9.99, default: 1 },
            // Color Balance (midtones)
            cyan_red: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            magenta_green: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            yellow_blue: { type: 'number', minimum: -100, maximum: 100, default: 0 },
            // Photo filter
            color: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            density: { type: 'number', minimum: 0, maximum: 100, default: 25 },
            // Gradient map
            shadow_color: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            highlight_color: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            reverse: { type: 'boolean', default: false },
            // LUT
            lut: { type: 'string', description: 'Built-in LUT name (e.g. Crisp_Warm.3dl, Moonlight.3dl) or .cube/.3dl file path' },
          },
          required: ['type'],
        },
      },
      handler: async (args) => addAdjustmentLayer(connection, args),
    },
  ];
}

async function applyFilter(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const filter = String(args.filter ?? 'gaussian_blur');
  const radius = clampNum(args.radius, 0.1, 250, 5);
  const amount = clampNum(args.amount, 0, 500, 50);
  const angle = clampInt(args.angle, -360, 360, 0);
  const threshold = clampInt(args.threshold, 0, 255, 3);
  const mono = args.monochromatic !== false;

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var l = app.activeDocument.activeLayer;
    if (l.isBackgroundLayer) { l.isBackgroundLayer = false; l = app.activeDocument.activeLayer; }
    if (l.kind === LayerKind.TEXT) l.rasterize(RasterizeType.TEXTCONTENTS);
    var f = ${jsStringLiteral(filter)};
    if (f === 'gaussian_blur') l.applyGaussianBlur(${radius});
    else if (f === 'sharpen') l.applyUnSharpMask(${amount}, ${radius}, ${threshold});
    else if (f === 'motion_blur') l.applyMotionBlur(${angle}, ${radius});
    else if (f === 'add_noise') l.applyAddNoise(${amount}, NoiseDistribution.GAUSSIAN, ${mono ? 'true' : 'false'});
    else if (f === 'high_pass') l.applyHighPass(${radius});
    else if (f === 'smart_blur') l.applySmartBlur(${radius}, ${threshold}, SmartBlurMode.NORMAL, SmartBlurQuality.HIGH);
    else throw new Error('Unknown filter: ' + f);
    return { applied: f, layerName: String(app.activeDocument.activeLayer.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Applied filter ${filter}`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function adjustPixels(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const adj = String(args.adjustment ?? 'auto_levels');
  const brightness = clampInt(args.brightness, -100, 100, 0);
  const contrast = clampInt(args.contrast, -100, 100, 0);
  const hue = clampInt(args.hue, -180, 180, 0);
  const sat = clampInt(args.saturation, -100, 100, 0);
  const light = clampInt(args.lightness, -100, 100, 0);

  const script = `
    ${ES_CORE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var l = app.activeDocument.activeLayer;
    if (l.kind === LayerKind.TEXT || l.kind === LayerKind.SMARTOBJECT) {
      l.rasterize(RasterizeType.ENTIRELAYER);
      l = app.activeDocument.activeLayer;
    }
    var a = ${jsStringLiteral(adj)};
    if (a === 'brightness_contrast') l.adjustBrightnessContrast(${brightness}, ${contrast});
    else if (a === 'auto_levels') l.autoLevels();
    else if (a === 'auto_contrast') l.autoContrast();
    else if (a === 'desaturate') l.desaturate();
    else if (a === 'invert') l.invert();
    else if (a === 'hue_saturation') {
      var desc = new ActionDescriptor();
      desc.putEnumerated(sTID('presetKind'), sTID('presetKindType'), sTID('presetKindCustom'));
      desc.putBoolean(cTID('Clrz'), false);
      var lst = new ActionList();
      var item = new ActionDescriptor();
      item.putInteger(cTID('H   '), ${hue});
      item.putInteger(cTID('Strt'), ${sat});
      item.putInteger(cTID('Lght'), ${light});
      lst.putObject(cTID('Hst2'), item);
      desc.putList(cTID('Adjs'), lst);
      executeAction(cTID('HStr'), desc, DialogModes.NO);
    }
    return { adjusted: a, layerName: String(app.activeDocument.activeLayer.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Applied pixel adjustment ${adj}`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function addAdjustmentLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const type = String(args.type ?? 'curves');
  const layerName = typeof args.layer_name === 'string' && args.layer_name.trim() ? args.layer_name.trim() : null;
  const curvesPreset = String(args.curves_preset ?? 's_curve');
  const blackPt = clampInt(args.black_point, 0, 253, 0);
  const midGamma = clampNum(args.midtone_gamma, 0.1, 9.99, 1.0);
  const whitePt = clampInt(args.white_point, 2, 255, 255);
  const hue = clampInt(args.hue, -180, 180, 0);
  const sat = clampInt(args.saturation, -100, 100, 0);
  const light = clampInt(args.lightness, -100, 100, 0);
  const vibrance = clampInt(args.vibrance, -100, 100, 30);
  const exposure = clampNum(args.exposure, -20, 20, 0);
  const offset = clampNum(args.offset, -0.5, 0.5, 0);
  const gamma = clampNum(args.gamma, 0.01, 9.99, 1);
  const cr = clampInt(args.cyan_red, -100, 100, 0);
  const mg = clampInt(args.magenta_green, -100, 100, 0);
  const yb = clampInt(args.yellow_blue, -100, 100, 0);
  const pfColor = parseRgb(args.color, { r: 236, g: 138, b: 0 });
  const density = clampInt(args.density, 0, 100, 25);
  const gmShadow = parseRgb(args.shadow_color, { r: 0, g: 0, b: 0 });
  const gmHigh = parseRgb(args.highlight_color, { r: 255, g: 255, b: 255 });
  const reverse = args.reverse === true;
  const lut = typeof args.lut === 'string' ? args.lut.trim() : 'Crisp_Warm.3dl';

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_GRADIENT_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var t = ${jsStringLiteral(type)};
    var desc = new ActionDescriptor();
    var ref = new ActionReference();
    ref.putClass(sTID('adjustmentLayer'));
    desc.putReference(sTID('null'), ref);
    var using = new ActionDescriptor();

    if (t === 'curves') {
      var ca = new ActionDescriptor();
      var list = new ActionList();
      var pair = new ActionDescriptor();
      var pts = new ActionList();
      function cPt(x, y) { var p = new ActionDescriptor(); p.putDouble(cTID('Hrzn'), x); p.putDouble(cTID('Vrtc'), y); pts.putObject(cTID('Pnt '), p); }
      var cp = ${jsStringLiteral(curvesPreset)};
      if (cp === 's_curve') { cPt(0, 0); cPt(64, 52); cPt(192, 206); cPt(255, 255); }
      else if (cp === 'matte') { cPt(0, 22); cPt(64, 62); cPt(192, 198); cPt(255, 240); }
      else if (cp === 'auto_tone') { cPt(12, 0); cPt(243, 255); }
      else { cPt(0, 0); cPt(255, 255); }
      pair.putList(cTID('Crv '), pts);
      var ch = new ActionReference(); ch.putEnumerated(cTID('Chnl'), cTID('Chnl'), cTID('Cmps'));
      pair.putReference(cTID('Chnl'), ch);
      list.putObject(cTID('CrvA'), pair);
      ca.putList(cTID('Adjs'), list);
      using.putObject(sTID('type'), sTID('curves'), ca);
    } else if (t === 'levels') {
      var lv = new ActionDescriptor();
      var ladj = new ActionList();
      var litem = new ActionDescriptor();
      var lch = new ActionReference(); lch.putEnumerated(cTID('Chnl'), cTID('Chnl'), cTID('Cmps'));
      litem.putReference(cTID('Chnl'), lch);
      var inp = new ActionList(); inp.putInteger(${blackPt}); inp.putInteger(${whitePt});
      litem.putList(cTID('Inpt'), inp);
      litem.putDouble(cTID('Gmm '), ${midGamma});
      ladj.putObject(cTID('LvlA'), litem);
      lv.putList(cTID('Adjs'), ladj);
      using.putObject(sTID('type'), sTID('levels'), lv);
    } else if (t === 'hue_saturation') {
      var hs = new ActionDescriptor();
      hs.putEnumerated(sTID('presetKind'), sTID('presetKindType'), sTID('presetKindCustom'));
      hs.putBoolean(cTID('Clrz'), false);
      var hsl = new ActionList();
      var hsi = new ActionDescriptor();
      hsi.putInteger(cTID('H   '), ${hue});
      hsi.putInteger(cTID('Strt'), ${sat});
      hsi.putInteger(cTID('Lght'), ${light});
      hsl.putObject(cTID('Hst2'), hsi);
      hs.putList(cTID('Adjs'), hsl);
      using.putObject(sTID('type'), sTID('hueSaturation'), hs);
    } else if (t === 'vibrance') {
      var vb = new ActionDescriptor();
      vb.putInteger(sTID('vibrance'), ${vibrance});
      vb.putInteger(sTID('saturation'), ${sat});
      using.putObject(sTID('type'), sTID('vibrance'), vb);
    } else if (t === 'exposure') {
      var ex = new ActionDescriptor();
      ex.putEnumerated(sTID('presetKind'), sTID('presetKindType'), sTID('presetKindCustom'));
      ex.putDouble(sTID('exposure'), ${exposure});
      ex.putDouble(sTID('offset'), ${offset});
      ex.putDouble(sTID('gammaCorrection'), ${gamma});
      using.putObject(sTID('type'), sTID('exposure'), ex);
    } else if (t === 'color_balance') {
      var cb = new ActionDescriptor();
      var shd = new ActionList(); shd.putInteger(0); shd.putInteger(0); shd.putInteger(0);
      var mid = new ActionList(); mid.putInteger(${cr}); mid.putInteger(${mg}); mid.putInteger(${yb});
      var hi = new ActionList(); hi.putInteger(0); hi.putInteger(0); hi.putInteger(0);
      cb.putList(cTID('ShdL'), shd);
      cb.putList(cTID('MdtL'), mid);
      cb.putList(cTID('HghL'), hi);
      cb.putBoolean(cTID('PrsL'), true);
      using.putObject(sTID('type'), sTID('colorBalance'), cb);
    } else if (t === 'photo_filter') {
      var pf = new ActionDescriptor();
      pf.putEnumerated(sTID('type'), sTID('photoFilterType'), sTID('photoFilterColor'));
      pf.putObject(cTID('Clr '), cTID('RGBC'), __mcp_rgbDesc(${pfColor.r}, ${pfColor.g}, ${pfColor.b}));
      pf.putUnitDouble(cTID('Dns '), cTID('#Prc'), ${density});
      pf.putBoolean(sTID('preserveLuminosity'), true);
      using.putObject(sTID('type'), sTID('photoFilter'), pf);
    } else if (t === 'gradient_map') {
      var gm = new ActionDescriptor();
      var stops = [
        { r: ${gmShadow.r}, g: ${gmShadow.g}, b: ${gmShadow.b}, position: ${reverse ? 1 : 0} },
        { r: ${gmHigh.r}, g: ${gmHigh.g}, b: ${gmHigh.b}, position: ${reverse ? 0 : 1} }
      ];
      gm.putObject(cTID('Grad'), cTID('Grdn'), __mcp_buildGradientDesc('MCP Gradient Map', stops));
      using.putObject(sTID('type'), sTID('gradientMapClass'), gm);
    } else if (t === 'color_lookup') {
      var lf = new File(${jsStringLiteral(lut)});
      var lk = new ActionDescriptor();
      lk.putEnumerated(sTID('lookupType'), sTID('colorLookupType'), sTID('3DLUT'));
      if (lf.exists) lk.putPath(sTID('LUT3DFileName'), lf);
      else lk.putString(sTID('LUT3DFileName'), ${jsStringLiteral(lut)});
      using.putObject(sTID('type'), sTID('colorLookup'), lk);
    }

    desc.putObject(sTID('using'), sTID('adjustmentLayer'), using);
    executeAction(sTID('make'), desc, DialogModes.NO);
    var lyr = app.activeDocument.activeLayer;
    ${layerName ? `lyr.name = ${jsStringLiteral(layerName)};` : ''}
    return { created: true, type: t, layerId: lyr.id, layerName: String(lyr.name) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Added ${type} adjustment layer "${parsed?.layerName ?? ''}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
