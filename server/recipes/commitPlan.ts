/**
 * Decides what saving a recipe edit does. Pure: takes the current rows, returns a plan
 * that the database function commit_recipe_edit() performs in one transaction.
 *
 * Rules (one user copy per recipe, never edit someone else's):
 *  - Recipe: if the base is the user's own fork, update it in place; otherwise create a
 *    fork owned by the user. A Prep "save to folder" with no changes saves the base as-is.
 *  - Folder entry: the user's existing entry for the base recipe is repointed to the
 *    result (moved if a different folder was chosen); otherwise a new entry is created
 *    in the chosen folder. Creating a new copy that nothing points to is refused
 *    (folder_required) so the client can ask where to save it.
 *  - Prep entry (when saving from Prep/cook): repointed to the result, with the saved
 *    data as its prepared copy and no extra changes on top.
 *  - The user's other Prep entries for the same recipe (e.g. added from the folder, then
 *    the recipe was edited) follow the saved version, so cook mode and the grocery list
 *    match it. Entries with their own scaling or swaps keep their version.
 */

export type CommitSource = { kind: 'recipe'; id: number } | { kind: 'mise'; id: number };

export type CommitRequest = {
  source: CommitSource;
  /** Full recipe as it should be saved. Omit to keep the current content (rename, save as-is). */
  recipeData?: Record<string, any> | null;
  /** New title. Applied on top of recipeData / current content. */
  title?: string | null;
  folderId?: number | null;
  appliedChanges?: unknown;
};

export type BaseRecipeRow = {
  id: number;
  is_user_modified: boolean | null;
  owner_user_id: string | null;
  recipe_data: Record<string, any> | null;
};

export type MiseRow = {
  id: number;
  original_recipe_id: number;
  prepared_recipe_data: Record<string, any> | null;
  applied_changes: unknown;
  title_override: string | null;
  final_yield: string | null;
};

export type SavedRow = { id: string; folder_id: number | null; created_at?: string | null };

export type CommitState = {
  userId: string;
  base: BaseRecipeRow;
  mise: MiseRow | null;
  /** The user's folder entries whose base is this recipe (any order). */
  savedRows: SavedRow[];
  /** The user's active Prep entries whose base is this recipe (may include `mise`). */
  otherMiseRows?: MiseRow[];
};

export type CommitPlan = {
  recipe:
    | { type: 'patch'; id: number; data: Record<string, any> }
    | { type: 'fork'; parentId: number; data: Record<string, any> }
    | { type: 'none'; id: number };
  saved:
    | { type: 'retarget'; savedId: string; folderId: number | null; title: string | null; appliedChanges?: unknown }
    | { type: 'insert'; folderId: number; title: string | null; appliedChanges?: unknown }
    | { type: 'none' };
  mise: { miseId: number; data: Record<string, any>; title: string | null; finalYield: string | null } | null;
  /** Other Prep entries to point at the saved version (applied after the transaction). */
  syncMise: { miseId: number; data: Record<string, any>; finalYield: string | null }[];
};

export type PlanResult = { ok: true; plan: CommitPlan } | { ok: false; error: 'folder_required' | 'no_recipe_data' };

/** Prep entry has nothing on top of its base recipe (no swaps, no scaling, no rename). */
export function miseHasNoChanges(mise: MiseRow): boolean {
  if (mise.title_override && mise.title_override !== mise.prepared_recipe_data?.title) return false;
  return miseHasNoIngredientChanges(mise);
}

/** Prep entry has no swaps or scaling of its own (a title override doesn't matter here). */
export function miseHasNoIngredientChanges(mise: MiseRow): boolean {
  const c: any = mise.applied_changes;
  if (c == null) return true;
  if (Array.isArray(c)) return c.length === 0;
  if (typeof c !== 'object') return true;
  const changes = c.ingredientChanges ?? c.ingredient_changes ?? [];
  const scale = Number(c.scalingFactor ?? c.scaling_factor ?? 1);
  return (!Array.isArray(changes) || changes.length === 0) && (!Number.isFinite(scale) || scale === 1);
}

function stripId(data: Record<string, any>): Record<string, any> {
  const { id: _id, ...rest } = data;
  return rest;
}

function pickSavedRow(rows: SavedRow[], folderId: number | null | undefined): SavedRow | null {
  if (rows.length === 0) return null;
  const inFolder = folderId != null ? rows.find((r) => r.folder_id === folderId) : undefined;
  if (inFolder) return inFolder;
  return [...rows].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0];
}

export function planCommit(req: CommitRequest, state: CommitState): PlanResult {
  const { base, mise, userId } = state;
  const title = req.title?.trim() || null;
  const folderId = req.folderId ?? null;

  const current = mise ? mise.prepared_recipe_data : base.recipe_data;
  const source = req.recipeData ?? current;
  if (!source || typeof source !== 'object') return { ok: false, error: 'no_recipe_data' };
  const data = stripId({ ...source, ...(title ? { title } : {}) });
  const finalTitle: string | null = title ?? (typeof data.title === 'string' ? data.title : null);

  // Nothing to change about the recipe itself: Prep "save to folder" of an unmodified entry,
  // or saving a recipe as-is. Point at the base instead of copying it.
  const unchanged = !req.recipeData && !title && (!mise || miseHasNoChanges(mise));
  const ownsBase = base.is_user_modified === true && base.owner_user_id === userId;

  const recipe: CommitPlan['recipe'] = unchanged
    ? { type: 'none', id: base.id }
    : ownsBase
      ? { type: 'patch', id: base.id, data }
      : { type: 'fork', parentId: base.id, data };

  const existing = pickSavedRow(state.savedRows, folderId);
  let saved: CommitPlan['saved'];
  if (existing) {
    saved = {
      type: 'retarget',
      savedId: existing.id,
      folderId: folderId != null && folderId !== existing.folder_id ? folderId : null,
      title: finalTitle,
      appliedChanges: req.appliedChanges,
    };
  } else if (folderId != null) {
    saved = { type: 'insert', folderId, title: finalTitle, appliedChanges: req.appliedChanges };
  } else if (recipe.type === 'patch') {
    // Own fork used only by Prep: updating it in place leaves nothing orphaned.
    saved = { type: 'none' };
  } else {
    return { ok: false, error: 'folder_required' };
  }

  const miseWrite: CommitPlan['mise'] =
    mise && recipe.type !== 'none'
      ? {
          miseId: mise.id,
          data,
          title: finalTitle,
          finalYield: typeof data.recipeYield === 'string' ? data.recipeYield : null,
        }
      : null;

  const finalYield = typeof data.recipeYield === 'string' ? data.recipeYield : null;
  const syncMise: CommitPlan['syncMise'] =
    recipe.type === 'none'
      ? []
      : (state.otherMiseRows ?? [])
          .filter((m) => m.id !== mise?.id && miseHasNoIngredientChanges(m))
          .map((m) => ({ miseId: m.id, data, finalYield }));

  return { ok: true, plan: { recipe, saved, mise: miseWrite, syncMise } };
}
