import {
  ES_CORE_HELPERS,
  ES_GRADIENT_HELPERS,
  ES_SHAPE_HELPERS,
  ES_STYLE_HELPERS,
  ES_TEXT_HELPERS,
} from '../../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../../core/tool-registry.js';
import type { PhotoshopConnection } from '../../platform/connection.js';
import { jsStringLiteral } from '../../utils/js-string.js';
import { clampInt, executeRecipe, parseRgb, parseSnippetResult, runSnippet, toolFailure } from '../tool-shared.js';

const POSTER_PRESETS: Record<string, { w: number; h: number; dpi: number }> = {
  a4: { w: 2480, h: 3508, dpi: 300 },
  a3: { w: 3508, h: 4961, dpi: 300 },
  '18x24': { w: 2700, h: 3600, dpi: 150 },
  instagram_portrait: { w: 1080, h: 1350, dpi: 72 },
  square: { w: 1080, h: 1080, dpi: 72 },
};

export function createDesignRecipeTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_recipe_create_poster',
        description:
          'Create a complete layered Poster document in one step: sized canvas (a4, a3, 18x24, instagram_portrait, square, or custom), multi-stop gradient backdrop, optional hero image + dark readability scrim, optional top badge pill, bold headline + subtitle + footer/CTA, and margin guides. Returns layered PSD ready for fine-tuning.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Main poster headline' },
            subtitle: { type: 'string', description: 'Secondary headline or tagline' },
            badge_text: { type: 'string', description: 'Optional top pill label (e.g. LIVE TOUR 2026)' },
            footer_text: { type: 'string', description: 'Optional date/venue/URL footer' },
            cta_text: { type: 'string', description: 'Optional CTA button text (e.g. GET TICKETS)' },
            size_preset: { type: 'string', enum: ['a4', 'a3', '18x24', 'instagram_portrait', 'square', 'custom'], default: 'instagram_portrait' },
            width: { type: 'number', description: 'Custom width in px when size_preset=custom' },
            height: { type: 'number', description: 'Custom height in px when size_preset=custom' },
            hero_image_path: { type: 'string', description: 'Optional background/hero image path to place & fit' },
            bg_from_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            bg_to_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            accent_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            text_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            font_name: { type: 'string', description: 'Optional font display/PostScript name' },
            layout: { type: 'string', enum: ['centered', 'bottom_heavy', 'top_heavy'], default: 'bottom_heavy' },
          },
          required: ['title'],
        },
      },
      handler: async (args) => runCreatePoster(connection, args),
    },
    {
      tool: {
        name: 'photoshop_recipe_youtube_thumbnail',
        description:
          'Create a high-CTR 1280x720 YouTube Thumbnail document in one step: vibrant gradient or custom background, optional subject image placed left/right with optional auto-cutout + rim glow/outline, YouTube bottom-right timestamp safe-zone guides, huge stroked+shadowed headline, and optional accent badge.',
        inputSchema: {
          type: 'object',
          properties: {
            headline: { type: 'string', description: 'Short punchy 2-5 word thumbnail headline' },
            sub_badge: { type: 'string', description: 'Optional top corner badge (e.g. 2026 GUIDE, 10X FASTER)' },
            subject_image_path: { type: 'string', description: 'Optional foreground subject/portrait image path' },
            subject_side: { type: 'string', enum: ['left', 'right'], default: 'right' },
            remove_subject_bg: { type: 'boolean', default: true, description: 'Run Select Subject + mask on subject_image_path' },
            subject_outline_rgb: {
              type: 'object',
              description: 'Rim glow/outline color around subject (default bright cyan/yellow)',
              properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } },
            },
            background_image_path: { type: 'string', description: 'Optional background photo' },
            bg_from_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            bg_to_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            headline_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            accent_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            font_name: { type: 'string', description: 'Bold display font (e.g. Impact, Anton, Montserrat-ExtraBold)' },
          },
          required: ['headline'],
        },
      },
      handler: async (args) => runYoutubeThumbnail(connection, args),
    },
    {
      tool: {
        name: 'photoshop_recipe_text_badge',
        description:
          'Create a rounded pill/card badge with centered text grouped together in a single undoable step (great for CTAs, tags, prices, labels).',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            x: { type: 'number', default: 100 },
            y: { type: 'number', default: 100 },
            padding_x: { type: 'number', default: 28 },
            padding_y: { type: 'number', default: 14 },
            corner_radius: { type: 'number', default: 24 },
            font_size: { type: 'number', default: 28 },
            font_name: { type: 'string' },
            bg_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            text_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
            group_name: { type: 'string' },
          },
          required: ['text'],
        },
      },
      handler: async (args) => runTextBadge(connection, args),
    },
  ];
}

async function runCreatePoster(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const presetKey = String(args.size_preset ?? 'instagram_portrait');
  const preset = POSTER_PRESETS[presetKey];
  const w = preset ? preset.w : clampInt(args.width, 200, 10000, 1080);
  const h = preset ? preset.h : clampInt(args.height, 200, 10000, 1350);
  const dpi = preset ? preset.dpi : 72;

  const title = String(args.title ?? 'POSTER TITLE');
  const subtitle = typeof args.subtitle === 'string' ? args.subtitle.trim() : '';
  const badgeText = typeof args.badge_text === 'string' ? args.badge_text.trim() : '';
  const footerText = typeof args.footer_text === 'string' ? args.footer_text.trim() : '';
  const ctaText = typeof args.cta_text === 'string' ? args.cta_text.trim() : '';
  const heroPath = typeof args.hero_image_path === 'string' ? args.hero_image_path.trim() : '';
  const layout = String(args.layout ?? 'bottom_heavy');

  const bgFrom = parseRgb(args.bg_from_rgb, { r: 16, g: 18, b: 36 });
  const bgTo = parseRgb(args.bg_to_rgb, { r: 48, g: 24, b: 84 });
  const accent = parseRgb(args.accent_rgb, { r: 255, g: 92, b: 57 });
  const textRgb = parseRgb(args.text_rgb, { r: 255, g: 255, b: 255 });
  const fontName = typeof args.font_name === 'string' && args.font_name.trim() ? args.font_name.trim() : '';

  const margin = Math.round(w * 0.075);
  const titleSize = Math.max(36, Math.round(w * 0.09));
  const subSize = Math.max(20, Math.round(w * 0.036));
  const metaSize = Math.max(16, Math.round(w * 0.024));

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_TEXT_HELPERS}
    ${ES_GRADIENT_HELPERS}
    ${ES_SHAPE_HELPERS}
    ${ES_STYLE_HELPERS}

    var doc = app.documents.add(UnitValue(${w}, 'px'), UnitValue(${h}, 'px'), ${dpi}, 'Poster - ' + ${jsStringLiteral(title.slice(0, 24))}, NewDocumentMode.RGB, DocumentFill.WHITE);
    doc.guides.add(Direction.VERTICAL, UnitValue(${margin}, 'px'));
    doc.guides.add(Direction.VERTICAL, UnitValue(${w - margin}, 'px'));
    doc.guides.add(Direction.HORIZONTAL, UnitValue(${margin}, 'px'));
    doc.guides.add(Direction.HORIZONTAL, UnitValue(${h - margin}, 'px'));

    __mcp_createGradientFillLayer({
      name: 'Backdrop Gradient',
      gradientType: 'linear',
      angle: 135,
      stops: [
        { r: ${bgFrom.r}, g: ${bgFrom.g}, b: ${bgFrom.b}, position: 0 },
        { r: ${bgTo.r}, g: ${bgTo.g}, b: ${bgTo.b}, position: 1 }
      ]
    });

    ${heroPath ? `
    var hf = new File(${jsStringLiteral(heroPath)});
    if (!hf.exists) throw new Error('Hero image not found: ' + ${jsStringLiteral(heroPath)});
    var pd = new ActionDescriptor();
    pd.putPath(cTID('null'), hf);
    pd.putEnumerated(cTID('FTcs'), cTID('QCSt'), cTID('Qcsa'));
    executeAction(cTID('Plc '), pd, DialogModes.NO);
    var hero = doc.activeLayer;
    hero.name = 'Hero Image';
    var hb = __mcp_layerBoundsPx(hero);
    var coverRatio = Math.max(${w} / Math.max(1, hb.width), ${h} / Math.max(1, hb.height));
    hero.resize(coverRatio * 100, coverRatio * 100, AnchorPosition.MIDDLECENTER);
    hb = __mcp_layerBoundsPx(hero);
    hero.translate((${w} / 2) - (hb.left + hb.width / 2), (${h} / 2) - (hb.top + hb.height / 2));

    __mcp_createGradientFillLayer({
      name: 'Readability Scrim',
      gradientType: 'linear',
      angle: ${layout === 'top_heavy' ? -90 : 90},
      stops: [
        { r: 8, g: 10, b: 18, position: 0, opacity: 88 },
        { r: 8, g: 10, b: 18, position: 0.6, opacity: 35 },
        { r: 8, g: 10, b: 18, position: 1, opacity: 0 }
      ]
    });
    ` : ''}

    var titleY = ${layout === 'top_heavy' ? Math.round(h * 0.22) : (layout === 'centered' ? Math.round(h * 0.44) : Math.round(h * 0.62))};
    var align = ${layout === 'centered' ? "'CENTER'" : "'LEFT'"};
    var textX = ${layout === 'centered' ? margin : margin};

    ${badgeText ? `
    var badgeW = Math.min(${w - margin * 2}, Math.max(180, ${badgeText.length} * ${Math.round(metaSize * 0.72)} + 56));
    var badgeH = Math.round(${metaSize} * 2.1);
    var badgeX = ${layout === 'centered' ? Math.round(w / 2) : margin} - (${layout === 'centered' ? 'badgeW / 2' : '0'});
    var badgeY = ${layout === 'bottom_heavy' ? margin : 'Math.max(' + margin + ', titleY - badgeH - 28)'};
    __mcp_createShapeLayer({
      shape: 'rectangle',
      x: badgeX,
      y: badgeY,
      width: badgeW,
      height: badgeH,
      cornerRadius: Math.round(badgeH / 2),
      fillColor: { r: ${accent.r}, g: ${accent.g}, b: ${accent.b} },
      name: 'Badge Pill'
    });
    var bTxt = doc.artLayers.add();
    bTxt.kind = LayerKind.TEXT;
    bTxt.name = 'Badge Text';
    bTxt.textItem.contents = ${jsStringLiteral(badgeText)};
    bTxt.textItem.position = [badgeX + 20, badgeY + Math.round(badgeH * 0.68)];
    __mcp_applyTextStyle(bTxt.textItem, {
      fontSize: ${metaSize},
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: 255, green: 255, blue: 255,
      tracking: 80,
      uppercase: true
    });
    var btb = __mcp_layerBoundsPx(bTxt);
    bTxt.translate((badgeX + badgeW / 2) - (btb.left + btb.width / 2), (badgeY + badgeH / 2) - (btb.top + btb.height / 2));
    ` : ''}

    var tLyr = doc.artLayers.add();
    tLyr.kind = LayerKind.TEXT;
    tLyr.name = 'Poster Headline';
    tLyr.textItem.contents = ${jsStringLiteral(title)};
    tLyr.textItem.position = [textX, titleY];
    __mcp_applyTextStyle(tLyr.textItem, {
      kind: 'paragraph',
      boxWidth: ${w - margin * 2},
      boxHeight: Math.round(${h * 0.28}),
      fontSize: ${titleSize},
      leading: Math.round(${titleSize} * 1.05),
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: ${textRgb.r}, green: ${textRgb.g}, blue: ${textRgb.b},
      alignment: align,
      fauxBold: true
    });
    __mcp_applyCompositeLayerStyles({
      dropShadow: { r: 0, g: 0, b: 0, opacity: 55, size: Math.round(${w} * 0.02), distance: Math.round(${w} * 0.008), angle: 120 }
    });
    var tb = __mcp_layerBoundsPx(tLyr);

    ${subtitle ? `
    var sLyr = doc.artLayers.add();
    sLyr.kind = LayerKind.TEXT;
    sLyr.name = 'Poster Subtitle';
    sLyr.textItem.contents = ${jsStringLiteral(subtitle)};
    sLyr.textItem.position = [textX, tb.bottom + Math.round(${h * 0.025})];
    __mcp_applyTextStyle(sLyr.textItem, {
      kind: 'paragraph',
      boxWidth: ${w - margin * 2},
      boxHeight: Math.round(${h * 0.14}),
      fontSize: ${subSize},
      leading: Math.round(${subSize} * 1.3),
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: 225, green: 230, blue: 242,
      alignment: align
    });
    ` : ''}

    ${ctaText ? `
    var ctaW = Math.min(${w - margin * 2}, Math.max(220, ${ctaText.length} * ${Math.round(metaSize * 0.78)} + 72));
    var ctaH = Math.round(${metaSize} * 2.5);
    var ctaX = ${layout === 'centered' ? Math.round(w / 2) : margin} - (${layout === 'centered' ? 'ctaW / 2' : '0'});
    var ctaY = ${h - margin} - ctaH;
    __mcp_createShapeLayer({
      shape: 'rectangle',
      x: ctaX,
      y: ctaY,
      width: ctaW,
      height: ctaH,
      cornerRadius: 12,
      fillColor: { r: ${accent.r}, g: ${accent.g}, b: ${accent.b} },
      name: 'CTA Button'
    });
    __mcp_applyCompositeLayerStyles({
      dropShadow: { r: 0, g: 0, b: 0, opacity: 45, size: 20, distance: 8, angle: 120 }
    });
    var ctaTxt = doc.artLayers.add();
    ctaTxt.kind = LayerKind.TEXT;
    ctaTxt.name = 'CTA Label';
    ctaTxt.textItem.contents = ${jsStringLiteral(ctaText)};
    ctaTxt.textItem.position = [ctaX + 24, ctaY + Math.round(ctaH * 0.65)];
    __mcp_applyTextStyle(ctaTxt.textItem, {
      fontSize: ${metaSize},
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: 255, green: 255, blue: 255,
      tracking: 60,
      fauxBold: true,
      uppercase: true
    });
    var ctb = __mcp_layerBoundsPx(ctaTxt);
    ctaTxt.translate((ctaX + ctaW / 2) - (ctb.left + ctb.width / 2), (ctaY + ctaH / 2) - (ctb.top + ctb.height / 2));
    ` : ''}

    ${footerText ? `
    var fLyr = doc.artLayers.add();
    fLyr.kind = LayerKind.TEXT;
    fLyr.name = 'Poster Footer';
    fLyr.textItem.contents = ${jsStringLiteral(footerText)};
    fLyr.textItem.position = [${ctaText && layout !== 'centered' ? w - margin - Math.round(w * 0.42) : margin}, ${h - margin - Math.round(metaSize * 1.4)}];
    __mcp_applyTextStyle(fLyr.textItem, {
      kind: 'paragraph',
      boxWidth: ${Math.round(w * 0.42)},
      boxHeight: Math.round(${metaSize} * 3),
      fontSize: ${metaSize},
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: 210, green: 215, blue: 228,
      alignment: ${ctaText && layout !== 'centered' ? "'RIGHT'" : (layout === 'centered' ? "'CENTER'" : "'LEFT'")}
    });
    ` : ''}

    return { ok: true, id: doc.id, name: String(doc.name), width: ${w}, height: ${h}, resolution: ${dpi}, layerCount: doc.layers.length };
  `;

  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script, 120_000));
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, summary: `Created ${w}x${h} poster "${title}"`, details: parsed, next_suggested_tool: 'photoshop_get_preview' }, null, 2) }],
    };
  } catch (err) {
    return toolFailure(err);
  }
}

async function runYoutubeThumbnail(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const headline = String(args.headline ?? 'WATCH THIS');
  const subBadge = typeof args.sub_badge === 'string' ? args.sub_badge.trim() : '';
  const subjectPath = typeof args.subject_image_path === 'string' ? args.subject_image_path.trim() : '';
  const bgPath = typeof args.background_image_path === 'string' ? args.background_image_path.trim() : '';
  const subjectSide = args.subject_side === 'left' ? 'left' : 'right';
  const removeBg = args.remove_subject_bg !== false;

  const bgFrom = parseRgb(args.bg_from_rgb, { r: 18, g: 24, b: 56 });
  const bgTo = parseRgb(args.bg_to_rgb, { r: 95, g: 20, b: 120 });
  const headRgb = parseRgb(args.headline_rgb, { r: 255, g: 230, b: 40 });
  const accentRgb = parseRgb(args.accent_rgb, { r: 255, g: 45, b: 85 });
  const outlineRgb = parseRgb(args.subject_outline_rgb, { r: 0, g: 235, b: 255 });
  const fontName = typeof args.font_name === 'string' && args.font_name.trim() ? args.font_name.trim() : '';

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_TEXT_HELPERS}
    ${ES_GRADIENT_HELPERS}
    ${ES_SHAPE_HELPERS}
    ${ES_STYLE_HELPERS}

    var W = 1280, H = 720;
    var doc = app.documents.add(UnitValue(W, 'px'), UnitValue(H, 'px'), 72, 'YT Thumbnail - ' + ${jsStringLiteral(headline.slice(0, 20))}, NewDocumentMode.RGB, DocumentFill.WHITE);
    doc.guides.add(Direction.VERTICAL, UnitValue(64, 'px'));
    doc.guides.add(Direction.VERTICAL, UnitValue(W - 64, 'px'));
    doc.guides.add(Direction.HORIZONTAL, UnitValue(48, 'px'));
    doc.guides.add(Direction.HORIZONTAL, UnitValue(H - 48, 'px'));
    doc.guides.add(Direction.VERTICAL, UnitValue(W - 240, 'px'));
    doc.guides.add(Direction.HORIZONTAL, UnitValue(H - 95, 'px'));

    __mcp_createGradientFillLayer({
      name: 'Thumbnail Backdrop',
      gradientType: 'radial',
      angle: 135,
      scale: 130,
      stops: [
        { r: ${bgTo.r}, g: ${bgTo.g}, b: ${bgTo.b}, position: 0 },
        { r: ${bgFrom.r}, g: ${bgFrom.g}, b: ${bgFrom.b}, position: 1 }
      ]
    });

    ${bgPath ? `
    var bf = new File(${jsStringLiteral(bgPath)});
    if (!bf.exists) throw new Error('Background image not found: ' + ${jsStringLiteral(bgPath)});
    var bpd = new ActionDescriptor();
    bpd.putPath(cTID('null'), bf);
    bpd.putEnumerated(cTID('FTcs'), cTID('QCSt'), cTID('Qcsa'));
    executeAction(cTID('Plc '), bpd, DialogModes.NO);
    var bgLyr = doc.activeLayer;
    bgLyr.name = 'Background Photo';
    var bgB = __mcp_layerBoundsPx(bgLyr);
    var bgScale = Math.max(W / Math.max(1, bgB.width), H / Math.max(1, bgB.height)) * 100;
    bgLyr.resize(bgScale, bgScale, AnchorPosition.MIDDLECENTER);
    bgB = __mcp_layerBoundsPx(bgLyr);
    bgLyr.translate((W / 2) - (bgB.left + bgB.width / 2), (H / 2) - (bgB.top + bgB.height / 2));
    bgLyr.opacity = 75;
    ` : ''}

    // Directional contrast scrim behind headline side
    __mcp_createGradientFillLayer({
      name: 'Contrast Scrim',
      gradientType: 'linear',
      angle: ${subjectSide === 'right' ? 0 : 180},
      stops: [
        { r: 8, g: 10, b: 20, position: 0, opacity: 85 },
        { r: 8, g: 10, b: 20, position: 0.58, opacity: 30 },
        { r: 8, g: 10, b: 20, position: 1, opacity: 0 }
      ]
    });

    var cutoutApplied = false;
    ${subjectPath ? `
    var sf = new File(${jsStringLiteral(subjectPath)});
    if (!sf.exists) throw new Error('Subject image not found: ' + ${jsStringLiteral(subjectPath)});
    var spd = new ActionDescriptor();
    spd.putPath(cTID('null'), sf);
    spd.putEnumerated(cTID('FTcs'), cTID('QCSt'), cTID('Qcsa'));
    executeAction(cTID('Plc '), spd, DialogModes.NO);
    var sub = doc.activeLayer;
    sub.name = 'Thumbnail Subject';
    var sb = __mcp_layerBoundsPx(sub);
    var targetH = H * 0.94;
    var sPct = (targetH / Math.max(1, sb.height)) * 100;
    sub.resize(sPct, sPct, AnchorPosition.MIDDLECENTER);
    sb = __mcp_layerBoundsPx(sub);
    var targetX = ${subjectSide === 'right' ? 'W - sb.width - 36' : '36'};
    sub.translate(targetX - sb.left, (H - sb.height) - sb.top);

    ${removeBg ? `
    try {
      executeAction(sTID('removeBackground'), new ActionDescriptor(), DialogModes.NO);
      cutoutApplied = true;
    } catch (eRm) {
      try {
        doc.selection.selectSubject();
        var mk = new ActionDescriptor();
        mk.putClass(sTID('new'), sTID('channel'));
        var atR = new ActionReference();
        atR.putEnumerated(sTID('channel'), sTID('channel'), sTID('mask'));
        mk.putReference(sTID('at'), atR);
        mk.putEnumerated(sTID('using'), sTID('userMaskEnabled'), sTID('revealSelection'));
        executeAction(sTID('make'), mk, DialogModes.NO);
        doc.selection.deselect();
        cutoutApplied = true;
      } catch (eSelSub) {}
    }
    ` : ''}

    __mcp_applyCompositeLayerStyles({
      outerGlow: { r: ${outlineRgb.r}, g: ${outlineRgb.g}, b: ${outlineRgb.b}, opacity: 85, size: 28, spread: 12 },
      dropShadow: { r: 0, g: 0, b: 0, opacity: 75, size: 24, distance: 12, angle: 120 }
    });
    ` : ''}

    var textBoxX = ${subjectSide === 'right' ? 64 : 580};
    var textBoxW = ${subjectPath ? 620 : 1152};

    ${subBadge ? `
    var bW = Math.min(textBoxW, Math.max(180, ${subBadge.length} * 20 + 48));
    __mcp_createShapeLayer({
      shape: 'rectangle',
      x: textBoxX,
      y: 64,
      width: bW,
      height: 54,
      cornerRadius: 12,
      fillColor: { r: ${accentRgb.r}, g: ${accentRgb.g}, b: ${accentRgb.b} },
      name: 'Accent Badge'
    });
    __mcp_applyCompositeLayerStyles({
      dropShadow: { r: 0, g: 0, b: 0, opacity: 60, size: 12, distance: 6, angle: 120 }
    });
    var bTxt = doc.artLayers.add();
    bTxt.kind = LayerKind.TEXT;
    bTxt.name = 'Badge Label';
    bTxt.textItem.contents = ${jsStringLiteral(subBadge)};
    bTxt.textItem.position = [textBoxX + 18, 102];
    __mcp_applyTextStyle(bTxt.textItem, {
      fontSize: 28,
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: 255, green: 255, blue: 255,
      tracking: 60,
      fauxBold: true,
      uppercase: true
    });
    var btb = __mcp_layerBoundsPx(bTxt);
    bTxt.translate((textBoxX + bW / 2) - (btb.left + btb.width / 2), (64 + 27) - (btb.top + btb.height / 2));
    ` : ''}

    var hLyr = doc.artLayers.add();
    hLyr.kind = LayerKind.TEXT;
    hLyr.name = 'Thumbnail Headline';
    hLyr.textItem.contents = ${jsStringLiteral(headline)};
    hLyr.textItem.position = [textBoxX, ${subBadge ? 160 : 120}];
    __mcp_applyTextStyle(hLyr.textItem, {
      kind: 'paragraph',
      boxWidth: textBoxW,
      boxHeight: 460,
      fontSize: ${subjectPath ? 104 : 126},
      leading: ${subjectPath ? 108 : 128},
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: ${headRgb.r}, green: ${headRgb.g}, blue: ${headRgb.b},
      alignment: 'LEFT',
      fauxBold: true,
      uppercase: true
    });
    __mcp_applyCompositeLayerStyles({
      stroke: { r: 0, g: 0, b: 0, size: 11, opacity: 100, position: 'outside' },
      dropShadow: { r: 0, g: 0, b: 0, opacity: 88, size: 22, distance: 12, angle: 120, spread: 14 }
    });

    return { ok: true, id: doc.id, name: String(doc.name), width: 1280, height: 720, subject_cutout: cutoutApplied, layerCount: doc.layers.length };
  `;

  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script, 120_000));
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, summary: `Created 1280x720 YouTube thumbnail "${headline}"`, details: parsed, next_suggested_tool: 'photoshop_get_preview' }, null, 2) }],
    };
  } catch (err) {
    return toolFailure(err);
  }
}

async function runTextBadge(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const text = String(args.text ?? 'BADGE');
  const x = typeof args.x === 'number' ? args.x : 100;
  const y = typeof args.y === 'number' ? args.y : 100;
  const padX = clampInt(args.padding_x, 4, 200, 28);
  const padY = clampInt(args.padding_y, 4, 200, 14);
  const radius = clampInt(args.corner_radius, 0, 200, 24);
  const fontSize = clampInt(args.font_size, 8, 300, 28);
  const fontName = typeof args.font_name === 'string' && args.font_name.trim() ? args.font_name.trim() : '';
  const bgRgb = parseRgb(args.bg_rgb, { r: 255, g: 70, b: 70 });
  const txtRgb = parseRgb(args.text_rgb, { r: 255, g: 255, b: 255 });
  const groupName = typeof args.group_name === 'string' && args.group_name.trim() ? args.group_name.trim() : `Badge: ${text.slice(0, 20)}`;

  const body = `
    ${ES_CORE_HELPERS}
    ${ES_TEXT_HELPERS}
    ${ES_SHAPE_HELPERS}
    ${ES_STYLE_HELPERS}
    var doc = app.activeDocument;
    var grp = doc.layerSets.add();
    grp.name = ${jsStringLiteral(groupName)};

    var tLyr = doc.artLayers.add();
    tLyr.kind = LayerKind.TEXT;
    tLyr.name = 'Badge Text';
    tLyr.textItem.contents = ${jsStringLiteral(text)};
    tLyr.textItem.position = [${x + padX}, ${y + padY + fontSize}];
    __mcp_applyTextStyle(tLyr.textItem, {
      fontSize: ${fontSize},
      ${fontName ? `fontName: ${jsStringLiteral(fontName)},` : ''}
      red: ${txtRgb.r}, green: ${txtRgb.g}, blue: ${txtRgb.b},
      fauxBold: true
    });
    var tb = __mcp_layerBoundsPx(tLyr);
    var pillW = Math.max(40, Math.round(tb.width + ${padX * 2}));
    var pillH = Math.max(24, Math.round(tb.height + ${padY * 2}));

    var pill = __mcp_createShapeLayer({
      shape: 'rectangle',
      x: ${x},
      y: ${y},
      width: pillW,
      height: pillH,
      cornerRadius: ${radius},
      fillColor: { r: ${bgRgb.r}, g: ${bgRgb.g}, b: ${bgRgb.b} },
      name: 'Badge Background'
    });
    __mcp_applyCompositeLayerStyles({
      dropShadow: { r: 0, g: 0, b: 0, opacity: 35, size: 16, distance: 6, angle: 120 }
    });

    tLyr.move(grp, ElementPlacement.INSIDE);
    pill.move(tLyr, ElementPlacement.PLACEAFTER);
    var pb = __mcp_layerBoundsPx(pill);
    var tb2 = __mcp_layerBoundsPx(tLyr);
    tLyr.translate((pb.left + pb.width / 2) - (tb2.left + tb2.width / 2), (pb.top + pb.height / 2) - (tb2.top + tb2.height / 2));

    return {
      ok: true,
      summary: 'Created text badge "' + ${jsStringLiteral(text)} + '"',
      undo_history_states_consumed: 1,
      details: { group: String(grp.name), bounds: pb }
    };
  `;

  return executeRecipe(connection, 'Create Text Badge', body);
}
