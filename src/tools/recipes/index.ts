import type { ToolDefinition } from '../../core/tool-registry.js';
import type { PhotoshopConnection } from '../../platform/connection.js';
import { createBatchExportRecipeTools } from './batch-export-recipes.js';
import { createDesignRecipeTools } from './design-recipes.js';
import { createPhotoRecipeTools } from './photo-recipes.js';

export function createRecipeTools(connection: PhotoshopConnection): ToolDefinition[] {
  return [
    ...createDesignRecipeTools(connection),
    ...createPhotoRecipeTools(connection),
    ...createBatchExportRecipeTools(connection),
  ];
}
