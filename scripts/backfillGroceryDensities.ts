// Fills grocery_items.grams_per_cup for solids bought by volume (so metric lists show grams).
//   npx vite-node scripts/backfillGroceryDensities.ts
import 'dotenv/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../server/lib/supabaseAdmin';
import { openai } from '../server/lib/clients';

const db = supabaseAdmin as unknown as SupabaseClient;
const VOLUME = ['tsp', 'tbsp', 'cup', 'fl_oz', 'ml', 'l'];

async function main() {
  const { data, error } = await db.from('grocery_items').select('key, name, aisle, buy_unit, grams_per_cup').in('buy_unit', VOLUME).is('grams_per_cup', null).limit(2000);
  if (error) throw error;
  const items = data ?? [];
  console.log(`volume items without density: ${items.length}`);
  let updated = 0;
  for (let i = 0; i < items.length; i += 150) {
    const chunk = items.slice(i, i + 150);
    const res = await openai!.chat.completions.create({
      model: 'gpt-4o', temperature: 0, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `For each grocery item (key | aisle), give grams per US cup if it is a solid, powder, grain or thick paste that metric cooks weigh (flour 125, sugar 200, brown sugar 220, powdered sugar 120, butter 227, rice 185, bulgur 140, oats 90, grated parmesan 100, honey 340, peanut butter 250, chocolate chips 170, nuts ~140). Use null for liquids (milk, cream, broth, stock, oil, vinegar, wine, juice, sauces, syrups other than honey) and anything not weighed. Return JSON {"items":[{"key": string, "grams_per_cup": number | null}]}.` },
        { role: 'user', content: chunk.map((c: any) => `${c.key} | ${c.aisle}`).join('\n') },
      ],
    });
    const out = JSON.parse(res.choices[0]?.message?.content ?? '{}').items ?? [];
    for (const o of out) {
      if (typeof o?.key !== 'string' || typeof o.grams_per_cup !== 'number' || !(o.grams_per_cup > 0 && o.grams_per_cup < 1000)) continue;
      const { error: e } = await db.from('grocery_items').update({ grams_per_cup: o.grams_per_cup }).eq('key', o.key);
      if (!e) updated++;
    }
    console.log(`chunk ${i / 150 + 1}: ${updated} updated so far`);
  }
  console.log(`done: ${updated} items got a density`);
}
main().catch((e) => { console.error(e); process.exit(1); });
