/**
 * Decides what (if anything) to send to the LLM step-rewrite endpoint
 * (/api/recipes/modify-instructions) when the user saves, cooks or updates a modified recipe.
 *
 * Rule: steps are always rewritten FROM A SOURCE THAT MATCHES THE CHANGES BEING SENT — never
 * from a version that already has some of those changes baked in.
 *
 * - Mise: the screen holds the *prepared* recipe (steps already rewritten, amounts already
 *   scaled), with the canonical recipe as `originalRecipe` and the stored changes as
 *   `persistedChanges`. Rebuild from the canonical steps with ALL changes and the absolute
 *   scale. (Rewriting the prepared steps with the absolute scale is what doubled amounts.)
 *   If the canonical recipe couldn't be loaded, `originalRecipe` is the prepared recipe,
 *   `persistedChanges` is empty and the scale is relative to it — the same rule still holds.
 * - Everything else (new / explore / saved): `recipe` is the 1× baseline the scale factor is
 *   relative to, and only the unsaved changes are new to it.
 *
 * Only ingredient swaps/removals need the LLM. Scale-only returns null: ingredients and yield
 * are scaled locally and the steps are kept as they are.
 *
 * React-free; see __tests__/domain/stepRewrite.test.ts.
 */
import type { IngredientGroup, StructuredIngredient } from '../../common/types';
import type { AppliedChange } from './applyChanges';
import { flattenIngredientGroups } from './applyChanges';

type RecipeLike = {
  instructions?: unknown[] | null;
  ingredientGroups?: IngredientGroup[] | null;
};

export type StepRewriteRequest = {
  originalInstructions: unknown[];
  substitutions: { from: string; to: string | null }[];
  originalIngredients: StructuredIngredient[];
  scaledIngredients: StructuredIngredient[];
  scalingFactor: number;
  skipTitleUpdate: boolean;
};

export function buildStepRewriteRequest(input: {
  entryPoint: string;
  recipe: RecipeLike;
  originalRecipe: RecipeLike | null;
  persistedChanges: AppliedChange[];
  currentUnsavedChanges: AppliedChange[];
  selectedScaleFactor: number;
  scaledIngredients: StructuredIngredient[];
  skipTitleUpdate: boolean;
}): StepRewriteRequest | null {
  const { entryPoint, recipe, originalRecipe, persistedChanges, currentUnsavedChanges } = input;
  if (currentUnsavedChanges.length === 0) return null;

  const rebuildFromOriginal = entryPoint === 'mise' && !!originalRecipe;
  const base = rebuildFromOriginal ? originalRecipe! : recipe;
  const changes = rebuildFromOriginal
    ? [...persistedChanges, ...currentUnsavedChanges]
    : currentUnsavedChanges;

  return {
    originalInstructions: base.instructions || [],
    substitutions: changes.map((c) => ({ from: c.from, to: c.to ? c.to.name : null })),
    originalIngredients: flattenIngredientGroups(base.ingredientGroups || []),
    scaledIngredients: input.scaledIngredients,
    scalingFactor: input.selectedScaleFactor,
    skipTitleUpdate: input.skipTitleUpdate,
  };
}

/** The `appliedChanges` payload every save endpoint stores alongside the prepared recipe. */
export function toAppliedChangesPayload(changes: AppliedChange[], scalingFactor: number) {
  return {
    ingredientChanges: changes.map((c) => ({
      from: c.from,
      to: c.to
        ? {
            name: c.to.name,
            amount: c.to.amount,
            unit: c.to.unit,
            preparation: c.to.preparation,
          }
        : null,
    })),
    scalingFactor,
  };
}
