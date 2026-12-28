// Consolidates the grocery catalog after seeding: merges duplicate items and fixes aisles/units/names.
//   npx vite-node scripts/reviewGroceryCatalog.ts --propose  > writes scripts/.grocery-review.json
//   npx vite-node scripts/reviewGroceryCatalog.ts --apply    < applies that file (edit it first if needed)
import 'dotenv/config';
import fs from 'fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../server/lib/supabaseAdmin';
import { openai } from '../server/lib/clients';
import { loadCatalog, resolveMisses } from '../server/grocery/resolver';
import { BUY_UNITS, BuyUnit, convert } from '../server/grocery/units';
import { GROCERY_RESOLVER_SYSTEM_PROMPT } from '../server/grocery/prompt';
import type { RecipeLine } from '../server/grocery/aggregate';

const db = supabaseAdmin as unknown as SupabaseClient;
const FILE = 'scripts/.grocery-review.json';

type Item = { key: string; name: string; aisle: string; buy_unit: BuyUnit; is_staple: boolean; exclude: boolean };
type Fix = { key: string; name?: string; aisle?: string; buy_unit?: BuyUnit; is_staple?: boolean; exclude?: boolean };
type Review = { merges: { from: string; to: string }[]; fixes: Fix[] };

async function allResolutions() {
  const rows: { pattern: string; item_key: string; factor: number; default_qty: number | null; source: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('ingredient_resolutions').select('pattern, item_key, factor, default_qty, source').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []).map((r: any) => ({ ...r, factor: Number(r.factor), default_qty: r.default_qty === null ? null : Number(r.default_qty) })));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function ask(system: string, user: string): Promise<any> {
  const res = await openai!.chat.completions.create({
    model: 'gpt-4o', temperature: 0, response_format: { type: 'json_object' }, max_tokens: 16000,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  });
  return JSON.parse(res.choices[0]?.message?.content ?? '{}');
}

async function propose() {
  const catalog = [...(await loadCatalog(true)).values()] as Item[];
  const uses = new Map<string, number>();
  for (const r of await allResolutions()) uses.set(r.item_key, (uses.get(r.item_key) ?? 0) + 1);
  const keys = new Set(catalog.map((c) => c.key));

  // 1. Merges: one global pass over keys so duplicates far apart alphabetically are caught.
  const mergeSystem = `You clean up a grocery shopping catalog. You get a list of item keys with how often each is used.
Find keys that are the SAME product a shopper would buy (duplicates, synonyms, plural/singular, regional names): e.g. "purple cabbage"→"red cabbage", "chili flakes"→"red pepper flakes", "scallion"→"green onion", "ground cumin"→"cumin".
Do NOT merge different products: fresh vs dried herbs, red onion vs onion, canned vs fresh, chicken broth vs vegetable broth, different cheeses.
Merge into the most common/clearest key that already exists in the list. Return JSON {"merges":[{"from": key, "to": key}]} — only real duplicates.`;
  // Group keys sharing a significant word, so likely duplicates are reviewed side by side
  // in small calls. Known synonym pairs that share no word are seeded into one group.
  const STOPW = new Set(['fresh', 'dried', 'ground', 'large', 'small', 'whole', 'and', 'with', 'red', 'green', 'white', 'black', 'yellow']);
  const groups = new Map<string, string[]>();
  for (const c of catalog) {
    for (const w of c.key.split(/[\s-]+/)) {
      const t = w.replace(/(es|s)$/, '');
      if (t.length < 3 || STOPW.has(w)) continue;
      const g = groups.get(t) ?? []; g.push(c.key); groups.set(t, g);
    }
  }
  const synonymSeeds = [['scallion', 'green onion'], ['cilantro', 'coriander'], ['chili flakes', 'red pepper flakes', 'crushed red pepper'], ['garbanzo bean', 'chickpeas'], ['purple cabbage', 'red cabbage']];
  const clusters = [...groups.values()].filter((g) => g.length > 1 && g.length <= 40);
  for (const s of synonymSeeds) { const present = s.filter((k) => keys.has(k)); if (present.length > 1) clusters.push(present); }
  const seen = new Set<string>();
  const uniqueClusters = clusters.filter((g) => { const id = [...g].sort().join('|'); if (seen.has(id)) return false; seen.add(id); return true; });

  const raw: { from: string; to: string }[] = [];
  let batch: string[][] = [], size = 0;
  const flush = async () => {
    if (!batch.length) return;
    const text = batch.map((g, i) => `Group ${i + 1}:\n` + g.map((k) => `${k} (${uses.get(k) ?? 0})`).join('\n')).join('\n\n');
    const m = await ask(mergeSystem + '\nOnly merge keys within the same group. Most groups have NO duplicates — return few merges.', text);
    raw.push(...(m.merges ?? []));
    batch = []; size = 0;
  };
  for (const g of uniqueClusters) { batch.push(g); size += g.length; if (size >= 200) await flush(); }
  await flush();

  // Resolve chains (a→b, b→c ⇒ a→c), drop cycles and self-merges.
  const to = new Map<string, string>();
  for (const x of raw) if (x && x.from !== x.to && keys.has(x.from) && keys.has(x.to) && !to.has(x.from)) to.set(x.from, x.to);
  const final = (k: string) => { const path = new Set([k]); let cur = k; while (to.has(cur)) { cur = to.get(cur)!; if (path.has(cur)) return null; path.add(cur); } return cur; };
  const merges = [...to.keys()].map((from) => ({ from, to: final(from) })).filter((x): x is { from: string; to: string } => !!x.to && x.to !== x.from);
  console.log(`merge clusters ${uniqueClusters.length} · merges ${merges.length}`);

  // 2. Attribute fixes, in chunks, using the resolver's own rules.
  const fixSystem = `${GROCERY_RESOLVER_SYSTEM_PROMPT}

TASK NOW: review existing catalog items against the rules above. Input lines are "key | name | aisle | buy_unit | staple | exclude".
Return {"fixes":[{"key": key, ...only the fields that are wrong: "name", "aisle", "buy_unit", "is_staple", "exclude"}]}. Omit items that are already right. Be conservative.`;
  const fixes: Fix[] = [];
  const merged = new Set(merges.map((x: any) => x.from));
  const rest = catalog.filter((c) => !merged.has(c.key));
  for (let i = 0; i < rest.length; i += 250) {
    const chunk = rest.slice(i, i + 250).map((c) => `${c.key} | ${c.name} | ${c.aisle} | ${c.buy_unit} | ${c.is_staple} | ${c.exclude}`).join('\n');
    const f = await ask(fixSystem, chunk);
    for (const fx of f.fixes ?? []) {
      if (!keys.has(fx.key)) continue;
      if (fx.buy_unit && !(BUY_UNITS as readonly string[]).includes(fx.buy_unit)) delete fx.buy_unit;
      fixes.push(fx);
    }
    console.log(`fixes chunk ${i / 250 + 1}: ${fixes.length} total`);
  }
  const review: Review = { merges, fixes };
  fs.writeFileSync(FILE, JSON.stringify(review, null, 1));
  console.log(`items ${catalog.length} · merges ${merges.length} · fixes ${fixes.length} → ${FILE}`);
}

/** Rebuild a representative line from a pattern ("name|unit|v") so it can be re-resolved. */
function lineFromPattern(pattern: string): { line: RecipeLine; amount: number | null } {
  const [name, unit, vague] = pattern.split('|');
  const amount = vague ? null : 1;
  return { line: { name, amount, unit: unit || null, recipeId: '', recipeTitle: '' }, amount };
}

async function apply() {
  const review: Review = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const catalog = (await loadCatalog(true)) as Map<string, Item>;
  const resolutions = await allResolutions();
  const byKey = new Map<string, typeof resolutions>();
  for (const r of resolutions) { const a = byKey.get(r.item_key) ?? []; a.push(r); byKey.set(r.item_key, a); }
  const toReresolve: string[] = [];

  // Re-point a key's resolutions to a new unit (or key); unconvertible ones get re-resolved.
  async function repoint(fromKey: string, toKey: string, fromUnit: BuyUnit, toUnit: BuyUnit) {
    for (const r of byKey.get(fromKey) ?? []) {
      const ratio = convert(1, fromUnit, toUnit);
      if (ratio === null) {
        if (r.source !== 'manual') { await db.from('ingredient_resolutions').delete().eq('pattern', r.pattern); toReresolve.push(r.pattern); }
        continue;
      }
      const { error } = await db.from('ingredient_resolutions').update({
        item_key: toKey, factor: r.factor * ratio, default_qty: r.default_qty === null ? null : r.default_qty * ratio,
      }).eq('pattern', r.pattern);
      if (error) throw error;
    }
  }

  for (const { from, to } of review.merges) {
    const a = catalog.get(from), b = catalog.get(to);
    if (!a || !b) continue;
    await repoint(from, to, a.buy_unit, b.buy_unit);
    for (const table of ['user_pantry', 'user_grocery_checks']) {
      const { data } = await db.from(table).select('user_id').eq('item_key', from);
      for (const row of data ?? []) {
        await db.from(table).upsert({ user_id: (row as any).user_id, item_key: to }, { onConflict: 'user_id,item_key', ignoreDuplicates: true });
      }
    }
    await db.from('user_grocery_manual_items').update({ item_key: to }).eq('item_key', from);
    await db.from('grocery_items').delete().eq('key', from);
    console.log(`merged ${from} → ${to}`);
  }

  for (const fx of review.fixes) {
    const cur = catalog.get(fx.key);
    if (!cur || review.merges.some((m) => m.from === fx.key)) continue;
    if (fx.buy_unit && fx.buy_unit !== cur.buy_unit) await repoint(fx.key, fx.key, cur.buy_unit, fx.buy_unit);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const f of ['name', 'aisle', 'buy_unit', 'is_staple', 'exclude'] as const) if (fx[f] !== undefined) patch[f] = fx[f];
    const { error } = await db.from('grocery_items').update(patch).eq('key', fx.key);
    if (error) console.error(`fix ${fx.key} failed: ${error.message}`);
  }

  if (toReresolve.length) {
    await loadCatalog(true);
    const saved = await resolveMisses(toReresolve.map((p) => ({ pattern: p, ...lineFromPattern(p) })), 'review');
    console.log(`re-resolved ${saved}/${toReresolve.length} patterns whose unit family changed`);
  }
  console.log(`applied ${review.merges.length} merges, ${review.fixes.length} fixes`);
}

const mode = process.argv[2];
(mode === '--apply' ? apply() : mode === '--propose' ? propose() : Promise.reject(new Error('use --propose or --apply')))
  .catch((e) => { console.error(e); process.exit(1); });
