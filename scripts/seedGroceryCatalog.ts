// Seeds the grocery catalog (grocery_items + ingredient_resolutions) from every ingredient
// in processed_recipes_cache and user_mise_recipes.
//   npx vite-node scripts/seedGroceryCatalog.ts [--dry-run] [--limit N] [--concurrency 4]
// Most frequent patterns go first and sequentially, so later batches reuse their keys.
import 'dotenv/config';
import { supabaseAdmin } from '../server/lib/supabaseAdmin';
import { patternFor, RecipeLine } from '../server/grocery/aggregate';
import { resolveMisses } from '../server/grocery/resolver';

const args = process.argv.slice(2);
const flag = (name: string, def: number) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const DRY = args.includes('--dry-run');
const LIMIT = flag('--limit', Infinity);
const CONCURRENCY = flag('--concurrency', 4);
const WARMUP = 400; // top patterns resolved sequentially first

type Row = { recipe_data?: any; prepared_recipe_data?: any };

async function fetchAll(table: string, column: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await (supabaseAdmin as any).from(table).select(column).range(from, from + 499);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 500) break;
  }
  return rows;
}

async function main() {
  const recipes = [
    ...(await fetchAll('processed_recipes_cache', 'recipe_data')).map((r) => r.recipe_data),
    ...(await fetchAll('user_mise_recipes', 'prepared_recipe_data')).map((r) => r.prepared_recipe_data),
  ].filter(Boolean);

  const counts = new Map<string, { n: number; line: RecipeLine; amount: number | null }>();
  for (const r of recipes) {
    for (const g of r.ingredientGroups ?? []) {
      for (const ing of g.ingredients ?? []) {
        if (!ing?.name || typeof ing.name !== 'string') continue;
        const line: RecipeLine = { name: ing.name, amount: ing.amount, unit: ing.unit, preparation: ing.preparation, recipeId: '', recipeTitle: r.title ?? '' };
        const { pattern, amount } = patternFor(line);
        const c = counts.get(pattern);
        if (c) c.n++; else counts.set(pattern, { n: 1, line, amount });
      }
    }
  }

  const have = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (supabaseAdmin as any).from('ingredient_resolutions').select('pattern').range(from, from + 999);
    if (error) throw error;
    for (const e of data ?? []) have.add(e.pattern);
    if (!data || data.length < 1000) break;
  }
  const todo = [...counts.entries()].filter(([p]) => !have.has(p)).sort((a, b) => b[1].n - a[1].n).slice(0, LIMIT)
    .map(([pattern, v]) => ({ pattern, line: v.line, amount: v.amount }));

  console.log(`recipes ${recipes.length} · distinct patterns ${counts.size} · already resolved ${have.size} · to resolve ${todo.length}`);
  if (DRY) return;

  const t0 = Date.now();
  let saved = 0;
  const warm = todo.slice(0, WARMUP), rest = todo.slice(WARMUP);
  saved += await resolveMisses(warm, 'seed-warmup');
  console.log(`warmup: ${saved}/${warm.length} in ${Math.round((Date.now() - t0) / 1000)}s`);

  const CHUNK = 40;
  const chunks: typeof rest[] = [];
  for (let i = 0; i < rest.length; i += CHUNK) chunks.push(rest.slice(i, i + CHUNK));
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < chunks.length) {
      const c = chunks[next++];
      const n = await resolveMisses(c, 'seed'); // (not `saved += await …`: that loses updates across workers)
      saved += n;
      if (++done % 10 === 0) console.log(`  ${done}/${chunks.length} chunks · saved ${saved} · ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }));
  console.log(`done: saved ${saved}/${todo.length} in ${Math.round((Date.now() - t0) / 1000)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
