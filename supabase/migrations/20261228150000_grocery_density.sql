-- Density for solids bought by volume (flour, sugar, butter, rice…), so the metric grocery
-- list can show grams instead of millilitres. Null for liquids and count/weight items.
alter table public.grocery_items add column if not exists grams_per_cup numeric check (grams_per_cup > 0);
