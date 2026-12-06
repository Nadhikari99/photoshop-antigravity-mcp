import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ES_CORE_HELPERS, ES_TEXT_HELPERS } from '../../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../../core/tool-registry.js';
import type { PhotoshopConnection } from '../../platform/connection.js';
import { BATCH_SCRIPT_TIMEOUT_MS } from '../../platform/script-timeout.js';
import { resolveExportPath } from '../../utils/export-paths.js';
import { jsStringLiteral } from '../../utils/js-string.js';
import { clampInt, executeRecipe, parseRgb, parseSnippetResult, runSnippet, toolFailure } from '../tool-shared.js';

const SOCIAL_SPECS: Record<string, { width: number; height: number }> = {
  instagram_post: { width: 1080, height: 1080 },
  instagram_portrait: { width: 1080, height: 1350 },
  instagram_story: { width: 1080, height: 1920 },
  youtube_thumbnail: { width: 1280, height: 720 },
  x_post: { width: 1600, height: 900 },
  linkedin_post: { width: 1200, height: 627 },
  facebook_post: { width: 1200, height: 630 },
  pinterest_pin: { width: 1000, height: 1500 },
};

export function createBatchExportRecipeTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_recipe_prepare_for_web',
        description: 'Convert duplicate to sRGB, optionally downscale long edge, apply light web sharpen, and export optimized JPEG/PNG without altering the source document.',
        inputSchema: {
          type: 'object',
          properties: {
            output_path: { type: 'string' },
            format: { type: 'string', enum: ['JPEG', 'PNG'], default: 'JPEG' },
            max_edge_px: { type: 'number', minimum: 100, maximum: 8000, default: 2048 },
            quality: { type: 'number', minimum: 1, maximum: 12, default: 9 },
          },
        },
      },
      handler: async (args) => {
        const format = args.format === 'PNG' ? 'PNG' : 'JPEG';
        const outPath = resolveExportPath(typeof args.output_path === 'string' ? args.output_path : undefined, format === 'PNG' ? 'png' : 'jpg');
        const maxEdge = clampInt(args.max_edge_px, 100, 8000, 2048);
        const quality = clampInt(args.quality, 1, 12, 9);
        return executeRecipe(connection, 'Prepare for Web', `
          var src = app.activeDocument;
          var dup = src.duplicate('__mcp_web__', true);
          try { dup.convertProfile('sRGB IEC61966-2.1', Intent.RELATIVECOLORIMETRIC, true, true); } catch (eP) {}
          var w = dup.width.as('px'), h = dup.height.as('px');
          if (w > ${maxEdge} || h > ${maxEdge}) {
            var s = ${maxEdge} / Math.max(w, h);
            dup.resizeImage(UnitValue(Math.round(w * s), 'px'), UnitValue(Math.round(h * s), 'px'), 72, ResampleMethod.BICUBICSHARPER);
          }
          var outFile = new File(${jsStringLiteral(outPath)});
          if ('${format}' === 'PNG') {
            var p = new PNGSaveOptions(); p.compression = 9; dup.saveAs(outFile, p, true);
          } else {
            var j = new JPEGSaveOptions(); j.quality = ${quality}; j.embedColorProfile = true; dup.saveAs(outFile, j, true);
          }
          dup.close(SaveOptions.DONOTSAVECHANGES);
          return { ok: true, summary: 'Exported web-ready ' + '${format}', undo_history_states_consumed: 0, output_paths: [outFile.fsName] };
        `, BATCH_SCRIPT_TIMEOUT_MS);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_export_social_variants',
        description: 'Center-crop and export the active design for multiple social platforms in one go (instagram_post, instagram_story, youtube_thumbnail, x_post, etc.).',
        inputSchema: {
          type: 'object',
          properties: {
            platforms: {
              type: 'array',
              items: { type: 'string', enum: Object.keys(SOCIAL_SPECS) },
              default: ['instagram_post', 'instagram_story', 'x_post'],
            },
            quality: { type: 'number', minimum: 1, maximum: 12, default: 9 },
          },
        },
      },
      handler: async (args) => {
        const list = Array.isArray(args.platforms)
          ? args.platforms.filter((p): p is string => typeof p === 'string' && p in SOCIAL_SPECS)
          : ['instagram_post', 'instagram_story', 'x_post'];
        const targets = (list.length > 0 ? list : ['instagram_post']).map((slug) => ({
          slug,
          ...SOCIAL_SPECS[slug],
          path: resolveExportPath(`social-${slug}-${Date.now()}.jpg`, 'jpg'),
        }));
        const q = clampInt(args.quality, 1, 12, 9);
        return executeRecipe(connection, 'Export Social Variants', `
          var src = app.activeDocument;
          var specs = ${JSON.stringify(targets)};
          var outputs = [];
          for (var i = 0; i < specs.length; i++) {
            var sp = specs[i];
            var dup = src.duplicate('__soc_' + sp.slug, true);
            try {
              var sw = dup.width.as('px'), sh = dup.height.as('px');
              var scale = Math.max(sp.width / sw, sp.height / sh);
              dup.resizeImage(UnitValue(Math.round(sw * scale), 'px'), UnitValue(Math.round(sh * scale), 'px'), 72, ResampleMethod.BICUBIC);
              var nw = dup.width.as('px'), nh = dup.height.as('px');
              var l = Math.max(0, Math.round((nw - sp.width) / 2));
              var t = Math.max(0, Math.round((nh - sp.height) / 2));
              dup.crop([UnitValue(l, 'px'), UnitValue(t, 'px'), UnitValue(l + sp.width, 'px'), UnitValue(t + sp.height, 'px')]);
              var j = new JPEGSaveOptions(); j.quality = ${q}; j.embedColorProfile = true;
              var outF = new File(sp.path);
              dup.saveAs(outF, j, true);
              outputs.push(outF.fsName);
            } finally {
              try { dup.close(SaveOptions.DONOTSAVECHANGES); } catch (eC) {}
            }
          }
          return { ok: true, summary: 'Exported ' + outputs.length + ' social variant(s)', undo_history_states_consumed: 0, output_paths: outputs };
        `, BATCH_SCRIPT_TIMEOUT_MS);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_split_carousel',
        description: 'Split a wide panoramic document into N seamless vertical carousel slides (JPEG/PNG).',
        inputSchema: {
          type: 'object',
          properties: {
            slides: { type: 'number', minimum: 2, maximum: 10, default: 5 },
            output_dir: { type: 'string' },
            format: { type: 'string', enum: ['JPEG', 'PNG'], default: 'JPEG' },
          },
        },
      },
      handler: async (args) => {
        const slides = clampInt(args.slides, 2, 10, 5);
        const format = args.format === 'PNG' ? 'PNG' : 'JPEG';
        const outDir = typeof args.output_dir === 'string' && args.output_dir.trim()
          ? args.output_dir.trim()
          : join(resolveExportPath('carousel', 'tmp'), '..');
        mkdirSync(outDir, { recursive: true });
        return executeRecipe(connection, 'Split Carousel', `
          var src = app.activeDocument;
          var w = src.width.as('px'), h = src.height.as('px');
          var slideW = Math.floor(w / ${slides});
          var outputs = [];
          for (var i = 0; i < ${slides}; i++) {
            var dup = src.duplicate('__slide_' + (i + 1), true);
            var l = i * slideW;
            dup.crop([UnitValue(l, 'px'), UnitValue(0, 'px'), UnitValue(l + slideW, 'px'), UnitValue(h, 'px')]);
            var ext = '${format}' === 'PNG' ? '.png' : '.jpg';
            var outF = new File(${jsStringLiteral(outDir)} + '/slide-' + (i + 1) + ext);
            if ('${format}' === 'PNG') {
              var p = new PNGSaveOptions(); p.compression = 9; dup.saveAs(outF, p, true);
            } else {
              var j = new JPEGSaveOptions(); j.quality = 10; j.embedColorProfile = true; dup.saveAs(outF, j, true);
            }
            dup.close(SaveOptions.DONOTSAVECHANGES);
            outputs.push(outF.fsName);
          }
          return { ok: true, summary: 'Split into ' + outputs.length + ' carousel slides', undo_history_states_consumed: 0, output_paths: outputs };
        `, BATCH_SCRIPT_TIMEOUT_MS);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_batch_watermark',
        description: 'Watermark all images in input_dir with text or a logo image and save copies to output_dir without altering originals.',
        inputSchema: {
          type: 'object',
          properties: {
            input_dir: { type: 'string' },
            output_dir: { type: 'string' },
            watermark_text: { type: 'string' },
            logo_path: { type: 'string' },
            opacity: { type: 'number', minimum: 5, maximum: 100, default: 45 },
            position: { type: 'string', enum: ['bottom_right', 'bottom_left', 'center'], default: 'bottom_right' },
          },
          required: ['input_dir', 'output_dir'],
        },
      },
      handler: async (args) => {
        const inDir = String(args.input_dir ?? '').trim();
        const outDir = String(args.output_dir ?? '').trim();
        const wmText = typeof args.watermark_text === 'string' && args.watermark_text.trim() ? args.watermark_text.trim() : 'WATERMARK';
        const logoPath = typeof args.logo_path === 'string' ? args.logo_path.trim() : '';
        const opacity = clampInt(args.opacity, 5, 100, 45);
        const pos = String(args.position ?? 'bottom_right');

        const script = `
          ${ES_CORE_HELPERS}
          ${ES_TEXT_HELPERS}
          var inF = new Folder(${jsStringLiteral(inDir)});
          if (!inF.exists) throw new Error('Input directory not found: ' + ${jsStringLiteral(inDir)});
          var outF = new Folder(${jsStringLiteral(outDir)});
          if (!outF.exists) outF.create();
          var files = inF.getFiles(/\\.(jpe?g|png|webp|tiff?|psd)$/i);
          var outputs = [];
          for (var i = 0; i < files.length; i++) {
            var doc = app.open(files[i]);
            try {
              var w = doc.width.as('px'), h = doc.height.as('px');
              var wmLayer = null;
              ${logoPath ? `
              var lf = new File(${jsStringLiteral(logoPath)});
              if (!lf.exists) throw new Error('Logo not found');
              var pd = new ActionDescriptor(); pd.putPath(cTID('null'), lf);
              executeAction(cTID('Plc '), pd, DialogModes.NO);
              wmLayer = doc.activeLayer;
              var b0 = __mcp_layerBoundsPx(wmLayer);
              var targetW = w * 0.18;
              var sc = (targetW / Math.max(1, b0.width)) * 100;
              wmLayer.resize(sc, sc, AnchorPosition.MIDDLECENTER);
              ` : `
              wmLayer = doc.artLayers.add();
              wmLayer.kind = LayerKind.TEXT;
              wmLayer.textItem.contents = ${jsStringLiteral(wmText)};
              __mcp_applyTextStyle(wmLayer.textItem, { fontSize: Math.max(18, Math.round(w * 0.032)), red: 255, green: 255, blue: 255, fauxBold: true });
              `}
              wmLayer.opacity = ${opacity};
              var b = __mcp_layerBoundsPx(wmLayer);
              var pad = Math.round(w * 0.03);
              var tx = '${pos}' === 'bottom_left' ? pad : ('${pos}' === 'center' ? (w - b.width) / 2 : (w - b.width - pad));
              var ty = '${pos}' === 'center' ? (h - b.height) / 2 : (h - b.height - pad);
              wmLayer.translate(tx - b.left, ty - b.top);
              var j = new JPEGSaveOptions(); j.quality = 10; j.embedColorProfile = true;
              var dest = new File(outF.fsName + '/' + files[i].name.replace(/\\.[^.]+$/, '') + '.jpg');
              doc.flatten();
              doc.saveAs(dest, j, true);
              outputs.push(dest.fsName);
            } finally {
              doc.close(SaveOptions.DONOTSAVECHANGES);
            }
          }
          return { processed: outputs.length, output_paths: outputs };
        `;
        try {
          const parsed = parseSnippetResult(await runSnippet(connection, script, BATCH_SCRIPT_TIMEOUT_MS));
          return { content: [{ type: 'text', text: JSON.stringify({ ok: true, summary: `Watermarked ${parsed?.processed ?? 0} file(s)`, details: parsed }, null, 2) }] };
        } catch (err) {
          return toolFailure(err);
        }
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_batch_mockup_replace',
        description: 'Replace a Smart Object layer with every image in design_paths[] and export one rendered mockup per design.',
        inputSchema: {
          type: 'object',
          properties: {
            smart_object_layer: { type: 'string' },
            design_paths: { type: 'array', items: { type: 'string' }, minItems: 1 },
            output_dir: { type: 'string' },
          },
          required: ['smart_object_layer', 'design_paths', 'output_dir'],
        },
      },
      handler: async (args) => {
        const layerName = String(args.smart_object_layer ?? '');
        const designs = Array.isArray(args.design_paths) ? args.design_paths.filter((x): x is string => typeof x === 'string') : [];
        const outDir = String(args.output_dir ?? '');
        return executeRecipe(connection, 'Batch Mockup Replace', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)});
          if (!sel.ok) throw new Error(sel.message);
          var outF = new Folder(${jsStringLiteral(outDir)});
          if (!outF.exists) outF.create();
          var paths = ${JSON.stringify(designs)};
          var outputs = [];
          for (var i = 0; i < paths.length; i++) {
            var f = new File(paths[i]);
            if (!f.exists) continue;
            var rep = new ActionDescriptor();
            rep.putPath(cTID('null'), f);
            rep.putInteger(cTID('PgNm'), 1);
            executeAction(sTID('placedLayerReplaceContents'), rep, DialogModes.NO);
            var j = new JPEGSaveOptions(); j.quality = 10; j.embedColorProfile = true;
            var base = f.name.replace(/\\.[^.]+$/, '');
            var dest = new File(outF.fsName + '/' + base + '-mockup.jpg');
            doc.saveAs(dest, j, true);
            outputs.push(dest.fsName);
          }
          return { ok: true, summary: 'Rendered ' + outputs.length + ' mockup(s)', undo_history_states_consumed: 1, output_paths: outputs };
        `, BATCH_SCRIPT_TIMEOUT_MS);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_passport_photo',
        description: 'Format the active portrait into a standard passport/ID photo canvas (us_2x2, eu_35x45, india_35x35) with clean solid background.',
        inputSchema: {
          type: 'object',
          properties: {
            standard: { type: 'string', enum: ['us_2x2', 'eu_35x45', 'india_35x35'], default: 'us_2x2' },
            bg_rgb: { type: 'object', properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } } },
          },
        },
      },
      handler: async (args) => {
        const std = String(args.standard ?? 'us_2x2');
        const dims = std === 'eu_35x45' ? { w: 413, h: 531 } : std === 'india_35x35' ? { w: 413, h: 413 } : { w: 600, h: 600 };
        const bg = parseRgb(args.bg_rgb, { r: 255, g: 255, b: 255 });
        return executeRecipe(connection, 'Passport Photo', `
          ${ES_CORE_HELPERS}
          var doc = app.activeDocument;
          var sw = doc.width.as('px'), sh = doc.height.as('px');
          var scale = Math.max(${dims.w} / sw, ${dims.h} / sh);
          doc.resizeImage(UnitValue(Math.round(sw * scale), 'px'), UnitValue(Math.round(sh * scale), 'px'), 300, ResampleMethod.BICUBIC);
          var nw = doc.width.as('px'), nh = doc.height.as('px');
          var l = Math.max(0, Math.round((nw - ${dims.w}) / 2));
          var t = Math.max(0, Math.round((nh - ${dims.h}) / 2));
          doc.crop([UnitValue(l, 'px'), UnitValue(t, 'px'), UnitValue(l + ${dims.w}, 'px'), UnitValue(t + ${dims.h}, 'px')]);
          var bgL = doc.artLayers.add();
          bgL.name = 'ID Background';
          bgL.move(doc.layers[doc.layers.length - 1], ElementPlacement.PLACEAFTER);
          doc.activeLayer = bgL;
          doc.selection.selectAll();
          doc.selection.fill(__mcp_solidColorObj(${bg.r}, ${bg.g}, ${bg.b}));
          doc.selection.deselect();
          return { ok: true, summary: 'Formatted passport photo (${std} ${dims.w}x${dims.h}px)', undo_history_states_consumed: 1, next_suggested_tool: 'photoshop_get_preview' };
        `);
      },
    },
    {
      tool: {
        name: 'photoshop_recipe_csv_to_cards',
        description: 'Batch-generate personalized graphics/badges/certificates by importing CSV rows into Photoshop Data Sets and exporting one image per row.',
        inputSchema: {
          type: 'object',
          properties: {
            csv_path: { type: 'string' },
            output_dir: { type: 'string' },
            format: { type: 'string', enum: ['JPEG', 'PNG'], default: 'JPEG' },
          },
          required: ['csv_path', 'output_dir'],
        },
      },
      handler: async (args) => runCsvToCards(connection, args),
    },
  ];
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

async function runCsvToCards(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const csvPath = String(args.csv_path ?? '').trim();
  const outDir = String(args.output_dir ?? '').trim();
  const format = args.format === 'PNG' ? 'PNG' : 'JPEG';

  let rows: string[][];
  try {
    rows = parseCsv(readFileSync(csvPath, 'utf8'));
  } catch (err) {
    return toolFailure(err);
  }
  if (rows.length < 2) return toolFailure(new Error('CSV must include header row and at least 1 data row'));

  const cols = rows[0].map((c) => c.trim());
  const dataRows = rows.slice(1);
  const xmlLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE variables PUBLIC "-//Adobe//DTD Variables 1.0//EN" "variables.dtd">',
    '<variables xmlns:v="http://ns.adobe.com/Variables/1.0/">',
    ...cols.map((c) => `  <variable var="${xmlEscape(c)}" kind="text" visibility="visible" trait="textcontent" category=""></variable>`),
    '  <dataSetSet>',
    ...dataRows.flatMap((cells, idx) => [
      `    <dataSet v:name="row_${idx + 1}">`,
      ...cols.map((c, ci) => `      <v:sampleDataSet var="${xmlEscape(c)}"><p>${xmlEscape(cells[ci] ?? '')}</p></v:sampleDataSet>`),
      '    </dataSet>',
    ]),
    '  </dataSetSet>',
    '</variables>',
  ];
  const xmlPath = join(tmpdir(), `psmcp-vars-${Date.now()}.xml`);
  writeFileSync(xmlPath, xmlLines.join('\n'), 'utf8');

  const script = `
    if (app.documents.length === 0) throw new Error('No active document');
    var doc = app.activeDocument;
    var outF = new Folder(${jsStringLiteral(outDir)});
    if (!outF.exists) outF.create();
    doc.importVariables(new File(${jsStringLiteral(xmlPath)}));
    var outputs = [];
    for (var i = 0; i < doc.dataSets.length; i++) {
      var ds = doc.dataSets[i];
      doc.activeDataSet = ds;
      var ext = '${format}' === 'PNG' ? '.png' : '.jpg';
      var outFile = new File(outF.fsName + '/' + ds.name + ext);
      if ('${format}' === 'PNG') {
        var p = new PNGSaveOptions(); p.compression = 9; doc.saveAs(outFile, p, true);
      } else {
        var j = new JPEGSaveOptions(); j.quality = 10; j.embedColorProfile = true; doc.saveAs(outFile, j, true);
      }
      outputs.push(outFile.fsName);
    }
    return { ok: true, exported: outputs.length, output_paths: outputs };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script, BATCH_SCRIPT_TIMEOUT_MS));
    return { content: [{ type: 'text', text: JSON.stringify({ ok: true, summary: `Exported ${parsed?.exported ?? 0} data-driven card(s)`, details: parsed }, null, 2) }] };
  } catch (err) {
    return toolFailure(err);
  }
}
