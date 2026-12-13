alter table public.admin_products
  add column if not exists website_event_keys text[] not null default array[]::text[],
  drop constraint if exists admin_products_website_event_keys_check,
  add constraint admin_products_website_event_keys_check
    check (
      website_event_keys <@ array[
        'valentines-day',
        'easter',
        'mothers-day',
        'fathers-day',
        'thanksgiving',
        'christmas'
      ]::text[]
    );

comment on column public.admin_products.website_event_keys is
  'Holiday event keys for which the catalog item is included on the website.';

create table if not exists public.admin_event_settings (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  active_event text not null default 'christmas'
    check (active_event in (
      'valentines-day',
      'easter',
      'mothers-day',
      'fathers-day',
      'thanksgiving',
      'christmas'
    )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.admin_event_settings enable row level security;
revoke all on public.admin_event_settings from anon, authenticated;
grant select, insert, update on public.admin_event_settings to authenticated;

drop policy if exists "Owners manage their event settings"
  on public.admin_event_settings;
create policy "Owners manage their event settings"
  on public.admin_event_settings for all to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create table if not exists public.admin_event_windows (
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
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, event_key),
  check (starts_on <= ends_on)
);

alter table public.admin_event_windows enable row level security;
revoke all on public.admin_event_windows from anon, authenticated;
grant select, insert, update on public.admin_event_windows to authenticated;

drop policy if exists "Owners manage their event windows"
  on public.admin_event_windows;
create policy "Owners manage their event windows"
  on public.admin_event_windows for all to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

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
where product.website_event_keys @> array[settings.active_event]::text[]
  and current_date between windows.starts_on and windows.ends_on;

comment on view public.admin_website_catalog is
  'Website catalog items selected for the owner active event, returned only within that event date window.';

grant select on public.admin_website_catalog to authenticated, service_role;
