// Pure grocery-list logic: recipe lines → resolution patterns, and resolved lines → the list.
import { parseAmount } from './amount';
import { BuyUnit, canonicalUnitToken, convert, COUNT_UNITS, unitFamily } from './units';

export type RecipeLine = {
  name: string;
  amount: unknown;
  unit: string | null | undefined;
  preparation?: string | null;
  recipeId: string;
  recipeTitle: string;
};

export type CatalogItem = {
  key: string;
  name: string;
  aisle: string;
  buy_unit: BuyUnit;
  is_staple: boolean;
  exclude: boolean;
  /** Density for solids bought by volume, so metric lists can show grams. Null for liquids. */
  grams_per_cup?: number | null;
};

export type Resolution = {
  pattern: string;
  item_key: string;
  factor: number;
  default_qty: number | null;
};

export type ListItem = {
  key: string;
  name: string;
  aisle: string;
  qty: number | null;
  unit: BuyUnit;
  gramsPerCup: number | null;
  qtyText: string;
  optional: boolean;
  sources: { recipeId: string; recipeTitle: string; text: string }[];
};

export const AISLE_ORDER = [
  'produce', 'meat_seafood', 'dairy_eggs', 'bakery', 'pantry', 'canned_jarred',
  'condiments', 'spices', 'frozen', 'beverages', 'other',
] as const;

export const AISLE_LABELS: Record<string, string> = {
  produce: 'Produce', meat_seafood: 'Meat & Seafood', dairy_eggs: 'Dairy & Eggs', bakery: 'Bakery',
  pantry: 'Pantry', canned_jarred: 'Canned & Jarred', condiments: 'Condiments & Sauces',
  spices: 'Spices', frozen: 'Frozen', beverages: 'Beverages', other: 'Other',
};

const OPTIONAL_RE = /\b(optional|for serving|to serve|for garnish|garnish|for topping|to garnish)\b/i;

export function normalizeIngredientName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[*"]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s.,;:]+$/, '')
    .trim();
}

export function patternFor(line: Pick<RecipeLine, 'name' | 'amount' | 'unit'>): { pattern: string; amount: number | null } {
  const { value, vague } = parseAmount(line.amount);
  const unit = canonicalUnitToken(line.unit ?? null);
  return { pattern: `${normalizeIngredientName(line.name)}|${unit}|${vague ? 'v' : ''}`, amount: value };
}

export function lineText(line: RecipeLine): string {
  const amt = line.amount === null || line.amount === undefined ? '' : String(line.amount);
  const prep = line.preparation ? `, ${line.preparation}` : '';
  return `${amt} ${line.unit ?? ''} ${line.name}${prep}`.replace(/\s+/g, ' ').trim();
}

export function isOptional(line: Pick<RecipeLine, 'name' | 'preparation'>): boolean {
  return OPTIONAL_RE.test(line.preparation ?? '') || OPTIONAL_RE.test(line.name);
}

/** Quantity of one recipe line in its item's buy unit. */
export function lineQty(amount: number | null, res: Pick<Resolution, 'factor' | 'default_qty'>): number | null {
  if (amount !== null) return amount * res.factor;
  return res.default_qty;
}

// ---------- formatting ----------

const NICE_FRACTIONS: [number, string][] = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];

export function formatNumber(n: number): string {
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  if (frac < 0.02) return String(whole);
  if (frac > 0.98) return String(whole + 1);
  for (const [v, glyph] of NICE_FRACTIONS) {
    if (Math.abs(frac - v) < 0.02) return whole ? `${whole} ${glyph}` : glyph;
  }
  return String(Math.round(n * 10) / 10);
}

// Round up to a step, tolerating float noise from unit conversions (3 tbsp → 3.0000001).
const ceilTo = (n: number, step: number) => Math.ceil(Math.round((n / step) * 1e4) / 1e4) * step;

const COUNT_LABEL: Record<string, [string, string]> = {
  each: ['', ''], bunch: ['bunch', 'bunches'], head: ['head', 'heads'], clove: ['clove', 'cloves'], package: ['package', 'packages'],
};

export type UnitSystem = 'us' | 'metric';

/**
 * Shopping-friendly quantity text. Rounds up: you can't buy 1.3 lemons.
 * `system` is the user's preference; without it, the item's own unit decides.
 */
export function formatQty(qty: number | null, unit: BuyUnit, aisle: string, system?: UnitSystem, gramsPerCup?: number | null): string {
  if (qty === null || !(qty > 0)) return '';
  if (COUNT_UNITS.has(unit)) {
    const n = Math.max(1, Math.ceil(qty - 0.05));
    const [one, many] = COUNT_LABEL[unit];
    return one ? `${n} ${n === 1 ? one : many}` : String(n);
  }
  const family = unitFamily(unit);
  const metric = system ? system === 'metric' : unit === 'ml' || unit === 'l' || unit === 'g' || unit === 'kg';
  if (family === 'volume') {
    const ml = convert(qty, unit, 'ml')!;
    // Metric recipes still use tsp/tbsp for small amounts; from about ¼ cup, solids are
    // weighed (grams) and liquids measured (ml).
    if (metric && ml >= 59 && gramsPerCup) {
      const g = (ml / convert(1, 'cup', 'ml')!) * gramsPerCup;
      return g < 1000 ? `${ceilTo(g, g < 100 ? 5 : 25)} g` : `${formatNumber(ceilTo(g / 1000, 0.25))} kg`;
    }
    if (metric && ml >= 59) return ml < 1000 ? `${ceilTo(ml, ml < 100 ? 5 : 25)} ml` : `${formatNumber(ceilTo(ml / 1000, 0.25))} l`;
    const tsp = convert(qty, unit, 'tsp')!;
    if (tsp < 3) return `${formatNumber(ceilTo(tsp, 0.25))} tsp`;
    const tbsp = tsp / 3;
    if (tbsp < 4) return `${formatNumber(ceilTo(tbsp, 0.5))} tbsp`;
    const cups = tbsp / 16;
    const c = ceilTo(cups, 0.25);
    return `${formatNumber(c)} ${c > 1 ? 'cups' : 'cup'}`;
  }
  // weight
  const g = convert(qty, unit, 'g')!;
  if (metric) return g < 1000 ? `${ceilTo(g, g < 100 ? 5 : 25)} g` : `${formatNumber(ceilTo(g / 1000, 0.25))} kg`;
  const oz = convert(qty, unit, 'oz')!;
  if (oz < 16 || aisle === 'canned_jarred') return `${formatNumber(ceilTo(oz, oz < 4 ? 0.5 : 1))} oz`;
  return `${formatNumber(ceilTo(oz / 16, 0.25))} lb`;
}

// ---------- aggregation ----------

export type ResolvedLine = {
  item: CatalogItem;
  qty: number | null; // in item.buy_unit
  optional: boolean;
  source: { recipeId: string; recipeTitle: string; text: string };
};

/** Merge resolved lines by catalog key; drop excluded and pantry items. */
export function aggregate(lines: ResolvedLine[], pantry: Set<string>, system?: UnitSystem): { items: ListItem[]; hiddenPantry: number } {
  const byKey = new Map<string, ListItem>();
  const hidden = new Set<string>();
  for (const l of lines) {
    if (l.item.exclude) continue;
    if (pantry.has(l.item.key)) { hidden.add(l.item.key); continue; }
    let it = byKey.get(l.item.key);
    if (!it) {
      it = { key: l.item.key, name: l.item.name, aisle: l.item.aisle, qty: null, unit: l.item.buy_unit, gramsPerCup: l.item.grams_per_cup ?? null, qtyText: '', optional: true, sources: [] };
      byKey.set(l.item.key, it);
    }
    if (l.qty !== null) it.qty = (it.qty ?? 0) + l.qty;
    it.optional = it.optional && l.optional;
    it.sources.push(l.source);
  }
  const items = [...byKey.values()].map((it) => ({ ...it, qtyText: formatQty(it.qty, it.unit, it.aisle, system, it.gramsPerCup) }));
  items.sort((a, b) => aisleRank(a.aisle) - aisleRank(b.aisle) || a.name.localeCompare(b.name));
  return { items, hiddenPantry: hidden.size };
}

export function aisleRank(aisle: string): number {
  const i = (AISLE_ORDER as readonly string[]).indexOf(aisle);
  return i === -1 ? AISLE_ORDER.length : i;
}

/** Fallback when an ingredient couldn't be resolved yet: show it plainly, don't merge cleverly. */
export function fallbackItem(line: RecipeLine): CatalogItem {
  const key = normalizeIngredientName(line.name);
  return { key, name: key, aisle: 'other', buy_unit: 'each', is_staple: false, exclude: false };
}
