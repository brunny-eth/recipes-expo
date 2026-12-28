-- Grocery catalog + per-user grocery state (see _grocery_plan.md).
-- Additive only: creates new tables; does not modify or drop anything existing.
-- All tables are read/written by the server (service role) only, so RLS is
-- enabled with no policies (= no direct client access).

begin;

-- 1. Catalog: one row per shopping item ("lemons", "olive oil", "chickpeas").
create table public.grocery_items (
  key         text primary key,                 -- canonical id: 'lemon', 'olive oil', 'chickpeas'
  name        text not null,                    -- display name: 'lemons', 'olive oil'
  aisle       text not null default 'other'
              check (aisle in ('produce','meat_seafood','dairy_eggs','bakery','pantry','spices',
                               'frozen','canned_jarred','condiments','beverages','other')),
  buy_unit    text not null
              check (buy_unit in ('each','bunch','head','clove','package',
                                  'tsp','tbsp','cup','fl_oz','ml','l',
                                  'oz','lb','g','kg')),
  is_staple   boolean not null default false,   -- suggested for the default pantry
  exclude     boolean not null default false,   -- never on a list (water, ice)
  source      text not null default 'llm' check (source in ('llm','seed','manual')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 2. Saved answers: recipe-line pattern -> catalog item + conversion into the item's buy_unit.
--    qty on the list = amount * factor, or default_qty when the line has no usable amount.
create table public.ingredient_resolutions (
  pattern     text primary key,                 -- normalized 'name|unit|' or 'name||vague'
  item_key    text not null references public.grocery_items(key) on update cascade on delete cascade,
  factor      numeric not null check (factor >= 0),
  default_qty numeric check (default_qty >= 0),
  source      text not null default 'llm' check (source in ('llm','seed','manual')),  -- 'manual' rows are never overwritten
  model       text,
  created_at  timestamptz not null default now()
);
create index ingredient_resolutions_item_key_idx on public.ingredient_resolutions (item_key);

-- 3. Pantry: items a user always has; left off their grocery list.
create table public.user_pantry (
  user_id     uuid not null references auth.users(id) on delete cascade,
  item_key    text not null references public.grocery_items(key) on update cascade on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, item_key)
);

-- 4. Checked state, keyed by catalog item. checked_qty lets an item un-tick
--    when a newly added recipe raises the quantity needed.
create table public.user_grocery_checks (
  user_id     uuid not null references auth.users(id) on delete cascade,
  item_key    text not null references public.grocery_items(key) on update cascade on delete cascade,
  checked_qty numeric,
  checked_at  timestamptz not null default now(),
  primary key (user_id, item_key)
);

-- 5. Manually added grocery items (moved off-device so they sync and clear on sign-out).
create table public.user_grocery_manual_items (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  text        text not null,                    -- what the user typed
  item_key    text references public.grocery_items(key) on update cascade on delete set null,
  qty         numeric,
  is_checked  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index user_grocery_manual_items_user_idx on public.user_grocery_manual_items (user_id);

alter table public.grocery_items             enable row level security;
alter table public.ingredient_resolutions    enable row level security;
alter table public.user_pantry               enable row level security;
alter table public.user_grocery_checks       enable row level security;
alter table public.user_grocery_manual_items enable row level security;

commit;
