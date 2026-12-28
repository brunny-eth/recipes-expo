// Turn a parsed recipe amount (number | "2-3" | "1 1/2" | "½" | "to taste" | null) into a number.
// Ranges shop for the higher number. Anything non-numeric is "vague" (uses the item's default qty).

const UNICODE_FRACTIONS: Record<string, number> = {
  '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅕': 0.2, '⅖': 0.4, '⅗': 0.6, '⅘': 0.8,
  '⅙': 1 / 6, '⅚': 5 / 6, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875,
};

function parseSingle(s: string): number | null {
  let str = s.trim();
  if (!str) return null;
  // "1½" or "1 ½"
  let total = 0;
  const uni = str.match(/[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/);
  if (uni) {
    total += UNICODE_FRACTIONS[uni[0]];
    str = str.replace(uni[0], '').trim();
    if (!str) return total;
  }
  // "1 1/2"
  const mixed = str.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) return total + Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  // "1/2"
  const frac = str.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) return Number(frac[2]) ? total + Number(frac[1]) / Number(frac[2]) : null;
  // "1.5" or "1,5"
  const num = str.match(/^\d+(?:[.,]\d+)?$/);
  if (num) return total + Number(str.replace(',', '.'));
  return null;
}

export type ParsedAmount = { value: number | null; vague: boolean };

export function parseAmount(amount: unknown): ParsedAmount {
  if (typeof amount === 'number') {
    return Number.isFinite(amount) && amount > 0 ? { value: amount, vague: false } : { value: null, vague: true };
  }
  if (typeof amount !== 'string') return { value: null, vague: true };
  const s = amount.toLowerCase().replace(/^(about|approx\.?|approximately|around|~)\s*/, '').trim();
  // Ranges: "2-3", "2 – 3", "1 to 2", "1 or 2" → higher number
  const parts = s.split(/\s*(?:-|–|—|\bto\b|\bor\b)\s*/).filter(Boolean);
  if (parts.length > 1) {
    const nums = parts.map(parseSingle);
    if (nums.every((n): n is number => n !== null)) {
      const max = Math.max(...nums);
      return max > 0 ? { value: max, vague: false } : { value: null, vague: true };
    }
  }
  const single = parseSingle(s);
  return single && single > 0 ? { value: single, vague: false } : { value: null, vague: true };
}
