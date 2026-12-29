/**
 * Recipe rows by id (originals and user copies), cached so a recipe the app has already
 * seen opens instantly. Screens that already hold the row (a folder list, a fresh parse)
 * seed the cache before navigating; the summary screen then reads it by id.
 *
 *   seedRecipe(userId, { id, recipe_data });   router.push({ pathname: '/recipe/summary', params: { recipeId } });
 *   const row = await getRecipe(userId, id);    // cache, else GET /api/recipes/:id
 *
 * Key: ['recipe', userId, id]. Saving a recipe invalidates it (see invalidateSaved).
 */
import { api } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import type { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';

export type RecipeRow = {
  id: number;
  recipe_data: ParsedRecipe;
  is_user_modified?: boolean | null;
  parent_recipe_id?: number | null;
  source_type?: string | null;
};

export const recipeKey = (userId: string | null, id: number) => ['recipe', userId, id] as const;

const FRESH_MS = 5 * 60_000;

/** The recipe row for this id: from the cache when fresh, otherwise from the server. */
export function getRecipe(userId: string | null, id: number): Promise<RecipeRow> {
  return queryClient.fetchQuery({
    queryKey: recipeKey(userId, id),
    queryFn: ({ signal }) => api<RecipeRow>(`/api/recipes/${id}`, { signal }),
    staleTime: FRESH_MS,
  });
}

/** Put a row the screen already has into the cache, so opening it needs no request. */
export function seedRecipe(userId: string | null, row: Partial<RecipeRow> | null | undefined): void {
  const id = Number(row?.id);
  if (!Number.isInteger(id) || id <= 0 || !row?.recipe_data) return;
  queryClient.setQueryData(recipeKey(userId, id), { ...row, id } as RecipeRow);
}

/**
 * Route params for opening a recipe the screen already holds (e.g. a fresh parse): by id,
 * with the cache seeded, when it has one; otherwise the recipe itself as JSON.
 */
export function recipeRouteParams(
  userId: string | null,
  recipe: (Partial<ParsedRecipe> & { id?: number | string | null }) | null | undefined,
): { recipeId: string } | { recipeData: string } {
  const id = Number(recipe?.id);
  if (recipe && Number.isInteger(id) && id > 0) {
    seedRecipe(userId, { id, recipe_data: recipe as ParsedRecipe });
    return { recipeId: String(id) };
  }
  return { recipeData: JSON.stringify(recipe) };
}
