/**
 * Saved recipes and folders: shared types and search helpers (Library + folder screens).
 */
import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';

export type SavedFolder = {
  id: number;
  name: string;
  color: string;
  icon: string;
  display_order: number | null;
  recipe_count: number;
};

/** GET /api/saved/folders/:id */
export type SavedFolderDetail = {
  id: number;
  name: string;
  color: string | null;
  icon: string | null;
  display_order: number | null;
  is_system: boolean | null;
};

export type SavedRecipe = {
  id: string;
  base_recipe_id: number;
  title_override: string | null;
  applied_changes: any | null;
  processed_recipes_cache: {
    id: number;
    recipe_data: ParsedRecipe;
    source_type: string | null;
    parent_recipe_id: number | null;
  } | null;
  display_order: number | null;
  created_at?: string;
};

export function normalizeForSearch(text: string): string {
  return text
    ? text
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
    : '';
}

function buildSearchBlob(item: SavedRecipe): string {
  const data = item.processed_recipes_cache?.recipe_data;
  if (!data) return '';
  const title = item.title_override || data.title || '';
  const ingredientNames = (data.ingredientGroups || []).flatMap((group) =>
    (group.ingredients || []).map((ing) => [ing.name, ing.preparation].filter(Boolean).join(' ')),
  );
  return normalizeForSearch([title, ...ingredientNames].join(' '));
}

/** Recipes whose title or ingredients contain every word of the query. Empty query = all. */
export function filterSavedRecipes(recipes: SavedRecipe[], query: string): SavedRecipe[] {
  const q = normalizeForSearch(query);
  if (!q) return recipes;
  const tokens = q.split(' ').filter(Boolean);
  return recipes.filter((r) => {
    const blob = buildSearchBlob(r);
    return tokens.every((t) => blob.includes(t));
  });
}
