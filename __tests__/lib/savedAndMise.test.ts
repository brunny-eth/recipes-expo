import { describe, it, expect } from 'vitest';
import { cookSessionOutOfDate, MiseRecipe } from '../../lib/mise';
import { filterSavedRecipes, SavedRecipe } from '../../lib/saved';

const recipe = (over: Record<string, unknown> = {}) => ({
  title: 'Lemon pasta',
  recipeYield: '4',
  instructions: ['Boil', 'Toss'],
  ingredientGroups: [{ name: 'Main', ingredients: [{ name: 'Pasta', amount: '1', unit: 'lb', preparation: null }] }],
  ...over,
});

const mise = (id: string, data = recipe(), title_override: string | null = null): MiseRecipe =>
  ({ id, title_override, prepared_recipe_data: data, original_recipe_data: null } as unknown as MiseRecipe);

describe('cookSessionOutOfDate', () => {
  it('no session: never out of date', () => {
    expect(cookSessionOutOfDate([], [mise('1')])).toBe(false);
  });

  it('same recipes, same content: still valid', () => {
    expect(cookSessionOutOfDate([{ recipeId: '1', recipe: recipe() as any }], [mise('1')])).toBe(false);
  });

  it('recipe added or removed', () => {
    const active = [{ recipeId: '1', recipe: recipe() as any }];
    expect(cookSessionOutOfDate(active, [mise('1'), mise('2')])).toBe(true);
    expect(cookSessionOutOfDate(active, [])).toBe(true);
    expect(cookSessionOutOfDate(active, [mise('2')])).toBe(true);
  });

  it('title override, yield, steps or ingredient change', () => {
    const active = [{ recipeId: '1', recipe: recipe() as any }];
    expect(cookSessionOutOfDate(active, [mise('1', recipe(), 'Renamed')])).toBe(true);
    expect(cookSessionOutOfDate(active, [mise('1', recipe({ recipeYield: '8' }))])).toBe(true);
    expect(cookSessionOutOfDate(active, [mise('1', recipe({ instructions: ['Boil'] }))])).toBe(true);
    const swapped = recipe({
      ingredientGroups: [{ name: 'Main', ingredients: [{ name: 'Rice', amount: '1', unit: 'lb', preparation: null }] }],
    });
    expect(cookSessionOutOfDate(active, [mise('1', swapped)])).toBe(true);
  });

  it('ignores case and whitespace in ingredient names', () => {
    const active = [{ recipeId: '1', recipe: recipe() as any }];
    const sameish = recipe({
      ingredientGroups: [{ name: 'Main', ingredients: [{ name: ' pasta ', amount: '1', unit: 'LB', preparation: null }] }],
    });
    expect(cookSessionOutOfDate(active, [mise('1', sameish)])).toBe(false);
  });
});

describe('filterSavedRecipes', () => {
  const saved = (id: string, data: Record<string, unknown>, title_override: string | null = null): SavedRecipe =>
    ({ id, base_recipe_id: 1, title_override, processed_recipes_cache: { id: 1, recipe_data: data } } as unknown as SavedRecipe);
  const list = [
    saved('a', recipe()),
    saved('b', recipe({ title: 'Crème brûlée', ingredientGroups: [{ ingredients: [{ name: 'Cream' }] }] })),
    saved('c', recipe({ title: 'Original' }), 'Grandma soup'),
  ];

  it('empty query returns everything', () => {
    expect(filterSavedRecipes(list, '  ')).toHaveLength(3);
  });
  it('matches title, ingredients, accents and every word', () => {
    expect(filterSavedRecipes(list, 'creme').map((r) => r.id)).toEqual(['b']);
    expect(filterSavedRecipes(list, 'PASTA lemon').map((r) => r.id)).toEqual(['a']);
    expect(filterSavedRecipes(list, 'pasta').map((r) => r.id)).toEqual(['a', 'c']);
    expect(filterSavedRecipes(list, 'grandma').map((r) => r.id)).toEqual(['c']);
    expect(filterSavedRecipes(list, 'lemon cream')).toHaveLength(0);
  });
});
