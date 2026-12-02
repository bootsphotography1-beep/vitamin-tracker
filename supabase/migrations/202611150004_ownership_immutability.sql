-- Ownership transitivity + snapshot immutability hardening.
-- Additive migration; safe to run after 202611150003_rls.sql.

-- Composite uniqueness needed for composite foreign keys.
alter table public.diary_days
  add constraint diary_days_owner_id_id_key unique (owner_id, id);

-- diary_entries must belong to a day owned by the same owner.
alter table public.diary_entries
  add constraint diary_entries_owner_day_fk
  foreign key (owner_id, diary_day_id) references public.diary_days (owner_id, id) on delete cascade;

-- diary_day_totals must belong to a day owned by the same owner.
alter table public.diary_day_totals
  add constraint diary_day_totals_owner_day_fk
  foreign key (owner_id, diary_day_id) references public.diary_days (owner_id, id) on delete cascade;

-- recommendation_responses day reference must belong to same owner when present.
alter table public.recommendation_responses
  add constraint recommendation_responses_owner_day_fk
  foreign key (owner_id, diary_day_id) references public.diary_days (owner_id, id) on delete set null;

-- Trigger: validate custom-food ownership and catalogue existence for polymorphic food_ref_id.
create or replace function public.validate_diary_entry_food_ref()
returns trigger
language plpgsql
as $$
begin
  if new.food_ref_type = 'custom' then
    if new.food_ref_id is null then
      raise exception 'custom food_ref_id required' using errcode = '23503';
    end if;
    if not exists (
      select 1 from public.custom_foods cf
      where cf.id = new.food_ref_id and cf.owner_id = new.owner_id
    ) then
      raise exception 'custom food not owned by entry owner' using errcode = '23503';
    end if;
  elsif new.food_ref_type = 'catalogue' then
    if new.food_ref_id is not null and not exists (
      select 1 from public.foods f where f.id = new.food_ref_id
    ) then
      raise exception 'catalogue food not found' using errcode = '23503';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists diary_entries_validate_food_ref on public.diary_entries;
create trigger diary_entries_validate_food_ref
  before insert or update on public.diary_entries
  for each row execute function public.validate_diary_entry_food_ref();

-- Trigger: immutable snapshot / provenance columns cannot be changed after insert.
create or replace function public.diary_entries_immutable_snapshot()
returns trigger
language plpgsql
as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.diary_day_id is distinct from old.diary_day_id
     or new.client_entry_id is distinct from old.client_entry_id
     or new.food_ref_type is distinct from old.food_ref_type
     or new.food_ref_id is distinct from old.food_ref_id
     or new.food_name is distinct from old.food_name
     or new.food_qualifier is distinct from old.food_qualifier
     or new.food_source is distinct from old.food_source
     or new.fdc_id is distinct from old.fdc_id
     or new.catalogue_version is distinct from old.catalogue_version
     or new.per_100g_snapshot is distinct from old.per_100g_snapshot
     or new.servings_snapshot is distinct from old.servings_snapshot then
    raise exception 'immutable snapshot/provenance columns cannot be modified' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists diary_entries_immutable_snapshot on public.diary_entries;
create trigger diary_entries_immutable_snapshot
  before update on public.diary_entries
  for each row execute function public.diary_entries_immutable_snapshot();
