// Grocery list v2: catalog-backed list, pantry, checks and manual items. See _grocery_plan.md.
import { Router, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../lib/supabaseAdmin';
import logger from '../lib/logger';
import { AISLE_LABELS, aggregate, aisleRank, RecipeLine } from '../grocery/aggregate';
import { loadCatalog, resolveRecipeLines } from '../grocery/resolver';

const router = Router();
const db = supabaseAdmin as unknown as SupabaseClient;

const DEFAULT_PANTRY = [
  'salt', 'black pepper', 'olive oil', 'vegetable oil', 'all-purpose flour', 'sugar', 'baking soda',
  'baking powder', 'ground cumin', 'paprika', 'dried oregano', 'red pepper flakes', 'ground cinnamon',
];

function userIdFrom(req: Request): string | null {
  const id = (req.query.userId ?? req.body?.userId) as unknown;
  return typeof id === 'string' && id ? id : null;
}

function fail(res: Response, requestId: string, err: unknown, msg: string) {
  logger.error({ requestId, err }, msg);
  res.status(500).json({ error: msg });
}

/** Resolve free-text names (pantry entries, manual items) to catalog keys that exist. */
async function resolveNames(names: string[], budgetMs: number, requestId: string): Promise<(string | null)[]> {
  const lines: RecipeLine[] = names.map((name) => ({ name, amount: null, unit: null, recipeId: '', recipeTitle: '' }));
  const resolved = await resolveRecipeLines(lines, { budgetMs, requestId });
  const catalog = await loadCatalog();
  return resolved.map((r) => (catalog.has(r.item.key) ? r.item.key : null));
}

// ---------- list ----------

router.get('/list', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    const [miseQ, pantryQ, checksQ, manualQ] = await Promise.all([
      db.from('user_mise_recipes').select('id, prepared_recipe_data, title_override').eq('user_id', userId).eq('is_completed', false),
      db.from('user_pantry').select('item_key').eq('user_id', userId),
      db.from('user_grocery_checks').select('item_key, checked_qty').eq('user_id', userId),
      db.from('user_grocery_manual_items').select('id, text, item_key, is_checked, created_at').eq('user_id', userId).order('created_at'),
    ]);
    for (const q of [miseQ, pantryQ, checksQ, manualQ]) if (q.error) throw q.error;

    const recipes = (miseQ.data ?? []).map((m: any) => ({ id: m.id as string, title: (m.title_override || m.prepared_recipe_data?.title || 'Recipe') as string, data: m.prepared_recipe_data }));
    const lines: RecipeLine[] = [];
    for (const r of recipes) {
      for (const g of r.data?.ingredientGroups ?? []) {
        for (const ing of g.ingredients ?? []) {
          if (!ing?.name || typeof ing.name !== 'string' || ing.name.includes('(removed)') || ing.amount === 0) continue;
          lines.push({ name: ing.name, amount: ing.amount, unit: ing.unit, preparation: ing.preparation, recipeId: r.id, recipeTitle: r.title });
        }
      }
    }

    const resolved = await resolveRecipeLines(lines, { budgetMs: 3000, requestId });
    const pantry = new Set<string>((pantryQ.data ?? []).map((p: any) => p.item_key));
    const units = req.query.units === 'metric' || req.query.units === 'us' ? req.query.units : undefined;
    const { items, hiddenPantry } = aggregate(resolved, pantry, units);

    // File manual items that don't have an aisle yet (added since the last load).
    const manualRows = manualQ.data ?? [];
    const unfiled = manualRows.filter((m: any) => !m.item_key);
    if (unfiled.length) {
      const keys = await resolveNames(unfiled.map((m: any) => m.text), 2500, requestId);
      await Promise.all(unfiled.map((m: any, i: number) => {
        if (!keys[i]) return null;
        m.item_key = keys[i];
        return db.from('user_grocery_manual_items').update({ item_key: keys[i] }).eq('id', m.id);
      }));
    }

    const checks = new Map<string, number | null>((checksQ.data ?? []).map((c: any) => [c.item_key, c.checked_qty === null ? null : Number(c.checked_qty)]));
    const catalog = await loadCatalog();

    type Row = { id: string; kind: 'recipe' | 'manual'; key: string | null; name: string; qtyText: string; qty: number | null; optional: boolean; checked: boolean; sources: { recipeId: string; recipeTitle: string; text: string }[] };
    const bySection = new Map<string, Row[]>();
    const push = (aisle: string, row: Row) => { const a = bySection.get(aisle) ?? []; a.push(row); bySection.set(aisle, a); };

    for (const it of items) {
      const c = checks.get(it.key);
      // A check made for a smaller quantity no longer counts once more is needed.
      const checked = checks.has(it.key) && (c === null || c === undefined || it.qty === null || it.qty <= c + 1e-6);
      push(it.aisle, { id: `item:${it.key}`, kind: 'recipe', key: it.key, name: it.name, qtyText: it.qtyText, qty: it.qty, optional: it.optional, checked, sources: it.sources });
    }
    for (const m of manualRows) {
      const aisle = (m.item_key && catalog.get(m.item_key)?.aisle) || 'other';
      push(aisle, { id: `manual:${m.id}`, kind: 'manual', key: m.item_key, name: m.text, qtyText: '', qty: null, optional: false, checked: !!m.is_checked, sources: [] });
    }

    const sections = [...bySection.entries()]
      .sort(([a], [b]) => aisleRank(a) - aisleRank(b))
      .map(([aisle, rows]) => ({ aisle, label: AISLE_LABELS[aisle] ?? 'Other', items: rows }));

    // Forget checks for items no longer on the list.
    const live = new Set(items.map((i) => i.key));
    const stale = [...checks.keys()].filter((k) => !live.has(k));
    if (stale.length) await db.from('user_grocery_checks').delete().eq('user_id', userId).in('item_key', stale);

    res.json({ sections, hiddenPantryCount: hiddenPantry, recipes: recipes.map(({ id, title }) => ({ id, title })) });
  } catch (err) {
    fail(res, requestId, err, 'Failed to build grocery list');
  }
});

router.post('/check', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  const { key, checked, qty } = req.body ?? {};
  if (!userId || typeof key !== 'string') return res.status(400).json({ error: 'Missing userId or key' });
  const q = checked
    ? db.from('user_grocery_checks').upsert({ user_id: userId, item_key: key, checked_qty: typeof qty === 'number' ? qty : null, checked_at: new Date().toISOString() }, { onConflict: 'user_id,item_key' })
    : db.from('user_grocery_checks').delete().eq('user_id', userId).eq('item_key', key);
  const { error } = await q;
  if (error) return fail(res, requestId, error, 'Failed to update item');
  res.json({ ok: true });
});

router.delete('/checked', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  const [a, b] = await Promise.all([
    db.from('user_grocery_checks').delete().eq('user_id', userId),
    db.from('user_grocery_manual_items').update({ is_checked: false }).eq('user_id', userId).eq('is_checked', true),
  ]);
  if (a.error || b.error) return fail(res, requestId, a.error ?? b.error, 'Failed to uncheck items');
  res.json({ ok: true });
});

// ---------- manual items ----------

router.post('/manual', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!userId || !text) return res.status(400).json({ error: 'Missing userId or text' });
  try {
    // Save immediately; the aisle (item_key) is resolved by the next GET /list.
    const { data, error } = await db.from('user_grocery_manual_items').insert({ user_id: userId, text }).select('id').single();
    if (error) throw error;
    res.status(201).json({ id: data.id });
  } catch (err) {
    fail(res, requestId, err, 'Failed to add item');
  }
});

router.patch('/manual/:id', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  const { error } = await db.from('user_grocery_manual_items').update({ is_checked: !!req.body?.checked }).eq('id', req.params.id).eq('user_id', userId);
  if (error) return fail(res, requestId, error, 'Failed to update item');
  res.json({ ok: true });
});

router.delete('/manual/:id', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  const { error } = await db.from('user_grocery_manual_items').delete().eq('id', req.params.id).eq('user_id', userId);
  if (error) return fail(res, requestId, error, 'Failed to delete item');
  res.json({ ok: true });
});

// ---------- pantry ----------

async function pantryPayload(userId: string) {
  const { data, error } = await db.from('user_pantry').select('item_key').eq('user_id', userId);
  if (error) throw error;
  const catalog = await loadCatalog();
  const keys = new Set((data ?? []).map((r: any) => r.item_key as string));
  const toItem = (k: string) => { const c = catalog.get(k); return c ? { key: k, name: c.name, aisle: c.aisle } : { key: k, name: k, aisle: 'other' }; };
  const items = [...keys].map(toItem).sort((a, b) => a.name.localeCompare(b.name));
  const suggestions = [...catalog.values()]
    .filter((c) => c.is_staple && !c.exclude && !keys.has(c.key))
    .map((c) => ({ key: c.key, name: c.name, aisle: c.aisle }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 40);
  return { items, suggestions };
}

router.get('/pantry', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try { res.json(await pantryPayload(userId)); } catch (err) { fail(res, requestId, err, 'Failed to load pantry'); }
});

/** Add by catalog key, or by free text (resolved to a key). */
router.post('/pantry', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    let key: string | null = typeof req.body?.key === 'string' ? req.body.key : null;
    if (!key && typeof req.body?.text === 'string' && req.body.text.trim()) [key] = await resolveNames([req.body.text.trim()], 4000, requestId);
    if (!key) return res.status(422).json({ error: "Couldn't recognise that item. Try a simpler name." });
    const { error } = await db.from('user_pantry').upsert({ user_id: userId, item_key: key }, { onConflict: 'user_id,item_key', ignoreDuplicates: true });
    if (error) throw error;
    res.json(await pantryPayload(userId));
  } catch (err) {
    fail(res, requestId, err, 'Failed to add to pantry');
  }
});

router.delete('/pantry/:key', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  const { error } = await db.from('user_pantry').delete().eq('user_id', userId).eq('item_key', req.params.key);
  if (error) return fail(res, requestId, error, 'Failed to remove from pantry');
  try { res.json(await pantryPayload(userId)); } catch (err) { fail(res, requestId, err, 'Failed to load pantry'); }
});

/**
 * One-time setup. Only acts when the user's pantry is empty: imports their old on-device
 * "leave out of groceries" list if given, otherwise the default pantry.
 */
router.post('/pantry/init', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const userId = userIdFrom(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    const { count, error } = await db.from('user_pantry').select('item_key', { count: 'exact', head: true }).eq('user_id', userId);
    if (error) throw error;
    if (!count) {
      const legacy: string[] = Array.isArray(req.body?.names) ? req.body.names.filter((n: unknown) => typeof n === 'string' && n.trim()) : [];
      const names = legacy.length ? legacy : DEFAULT_PANTRY;
      const keys = [...new Set((await resolveNames(names, 8000, requestId)).filter((k): k is string => !!k))];
      if (keys.length) {
        const { error: insErr } = await db.from('user_pantry').upsert(keys.map((k) => ({ user_id: userId, item_key: k })), { onConflict: 'user_id,item_key', ignoreDuplicates: true });
        if (insErr) throw insErr;
      }
    }
    res.json(await pantryPayload(userId));
  } catch (err) {
    fail(res, requestId, err, 'Failed to set up pantry');
  }
});

/** Catalog search for the pantry screen. */
router.get('/search', async (req: Request, res: Response) => {
  const requestId = (req as any).id;
  const q = typeof req.query.q === 'string' ? req.query.q.toLowerCase().trim() : '';
  if (q.length < 2) return res.json({ items: [] });
  try {
    const catalog = await loadCatalog();
    const items = [...catalog.values()]
      .filter((c) => !c.exclude && (c.key.includes(q) || c.name.includes(q)))
      .sort((a, b) => Number(!a.key.startsWith(q)) - Number(!b.key.startsWith(q)) || a.key.length - b.key.length)
      .slice(0, 20)
      .map((c) => ({ key: c.key, name: c.name, aisle: c.aisle }));
    res.json({ items });
  } catch (err) {
    fail(res, requestId, err, 'Search failed');
  }
});

export default router;
