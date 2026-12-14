create table if not exists public.admin_website_event_publications (
  owner_id uuid not null references auth.users (id) on delete cascade,
  event_key text not null
    check (event_key in (
      'valentines-day',
      'easter',
      'mothers-day',
      'fathers-day',
      'thanksgiving',
      'christmas'
    )),
  published_at timestamptz not null default now(),
  primary key (owner_id, event_key)
);

alter table public.admin_website_event_publications enable row level security;
revoke all on public.admin_website_event_publications from anon, authenticated;
grant select, insert, update on public.admin_website_event_publications to authenticated;

drop policy if exists "Owners manage their website event publications"
  on public.admin_website_event_publications;
create policy "Owners manage their website event publications"
  on public.admin_website_event_publications for all to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create or replace function public.publish_website_event_menu(
  p_event_key text,
  p_product_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in before publishing an event menu.';
  end if;

  if p_event_key not in (
    'valentines-day',
    'easter',
    'mothers-day',
    'fathers-day',
    'thanksgiving',
    'christmas'
  ) then
    raise exception 'Choose a supported website event.';
  end if;

  if p_product_ids is null or cardinality(p_product_ids) = 0 then
    raise exception 'Select at least one catalog item before publishing.';
  end if;

  if not exists (
    select 1
    from public.admin_event_settings as settings
    where settings.owner_id = auth.uid()
      and settings.active_event = p_event_key
  ) then
    raise exception 'Select this event in Settings before publishing its menu.';
  end if;

  if exists (
    select 1
    from unnest(p_product_ids) as selected(product_id)
    left join public.admin_products as product
      on product.id = selected.product_id
      and product.owner_id = auth.uid()
    where product.id is null
  ) then
    raise exception 'One or more selected catalog items are unavailable.';
  end if;

  update public.admin_products as product
  set website_event_keys = case
    when product.id = any(p_product_ids) then
      case
        when p_event_key = any(product.website_event_keys)
          then product.website_event_keys
        else array_append(product.website_event_keys, p_event_key)
      end
    else array_remove(product.website_event_keys, p_event_key)
  end
  where product.owner_id = auth.uid();

  insert into public.admin_website_event_publications (owner_id, event_key)
  values (auth.uid(), p_event_key)
  on conflict (owner_id, event_key)
  do update set published_at = now();
end;
$$;

revoke all on function public.publish_website_event_menu(text, uuid[]) from public, anon;
grant execute on function public.publish_website_event_menu(text, uuid[]) to authenticated;

create or replace view public.admin_website_catalog
with (security_invoker = true)
as
select
  product.id,
  product.owner_id,
  product.name,
  product.unit_price,
  product.discount_type,
  product.discount_value,
  product.discount_ends_on,
  product.pricing_options,
  product.website_event_keys,
  settings.active_event as event_key,
  windows.starts_on,
  windows.ends_on
from public.admin_products as product
join public.admin_event_settings as settings
  on settings.owner_id = product.owner_id
join public.admin_event_windows as windows
  on windows.owner_id = settings.owner_id
  and windows.event_key = settings.active_event
join public.admin_website_event_publications as publication
  on publication.owner_id = settings.owner_id
  and publication.event_key = settings.active_event
where product.website_event_keys @> array[settings.active_event]::text[]
  and current_date between windows.starts_on and windows.ends_on
  and publication.published_at is not null;

comment on view public.admin_website_catalog is
  'Published website menu items for the owner active event, returned only within that event date window.';
