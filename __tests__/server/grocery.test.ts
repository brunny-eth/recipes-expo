import { describe, it, expect } from 'vitest';
import { parseAmount } from '../../server/grocery/amount';
import { canonicalUnitToken, convert } from '../../server/grocery/units';
import {
  aggregate, formatNumber, formatQty, isOptional, lineQty, patternFor, CatalogItem, ResolvedLine,
} from '../../server/grocery/aggregate';

describe('parseAmount', () => {
  it.each([
    [2, 2], ['2', 2], ['0.5', 0.5], ['1/2', 0.5], ['1 1/2', 1.5], ['½', 0.5], ['1½', 1.5], ['1 ½', 1.5],
    ['2-3', 3], ['2 – 3', 3], ['1 to 2', 2], ['0.25-0.5', 0.5], ['about 2', 2], ['1,5', 1.5],
  ])('%s → %s', (input, expected) => {
    expect(parseAmount(input).value).toBeCloseTo(expected as number);
    expect(parseAmount(input).vague).toBe(false);
  });
  it.each([null, undefined, '', 'to taste', 'Pinch', 'a pinch', 'al gusto', 0, -1, NaN])('%s is vague', (input) => {
    expect(parseAmount(input)).toEqual({ value: null, vague: true });
  });
});

describe('units', () => {
  it('canonicalises synonyms (incl. lowercase ml and Spanish)', () => {
    expect(canonicalUnitToken('mL')).toBe('ml');
    expect(canonicalUnitToken('ml')).toBe('ml');
    expect(canonicalUnitToken('c.')).toBe('cup');
    expect(canonicalUnitToken('Tablespoons')).toBe('tbsp');
    expect(canonicalUnitToken('cucharadita')).toBe('tsp');
    expect(canonicalUnitToken('15-oz. cans')).toBe('15-oz. cans');
    expect(canonicalUnitToken(null)).toBe('');
  });
  it('converts within a family only', () => {
    expect(convert(3, 'tsp', 'tbsp')).toBeCloseTo(1);
    expect(convert(16, 'oz', 'lb')).toBeCloseTo(1);
    expect(convert(1, 'cup', 'oz')).toBeNull();
    expect(convert(2, 'each', 'bunch')).toBeNull();
  });
});

describe('patternFor', () => {
  it('ignores prep, parentheticals, case and unit spelling', () => {
    expect(patternFor({ name: 'Lemon Juice (fresh)', amount: 3, unit: 'Tablespoons' }).pattern).toBe('lemon juice|tbsp|');
    expect(patternFor({ name: 'lemon juice', amount: '1/2', unit: 'tbsp.' }).pattern).toBe('lemon juice|tbsp|');
  });
  it('flags vague amounts', () => {
    expect(patternFor({ name: 'olive oil', amount: null, unit: null }).pattern).toBe('olive oil||v');
    expect(patternFor({ name: 'olive oil', amount: 'to taste', unit: null }).pattern).toBe('olive oil||v');
  });
});

describe('lineQty', () => {
  it('scales by factor, or uses default when vague', () => {
    expect(lineQty(3, { factor: 1 / 3, default_qty: null })).toBeCloseTo(1);
    expect(lineQty(null, { factor: 0, default_qty: 1 })).toBe(1);
  });
});

describe('formatQty / formatNumber', () => {
  it('rounds counts up', () => {
    expect(formatQty(1.33, 'each', 'produce')).toBe('2');
    expect(formatQty(1.02, 'each', 'produce')).toBe('1');
    expect(formatQty(0.25, 'bunch', 'produce')).toBe('1 bunch');
    expect(formatQty(2.5, 'bunch', 'produce')).toBe('3 bunches');
    expect(formatQty(5, 'clove', 'produce')).toBe('5 cloves');
  });
  it('picks a sensible volume unit and rounds up', () => {
    expect(formatQty(6, 'tbsp', 'pantry')).toBe('½ cup'); // 6 tbsp = 0.375 cup, rounds up
    expect(formatQty(5, 'tbsp', 'pantry')).toBe('½ cup');
    expect(formatQty(3, 'tbsp', 'pantry')).toBe('3 tbsp');
    expect(formatQty(0.5, 'tsp', 'spices')).toBe('½ tsp');
    expect(formatQty(1.5, 'cup', 'pantry')).toBe('1 ½ cups');
    expect(formatQty(1, 'cup', 'pantry')).toBe('1 cup');
    expect(formatQty(250, 'ml', 'pantry')).toBe('250 ml');
  });
  it('keeps canned goods in oz, moves other weights to lb', () => {
    expect(formatQty(30, 'oz', 'canned_jarred')).toBe('30 oz');
    expect(formatQty(32, 'oz', 'meat_seafood')).toBe('2 lb');
    expect(formatQty(8, 'oz', 'dairy_eggs')).toBe('8 oz');
    expect(formatQty(500, 'g', 'pantry')).toBe('500 g');
  });
  it('never prints ugly fractions', () => {
    expect(formatNumber(1.3)).toBe('1.3');
    expect(formatNumber(2.7)).toBe('2.7');
    expect(formatNumber(0.5)).toBe('½');
    expect(formatNumber(1.95)).toBe('2');
  });
  it('blank when no qty', () => {
    expect(formatQty(null, 'tbsp', 'pantry')).toBe('');
  });
});

describe('isOptional', () => {
  it('detects optional / serving / garnish', () => {
    expect(isOptional({ name: 'parsley', preparation: 'for serving' })).toBe(true);
    expect(isOptional({ name: 'parmesan', preparation: 'freshly grated, optional' })).toBe(true);
    expect(isOptional({ name: 'onion', preparation: 'diced' })).toBe(false);
  });
});

describe('aggregate', () => {
  const item = (key: string, extra: Partial<CatalogItem> = {}): CatalogItem =>
    ({ key, name: key, aisle: 'produce', buy_unit: 'each', is_staple: false, exclude: false, ...extra });
  const line = (it: CatalogItem, qty: number | null, optional = false, recipe = 'A'): ResolvedLine =>
    ({ item: it, qty, optional, source: { recipeId: recipe, recipeTitle: recipe, text: `${qty} ${it.key}` } });

  it("merges by key and sums (the owner's screenshot cases)", () => {
    const lemon = item('lemon', { name: 'lemons' });
    const oil = item('olive oil', { aisle: 'pantry', buy_unit: 'tbsp', is_staple: true });
    const { items } = aggregate([
      line(lemon, 1), line(lemon, 1 / 3, false, 'B'),      // 3 tbsp juice + 1 tbsp zest
      line(oil, 5), line(oil, 1, false, 'B'),              // 5 tbsp + drizzle (default 1 tbsp)
    ], new Set());
    expect(items.find((i) => i.key === 'lemon')).toMatchObject({ qtyText: '2', sources: expect.arrayContaining([expect.anything(), expect.anything()]) });
    expect(items.find((i) => i.key === 'olive oil')!.qtyText).toBe('½ cup'); // 6 tbsp, rounds up
  });
  it('drops excluded items (water) and pantry items', () => {
    const water = item('water', { exclude: true });
    const salt = item('salt', { aisle: 'spices' });
    const onion = item('onion');
    const { items, hiddenPantry } = aggregate([line(water, 1), line(salt, 1), line(onion, 2), line(onion, 1)], new Set(['salt']));
    expect(items.map((i) => i.key)).toEqual(['onion']);
    expect(items[0].qtyText).toBe('3');
    expect(hiddenPantry).toBe(1);
  });
  it('optional only when every source is optional', () => {
    const parsley = item('parsley', { buy_unit: 'bunch' });
    expect(aggregate([line(parsley, 0.25, true)], new Set()).items[0].optional).toBe(true);
    expect(aggregate([line(parsley, 0.25, true), line(parsley, 0.5, false)], new Set()).items[0].optional).toBe(false);
  });
  it('sorts by aisle then name', () => {
    const { items } = aggregate([
      line(item('flour', { aisle: 'pantry' }), 1), line(item('apple'), 1), line(item('salmon', { aisle: 'meat_seafood' }), 1),
    ], new Set());
    expect(items.map((i) => i.key)).toEqual(['apple', 'salmon', 'flour']);
  });
});

describe('formatQty with a unit preference', () => {
  it('metric: grams/kg and ml/l, keeping tsp/tbsp for small amounts', () => {
    expect(formatQty(8, 'oz', 'dairy_eggs', 'metric')).toBe('250 g');
    expect(formatQty(2, 'lb', 'meat_seafood', 'metric')).toBe('925 g'); // 907 g, rounded up
    expect(formatQty(3, 'lb', 'meat_seafood', 'metric')).toBe('1 ½ kg'); // 1.36 kg, rounded up
    expect(formatQty(30, 'oz', 'canned_jarred', 'metric')).toBe('875 g');
    expect(formatQty(1.5, 'cup', 'pantry', 'metric')).toBe('375 ml');
    expect(formatQty(5, 'cup', 'pantry', 'metric')).toBe('1 ¼ l');
    expect(formatQty(2, 'tbsp', 'condiments', 'metric')).toBe('2 tbsp');
    expect(formatQty(0.5, 'tsp', 'spices', 'metric')).toBe('½ tsp');
  });
  it('us: oz/lb and cups even for metric buy units', () => {
    expect(formatQty(500, 'g', 'pantry', 'us')).toBe('1 ¼ lb'); // 17.6 oz
    expect(formatQty(250, 'ml', 'pantry', 'us')).toBe('1 ¼ cups');
    expect(formatQty(100, 'g', 'dairy_eggs', 'us')).toBe('4 oz');
  });
  it('counts are unaffected', () => {
    expect(formatQty(1.33, 'each', 'produce', 'metric')).toBe('2');
    expect(formatQty(0.25, 'bunch', 'produce', 'us')).toBe('1 bunch');
  });
});

describe('formatQty metric solids', () => {
  it('weighs solids bought by volume when a density is known', () => {
    expect(formatQty(1.5, 'cup', 'dairy_eggs', 'metric', 227)).toBe('350 g'); // butter, 340.5 g
    expect(formatQty(3, 'cup', 'pantry', 'metric', 125)).toBe('375 g'); // flour
    expect(formatQty(4, 'cup', 'pantry', 'metric', 120)).toBe('500 g'); // powdered sugar, 480 g
    expect(formatQty(10, 'cup', 'pantry', 'metric', 125)).toBe('1 ¼ kg');
  });
  it('keeps tsp/tbsp for small amounts and ml for liquids', () => {
    expect(formatQty(2, 'tbsp', 'pantry', 'metric', 125)).toBe('2 tbsp');
    expect(formatQty(1.5, 'cup', 'pantry', 'metric', null)).toBe('375 ml');
  });
  it('US ignores density', () => {
    expect(formatQty(1.5, 'cup', 'dairy_eggs', 'us', 227)).toBe('1 ½ cups');
  });
});
