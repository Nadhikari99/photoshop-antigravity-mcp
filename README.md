# Photoshop Antigravity MCP

An **Antigravity-native** Adobe Photoshop MCP server (`stdio`) engineered for Windows & macOS — covering photo retouching, Firefly AI, vector shapes, composite layer styles, layout/alignment, typography, posters, YouTube thumbnails, and batch exports.

> **Disclaimer:** This is an unofficial, community-maintained project and is not affiliated with, endorsed by, or sponsored by Adobe Inc. "Adobe" and "Photoshop" are trademarks of Adobe Inc.

## What's Inside

- **Clean `stdio` MCP Core**: Zero telemetry, zero feedback nudges, zero web-UI/native-SQLite bloat, and strict Gemini/Antigravity-compatible JSON Schemas (`document_id` optional `number`, no union `['number', 'null']` arrays).
- **Latest Photoshop Support (2012–2027+)**: Numeric Windows Registry detection (handles `210.0` / Adobe Photoshop 2027+), dynamic `Program Files` scanning, UTF-16 LE VBScript COM bridge, and UAC elevation mismatch diagnostics.
- **Graphic Design & Composition Tools**:
  - **Vector Shapes & Fill Layers**: `photoshop_create_shape_layer` (`rectangle`, `rounded_rectangle`, `ellipse`, `polygon`/star, `line`), `photoshop_create_solid_color_layer`, `photoshop_create_gradient_fill_layer`
  - **Composite Layer Styles**: `photoshop_set_layer_styles` (simultaneous drop shadow, inner shadow, outer glow, stroke, color overlay, gradient overlay, bevel/emboss + presets `youtube_title`, `sticker_white`, `neon_glow`, `card_elevation`)
  - **Layout & Alignment**: `photoshop_align_layers`, `photoshop_distribute_layers`, `photoshop_add_guides` (`margins`, `grid`, `rule_of_thirds`, `youtube_safe_zone`)
  - **Creative Typography**: `photoshop_create_text_layer`, `photoshop_set_text_style`, `photoshop_set_text_ranges`, `photoshop_set_text_warp`, `photoshop_list_fonts`, `photoshop_install_font`
- **Single-Undo Creative & Batch Recipes**:
  - `photoshop_recipe_create_poster` (A4, A3, 18×24, IG Portrait, Square, Custom)
  - `photoshop_recipe_youtube_thumbnail` (1280×720, subject cutout + rim glow, safe-zone guides, stroked headline)
  - `photoshop_recipe_text_badge`, `photoshop_recipe_remove_background`, `photoshop_recipe_sticker_outline`, `photoshop_recipe_enhance_portrait`, `photoshop_recipe_frequency_separation`, `photoshop_recipe_dodge_burn`, `photoshop_recipe_apply_color_grade`, `photoshop_recipe_gradient_fade`, `photoshop_recipe_sky_blend`, `photoshop_recipe_remove_distraction`, `photoshop_recipe_organize_layers`, `photoshop_recipe_prepare_for_web`, `photoshop_recipe_export_social_variants`, `photoshop_recipe_split_carousel`, `photoshop_recipe_batch_watermark`, `photoshop_recipe_batch_mockup_replace`, `photoshop_recipe_passport_photo`, `photoshop_recipe_csv_to_cards`

## Setup & Antigravity Configuration

```bash
npm install
npm run build
npm test
```

Add the entry from `antigravity/mcp_config.json` into your Antigravity MCP configuration (replacing `/path/to/photoshop-antigravity-mcp` with your local clone path):

```json
{
  "mcpServers": {
    "photoshop": {
      "command": "node",
      "args": ["/path/to/photoshop-antigravity-mcp/dist/index.js"],
      "env": {
        "LOG_LEVEL": "1"
      }
    }
  }
}
```

### Optional: Neural Filters (`uxp-plugin/`)
For `photoshop_neural_filter`, load `uxp-plugin/manifest.json` via **Adobe UXP Developer Tools** and open the **Antigravity MCP Bridge** panel in Photoshop.

## License & Attribution

Released under the [MIT License](LICENSE).

- Portions of the ExtendScript/Windows-COM/UXP-bridge architecture, OpenType font-table reader, and ExtendScript literal parser are derived from [@alisaitteke/photoshop-mcp](https://github.com/alisaitteke/photoshop-mcp) (MIT License, Copyright (c) 2026 Ali Sait Teke).
