/**
 * Prep ("mise") list: shared type and the check for whether a saved cook session
 * still matches the Prep list.
 */
import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';

/** A row from GET /api/mise/recipes. */
export type MiseRecipe = {
  id: string;
  title_override: string | null;
  planned_date: string | null;
  prepared_recipe_data: ParsedRecipe;
  original_recipe_data: ParsedRecipe | null;
  final_yield: number;
  applied_changes: any | null;
  is_completed: boolean;
  created_at: string;
  updated_at: string;
  original_recipe_id?: number;
};

type ActiveCookRecipe = { recipeId: string; recipe?: Partial<ParsedRecipe> | null };

function flatIngredients(groups: any[] | undefined) {
  return (groups || []).flatMap((g) =>
    (g?.ingredients || []).map((ing: any) => ({
      name: ing?.name?.toLowerCase().trim(),
      amount: ing?.amount,
      unit: ing?.unit?.toLowerCase().trim(),
      preparation: ing?.preparation?.toLowerCase().trim(),
    })),
  );
}

/**
 * True when the cook session no longer matches the Prep list: recipes were added,
 * removed or reordered, or a recipe's title, yield, ingredients or step count changed.
 */
export function cookSessionOutOfDate(active: ActiveCookRecipe[], fresh: MiseRecipe[]): boolean {
  if (active.length === 0) return false;
  const currentIds = active.map((r) => r.recipeId).sort();
  const freshIds = fresh.map((r) => String(r.id)).sort();
  if (currentIds.length !== freshIds.length || currentIds.some((id, i) => id !== freshIds[i])) return true;

  for (const row of fresh) {
    const current = active.find((r) => r.recipeId === String(row.id))?.recipe;
    if (!current) continue;
    const data: any = row.prepared_recipe_data || row.original_recipe_data;
    if ((row.title_override || data?.title) !== current.title) return true;
    if (data?.recipeYield !== current.recipeYield) return true;
    if ((data?.instructions?.length || 0) !== (current.instructions?.length || 0)) return true;
    const a = flatIngredients(data?.ingredientGroups);
    const b = flatIngredients(current.ingredientGroups as any[]);
    if (a.length !== b.length) return true;
    for (let i = 0; i < a.length; i++) {
      if (a[i].name !== b[i].name || a[i].amount !== b[i].amount || a[i].unit !== b[i].unit || a[i].preparation !== b[i].preparation) {
        return true;
      }
    }
  }
  return false;
}
