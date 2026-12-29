/**
 * What the recipe summary screen needs about the entry the user opened — a Prep entry or a
 * folder entry — looked up by id instead of being passed through navigation.
 *
 * Navigation passes only ids ({ entryPoint, recipeId, miseRecipeId? , folderId? }). The
 * summary screen calls loadMiseEntry / loadSavedEntry (cache first, then the server) and
 * turns the row into the same fields it used to read from route params, so the load
 * logic in domain/recipe/summaryLoad.ts is unchanged.
 */
import { queryClient } from '@/lib/queryClient';
import type { MiseRecipe } from '@/lib/mise';
import type { SavedRecipe } from '@/lib/saved';
import { fetchFolderRecipesFresh, fetchMiseRecipesFresh, folderRecipesKey, miseKey } from '@/hooks/useSaved';

/** The fields the summary screen used to receive as route params (JSON strings). */
export type SummaryEntryFields = {
  recipeData?: string;
  appliedChanges?: string;
  titleOverride?: string;
};

export function miseEntryFields(row: MiseRecipe): SummaryEntryFields {
  return {
    recipeData: row.prepared_recipe_data ? JSON.stringify(row.prepared_recipe_data) : undefined,
    appliedChanges: row.applied_changes ? JSON.stringify(row.applied_changes) : undefined,
    titleOverride: row.title_override || undefined,
  };
}

/** Matches what the folder screen used to pass: changes only for the user's own copies. */
export function savedEntryFields(row: SavedRecipe): SummaryEntryFields {
  const isModified = row.processed_recipes_cache?.source_type === 'user_modified';
  return {
    titleOverride: row.title_override || undefined,
    appliedChanges: isModified && row.applied_changes ? JSON.stringify(row.applied_changes) : undefined,
  };
}

/** Cached rows, unless a save marked them out of date. */
function cachedRows<T>(key: readonly unknown[]): T[] | undefined {
  if (queryClient.getQueryState(key)?.isInvalidated) return undefined;
  return queryClient.getQueryData<T[]>(key);
}

export function findMiseRow(rows: MiseRecipe[] | undefined, miseId: string | number): MiseRecipe | null {
  return rows?.find((r) => String(r.id) === String(miseId)) ?? null;
}

export function findSavedRow(rows: SavedRecipe[] | undefined, recipeId: string | number): SavedRecipe | null {
  return rows?.find((r) => String(r.base_recipe_id) === String(recipeId)) ?? null;
}

/** The Prep entry: from the Prep cache, else the latest list from the server. */
export async function loadMiseEntry(userId: string, miseId: string | number): Promise<MiseRecipe | null> {
  const cached = findMiseRow(cachedRows<MiseRecipe>(miseKey(userId)), miseId);
  if (cached) return cached;
  return findMiseRow(await fetchMiseRecipesFresh(userId), miseId);
}

/** The folder entry for this recipe: from the folder cache, else the latest from the server. */
export async function loadSavedEntry(
  userId: string,
  folderId: string | number,
  recipeId: string | number,
): Promise<SavedRecipe | null> {
  const fid = Number(folderId);
  if (!Number.isInteger(fid)) return null;
  const cached = findSavedRow(cachedRows<SavedRecipe>(folderRecipesKey(userId, fid)), recipeId);
  if (cached) return cached;
  return findSavedRow(await fetchFolderRecipesFresh(userId, fid), recipeId);
}
