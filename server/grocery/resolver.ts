// Resolves recipe ingredient lines into catalog shopping items.
// Cache-first (ingredient_resolutions); unseen patterns go to one batched LLM call and are saved for everyone.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../lib/supabaseAdmin';
import { openai } from '../lib/clients';
import logger from '../lib/logger';
import {
  CatalogItem, RecipeLine, Resolution, ResolvedLine,
  fallbackItem, isOptional, lineQty, lineText, normalizeIngredientName, patternFor,
} from './aggregate';
import { BUY_UNITS, BuyUnit, canonicalUnitToken, convert, tokenAsBuyUnit } from './units';
import { GROCERY_RESOLVER_SYSTEM_PROMPT } from './prompt';

// New tables aren't in the generated Database types yet.
const db = supabaseAdmin as unknown as SupabaseClient;

const AISLES = new Set(['produce', 'meat_seafood', 'dairy_eggs', 'bakery', 'pantry', 'spices', 'frozen', 'canned_jarred', 'condiments', 'beverages', 'other']);
const MODEL = 'gpt-4o';
const BATCH = 40;

// ---------- catalog reads ----------

let catalogCache: { at: number; items: Map<string, CatalogItem> } | null = null;
const CATALOG_TTL_MS = 5 * 60 * 1000;

export async function loadCatalog(force = false): Promise<Map<string, CatalogItem>> {
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.items;
  const items = new Map<string, CatalogItem>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('grocery_items').select('key, name, aisle, buy_unit, is_staple, exclude, grams_per_cup').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) items.set(r.key, r as CatalogItem);
    if (!data || data.length < 1000) break;
  }
  catalogCache = { at: Date.now(), items };
  return items;
}

async function loadResolutions(patterns: string[]): Promise<Map<string, Resolution>> {
  const out = new Map<string, Resolution>();
  const unique = [...new Set(patterns)];
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await db.from('ingredient_resolutions')
      .select('pattern, item_key, factor, default_qty')
      .in('pattern', unique.slice(i, i + 200));
    if (error) throw error;
    for (const r of data ?? []) out.set(r.pattern, { ...r, factor: Number(r.factor), default_qty: r.default_qty === null ? null : Number(r.default_qty) });
  }
  return out;
}

// ---------- LLM resolution ----------

type Miss = { pattern: string; line: RecipeLine; amount: number | null; required?: { key: string; buy_unit: BuyUnit } };

type LlmItem = { key: string; name: string; aisle: string; buy_unit: string; qty: number | null; staple?: boolean; exclude?: boolean; grams_per_cup?: number | null };

const STOP = new Set(['fresh', 'dried', 'ground', 'large', 'small', 'medium', 'chopped', 'minced', 'sliced', 'whole', 'and', 'the', 'for', 'with']);

function candidateKeys(name: string, catalog: Map<string, CatalogItem>, limit = 6): CatalogItem[] {
  const words = normalizeIngredientName(name).split(/[\s,/-]+/).filter((w) => w.length >= 3 && !STOP.has(w)).map((w) => w.replace(/(es|s)$/, ''));
  if (!words.length) return [];
  const scored: [number, CatalogItem][] = [];
  for (const item of catalog.values()) {
    const k = item.key;
    const score = words.reduce((s, w) => s + (k.includes(w) ? 1 : 0), 0);
    if (score > 0) scored.push([score - k.length / 1000, item]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, it]) => it);
}

async function callLlm(misses: Miss[], catalog: Map<string, CatalogItem>): Promise<(LlmItem | null)[]> {
  if (!openai) throw new Error('OpenAI not configured');
  const input = misses.map((m, i) => ({
    i,
    line: lineText(m.line),
    amount: m.amount,
    unit: m.line.unit ?? null,
    existing: candidateKeys(m.line.name, catalog).map((c) => ({ key: c.key, buy_unit: c.buy_unit })),
    ...(m.required ? { required: m.required } : {}),
  }));
  const res = await openai.chat.completions.create({
    model: MODEL,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: GROCERY_RESOLVER_SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify(input) },
    ],
  });
  const parsed = JSON.parse(res.choices[0]?.message?.content ?? '{}');
  const items: unknown[] = Array.isArray(parsed.items) ? parsed.items : [];
  return misses.map((_, i) => {
    const it = items[i] as LlmItem | undefined;
    if (!it || typeof it.key !== 'string' || !it.key.trim()) return null;
    return it;
  });
}

function sanitize(it: LlmItem): LlmItem | null {
  const key = it.key.toLowerCase().trim().replace(/\s+/g, ' ');
  const buy = String(it.buy_unit ?? '').toLowerCase().trim();
  if (!key || !(BUY_UNITS as readonly string[]).includes(buy)) return null;
  const qty = typeof it.qty === 'number' && Number.isFinite(it.qty) && it.qty >= 0 ? it.qty : null;
  return {
    key,
    name: (it.name || key).toLowerCase().trim(),
    aisle: AISLES.has(it.aisle) ? it.aisle : 'other',
    buy_unit: buy,
    qty,
    staple: !!it.staple,
    exclude: !!it.exclude,
    grams_per_cup: typeof it.grams_per_cup === 'number' && it.grams_per_cup > 0 ? it.grams_per_cup : null,
  };
}

/** Resolve unseen patterns with the LLM and save them. Returns how many were saved. */
export async function resolveMisses(misses: Miss[], requestId = 'grocery'): Promise<number> {
  if (!misses.length) return 0;
  const catalog = await loadCatalog();
  let saved = 0;
  const retries: Miss[] = [];
  for (let i = 0; i < misses.length; i += BATCH) {
    const batch = misses.slice(i, i + BATCH);
    let results: (LlmItem | null)[];
    try {
      results = await callLlm(batch, catalog);
    } catch (err) {
      logger.error({ requestId, err }, 'grocery resolver LLM call failed');
      continue;
    }
    const newItems = new Map<string, CatalogItem>();
    const resolutions: (Resolution & { source: string; model: string })[] = [];
    batch.forEach((m, j) => {
      const raw = results[j];
      const it = raw && sanitize(raw);
      if (!it || it.qty === null) return;
      // An existing (or just-created) item wins: convert this answer into its buy unit.
      const existing = catalog.get(it.key) ?? newItems.get(it.key);
      const buyUnit = (existing?.buy_unit ?? it.buy_unit) as BuyUnit;
      const qty = convert(it.qty, it.buy_unit as BuyUnit, buyUnit);
      if (qty === null) {
        // e.g. "200 g flour" when flour is bought by the cup: ask again, requiring the item's unit.
        if (!m.required) retries.push({ ...m, required: { key: it.key, buy_unit: buyUnit } });
        else logger.warn({ requestId, pattern: m.pattern, key: it.key, from: it.buy_unit, to: buyUnit }, 'grocery resolver unit mismatch after retry, skipping');
        return;
      }
      if (!existing) {
        const volume = ['tsp', 'tbsp', 'cup', 'fl_oz', 'ml', 'l'].includes(buyUnit);
        newItems.set(it.key, { key: it.key, name: it.name, aisle: it.aisle, buy_unit: buyUnit, is_staple: !!it.staple, exclude: !!it.exclude, grams_per_cup: volume ? it.grams_per_cup ?? null : null });
      }
      resolutions.push({
        pattern: m.pattern,
        item_key: it.key,
        factor: m.amount ? qty / m.amount : 0,
        default_qty: m.amount ? null : qty,
        source: 'llm',
        model: MODEL,
      });
    });
    if (newItems.size) {
      const { error } = await db.from('grocery_items').upsert(
        [...newItems.values()].map((it) => ({ ...it, source: 'llm' })),
        { onConflict: 'key', ignoreDuplicates: true },
      );
      if (error) { logger.error({ requestId, err: error }, 'grocery_items insert failed'); continue; }
      for (const it of newItems.values()) catalog.set(it.key, it);
    }
    if (resolutions.length) {
      const { error } = await db.from('ingredient_resolutions').upsert(resolutions, { onConflict: 'pattern', ignoreDuplicates: true });
      if (error) { logger.error({ requestId, err: error }, 'ingredient_resolutions insert failed'); continue; }
      saved += resolutions.length;
    }
  }
  if (retries.length) saved += await resolveMisses(retries, requestId);
  return saved;
}

// ---------- main entry ----------

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> =>
  Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))]);

/**
 * Resolve recipe lines into shopping lines. Unseen ingredients get up to `budgetMs`
 * of LLM time; anything still unresolved shows as a plain fallback and resolves next time.
 */
export async function resolveRecipeLines(lines: RecipeLine[], opts: { budgetMs?: number; requestId?: string } = {}): Promise<ResolvedLine[]> {
  const { budgetMs = 3000, requestId } = opts;
  const withPattern = lines.map((line) => ({ line, ...patternFor(line) }));
  let resolutions = await loadResolutions(withPattern.map((w) => w.pattern));

  const missMap = new Map<string, Miss>();
  for (const w of withPattern) if (!resolutions.has(w.pattern) && !missMap.has(w.pattern)) missMap.set(w.pattern, { pattern: w.pattern, line: w.line, amount: w.amount });
  if (missMap.size && budgetMs > 0) {
    const r = await withTimeout(resolveMisses([...missMap.values()], requestId), budgetMs);
    if (r !== 'timeout' && r > 0) resolutions = await loadResolutions(withPattern.map((w) => w.pattern));
  }

  const catalog = await loadCatalog(missMap.size > 0);
  return withPattern.map(({ line, pattern, amount }) => {
    const source = { recipeId: line.recipeId, recipeTitle: line.recipeTitle, text: lineText(line) };
    const optional = isOptional(line);
    const res = resolutions.get(pattern);
    const item = res && catalog.get(res.item_key);
    if (res && item) return { item, qty: lineQty(amount, res), optional, source };
    // Fallback: plain name; keep the amount only if its unit is one we understand.
    const fb = fallbackItem(line);
    const unit = tokenAsBuyUnit(canonicalUnitToken(line.unit ?? null));
    if (unit) fb.buy_unit = unit;
    return { item: fb, qty: unit || !line.unit ? amount : null, optional, source };
  });
}

/**
 * Resolve a freshly parsed/remixed recipe's ingredients (and their suggested substitutions,
 * so swaps are ready too) while the user is already waiting. Never throws; capped by budget.
 */
export async function prewarmRecipe(recipe: any, requestId?: string, budgetMs = 4000): Promise<void> {
  try {
    const lines: RecipeLine[] = [];
    const add = (i: any) => {
      if (i?.name && typeof i.name === 'string') lines.push({ name: i.name, amount: i.amount, unit: i.unit, preparation: i.preparation, recipeId: '', recipeTitle: '' });
    };
    for (const g of recipe?.ingredientGroups ?? []) {
      for (const ing of g?.ingredients ?? []) {
        add(ing);
        for (const s of ing?.suggested_substitutions ?? []) add(s);
      }
    }
    if (lines.length) await resolveRecipeLines(lines, { budgetMs, requestId });
  } catch (err) {
    logger.warn({ requestId, err }, 'grocery prewarm failed (non-blocking)');
  }
}
