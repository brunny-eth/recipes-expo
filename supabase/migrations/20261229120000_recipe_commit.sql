-- Phase 2 of the data-layer plan: one way to save a recipe edit (see _data_layer_plan.md).
-- 1. Forks (user-modified recipes) get an owner, so a user only ever edits their own copy.
--    Copies of shared folders point at the same fork rows; without an owner, one person's
--    edit changed everyone's copy.
-- 2. commit_recipe_edit() applies a save (patch-or-fork + folder entry + Prep entry) in one
--    transaction. The server decides what to do; this function only performs it.
-- Additive: one nullable column, one index, one function. Nothing is dropped or rewritten
-- except the backfill of the new column.

begin;

alter table public.processed_recipes_cache
  add column if not exists owner_user_id uuid references auth.users(id) on delete set null;

create index if not exists processed_recipes_cache_owner_idx
  on public.processed_recipes_cache (owner_user_id) where owner_user_id is not null;

-- Backfill: a fork belongs to a user when exactly one user references it (folders or Prep).
-- Forks referenced by several users stay ownerless: anyone who edits one gets their own copy.
with refs as (
  select base_recipe_id as recipe_id, user_id from public.user_saved_recipes where base_recipe_id is not null and user_id is not null
  union
  select original_recipe_id, user_id from public.user_mise_recipes
),
single_owner as (
  select recipe_id, min(user_id::text)::uuid as user_id
  from refs
  group by recipe_id
  having count(distinct user_id) = 1
)
update public.processed_recipes_cache p
set owner_user_id = s.user_id
from single_owner s
where p.id = s.recipe_id
  and p.is_user_modified = true
  and p.owner_user_id is null;

-- p_plan (built by server/recipes/commitPlan.ts):
-- {
--   "recipe": {"type":"patch","id":123,"data":{...}} | {"type":"fork","parentId":123,"data":{...}} | {"type":"none","id":123},
--   "saved":  {"type":"retarget","savedId":"uuid","folderId":5|null,"title":"..","appliedChanges":{..}}
--           | {"type":"insert","folderId":5,"title":"..","appliedChanges":{..}} | {"type":"none"},
--   "mise":   {"miseId":7,"data":{...},"title":"..","finalYield":".."} | null
-- }
-- Returns {"recipeId":..,"savedId":..,"miseId":..,"forked":bool}
create or replace function public.commit_recipe_edit(p_user_id uuid, p_plan jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_recipe   jsonb := p_plan->'recipe';
  v_saved    jsonb := coalesce(p_plan->'saved', '{"type":"none"}'::jsonb);
  v_mise     jsonb := p_plan->'mise';
  v_target   bigint;
  v_saved_id uuid;
  v_folder   bigint;
  v_rows     int;
begin
  if p_user_id is null then
    raise exception 'missing user' using errcode = '22023';
  end if;

  -- 1. The recipe itself
  if v_recipe->>'type' = 'patch' then
    v_target := (v_recipe->>'id')::bigint;
    update processed_recipes_cache
       set recipe_data = (v_recipe->'data') || jsonb_build_object('id', v_target),
           updated_at = now()
     where id = v_target and owner_user_id = p_user_id and is_user_modified = true;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'recipe not owned' using errcode = 'P0002';
    end if;
  elsif v_recipe->>'type' = 'fork' then
    insert into processed_recipes_cache (url, recipe_data, parent_recipe_id, source_type, is_user_modified, owner_user_id)
    values (gen_random_uuid()::text, v_recipe->'data', (v_recipe->>'parentId')::bigint, 'user_modified', true, p_user_id)
    returning id into v_target;
    update processed_recipes_cache
       set recipe_data = recipe_data || jsonb_build_object('id', v_target)
     where id = v_target;
  elsif v_recipe->>'type' = 'none' then
    v_target := (v_recipe->>'id')::bigint;
  else
    raise exception 'bad recipe action' using errcode = '22023';
  end if;

  -- 2. The folder entry
  v_folder := nullif(v_saved->>'folderId', '')::bigint;
  if v_folder is not null then
    perform 1 from user_saved_folders where id = v_folder and user_id = p_user_id;
    if not found then
      raise exception 'folder not found' using errcode = 'P0002';
    end if;
  end if;

  if v_saved->>'type' = 'retarget' then
    update user_saved_recipes
       set base_recipe_id  = v_target,
           title_override  = coalesce(v_saved->>'title', title_override),
           applied_changes = coalesce(v_saved->'appliedChanges', applied_changes),
           folder_id       = coalesce(v_folder, folder_id)
     where id = (v_saved->>'savedId')::uuid and user_id = p_user_id
    returning id into v_saved_id;
    if v_saved_id is null then
      raise exception 'saved recipe not found' using errcode = 'P0002';
    end if;
  elsif v_saved->>'type' = 'insert' then
    if v_folder is null then
      raise exception 'folder required' using errcode = '22023';
    end if;
    insert into user_saved_recipes (user_id, base_recipe_id, folder_id, title_override, applied_changes)
    values (p_user_id, v_target, v_folder, v_saved->>'title', coalesce(v_saved->'appliedChanges', '{}'::jsonb))
    returning id into v_saved_id;
  end if;

  -- 3. The Prep entry (now based on the saved recipe, with no extra changes on top)
  if v_mise is not null and jsonb_typeof(v_mise) = 'object' then
    update user_mise_recipes
       set original_recipe_id   = v_target,
           prepared_recipe_data = (v_mise->'data') || jsonb_build_object('id', v_target),
           applied_changes      = '{}'::jsonb,
           title_override       = coalesce(v_mise->>'title', title_override),
           final_yield          = coalesce(v_mise->>'finalYield', final_yield),
           updated_at           = now()
     where id = (v_mise->>'miseId')::bigint and user_id = p_user_id;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'prep recipe not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object(
    'recipeId', v_target,
    'savedId',  v_saved_id,
    'miseId',   (v_mise->>'miseId')::bigint,
    'forked',   v_recipe->>'type' = 'fork'
  );
end;
$$;

-- Only the server (service role) may call it; it trusts p_user_id.
revoke all on function public.commit_recipe_edit(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_recipe_edit(uuid, jsonb) to service_role;

commit;
