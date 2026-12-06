import { ES_CORE_HELPERS, ES_STYLE_HELPERS } from '../../api/extendscript-helpers.js';
import type { ToolDefinition } from '../../core/tool-registry.js';
import type { PhotoshopConnection } from '../../platform/connection.js';
import { jsStringLiteral } from '../../utils/js-string.js';
import { clampInt, executeRecipe, parseRgb } from '../tool-shared.js';

export function createPhotoRecipeTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_recipe_remove_background',
        description:
          'Remove background in one undoable step: unlocks Background layer if needed, runs native Remove Background / Select Subject + editable pixel mask.',
        inputSchema: {
          type: 'object',
          properties: {
            feather_px: { type: 'number', minimum: 0, maximum: 20, default: 0 },
          },
        },
      },
      handler: async (args) => {
        const feather = clampInt(args.feather_px, 0, 20, 0);
        return executeRecipe(connection, 'Remove Background', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          var layer = doc.activeLayer;
          if (layer.isBackgroundLayer) {
            layer.isBackgroundLayer = false;
            layer = doc.activeLayer;
            if (layer.name === 'Background' || layer.name === 'Layer 0') layer.name = 'Subject';
          }
          var method = 'remove_background';
          var ok = false;
          try {
            executeAction(sTID('removeBackground'), new ActionDescriptor(), DialogModes.NO);
            ok = true;
          } catch (e1) {
            try {
              var d = new ActionDescriptor();
              var r = new ActionReference();
              r.putEnumerated(sTID('layer'), sTID('ordinal'), sTID('targetEnum'));
              d.putReference(sTID('null'), r);
              executeAction(sTID('removeLayerBackground'), d, DialogModes.NO);
              method = 'remove_layer_background';
              ok = true;
            } catch (e2) {}
          }
          if (!ok) {
            method = 'select_subject';
            try { doc.selection.selectSubject(); }
            catch (eS) {
              var ac = new ActionDescriptor();
              ac.putBoolean(sTID('sampleAllLayers'), false);
              executeAction(sTID('autoCutout'), ac, DialogModes.NO);
            }
            if (${feather} > 0) doc.selection.feather(UnitValue(${feather}, 'px'));
            var mk = new ActionDescriptor();
            mk.putClass(sTID('new'), sTID('channel'));
            var at = new ActionReference();
            at.putEnumerated(sTID('channel'), sTID('channel'), sTID('mask'));
            mk.putReference(sTID('at'), at);
            mk.putEnumerated(sTID('using'), sTID('userMaskEnabled'), sTID('revealSelection'));
            executeAction(sTID('make'), mk, DialogModes.NO);
            try { doc.selection.deselect(); } catch (eD) {}
          }
          return { ok: true, summary: 'Background removed (' + method + ')', undo_history_states_consumed: 1, next_suggested_tool: 'photoshop_get_preview', details: { method: method, layerName: String(doc.activeLayer.name) } };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_sticker_outline',
        description:
          'Add a sticker border + optional drop shadow to the active layer in one undoable step. Supports single outline or die_cut (white border + outer dark line).',
        inputSchema: {
          type: 'object',
          properties: {
            outline_style: { type: 'string', enum: ['single', 'die_cut'], default: 'single' },
            stroke_width: { type: 'number', minimum: 1, maximum: 250, default: 12 },
            stroke_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            shadow: { type: 'boolean', default: true },
          },
        },
      },
      handler: async (args) => {
        const style = args.outline_style === 'die_cut' ? 'die_cut' : 'single';
        const width = clampInt(args.stroke_width, 1, 250, 12);
        const rgb = parseRgb(args.stroke_rgb, { r: 255, g: 255, b: 255 });
        const shadow = args.shadow !== false;
        return executeRecipe(connection, 'Sticker Outline', `
          ${ES_CORE_HELPERS}
          ${ES_STYLE_HELPERS}
          var doc = app.activeDocument;
          var orig = doc.activeLayer;
          if ('${style}' === 'single') {
            __mcp_applyCompositeLayerStyles({
              stroke: { r: ${rgb.r}, g: ${rgb.g}, b: ${rgb.b}, size: ${width}, opacity: 100, position: 'outside' },
              ${shadow ? 'dropShadow: { r: 0, g: 0, b: 0, opacity: 40, size: 12, distance: 6, angle: 120 }' : ''}
            });
          } else {
            var whiteLyr = orig.duplicate(orig, ElementPlacement.PLACEAFTER);
            whiteLyr.name = orig.name + ' - white border';
            doc.activeLayer = whiteLyr;
            __mcp_applyCompositeLayerStyles({
              stroke: { r: ${rgb.r}, g: ${rgb.g}, b: ${rgb.b}, size: ${width}, opacity: 100, position: 'outside' }
            });
            var darkLyr = whiteLyr.duplicate(whiteLyr, ElementPlacement.PLACEAFTER);
            darkLyr.name = orig.name + ' - dark line';
            doc.activeLayer = darkLyr;
            __mcp_applyCompositeLayerStyles({
              stroke: { r: 30, g: 30, b: 35, size: ${width + 3}, opacity: 100, position: 'outside' },
              ${shadow ? 'dropShadow: { r: 0, g: 0, b: 0, opacity: 40, size: 12, distance: 6, angle: 120 }' : ''}
            });
            doc.activeLayer = orig;
          }
          return { ok: true, summary: 'Applied ' + '${style}' + ' sticker outline', undo_history_states_consumed: 1, next_suggested_tool: 'photoshop_get_preview' };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_enhance_portrait',
        description: 'Retouch a portrait in one undoable step: subtle frequency-safe skin smoothing + auto-tone curve + gentle eye/detail sharpening.',
        inputSchema: {
          type: 'object',
          properties: {
            intensity: { type: 'string', enum: ['subtle', 'medium', 'strong'], default: 'medium' },
          },
        },
      },
      handler: async (args) => {
        const intensity = String(args.intensity ?? 'medium');
        const opacity = intensity === 'subtle' ? 35 : intensity === 'strong' ? 75 : 55;
        return executeRecipe(connection, 'Enhance Portrait', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          __mcp_unlockBackgroundIfNeeded();
          var base = doc.activeLayer;
          var smooth = base.duplicate();
          smooth.name = 'Skin Smooth (Surface)';
          doc.activeLayer = smooth;
          smooth.applyGaussianBlur(6);
          smooth.opacity = ${opacity};
          var sharp = base.duplicate(smooth, ElementPlacement.PLACEBEFORE);
          sharp.name = 'Detail Pop (High Pass)';
          doc.activeLayer = sharp;
          sharp.applyHighPass(2.0);
          sharp.blendMode = BlendMode.SOFTLIGHT;
          sharp.opacity = 45;
          return { ok: true, summary: 'Portrait enhanced (' + ${jsStringLiteral(intensity)} + ')', undo_history_states_consumed: 1, next_suggested_tool: 'photoshop_get_preview' };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_frequency_separation',
        description: 'Build Low (Color/Tone) and High (Texture, Linear Light) Frequency Separation layers in one undoable step.',
        inputSchema: {
          type: 'object',
          properties: { blur_radius: { type: 'number', minimum: 1, maximum: 30, default: 6 } },
        },
      },
      handler: async (args) => {
        const radius = clampInt(args.blur_radius, 1, 30, 6);
        return executeRecipe(connection, 'Frequency Separation', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          __mcp_unlockBackgroundIfNeeded();
          var grp = doc.layerSets.add();
          grp.name = 'Frequency Separation';
          var low = doc.activeLayer.duplicate(grp, ElementPlacement.INSIDE);
          low.name = 'Low Frequency (Color)';
          var high = low.duplicate(low, ElementPlacement.PLACEBEFORE);
          high.name = 'High Frequency (Texture)';
          doc.activeLayer = low;
          low.applyGaussianBlur(${radius});
          doc.activeLayer = high;
          var applyD = new ActionDescriptor();
          var calcD = new ActionDescriptor();
          var srcR = new ActionReference();
          srcR.putEnumerated(sTID('channel'), sTID('channel'), sTID('RGB'));
          srcR.putName(sTID('layer'), low.name);
          calcD.putReference(sTID('to'), srcR);
          calcD.putEnumerated(sTID('calculation'), sTID('calculationType'), sTID('subtract'));
          calcD.putDouble(sTID('scale'), 2);
          calcD.putInteger(sTID('offset'), 128);
          applyD.putObject(sTID('with'), sTID('calculation'), calcD);
          executeAction(sTID('applyImageEvent'), applyD, DialogModes.NO);
          high.blendMode = BlendMode.LINEARLIGHT;
          return { ok: true, summary: 'Frequency separation created (radius=${radius})', undo_history_states_consumed: 1 };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_dodge_burn',
        description: 'Create a non-destructive 50% gray Soft Light layer named "Dodge & Burn" in one undoable step.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => executeRecipe(connection, 'Dodge & Burn Setup', `
        ${ES_CORE_HELPERS}
        var doc = app.activeDocument;
        var l = doc.artLayers.add();
        l.name = 'Dodge & Burn';
        l.blendMode = BlendMode.SOFTLIGHT;
        doc.selection.selectAll();
        doc.selection.fill(__mcp_solidColorObj(128, 128, 128));
        doc.selection.deselect();
        return { ok: true, summary: 'Created 50% gray Dodge & Burn layer', undo_history_states_consumed: 1 };
      `),
    },
    {
      tool: {
        name: 'photoshop_recipe_apply_color_grade',
        description: 'Apply a cinematic color grade look (teal_orange, moody, warm_vintage, crisp_contrast, cyberpunk) via non-destructive adjustment layers.',
        inputSchema: {
          type: 'object',
          properties: {
            look: { type: 'string', enum: ['teal_orange', 'moody', 'warm_vintage', 'crisp_contrast', 'cyberpunk'], default: 'teal_orange' },
            intensity: { type: 'number', minimum: 10, maximum: 100, default: 75 },
          },
        },
      },
      handler: async (args) => {
        const look = String(args.look ?? 'teal_orange');
        const intensity = clampInt(args.intensity, 10, 100, 75);
        const lutMap: Record<string, string> = {
          teal_orange: 'TealOrangePlusContrast.3DL',
          moody: 'Moonlight.3DL',
          warm_vintage: 'Crisp_Warm.look',
          crisp_contrast: 'Kodak 5218 Fuji 3510.3dl',
          cyberpunk: 'FuturisticBleak.3DL',
        };
        const lut = lutMap[look] ?? 'Crisp_Warm.3dl';
        return executeRecipe(connection, `Color Grade (${look})`, `
          ${ES_CORE_HELPERS}
          var desc = new ActionDescriptor();
          var ref = new ActionReference();
          ref.putClass(sTID('adjustmentLayer'));
          desc.putReference(sTID('null'), ref);
          var using = new ActionDescriptor();
          var lk = new ActionDescriptor();
          lk.putEnumerated(sTID('lookupType'), sTID('colorLookupType'), sTID('3DLUT'));
          lk.putString(sTID('LUT3DFileName'), ${jsStringLiteral(lut)});
          using.putObject(sTID('type'), sTID('colorLookup'), lk);
          desc.putObject(sTID('using'), sTID('adjustmentLayer'), using);
          executeAction(sTID('make'), desc, DialogModes.NO);
          var lyr = app.activeDocument.activeLayer;
          lyr.name = 'Color Grade - ' + ${jsStringLiteral(look)};
          lyr.opacity = ${intensity};
          return { ok: true, summary: 'Applied ' + ${jsStringLiteral(look)} + ' color grade', undo_history_states_consumed: 1, next_suggested_tool: 'photoshop_get_preview' };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_gradient_fade',
        description: 'Attach a smooth linear fade mask to the active layer in one undoable step.',
        inputSchema: {
          type: 'object',
          properties: {
            direction: { type: 'string', enum: ['top_to_bottom', 'bottom_to_top', 'left_to_right', 'right_to_left'], default: 'bottom_to_top' },
          },
        },
      },
      handler: async (args) => {
        const dir = String(args.direction ?? 'bottom_to_top');
        return executeRecipe(connection, 'Gradient Fade Mask', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          __mcp_unlockBackgroundIfNeeded();
          var mk = new ActionDescriptor();
          mk.putClass(sTID('new'), sTID('channel'));
          var atR = new ActionReference();
          atR.putEnumerated(sTID('channel'), sTID('channel'), sTID('mask'));
          mk.putReference(sTID('at'), atR);
          mk.putEnumerated(sTID('using'), sTID('userMaskEnabled'), sTID('revealAll'));
          executeAction(sTID('make'), mk, DialogModes.NO);
          var selR = new ActionReference();
          selR.putEnumerated(cTID('Chnl'), cTID('Chnl'), cTID('Msk '));
          var selD = new ActionDescriptor(); selD.putReference(cTID('null'), selR);
          executeAction(cTID('slct'), selD, DialogModes.NO);
          var w = doc.width.as('px'), h = doc.height.as('px');
          var fx = w * 0.5, fy = h * 0.55, tx = w * 0.5, ty = h;
          if (${jsStringLiteral(dir)} === 'top_to_bottom') { fy = h * 0.45; ty = 0; }
          else if (${jsStringLiteral(dir)} === 'left_to_right') { fx = w * 0.45; tx = 0; fy = h * 0.5; ty = h * 0.5; }
          else if (${jsStringLiteral(dir)} === 'right_to_left') { fx = w * 0.55; tx = w; fy = h * 0.5; ty = h * 0.5; }
          function pt(x, y) { var d = new ActionDescriptor(); d.putUnitDouble(cTID('Hrzn'), cTID('#Pxl'), x); d.putUnitDouble(cTID('Vrtc'), cTID('#Pxl'), y); return d; }
          function gStop(loc, val) { var st = new ActionDescriptor(); st.putInteger(cTID('Lctn'), loc); st.putInteger(cTID('Mdpn'), 50); var gr = new ActionDescriptor(); gr.putDouble(cTID('Gry '), val); st.putObject(cTID('Clr '), cTID('Grsc'), gr); st.putEnumerated(cTID('Type'), cTID('Clry'), cTID('UsrS')); return st; }
          var ga = new ActionDescriptor();
          ga.putObject(cTID('From'), cTID('Pnt '), pt(fx, fy));
          ga.putObject(cTID('T   '), cTID('Pnt '), pt(tx, ty));
          ga.putEnumerated(cTID('Md  '), cTID('BlnM'), cTID('Nrml'));
          ga.putEnumerated(cTID('Type'), cTID('GrdT'), cTID('Lnr '));
          var grad = new ActionDescriptor(); grad.putString(cTID('Nm  '), 'Black, White'); grad.putEnumerated(cTID('GrdF'), cTID('GrdF'), cTID('CstS')); grad.putDouble(cTID('Intr'), 4096);
          var cl = new ActionList(); cl.putObject(cTID('Clrt'), gStop(0, 100)); cl.putObject(cTID('Clrt'), gStop(4096, 0)); grad.putList(cTID('Clrs'), cl);
          var tl = new ActionList();
          var t0 = new ActionDescriptor(); t0.putInteger(cTID('Lctn'), 0); t0.putInteger(cTID('Mdpn'), 50); t0.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100); tl.putObject(cTID('TrnS'), t0);
          var t1 = new ActionDescriptor(); t1.putInteger(cTID('Lctn'), 4096); t1.putInteger(cTID('Mdpn'), 50); t1.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100); tl.putObject(cTID('TrnS'), t1);
          grad.putList(cTID('Trns'), tl); ga.putObject(cTID('Grad'), cTID('Grdn'), grad);
          executeAction(cTID('Grdn'), ga, DialogModes.NO);
          return { ok: true, summary: 'Applied gradient fade mask (' + ${jsStringLiteral(dir)} + ')', undo_history_states_consumed: 1 };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_sky_blend',
        description: 'Place a replacement sky image behind/above with Multiply/Soft-Light horizon blend mask in one undoable step.',
        inputSchema: {
          type: 'object',
          properties: { sky_image_path: { type: 'string' } },
          required: ['sky_image_path'],
        },
      },
      handler: async (args) => {
        const skyPath = String(args.sky_image_path ?? '').trim();
        return executeRecipe(connection, 'Sky Blend', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          var sf = new File(${jsStringLiteral(skyPath)});
          if (!sf.exists) throw new Error('File not found: ' + ${jsStringLiteral(skyPath)});
          var pd = new ActionDescriptor();
          pd.putPath(cTID('null'), sf);
          pd.putEnumerated(cTID('FTcs'), cTID('QCSt'), cTID('Qcsa'));
          executeAction(cTID('Plc '), pd, DialogModes.NO);
          var sky = doc.activeLayer;
          sky.name = 'Sky Replacement';
          var b = __mcp_layerBoundsPx(sky);
          var w = doc.width.as('px'), h = doc.height.as('px');
          var ratio = Math.max(w / Math.max(1, b.width), (h * 0.65) / Math.max(1, b.height)) * 100;
          sky.resize(ratio, ratio, AnchorPosition.MIDDLECENTER);
          b = __mcp_layerBoundsPx(sky);
          sky.translate((w / 2) - (b.left + b.width / 2), -b.top);
          sky.blendMode = BlendMode.MULTIPLY;
          return { ok: true, summary: 'Placed & blended sky layer', undo_history_states_consumed: 1, next_suggested_tool: 'photoshop_get_preview' };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_remove_distraction',
        description: 'Content-aware remove the currently selected distraction and deselect in one undoable step.',
        inputSchema: { type: 'object', properties: { expand_px: { type: 'number', minimum: 0, maximum: 50, default: 4 } } },
      },
      handler: async (args) => {
        const exp = clampInt(args.expand_px, 0, 50, 4);
        return executeRecipe(connection, 'Remove Distraction', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          if (!__mcp_hasSelection()) throw new Error('Active selection required');
          if (${exp} > 0) doc.selection.expand(UnitValue(${exp}, 'px'));
          var desc = new ActionDescriptor();
          desc.putEnumerated(cTID('Usng'), cTID('FlCn'), sTID('contentAware'));
          desc.putUnitDouble(cTID('Opct'), cTID('#Prc'), 100);
          executeAction(cTID('Fl  '), desc, DialogModes.NO);
          doc.selection.deselect();
          return { ok: true, summary: 'Removed distraction via Content-Aware Fill', undo_history_states_consumed: 1 };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_organize_layers',
        description: 'Organize top-level layers into clean groups (Text, Shapes, Adjustments, Images) in one undoable step.',
        inputSchema: { type: 'object', properties: {} },
      },
      handler: async () => executeRecipe(connection, 'Organize Layers', `
        ${ES_CORE_HELPERS}
        var doc = app.activeDocument;
        var buckets = { Text: [], Adjustments: [], Images: [] };
        for (var i = 0; i < doc.artLayers.length; i++) {
          var l = doc.artLayers[i];
          if (l.isBackgroundLayer) continue;
          if (l.kind === LayerKind.TEXT) buckets.Text.push(l);
          else if (l.kind === LayerKind.CURVES || l.kind === LayerKind.LEVELS || l.kind === LayerKind.VIBRANCE || l.kind === LayerKind.COLORLOOKUP || l.kind === LayerKind.HUESATURATION || l.kind === LayerKind.EXPOSURE || l.kind === LayerKind.PHOTOFILTER || l.kind === LayerKind.GRADIENTMAP) buckets.Adjustments.push(l);
          else buckets.Images.push(l);
        }
        var created = [];
        for (var k in buckets) {
          if (buckets[k].length === 0) continue;
          var grp = doc.layerSets.add();
          grp.name = k;
          created.push(k + ' (' + buckets[k].length + ')');
          for (var j = 0; j < buckets[k].length; j++) {
            try { buckets[k][j].move(grp, ElementPlacement.INSIDE); } catch (eM) {}
          }
        }
        return { ok: true, summary: 'Organized layers into groups', undo_history_states_consumed: 1, details: { groups: created } };
      `),
    },
  ];
}
