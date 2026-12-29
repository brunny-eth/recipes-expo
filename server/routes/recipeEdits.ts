/**
 * POST /api/recipe-edits/commit — the one way to save a recipe edit.
 *
 * Body: { source: {kind:'recipe'|'mise', id}, recipeData?, title?, folderId?, appliedChanges? }
 * Auth: Bearer token (the user is taken from it, not from the body).
 * 200 → { recipeId, savedId, miseId, forked, recipe }
 * 409 { code:'FOLDER_REQUIRED' } → ask the user for a folder and retry with folderId.
 *
 * Decision logic: server/recipes/commitPlan.ts. Writes: commit_recipe_edit() (one transaction).
 */
import { Router, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../lib/supabaseAdmin';
import { userIdFromToken } from '../lib/auth';
import logger from '../lib/logger';
import { BaseRecipeRow, CommitRequest, MiseRow, SavedRow, planCommit } from '../recipes/commitPlan';

const router = Router();
const db = supabaseAdmin as unknown as SupabaseClient;

function parseRequest(body: any): CommitRequest | string {
  const kind = body?.source?.kind;
  const id = Number(body?.source?.id);
  if ((kind !== 'recipe' && kind !== 'mise') || !Number.isInteger(id) || id <= 0) return 'Invalid source';
  if (body.recipeData != null && (typeof body.recipeData !== 'object' || Array.isArray(body.recipeData))) {
    return 'Invalid recipeData';
  }
  if (body.recipeData) {
    const r = body.recipeData;
    if (!r.title || !Array.isArray(r.instructions) || r.instructions.length === 0 || !Array.isArray(r.ingredientGroups) || r.ingredientGroups.length === 0) {
      return 'Incomplete recipe data';
    }
  }
  if (body.title != null && (typeof body.title !== 'string' || !body.title.trim() || body.title.length > 200)) {
    return 'Invalid title';
  }
  const folderId = body.folderId == null ? null : Number(body.folderId);
  if (folderId != null && (!Number.isInteger(folderId) || folderId <= 0)) return 'Invalid folderId';
  return {
    source: { kind, id },
    recipeData: body.recipeData ?? null,
    title: body.title ?? null,
    folderId,
    appliedChanges: body.appliedChanges,
  };
}

router.post('/commit', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = await userIdFromToken(req);
  if (!userId) return res.status(401).json({ error: 'Please sign in again.' });

  const parsed = parseRequest(req.body);
  if (typeof parsed === 'string') return res.status(400).json({ error: parsed });

  try {
    // Current state
    let mise: MiseRow | null = null;
    let baseId = parsed.source.id;
    if (parsed.source.kind === 'mise') {
      const { data, error } = await db
        .from('user_mise_recipes')
        .select('id, original_recipe_id, prepared_recipe_data, applied_changes, title_override, final_yield')
        .eq('id', parsed.source.id)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'This recipe is no longer in Prep.' });
      mise = data as MiseRow;
      baseId = mise.original_recipe_id;
    }

    const { data: base, error: baseErr } = await db
      .from('processed_recipes_cache')
      .select('id, is_user_modified, owner_user_id, recipe_data')
      .eq('id', baseId)
      .maybeSingle();
    if (baseErr) throw baseErr;
    if (!base) return res.status(404).json({ error: 'Recipe not found.' });

    const { data: savedRows, error: savedErr } = await db
      .from('user_saved_recipes')
      .select('id, folder_id, created_at')
      .eq('user_id', userId)
      .eq('base_recipe_id', baseId);
    if (savedErr) throw savedErr;

    const { data: otherMiseRows, error: otherMiseErr } = await db
      .from('user_mise_recipes')
      .select('id, original_recipe_id, prepared_recipe_data, applied_changes, title_override, final_yield')
      .eq('user_id', userId)
      .eq('original_recipe_id', baseId)
      .eq('is_completed', false);
    if (otherMiseErr) throw otherMiseErr;

    const result = planCommit(parsed, {
      userId,
      base: base as BaseRecipeRow,
      mise,
      savedRows: (savedRows ?? []) as SavedRow[],
      otherMiseRows: (otherMiseRows ?? []) as MiseRow[],
    });
    if (!result.ok) {
      if (result.error === 'folder_required') {
        return res.status(409).json({ code: 'FOLDER_REQUIRED', error: 'Choose a folder to save this recipe.' });
      }
      return res.status(400).json({ error: 'Recipe data is missing.' });
    }

    const { syncMise, ...plan } = result.plan;
    const { data: out, error: rpcErr } = await db.rpc('commit_recipe_edit', { p_user_id: userId, p_plan: plan });
    if (rpcErr) {
      logger.error({ requestId, err: rpcErr, plan: { recipe: result.plan.recipe.type, saved: result.plan.saved.type } }, 'commit_recipe_edit failed');
      if (rpcErr.code === 'P0002') return res.status(404).json({ error: 'That recipe or folder no longer exists.' });
      return res.status(500).json({ error: "Couldn't save your changes. Please try again." });
    }

    const recipeId = Number((out as any).recipeId);

    // Other Prep entries for this recipe follow the saved version (grocery list, cook mode).
    // Best effort: the save itself already succeeded.
    for (const m of syncMise) {
      const { error } = await db
        .from('user_mise_recipes')
        .update({
          original_recipe_id: recipeId,
          prepared_recipe_data: { ...m.data, id: recipeId },
          applied_changes: {},
          ...(m.finalYield ? { final_yield: m.finalYield } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', m.miseId)
        .eq('user_id', userId);
      if (error) logger.error({ requestId, err: error, miseId: m.miseId }, 'Prep sync after commit failed');
    }
    const { data: row, error: rowErr } = await db
      .from('processed_recipes_cache')
      .select('id, is_user_modified, parent_recipe_id, recipe_data')
      .eq('id', recipeId)
      .single();
    if (rowErr) throw rowErr;

    logger.info(
      { requestId, userId, source: parsed.source, recipe: result.plan.recipe.type, saved: result.plan.saved.type, mise: !!result.plan.mise, synced: syncMise.length, recipeId },
      'Recipe edit committed',
    );
    res.json({
      recipeId,
      savedId: (out as any).savedId ?? null,
      miseId: (out as any).miseId ?? null,
      forked: !!(out as any).forked,
      recipe: row,
    });
  } catch (err) {
    logger.error({ requestId, err }, 'Error in /recipe-edits/commit');
    res.status(500).json({ error: "Couldn't save your changes. Please try again." });
  }
});

export default router;
