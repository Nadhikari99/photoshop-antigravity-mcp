/**
 * Antigravity-native instructions advertised on MCP initialize.
 */
export function buildPhotoshopInstructions(): string {
  return `
Photoshop Antigravity MCP Server
================================

Core workflow
- At session start (or after a timeout), call \`photoshop_ping\` once to verify Photoshop is connected.
- Before inspecting or editing an existing file, call \`photoshop_get_state\` to confirm dimensions, open documents, active layer, and selection bounds.
- Capture \`document.id\` from \`photoshop_get_state\` / \`photoshop_list_documents\` and pass optional \`document_id\` when multiple tabs are open.
- Call \`photoshop_get_preview\` after major visual changes to inspect the live canvas (JPEG snapshot) and critique layout, contrast, alignment, and legibility before concluding.

Creative design & layout (Posters, YouTube Thumbnails, Graphics)
- Prefer high-level single-undo recipes when applicable:
  - Posters: \`photoshop_recipe_create_poster\`
  - YouTube Thumbnails (1280x720 + safe zone): \`photoshop_recipe_youtube_thumbnail\`
  - Pill badges / CTA buttons / tags: \`photoshop_recipe_text_badge\`
  - Background cutout: \`photoshop_recipe_remove_background\` (do not manually rasterize/duplicate/select_subject first)
  - Sticker / cutout border: \`photoshop_recipe_sticker_outline\`
  - Color grading / LUTs: \`photoshop_recipe_apply_color_grade\`
  - Web / Social / Carousel / Watermark / CSV cards: \`photoshop_recipe_prepare_for_web\`, \`photoshop_recipe_export_social_variants\`, \`photoshop_recipe_split_carousel\`, \`photoshop_recipe_batch_watermark\`, \`photoshop_recipe_csv_to_cards\`
- For custom compositions, combine:
  - \`photoshop_create_shape_layer\` (rectangles, rounded cards/pills, circles, polygons/stars, lines)
  - \`photoshop_create_gradient_fill_layer\` / \`photoshop_create_solid_color_layer\`
  - \`photoshop_create_text_layer\` + \`photoshop_set_text_warp\` + \`photoshop_set_text_ranges\`
  - \`photoshop_set_layer_styles\` (applies drop shadow, stroke, outer glow, gradient/color overlay, bevel together in one non-destructive call)
  - \`photoshop_align_layers\`, \`photoshop_distribute_layers\`, \`photoshop_add_guides\`
- For multi-step atomic edits that must execute fast in a single undo step, use \`photoshop_execute_script\` (always \`return\` a value from the IIFE).

Units & defaults
- All coordinates, widths, heights, and bounds are pixels. Font sizes are points. Colors are 0-255 RGB.
- Default exports save to \`~/.photoshop-antigravity-mcp/exports/\` unless an explicit absolute path is provided.

Error recovery
- Errors return JSON \`{ ok: false, code, message, suggested_next_tool?, suggested_args? }\` with \`isError: true\`. Follow \`suggested_next_tool\` to self-correct.
`.trim();
}
