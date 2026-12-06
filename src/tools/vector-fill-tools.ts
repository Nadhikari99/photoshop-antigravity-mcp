import {
  ES_CORE_HELPERS,
  ES_GRADIENT_HELPERS,
  ES_SHAPE_HELPERS,
} from '../api/extendscript-helpers.js';
import type { ToolDefinition, ToolResult } from '../core/tool-registry.js';
import type { PhotoshopConnection } from '../platform/connection.js';
import { jsStringLiteral } from '../utils/js-string.js';
import { clampInt, clampNum, parseRgb, parseSnippetResult, runSnippet, toolFailure, toolSuccess } from './tool-shared.js';

export function createVectorFillTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    {
      tool: {
        name: 'photoshop_create_shape_layer',
        description:
          'Create a crisp vector shape layer (rectangle, rounded_rectangle, ellipse, polygon/star, or line) with fill, stroke, corner radius, and opacity. Essential for cards, pills, badges, dividers, and poster/thumbnail graphics.',
        inputSchema: {
          type: 'object',
          properties: {
            shape: {
              type: 'string',
              enum: ['rectangle', 'rounded_rectangle', 'ellipse', 'polygon', 'line'],
              default: 'rectangle',
            },
            x: { type: 'number', description: 'Left coordinate in pixels' },
            y: { type: 'number', description: 'Top coordinate in pixels' },
            width: { type: 'number', minimum: 1, description: 'Width in pixels' },
            height: { type: 'number', minimum: 1, description: 'Height in pixels (line thickness if shape=line)' },
            corner_radius: { type: 'number', minimum: 0, default: 0, description: 'Corner radius in px (rounded_rectangle)' },
            sides: { type: 'number', minimum: 3, maximum: 50, default: 6, description: 'Number of sides (polygon)' },
            star_indent_percent: { type: 'number', minimum: 0, maximum: 95, default: 0, description: 'If > 0, makes polygon a star' },
            fill_rgb: {
              type: 'object',
              description: 'Fill RGB { r, g, b }. Omit or set fill_enabled=false for outline-only shape.',
              properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } },
            },
            fill_enabled: { type: 'boolean', default: true },
            stroke_rgb: {
              type: 'object',
              description: 'Optional stroke RGB { r, g, b }',
              properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' } },
            },
            stroke_width: { type: 'number', minimum: 0, maximum: 250, default: 0 },
            stroke_position: { type: 'string', enum: ['outside', 'center', 'inside'], default: 'inside' },
            opacity: { type: 'number', minimum: 0, maximum: 100, default: 100 },
            name: { type: 'string', description: 'Layer name' },
          },
          required: ['x', 'y', 'width', 'height'],
        },
      },
      handler: async (args) => createShapeLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_create_solid_color_layer',
        description: 'Create a non-destructive Solid Color Fill adjustment layer.',
        inputSchema: {
          type: 'object',
          properties: {
            r: { type: 'number', minimum: 0, maximum: 255 },
            g: { type: 'number', minimum: 0, maximum: 255 },
            b: { type: 'number', minimum: 0, maximum: 255 },
            opacity: { type: 'number', minimum: 0, maximum: 100, default: 100 },
            name: { type: 'string' },
          },
          required: ['r', 'g', 'b'],
        },
      },
      handler: async (args) => createSolidColorLayer(connection, args),
    },
    {
      tool: {
        name: 'photoshop_create_gradient_fill_layer',
        description:
          'Create a non-destructive Gradient Fill layer with 2+ RGB color stops, opacity stops, angle, and style (linear, radial, angle, reflected, diamond). Ideal for poster/thumbnail backdrops and dark readability scrims.',
        inputSchema: {
          type: 'object',
          properties: {
            stops: {
              type: 'array',
              minItems: 2,
              description: 'Color stops from start (0.0) to end (1.0)',
              items: {
                type: 'object',
                properties: {
                  r: { type: 'number', minimum: 0, maximum: 255 },
                  g: { type: 'number', minimum: 0, maximum: 255 },
                  b: { type: 'number', minimum: 0, maximum: 255 },
                  position: { type: 'number', minimum: 0, maximum: 1 },
                  opacity: { type: 'number', minimum: 0, maximum: 100, default: 100 },
                },
                required: ['r', 'g', 'b'],
              },
            },
            gradient_type: { type: 'string', enum: ['linear', 'radial', 'angle', 'reflected', 'diamond'], default: 'linear' },
            angle: { type: 'number', minimum: -180, maximum: 180, default: 90 },
            scale: { type: 'number', minimum: 10, maximum: 150, default: 100 },
            reverse: { type: 'boolean', default: false },
            opacity: { type: 'number', minimum: 0, maximum: 100, default: 100 },
            name: { type: 'string' },
          },
          required: ['stops'],
        },
      },
      handler: async (args) => createGradientFillLayer(connection, args),
    },
  ];
}

async function createShapeLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const shapeRaw = String(args.shape ?? 'rectangle');
  const shape = shapeRaw === 'rounded_rectangle' || shapeRaw === 'line' ? 'rectangle' : shapeRaw;
  const x = Number(args.x);
  const y = Number(args.y);
  const width = Math.max(1, Number(args.width));
  const height = Math.max(1, Number(args.height));
  const cornerRadius = shapeRaw === 'rounded_rectangle' ? Math.max(0, Number(args.corner_radius ?? 16)) : 0;
  const sides = clampInt(args.sides, 3, 50, 6);
  const starIndent = clampNum(args.star_indent_percent, 0, 95, 0);
  const fillEnabled = args.fill_enabled !== false;
  const fillColor = args.fill_rgb ? parseRgb(args.fill_rgb, { r: 255, g: 255, b: 255 }) : { r: 255, g: 255, b: 255 };
  const strokeWidth = clampNum(args.stroke_width, 0, 250, 0);
  const strokeColor = args.stroke_rgb ? parseRgb(args.stroke_rgb, { r: 0, g: 0, b: 0 }) : null;
  const strokePos = String(args.stroke_position ?? 'inside');
  const opacity = clampInt(args.opacity, 0, 100, 100);
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Shape (${shapeRaw})`;

  const optsJson = JSON.stringify({
    shape,
    x,
    y,
    width,
    height,
    cornerRadius,
    sides,
    starIndent,
    fillEnabled,
    fillColor,
    strokeColor,
    strokeWidth,
    strokePosition: strokePos,
    opacity,
    name,
  });

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_SHAPE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var lyr = __mcp_createShapeLayer(${optsJson});
    return { id: lyr.id, name: String(lyr.name), shape: ${jsStringLiteral(shapeRaw)}, bounds: __mcp_layerBoundsPx(lyr) };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created ${shapeRaw} layer "${name}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function createSolidColorLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const r = clampInt(args.r, 0, 255, 0);
  const g = clampInt(args.g, 0, 255, 0);
  const b = clampInt(args.b, 0, 255, 0);
  const opacity = clampInt(args.opacity, 0, 100, 100);
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Color (${r},${g},${b})`;

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_SHAPE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var lyr = __mcp_createSolidColorFillLayer(${r}, ${g}, ${b}, ${jsStringLiteral(name)});
    lyr.opacity = ${opacity};
    return { id: lyr.id, name: String(lyr.name), rgb: { r: ${r}, g: ${g}, b: ${b} } };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created solid color layer "${name}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}

async function createGradientFillLayer(connection: PhotoshopConnection, args: Record<string, unknown>): Promise<ToolResult> {
  const rawStops = Array.isArray(args.stops) ? args.stops : [];
  if (rawStops.length < 2) return toolFailure(new Error('At least 2 color stops are required'));
  const stops = rawStops.map((st, idx) => {
    const rgb = parseRgb(st);
    const obj = (st && typeof st === 'object' ? st : {}) as Record<string, unknown>;
    return {
      r: rgb.r,
      g: rgb.g,
      b: rgb.b,
      position: clampNum(obj.position, 0, 1, idx / (rawStops.length - 1)),
      opacity: clampNum(obj.opacity, 0, 100, 100),
    };
  });

  const gradientType = String(args.gradient_type ?? 'linear');
  const angle = clampNum(args.angle, -180, 180, 90);
  const scale = clampNum(args.scale, 10, 150, 100);
  const reverse = args.reverse === true;
  const opacity = clampInt(args.opacity, 0, 100, 100);
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Gradient Fill';

  const script = `
    ${ES_CORE_HELPERS}
    ${ES_GRADIENT_HELPERS}
    ${ES_SHAPE_HELPERS}
    if (app.documents.length === 0) throw new Error('No active document');
    var lyr = __mcp_createGradientFillLayer(${JSON.stringify({ stops, gradientType, angle, scale, reverse, name })});
    lyr.opacity = ${opacity};
    return { id: lyr.id, name: String(lyr.name), gradientType: ${jsStringLiteral(gradientType)}, angle: ${angle} };
  `;
  try {
    const parsed = parseSnippetResult(await runSnippet(connection, script));
    return toolSuccess(`Created gradient fill layer "${name}"`, parsed);
  } catch (err) {
    return toolFailure(err);
  }
}
