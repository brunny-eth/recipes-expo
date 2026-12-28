// Units for the grocery list: canonical names, synonyms seen in parsed recipes,
// and conversion within a family (volume / weight). Count-like units never convert.

export type BuyUnit =
  | 'each' | 'bunch' | 'head' | 'clove' | 'package'
  | 'tsp' | 'tbsp' | 'cup' | 'fl_oz' | 'ml' | 'l'
  | 'oz' | 'lb' | 'g' | 'kg';

export const BUY_UNITS: readonly BuyUnit[] = [
  'each', 'bunch', 'head', 'clove', 'package',
  'tsp', 'tbsp', 'cup', 'fl_oz', 'ml', 'l',
  'oz', 'lb', 'g', 'kg',
];

export const COUNT_UNITS = new Set<BuyUnit>(['each', 'bunch', 'head', 'clove', 'package']);

// Base: ml for volume, g for weight.
const VOLUME_ML: Partial<Record<BuyUnit, number>> = { tsp: 4.92892159375, tbsp: 14.78676478125, cup: 236.5882365, fl_oz: 29.5735295625, ml: 1, l: 1000 };
const WEIGHT_G: Partial<Record<BuyUnit, number>> = { oz: 28.349523125, lb: 453.59237, g: 1, kg: 1000 };

export type UnitFamily = 'volume' | 'weight' | 'count';

export function unitFamily(u: BuyUnit): UnitFamily {
  if (u in VOLUME_ML) return 'volume';
  if (u in WEIGHT_G) return 'weight';
  return 'count';
}

/** Convert qty between two units of the same family; null if they can't convert. */
export function convert(qty: number, from: BuyUnit, to: BuyUnit): number | null {
  if (from === to) return qty;
  const v1 = VOLUME_ML[from], v2 = VOLUME_ML[to];
  if (v1 && v2) return (qty * v1) / v2;
  const w1 = WEIGHT_G[from], w2 = WEIGHT_G[to];
  if (w1 && w2) return (qty * w1) / w2;
  return null;
}

// Recipe unit strings → canonical token used in resolution patterns.
// Unknown strings are kept (lowercased) so the pattern stays stable; the resolver handles them.
const SYNONYMS: Record<string, string> = {
  t: 'tsp', tsp: 'tsp', 'tsp.': 'tsp', tsps: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', cdta: 'tsp', cdtas: 'tsp', cucharadita: 'tsp', cucharaditas: 'tsp',
  tbsp: 'tbsp', 'tbsp.': 'tbsp', tbsps: 'tbsp', tbs: 'tbsp', tbl: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', cda: 'tbsp', cdas: 'tbsp', cucharada: 'tbsp', cucharadas: 'tbsp',
  c: 'cup', 'c.': 'cup', cup: 'cup', cups: 'cup', taza: 'cup', tazas: 'cup',
  'fl oz': 'fl_oz', 'fl. oz.': 'fl_oz', 'fluid ounce': 'fl_oz', 'fluid ounces': 'fl_oz',
  ml: 'ml', mls: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l', litro: 'l', litros: 'l',
  oz: 'oz', 'oz.': 'oz', ounce: 'oz', ounces: 'oz', onza: 'oz', onzas: 'oz',
  lb: 'lb', 'lb.': 'lb', lbs: 'lb', 'lbs.': 'lb', pound: 'lb', pounds: 'lb', libra: 'lb', libras: 'lb',
  g: 'g', gr: 'g', grs: 'g', gram: 'g', grams: 'g', gramo: 'g', gramos: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  clove: 'clove', cloves: 'clove', diente: 'clove', dientes: 'clove',
  head: 'head', heads: 'head', cabeza: 'head', cabezas: 'head',
  bunch: 'bunch', bunches: 'bunch', manojo: 'bunch',
  each: 'each', whole: 'each', unit: 'each', units: 'each', piece: 'piece', pieces: 'piece', pedazo: 'piece', pedazos: 'piece',
  pinch: 'pinch', pinches: 'pinch', dash: 'dash', dashes: 'dash',
  can: 'can', cans: 'can', lata: 'can', latas: 'can', jar: 'jar', jars: 'jar',
  package: 'package', packages: 'package', pkg: 'package', packet: 'package', packets: 'package',
  slice: 'slice', slices: 'slice', sprig: 'sprig', sprigs: 'sprig', stalk: 'stalk', stalks: 'stalk',
  handful: 'handful', handfuls: 'handful',
};

export function canonicalUnitToken(unit: string | null | undefined): string {
  if (!unit) return '';
  const u = unit.toLowerCase().trim().replace(/\s+/g, ' ');
  return SYNONYMS[u] ?? SYNONYMS[u.replace(/\.$/, '')] ?? u;
}

/** A canonical token that is also a BuyUnit (so qty can be converted without the LLM). */
export function tokenAsBuyUnit(token: string): BuyUnit | null {
  return (BUY_UNITS as readonly string[]).includes(token) ? (token as BuyUnit) : null;
}
