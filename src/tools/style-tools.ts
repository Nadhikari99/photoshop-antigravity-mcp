import {
  ES_CORE_HELPERS,
  ES_GRADIENT_HELPERS,
  ES_STYLE_HELPERS,
} from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, clampNum, parseRgb, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

const STYLE_PRESETS: Record<string, Record<string, unknown>> = {
  youtube_title: {
    stroke: { r: 0, g: 0, b: 0, size: 10, opacity: 100, position: 'outside' },
    drop_shadow: { r: 0, g: 0, b: 0, opacity: 85, size: 18, distance: 10, angle: 120, spread: 12 },
  },
  sticker_white: {
    stroke: { r: 255, g: 255, b: 255, size: 14, opacity: 100, position: 'outside' },
    drop_shadow: { r: 0, g: 0, b: 0, opacity: 45, size: 16, distance: 8, angle: 120 },
  },
  neon_glow: {
    outer_glow: { r: 0, g: 235, b: 255, opacity: 85, size: 28, spread: 10 },
    stroke: { r: 220, g: 255, b: 255, size: 3, opacity: 100, position: 'outside' },
  },
  card_elevation: {
    drop_shadow: { r: 0, g: 0, b: 0, opacity: 35, size: 32, distance: 14, angle: 90, spread: 0 },
  },
};

export function createStyleTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_set_layer_styles',
        description:
          'Apply one or MANY layer effects simultaneously (drop_shadow, inner_shadow, outer_glow, stroke, color_overlay, gradient_overlay, bevel_emboss) — or pick a preset (youtube_title, sticker_white, neon_glow, card_elevation) — without overwriting other effects.',
        inputSchema: {
          type: 'object',
          properties: {
            layer_name: { type: 'string', description: 'Optional layer name (defaults to active layer)' },
            preset: { type: 'string', enum: Object.keys(STYLE_PRESETS) },
            drop_shadow: {
              type: 'object',
              properties: {
                r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' },
                opacity: { type: 'number' }, size: { type: 'number' }, distance: { type: 'number' },
                angle: { type: 'number' }, spread: { type: 'number' },
              },
            },
            inner_shadow: {
              type: 'object',
              properties: {
                r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' },
                opacity: { type: 'number' }, size: { type: 'number' }, distance: { type: 'number' },
                angle: { type: 'number' }, choke: { type: 'number' },
              },
            },
            outer_glow: {
              type: 'object',
              properties: {
                r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' },
                opacity: { type: 'number' }, size: { type: 'number' }, spread: { type: 'number' },
              },
            },
            stroke: {
              type: 'object',
              properties: {
                r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' },
                size: { type: 'number' }, opacity: { type: 'number' },
                position: { type: 'string', enum: ['outside', 'inside', 'center'] },
              },
            },
            color_overlay: {
              type: 'object',
              properties: {
                r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' },
                opacity: { type: 'number' },
              },
            },
            gradient_overlay: {
              type: 'object',
              properties: {
                opacity: { type: 'number' },
                angle: { type: 'number' },
                gradient_type: { type: 'string', enum: ['linear', 'radial', 'angle', 'reflected', 'diamond'] },
                stops: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' }, position: { type: 'number' } },
                  },
                },
              },
            },
            bevel_emboss: {
              type: 'object',
              properties: {
                depth: { type: 'number' }, size: { type: 'number' }, angle: { type: 'number' },
                highlight_opacity: { type: 'number' }, shadow_opacity: { type: 'number' },
              },
            },
          },
        },
      },
      handler: async (args) => setLayerStyles(connection, args),
    },
  ];
}

async function setLayerStyles(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const presetKey = typeof args.preset === 'string' ? args.preset : undefined;
  const base = presetKey && STYLE_PRESETS[presetKey] ? STYLE_PRESETS[presetKey] : {};
  const merged = { ...base, ...args };
  const layerName = typeof args.layer_name === 'string' && args.layer_name.trim() ? args.layer_name.trim() : null;

  const opts: Record<string, unknown> = {};
  if (merged.drop_shadow && typeof merged.drop_shadow === 'object') {
    const d = merged.drop_shadow as Record<string, unknown>;
    const rgb = parseRgb(d, { r: 0, g: 0, b: 0 });
    opts.dropShadow = {
      ...rgb,
      opacity: clampInt(d.opacity, 0, 100, 70),
      size: clampInt(d.size, 0, 250, 16),
      distance: clampInt(d.distance, 0, 250, 8),
      angle: clampInt(d.angle, -360, 360, 120),
      spread: clampInt(d.spread, 0, 100, 0),
    };
  }
  if (merged.inner_shadow && typeof merged.inner_shadow === 'object') {
    const d = merged.inner_shadow as Record<string, unknown>;
    const rgb = parseRgb(d, { r: 0, g: 0, b: 0 });
    opts.innerShadow = {
      ...rgb,
      opacity: clampInt(d.opacity, 0, 100, 50),
      size: clampInt(d.size, 0, 250, 10),
      distance: clampInt(d.distance, 0, 250, 5),
      angle: clampInt(d.angle, -360, 360, 120),
      choke: clampInt(d.choke, 0, 100, 0),
    };
  }
  if (merged.outer_glow && typeof merged.outer_glow === 'object') {
    const d = merged.outer_glow as Record<string, unknown>;
    const rgb = parseRgb(d, { r: 255, g: 230, b: 100 });
    opts.outerGlow = {
      ...rgb,
      opacity: clampInt(d.opacity, 0, 100, 75),
      size: clampInt(d.size, 0, 250, 24),
      spread: clampInt(d.spread, 0, 100, 0),
    };
  }
  if (merged.stroke && typeof merged.stroke === 'object') {
    const d = merged.stroke as Record<string, unknown>;
    const rgb = parseRgb(d, { r: 0, g: 0, b: 0 });
    opts.stroke = {
      ...rgb,
      opacity: clampInt(d.opacity, 0, 100, 100),
      size: clampInt(d.size, 1, 250, 6),
      position: String(d.position ?? 'outside'),
    };
  }
  if (merged.color_overlay && typeof merged.color_overlay === 'object') {
    const d = merged.color_overlay as Record<string, unknown>;
    const rgb = parseRgb(d, { r: 255, g: 255, b: 255 });
    opts.colorOverlay = { ...rgb, opacity: clampInt(d.opacity, 0, 100, 100) };
  }
  if (merged.gradient_overlay && typeof merged.gradient_overlay === 'object') {
    const d = merged.gradient_overlay as Record<string, unknown>;
    const rawStops = Array.isArray(d.stops) && d.stops.length >= 2
      ? d.stops
      : [{ r: 255, g: 220, b: 50, position: 0 }, { r: 255, g: 120, b: 0, position: 1 }];
    opts.gradientOverlay = {
      opacity: clampInt(d.opacity, 0, 100, 100),
      angle: clampNum(d.angle, -180, 180, 90),
      gradientType: String(d.gradient_type ?? 'linear'),
      stops: rawStops.map((s, i) => {
        const rgb = parseRgb(s);
        const so = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
        return { ...rgb, position: clampNum(so.position, 0, 1, i / (rawStops.length - 1)) };
      }),
    };
  }
  if (merged.bevel_emboss && typeof merged.bevel_emboss === 'object') {
    const d = merged.bevel_emboss as Record<string, unknown>;
    opts.bevelEmboss = {
      depth: clampInt(d.depth, 1, 1000, 100),
      size: clampInt(d.size, 0, 250, 6),
      angle: clampInt(d.angle, -360, 360, 120),
      highlightOpacity: clampInt(d.highlight_opacity, 0, 100, 75),
      shadowOpacity: clampInt(d.shadow_opacity, 0, 100, 65),
    };
  }

  if (Object.keys(opts).length === 0) {
    return toolFailure(new Error('Specify at least one effect or preset'));
  }

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_GRADIENT_HELPERS}
    ${ES_STYLE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    ${layerName ? `var sel = __mcp_activateLayerByName(${jsStringLiteral(layerName)}); if (!sel.ok) throw new Error(sel.message);` : ''}
    __mcp_applyCompositeLayerStyles(${JSON.stringify(opts)});
    return { applied: true, layerName: String(app.activeDocument.activeLayer.name), effects: ${JSON.stringify(Object.keys(opts))} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Applied layer styles (${Object.keys(opts).join(', ')})`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
