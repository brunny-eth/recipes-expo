import { describe, it, expect } from 'vitest';
import { buildStepRewriteRequest, toAppliedChangesPayload } from '@/domain/recipe/stepRewrite';
import type { AppliedChange } from '@/domain/recipe/applyChanges';

const ing = (name: string, amount: string | null, unit: string | null = null): any => ({
  name, amount, unit, preparation: null, suggested_substitutions: null,
});

// Canonical 1x recipe.
const canonical: any = {
  title: 'Honey Roasted Carrots',
  instructions: ['Toss 1 lb carrots with 2 tbsp honey.', 'Roast 25 minutes.'],
  ingredientGroups: [{ name: null, ingredients: [ing('carrots', '1', 'lb'), ing('honey', '2', 'tbsp')] }],
};

// What a mise item stores after "carrots -> parsnips at 2x": steps already rewritten and doubled.
const prepared: any = {
  title: 'Honey Roasted Parsnips',
  instructions: ['Toss 2 lb parsnips with 4 tbsp honey.', 'Roast 25 minutes.'],
  ingredientGroups: [{ name: null, ingredients: [ing('parsnips', '2', 'lb'), ing('honey', '4', 'tbsp')] }],
};

const parsnips: AppliedChange = { from: 'carrots', to: ing('parsnips', '1', 'lb') };
const noHoney: AppliedChange = { from: 'honey', to: null };
const scaled = [ing('parsnips', '2', 'lb')];

const base = {
  persistedChanges: [] as AppliedChange[],
  currentUnsavedChanges: [] as AppliedChange[],
  selectedScaleFactor: 1,
  scaledIngredients: scaled,
  skipTitleUpdate: false,
};

describe('buildStepRewriteRequest', () => {
  it('returns null for scale-only changes (no LLM)', () => {
    expect(
      buildStepRewriteRequest({ ...base, entryPoint: 'new', recipe: canonical, originalRecipe: canonical, selectedScaleFactor: 2 }),
    ).toBeNull();
    expect(
      buildStepRewriteRequest({
        ...base, entryPoint: 'mise', recipe: prepared, originalRecipe: canonical,
        persistedChanges: [parsnips], selectedScaleFactor: 3,
      }),
    ).toBeNull();
  });

  it('new recipe: rewrites the recipe itself with the new changes', () => {
    const req = buildStepRewriteRequest({
      ...base, entryPoint: 'new', recipe: canonical, originalRecipe: canonical,
      currentUnsavedChanges: [parsnips], selectedScaleFactor: 2,
    })!;
    expect(req.originalInstructions).toEqual(canonical.instructions);
    expect(req.substitutions).toEqual([{ from: 'carrots', to: 'parsnips' }]);
    expect(req.originalIngredients.map((i) => i.name)).toEqual(['carrots', 'honey']);
    expect(req.scalingFactor).toBe(2);
    expect(req.scaledIngredients).toBe(scaled);
  });

  it('mise: rebuilds from the canonical steps with ALL changes, never the already-rewritten steps', () => {
    // Previously: prepared steps (already 2x) + only the new change + factor 2 => amounts doubled again.
    const req = buildStepRewriteRequest({
      ...base, entryPoint: 'mise', recipe: prepared, originalRecipe: canonical,
      persistedChanges: [parsnips], currentUnsavedChanges: [noHoney], selectedScaleFactor: 2,
    })!;
    expect(req.originalInstructions).toEqual(canonical.instructions);
    expect(req.originalIngredients.map((i) => i.name)).toEqual(['carrots', 'honey']);
    expect(req.substitutions).toEqual([
      { from: 'carrots', to: 'parsnips' },
      { from: 'honey', to: null },
    ]);
    expect(req.scalingFactor).toBe(2);
  });

  it('mise fallback (canonical not loaded): prepared recipe is the base at 1x — still consistent', () => {
    const req = buildStepRewriteRequest({
      ...base, entryPoint: 'mise', recipe: prepared, originalRecipe: prepared,
      currentUnsavedChanges: [noHoney], selectedScaleFactor: 1,
    })!;
    expect(req.originalInstructions).toEqual(prepared.instructions);
    expect(req.substitutions).toEqual([{ from: 'honey', to: null }]);
    expect(req.scalingFactor).toBe(1);
  });

  it('saved fork: the fork is the 1x baseline, so only new changes are sent', () => {
    const fork = { ...prepared };
    const req = buildStepRewriteRequest({
      ...base, entryPoint: 'saved', recipe: fork, originalRecipe: canonical,
      persistedChanges: [parsnips], currentUnsavedChanges: [noHoney], selectedScaleFactor: 1.5,
    })!;
    expect(req.originalInstructions).toEqual(fork.instructions);
    expect(req.substitutions).toEqual([{ from: 'honey', to: null }]);
    expect(req.originalIngredients.map((i) => i.name)).toEqual(['parsnips', 'honey']);
  });

  it('tolerates missing instructions / groups', () => {
    const req = buildStepRewriteRequest({
      ...base, entryPoint: 'new', recipe: {}, originalRecipe: null, currentUnsavedChanges: [noHoney],
    })!;
    expect(req.originalInstructions).toEqual([]);
    expect(req.originalIngredients).toEqual([]);
  });

  it('passes skipTitleUpdate through', () => {
    const req = buildStepRewriteRequest({
      ...base, entryPoint: 'new', recipe: canonical, originalRecipe: canonical,
      currentUnsavedChanges: [noHoney], skipTitleUpdate: true,
    })!;
    expect(req.skipTitleUpdate).toBe(true);
  });
});

describe('toAppliedChangesPayload', () => {
  it('keeps name/amount/unit/preparation and marks removals as null', () => {
    const withPrep: AppliedChange = { from: 'carrots', to: { ...ing('parsnips', '1', 'lb'), preparation: 'peeled' } };
    expect(toAppliedChangesPayload([withPrep, noHoney], 2)).toEqual({
      ingredientChanges: [
        { from: 'carrots', to: { name: 'parsnips', amount: '1', unit: 'lb', preparation: 'peeled' } },
        { from: 'honey', to: null },
      ],
      scalingFactor: 2,
    });
  });
});
