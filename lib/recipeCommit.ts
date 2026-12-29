/**
 * Save a recipe edit: the one client entry point for POST /api/recipe-edits/commit.
 * The server decides whether to update the user's own copy or make a new one, and
 * updates the folder entry and Prep entry in the same transaction.
 *
 *   const r = await commitRecipeEdit({ source: { kind: 'mise', id: miseId }, recipeData });
 *   if (r.needsFolder) { ...ask for a folder, then call again with folderId... }
 *
 * Afterwards Library, folders and Prep are refreshed.
 */
import { api, isApiError } from '@/lib/api';
import { invalidateMise, invalidateSaved } from '@/hooks/useSaved';
import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';

export type CommitSource = { kind: 'recipe'; id: number | string } | { kind: 'mise'; id: number | string };

export type CommitInput = {
  source: CommitSource;
  /** Full recipe as it should be saved. Omit to keep the current content (rename / save as-is). */
  recipeData?: Partial<ParsedRecipe> | Record<string, any> | null;
  title?: string | null;
  folderId?: number | null;
  appliedChanges?: unknown;
};

export type CommittedRecipe = {
  needsFolder: false;
  /** The recipe that now holds the user's version (their copy). */
  recipeId: number;
  savedId: string | null;
  miseId: number | null;
  forked: boolean;
  /** recipe_data with id and fork metadata, ready for screen state. */
  recipe: ParsedRecipe & { id: number; is_user_modified?: boolean | null; parent_recipe_id?: number | null; source_type?: string };
};

export type CommitResult = CommittedRecipe | { needsFolder: true };

type ServerResponse = {
  recipeId: number;
  savedId: string | null;
  miseId: number | null;
  forked: boolean;
  recipe: { id: number; is_user_modified: boolean | null; parent_recipe_id: number | null; recipe_data: ParsedRecipe };
};

export async function commitRecipeEdit(input: CommitInput, userId?: string | null): Promise<CommitResult> {
  try {
    const res = await api<ServerResponse>('/api/recipe-edits/commit', {
      method: 'POST',
      body: {
        source: { kind: input.source.kind, id: Number(input.source.id) },
        recipeData: input.recipeData ?? undefined,
        title: input.title ?? undefined,
        folderId: input.folderId ?? undefined,
        appliedChanges: input.appliedChanges,
      },
      timeoutMs: 30_000,
    });
    invalidateSaved(userId);
    if (input.source.kind === 'mise' || res.miseId) invalidateMise(userId);
    const row = res.recipe;
    return {
      needsFolder: false,
      recipeId: res.recipeId,
      savedId: res.savedId,
      miseId: res.miseId,
      forked: res.forked,
      recipe: {
        ...(row.recipe_data as ParsedRecipe),
        id: row.id,
        is_user_modified: row.is_user_modified,
        parent_recipe_id: row.parent_recipe_id,
        ...(row.is_user_modified ? { source_type: 'user_modified' } : {}),
      } as CommittedRecipe['recipe'],
    };
  } catch (err) {
    if (isApiError(err) && err.status === 409 && (err.code === 'FOLDER_REQUIRED' || (err.body as any)?.code === 'FOLDER_REQUIRED')) {
      return { needsFolder: true };
    }
    throw err;
  }
}
