import { describe, it, expect, vi, beforeEach } from 'vitest';

// The loaders use the shared query cache and the Prep / folder fetchers; stub both.
const cache = new Map<string, { data: unknown; invalidated?: boolean }>();
const keyOf = (k: readonly unknown[]) => JSON.stringify(k);
vi.mock('@/lib/queryClient', () => ({
  queryClient: {
    getQueryData: (k: readonly unknown[]) => cache.get(keyOf(k))?.data,
    getQueryState: (k: readonly unknown[]) => {
      const e = cache.get(keyOf(k));
      return e ? { isInvalidated: !!e.invalidated } : undefined;
    },
  },
}));
const fetchMiseRecipesFresh = vi.fn();
const fetchFolderRecipesFresh = vi.fn();
vi.mock('@/hooks/useSaved', () => ({
  miseKey: (u: string) => ['mise', u],
  folderRecipesKey: (u: string, f: number) => ['folderRecipes', u, f],
  fetchMiseRecipesFresh: (...a: unknown[]) => fetchMiseRecipesFresh(...a),
  fetchFolderRecipesFresh: (...a: unknown[]) => fetchFolderRecipesFresh(...a),
}));

import { loadMiseEntry, loadSavedEntry, miseEntryFields, savedEntryFields } from '../../lib/summaryEntry';

const prepared = { id: 20, title: 'My pasta', ingredientGroups: [] };
const miseRow = (over: Record<string, unknown> = {}) =>
  ({ id: '7', original_recipe_id: 20, prepared_recipe_data: prepared, applied_changes: { scalingFactor: 2 }, title_override: 'Sunday', ...over }) as any;
const savedRow = (over: Record<string, unknown> = {}) =>
  ({
    id: 's1',
    base_recipe_id: 20,
    title_override: 'Sunday',
    applied_changes: { ingredientChanges: [{ from: 'a', to: null }] },
    processed_recipes_cache: { id: 20, recipe_data: prepared, source_type: 'user_modified', parent_recipe_id: 10 },
    ...over,
  }) as any;

beforeEach(() => {
  cache.clear();
  fetchMiseRecipesFresh.mockReset();
  fetchFolderRecipesFresh.mockReset();
});

describe('entry fields (what navigation used to pass)', () => {
  it('Prep entry: prepared recipe, its changes and title', () => {
    expect(miseEntryFields(miseRow())).toEqual({
      recipeData: JSON.stringify(prepared),
      appliedChanges: JSON.stringify({ scalingFactor: 2 }),
      titleOverride: 'Sunday',
    });
    expect(miseEntryFields(miseRow({ applied_changes: null, title_override: null }))).toEqual({
      recipeData: JSON.stringify(prepared),
      appliedChanges: undefined,
      titleOverride: undefined,
    });
  });

  it("folder entry: title always, changes only for the user's own copy", () => {
    expect(savedEntryFields(savedRow())).toEqual({
      titleOverride: 'Sunday',
      appliedChanges: JSON.stringify({ ingredientChanges: [{ from: 'a', to: null }] }),
    });
    const original = savedRow({ processed_recipes_cache: { id: 20, recipe_data: prepared, source_type: 'url', parent_recipe_id: null } });
    expect(savedEntryFields(original)).toEqual({ titleOverride: 'Sunday', appliedChanges: undefined });
  });
});

describe('loading the entry by id', () => {
  it('Prep: uses the cached list, no request', async () => {
    cache.set(keyOf(['mise', 'u']), { data: [miseRow()] });
    expect((await loadMiseEntry('u', 7))?.id).toBe('7');
    expect(fetchMiseRecipesFresh).not.toHaveBeenCalled();
  });

  it('Prep: fetches when not cached, or when a save marked the cache out of date', async () => {
    fetchMiseRecipesFresh.mockResolvedValue([miseRow({ title_override: 'fresh' })]);
    expect((await loadMiseEntry('u', '7'))?.title_override).toBe('fresh');
    cache.set(keyOf(['mise', 'u']), { data: [miseRow({ title_override: 'stale' })], invalidated: true });
    expect((await loadMiseEntry('u', '7'))?.title_override).toBe('fresh');
    expect(fetchMiseRecipesFresh).toHaveBeenCalledTimes(2);
  });

  it('Prep: null when the entry is gone', async () => {
    fetchMiseRecipesFresh.mockResolvedValue([]);
    expect(await loadMiseEntry('u', 99)).toBeNull();
  });

  it('folder: finds the entry by recipe id, fetching when the cache lacks it (e.g. a new copy)', async () => {
    cache.set(keyOf(['folderRecipes', 'u', 5]), { data: [savedRow()] });
    expect((await loadSavedEntry('u', '5', 20))?.id).toBe('s1');
    expect(fetchFolderRecipesFresh).not.toHaveBeenCalled();
    fetchFolderRecipesFresh.mockResolvedValue([savedRow({ id: 's2', base_recipe_id: 31 })]);
    expect((await loadSavedEntry('u', 5, '31'))?.id).toBe('s2');
    expect(await loadSavedEntry('u', 'nope', 31)).toBeNull();
  });
});
