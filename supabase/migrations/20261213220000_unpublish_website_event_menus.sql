create or replace function public.unpublish_website_event_menu(
  p_event_key text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in before removing an event menu.';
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

  update public.admin_products
  set website_event_keys = array_remove(
    coalesce(website_event_keys, array[]::text[]),
    p_event_key
  )
  where owner_id = auth.uid()
    and p_event_key = any(coalesce(website_event_keys, array[]::text[]));

  delete from public.admin_website_event_options
  where owner_id = auth.uid()
    and event_key = p_event_key;

  delete from public.admin_website_event_publications
  where owner_id = auth.uid()
    and event_key = p_event_key;
end;
$$;

revoke all on function public.unpublish_website_event_menu(text)
  from public, anon;
grant execute on function public.unpublish_website_event_menu(text)
  to authenticated;
