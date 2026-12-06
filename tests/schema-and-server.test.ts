import { describe, expect, it } from 'vitest';
import { PhotoshopMCPServer } from '../src/core/server.js';
import { TOOL_ANNOTATIONS } from '../src/core/tool-annotations.js';

function findSchemaIssues(node: unknown, path: string, out: string[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item, i) => findSchemaIssues(item, `${path}[${i}]`, out));
    return;
  }
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.type)) {
    out.push(`${path}.type is an array (${JSON.stringify(obj.type)}) — avoid union type arrays for Gemini/Antigravity compatibility`);
  }
  for (const [k, v] of Object.entries(obj)) {
    findSchemaIssues(v, `${path}.${k}`, out);
  }
}

describe('PhotoshopMCPServer tool registry & Antigravity schema compliance', () => {
  it('registers all tools with valid annotations and Antigravity-safe JSON schemas', () => {
    const server = new PhotoshopMCPServer('1.0.0');
    const tools = server.getRegistry().list();

    expect(tools.length).toBeGreaterThanOrEqual(70);
    expect(tools.length).toBe(Object.keys(TOOL_ANNOTATIONS).length);

    const issues: string[] = [];
    for (const tool of tools) {
      expect(tool.annotations).toBeDefined();
      if (tool.annotations?.readOnlyHint && tool.annotations?.destructiveHint) {
        issues.push(`${tool.name}: readOnlyHint contradicts destructiveHint`);
      }

      const schema = tool.inputSchema as {
        type?: unknown;
        required?: string[];
        properties?: Record<string, unknown>;
      };
      expect(schema.type).toBe('object');
      if (Array.isArray(schema.required) && schema.required.includes('document_id')) {
        issues.push(`${tool.name}: document_id must remain optional, not in required[]`);
      }
      findSchemaIssues(schema, tool.name, issues);
    }

    expect(issues).toEqual([]);
  });

  it('includes flagship poster, YouTube thumbnail, vector shape, and composite style tools', () => {
    const server = new PhotoshopMCPServer('1.0.0');
    const names = new Set(server.getRegistry().list().map((t) => t.name));

    for (const expected of [
      'photoshop_create_shape_layer',
      'photoshop_create_solid_color_layer',
      'photoshop_create_gradient_fill_layer',
      'photoshop_set_layer_styles',
      'photoshop_align_layers',
      'photoshop_distribute_layers',
      'photoshop_add_guides',
      'photoshop_set_text_warp',
      'photoshop_recipe_create_poster',
      'photoshop_recipe_youtube_thumbnail',
      'photoshop_recipe_text_badge',
      'photoshop_recipe_remove_background',
      'photoshop_recipe_batch_watermark',
      'photoshop_recipe_export_social_variants',
    ]) {
      expect(names.has(expected)).toBe(true);
    }
  });
});
