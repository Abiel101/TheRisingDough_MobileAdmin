create table if not exists public.admin_website_event_options (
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
  product_id uuid not null references public.admin_products (id) on delete cascade,
  option_id uuid not null references public.admin_product_options (id) on delete cascade,
  primary key (owner_id, event_key, product_id, option_id)
);

alter table public.admin_website_event_options enable row level security;
revoke all on public.admin_website_event_options from anon, authenticated;
grant select, insert, delete on public.admin_website_event_options to authenticated;
grant select on public.admin_website_event_options to service_role;
grant select on public.admin_product_options to service_role;

drop policy if exists "Owners manage their website event options"
  on public.admin_website_event_options;
create policy "Owners manage their website event options"
  on public.admin_website_event_options for all to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

insert into public.admin_website_event_options (
  owner_id,
  event_key,
  product_id,
  option_id
)
select
  product.owner_id,
  selected_event.event_key,
  product.id,
  product_option.id
from public.admin_products as product
cross join lateral unnest(product.website_event_keys) as selected_event(event_key)
join public.admin_product_options as product_option
  on product_option.product_id = product.id
  and product_option.owner_id = product.owner_id
on conflict do nothing;

create or replace function public.publish_website_event_menu_with_options(
  p_event_key text,
  p_product_ids uuid[],
  p_option_ids uuid[]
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

  if exists (
    select 1
    from unnest(coalesce(p_option_ids, array[]::uuid[])) as selected(option_id)
    left join public.admin_product_options as product_option
      on product_option.id = selected.option_id
      and product_option.owner_id = auth.uid()
    where product_option.id is null
      or not (product_option.product_id = any(p_product_ids))
  ) then
    raise exception 'One or more selected item types are unavailable.';
  end if;

  if exists (
    select 1
    from public.admin_products as product
    where product.owner_id = auth.uid()
      and product.id = any(p_product_ids)
      and exists (
        select 1
        from public.admin_product_options as product_option
        where product_option.product_id = product.id
          and product_option.owner_id = auth.uid()
      )
      and not exists (
        select 1
        from public.admin_product_options as product_option
        where product_option.product_id = product.id
          and product_option.owner_id = auth.uid()
          and product_option.id = any(coalesce(p_option_ids, array[]::uuid[]))
      )
  ) then
    raise exception 'Select at least one type for each selected catalog item.';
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

  delete from public.admin_website_event_options
  where owner_id = auth.uid()
    and event_key = p_event_key;

  insert into public.admin_website_event_options (
    owner_id,
    event_key,
    product_id,
    option_id
  )
  select
    auth.uid(),
    p_event_key,
    product_option.product_id,
    product_option.id
  from public.admin_product_options as product_option
  where product_option.owner_id = auth.uid()
    and product_option.id = any(coalesce(p_option_ids, array[]::uuid[]));

  insert into public.admin_website_event_publications (owner_id, event_key)
  values (auth.uid(), p_event_key)
  on conflict (owner_id, event_key)
  do update set published_at = now();
end;
$$;

revoke all on function public.publish_website_event_menu_with_options(text, uuid[], uuid[])
  from public, anon;
grant execute on function public.publish_website_event_menu_with_options(text, uuid[], uuid[])
  to authenticated;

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
  perform public.publish_website_event_menu_with_options(
    p_event_key,
    p_product_ids,
    coalesce(
      array(
        select product_option.id
        from public.admin_product_options as product_option
        where product_option.owner_id = auth.uid()
          and product_option.product_id = any(p_product_ids)
      ),
      array[]::uuid[]
    )
  );
end;
$$;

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
  windows.ends_on,
  product_option.id as option_id,
  product_option.name as option_name,
  product_option.unit_price as option_unit_price
from public.admin_products as product
join public.admin_event_settings as settings
  on settings.owner_id = product.owner_id
join public.admin_event_windows as windows
  on windows.owner_id = settings.owner_id
  and windows.event_key = settings.active_event
join public.admin_website_event_publications as publication
  on publication.owner_id = settings.owner_id
  and publication.event_key = settings.active_event
left join public.admin_product_options as product_option
  on product_option.owner_id = product.owner_id
  and product_option.product_id = product.id
left join public.admin_website_event_options as selected_option
  on selected_option.owner_id = product.owner_id
  and selected_option.event_key = settings.active_event
  and selected_option.product_id = product.id
  and selected_option.option_id = product_option.id
where product.website_event_keys @> array[settings.active_event]::text[]
  and current_date between windows.starts_on and windows.ends_on
  and publication.published_at is not null
  and (
    product_option.id is null
    or selected_option.option_id is not null
  );

comment on view public.admin_website_catalog is
  'Published website menu items and selected types for the owner active event, returned only within that event date window.';
