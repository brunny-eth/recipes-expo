import { describe, it, expect } from 'vitest';
import { planCommit, miseHasNoChanges, CommitState, MiseRow } from '../../server/recipes/commitPlan';

const ME = 'user-me';
const recipe = (over: Record<string, unknown> = {}) => ({
  id: 999,
  title: 'Lemon pasta',
  recipeYield: '4 servings',
  instructions: [{ id: 's1', text: 'Boil' }],
  ingredientGroups: [{ name: null, ingredients: [{ name: 'pasta', amount: '1', unit: 'lb' }] }],
  ...over,
});

const original = { id: 10, is_user_modified: false, owner_user_id: null, recipe_data: recipe({ id: 10 }) };
const myFork = { id: 20, is_user_modified: true, owner_user_id: ME, recipe_data: recipe({ id: 20, title: 'My pasta' }) };
const theirFork = { id: 30, is_user_modified: true, owner_user_id: 'someone-else', recipe_data: recipe({ id: 30 }) };
const ownerlessFork = { id: 40, is_user_modified: true, owner_user_id: null, recipe_data: recipe({ id: 40 }) };

const state = (over: Partial<CommitState> = {}): CommitState => ({ userId: ME, base: original, mise: null, savedRows: [], ...over });
const mise = (over: Partial<MiseRow> = {}): MiseRow => ({
  id: 7,
  original_recipe_id: 10,
  prepared_recipe_data: recipe({ id: 10, recipeYield: '8 servings' }),
  applied_changes: { ingredientChanges: [], scalingFactor: 2 },
  title_override: null,
  final_yield: '8 servings',
  ...over,
});
const edited = recipe({ instructions: [{ id: 's1', text: 'Boil well' }] });

describe('planCommit: the recipe', () => {
  it('forks an original', () => {
    const r = planCommit({ source: { kind: 'recipe', id: 10 }, recipeData: edited, folderId: 5 }, state());
    expect(r.ok && r.plan.recipe).toEqual({ type: 'fork', parentId: 10, data: expect.objectContaining({ title: 'Lemon pasta' }) });
  });

  it('updates my own fork in place', () => {
    const r = planCommit({ source: { kind: 'recipe', id: 20 }, recipeData: edited }, state({ base: myFork }));
    expect(r.ok && r.plan.recipe.type).toBe('patch');
    expect(r.ok && r.plan.recipe).toMatchObject({ id: 20 });
  });

  it("never edits someone else's fork, or one shared by several people", () => {
    for (const base of [theirFork, ownerlessFork]) {
      const r = planCommit({ source: { kind: 'recipe', id: base.id }, recipeData: edited, folderId: 5 }, state({ base }));
      expect(r.ok && r.plan.recipe).toMatchObject({ type: 'fork', parentId: base.id });
    }
  });

  it('never stores the incoming id in the data', () => {
    const r = planCommit({ source: { kind: 'recipe', id: 10 }, recipeData: { ...edited, id: 12345 }, folderId: 5 }, state());
    expect(r.ok && (r.plan.recipe as any).data.id).toBeUndefined();
  });

  it('rename only: keeps current content, changes the title', () => {
    const r = planCommit({ source: { kind: 'recipe', id: 20 }, title: '  Sunday pasta ' }, state({ base: myFork }));
    expect(r.ok && r.plan.recipe).toMatchObject({ type: 'patch', data: { title: 'Sunday pasta', recipeYield: '4 servings' } });
  });
});

describe('planCommit: the folder entry', () => {
  it('repoints my existing entry and updates its title (rename reaches the folder)', () => {
    const r = planCommit(
      { source: { kind: 'recipe', id: 10 }, title: 'Renamed' },
      state({ savedRows: [{ id: 'saved-1', folder_id: 3 }] }),
    );
    expect(r.ok && r.plan.saved).toEqual({ type: 'retarget', savedId: 'saved-1', folderId: null, title: 'Renamed', appliedChanges: undefined });
  });

  it('moves the entry when a different folder is chosen', () => {
    const r = planCommit(
      { source: { kind: 'recipe', id: 10 }, recipeData: edited, folderId: 9 },
      state({ savedRows: [{ id: 'saved-1', folder_id: 3 }] }),
    );
    expect(r.ok && r.plan.saved).toMatchObject({ type: 'retarget', savedId: 'saved-1', folderId: 9 });
  });

  it('with duplicate entries, prefers the one in the chosen folder, else the newest', () => {
    const rows = [
      { id: 'old', folder_id: 1, created_at: '2025-01-01' },
      { id: 'new', folder_id: 2, created_at: '2026-01-01' },
    ];
    const inFolder = planCommit({ source: { kind: 'recipe', id: 10 }, recipeData: edited, folderId: 1 }, state({ savedRows: rows }));
    expect(inFolder.ok && inFolder.plan.saved).toMatchObject({ savedId: 'old', folderId: null });
    const newest = planCommit({ source: { kind: 'recipe', id: 10 }, recipeData: edited }, state({ savedRows: rows }));
    expect(newest.ok && newest.plan.saved).toMatchObject({ savedId: 'new' });
  });

  it('creates an entry in the chosen folder when there is none', () => {
    const r = planCommit({ source: { kind: 'recipe', id: 10 }, recipeData: edited, folderId: 5 }, state());
    expect(r.ok && r.plan.saved).toMatchObject({ type: 'insert', folderId: 5, title: 'Lemon pasta' });
  });

  it('asks for a folder rather than create a copy nothing points to', () => {
    expect(planCommit({ source: { kind: 'recipe', id: 10 }, recipeData: edited }, state())).toEqual({ ok: false, error: 'folder_required' });
    expect(planCommit({ source: { kind: 'mise', id: 7 }, recipeData: edited }, state({ mise: mise() }))).toEqual({
      ok: false,
      error: 'folder_required',
    });
  });

  it('updating my own fork from Prep needs no folder', () => {
    const r = planCommit(
      { source: { kind: 'mise', id: 7 }, recipeData: edited },
      state({ base: myFork, mise: mise({ original_recipe_id: 20 }) }),
    );
    expect(r.ok && r.plan.saved).toEqual({ type: 'none' });
    expect(r.ok && r.plan.recipe.type).toBe('patch');
  });
});

describe('planCommit: Prep and cook', () => {
  it('cook save: saves what is being cooked (scaled copy + edited steps) and repoints Prep', () => {
    const cooked = { ...mise().prepared_recipe_data!, instructions: [{ id: 's1', text: 'Boil 12 min' }] };
    const r = planCommit(
      { source: { kind: 'mise', id: 7 }, recipeData: cooked },
      state({ mise: mise(), savedRows: [{ id: 'saved-1', folder_id: 3 }] }),
    );
    if (!r.ok) throw new Error('expected ok');
    expect(r.plan.recipe).toMatchObject({ type: 'fork', parentId: 10, data: { recipeYield: '8 servings' } });
    expect(r.plan.saved).toMatchObject({ type: 'retarget', savedId: 'saved-1' });
    expect(r.plan.mise).toMatchObject({ miseId: 7, finalYield: '8 servings', data: { instructions: [{ text: 'Boil 12 min' }] } });
  });

  it('long-press save of an unchanged Prep entry saves the recipe as-is, no copy', () => {
    const r = planCommit(
      { source: { kind: 'mise', id: 7 }, folderId: 5 },
      state({ mise: mise({ applied_changes: {}, prepared_recipe_data: recipe({ id: 10 }) }) }),
    );
    expect(r.ok && r.plan).toEqual({
      recipe: { type: 'none', id: 10 },
      saved: { type: 'insert', folderId: 5, title: 'Lemon pasta', appliedChanges: undefined },
      mise: null,
      syncMise: [],
    });
  });

  it('long-press save of a changed Prep entry copies the Prep version into the folder', () => {
    const r = planCommit({ source: { kind: 'mise', id: 7 }, folderId: 5 }, state({ mise: mise() }));
    expect(r.ok && r.plan.recipe).toMatchObject({ type: 'fork', data: { recipeYield: '8 servings' } });
    expect(r.ok && r.plan.mise).toMatchObject({ miseId: 7 });
  });

  it('long-press save twice: the second time updates the same copy', () => {
    // After the first save, Prep points at my fork with no changes on top.
    const after = mise({ original_recipe_id: 20, applied_changes: {}, prepared_recipe_data: myFork.recipe_data });
    const r = planCommit({ source: { kind: 'mise', id: 7 }, folderId: 5 }, state({ base: myFork, mise: after, savedRows: [{ id: 's', folder_id: 5 }] }));
    expect(r.ok && r.plan.recipe).toEqual({ type: 'none', id: 20 });
    expect(r.ok && r.plan.saved).toMatchObject({ type: 'retarget', savedId: 's', folderId: null });
  });
});

describe('planCommit: other Prep entries follow the saved version', () => {
  const inPrep = (over: Partial<MiseRow> = {}) =>
    mise({ id: 8, original_recipe_id: 20, applied_changes: {}, prepared_recipe_data: myFork.recipe_data, ...over });

  it('editing a saved recipe updates its plain Prep entry (grocery list matches)', () => {
    const swapped = recipe({ ingredientGroups: [{ name: null, ingredients: [{ name: 'black olives', amount: '0.5', unit: 'cup' }] }] });
    const r = planCommit(
      { source: { kind: 'recipe', id: 20 }, recipeData: swapped },
      state({ base: myFork, savedRows: [{ id: 's', folder_id: 5 }], otherMiseRows: [inPrep({ title_override: 'Renamed in Prep' })] }),
    );
    expect(r.ok && r.plan.syncMise).toEqual([
      { miseId: 8, data: expect.objectContaining({ ingredientGroups: swapped.ingredientGroups }), finalYield: '4 servings' },
    ]);
  });

  it('keeps Prep entries that have their own scaling or swaps', () => {
    const r = planCommit(
      { source: { kind: 'recipe', id: 20 }, recipeData: edited },
      state({ base: myFork, otherMiseRows: [inPrep({ applied_changes: { ingredientChanges: [], scalingFactor: 2 } })] }),
    );
    expect(r.ok && r.plan.syncMise).toEqual([]);
  });

  it('does not sync the Prep entry being saved, or when nothing changed', () => {
    const own = inPrep({ id: 7 });
    const fromPrep = planCommit(
      { source: { kind: 'mise', id: 7 }, recipeData: edited },
      state({ base: myFork, mise: own, otherMiseRows: [own] }),
    );
    expect(fromPrep.ok && fromPrep.plan.syncMise).toEqual([]);
    const asIs = planCommit({ source: { kind: 'recipe', id: 20 }, folderId: 5 }, state({ base: myFork, otherMiseRows: [inPrep()] }));
    expect(asIs.ok && asIs.plan.syncMise).toEqual([]);
  });
});

describe('miseHasNoChanges', () => {
  it.each([
    [{}, true],
    [[], true],
    [null, true],
    [{ ingredientChanges: [], scalingFactor: 1 }, true],
    [{ ingredientChanges: [], scalingFactor: 2 }, false],
    [{ ingredientChanges: [{ from: 'a', to: 'b' }] }, false],
    [[{ from: 'a', to: 'b' }], false],
  ])('%j → %s', (applied_changes, expected) => {
    expect(miseHasNoChanges(mise({ applied_changes }))).toBe(expected);
  });

  it('a renamed Prep entry counts as changed', () => {
    expect(miseHasNoChanges(mise({ applied_changes: {}, title_override: 'Other' }))).toBe(false);
  });
});
