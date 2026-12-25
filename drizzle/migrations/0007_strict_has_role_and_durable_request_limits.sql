-- 1. Strict role check: only the caller's own id, or an explicit service_role
-- token. A request without a role claim is no longer treated as the service.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select (coalesce(_user_id = (select auth.uid()), false)
          or coalesce((select auth.role()) = 'service_role', false))
    and exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$function$;
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;

-- 2. Durable per-account request counters. Server only; no IP, e-mail or
-- payment data. One row per account and action, so the table stays bounded.
create table public.request_limits (
  user_id uuid not null,
  action text not null check (action in ('checkout', 'verify')),
  count integer not null check (count > 0),
  expires_at timestamptz not null,
  primary key (user_id, action)
);
revoke all on public.request_limits from public, anon, authenticated;
grant select, insert, update, delete on public.request_limits to service_role;
alter table public.request_limits enable row level security;

create function public.consume_request_limit(_user_id uuid, _action text, _limit integer, _window_seconds integer)
returns boolean
language plpgsql
set search_path = ''
as $function$
declare
  used integer;
begin
  if _user_id is null or _action is null or _limit is null or _window_seconds is null or _limit < 1 or _window_seconds < 1 then
    return false;
  end if;
  insert into public.request_limits as r (user_id, action, count, expires_at)
  values (_user_id, _action, 1, now() + make_interval(secs => _window_seconds))
  on conflict (user_id, action) do update set
    count = case when r.expires_at <= now() then 1 else least(r.count + 1, _limit + 1) end,
    expires_at = case when r.expires_at <= now() then excluded.expires_at else r.expires_at end
  returning r.count into used;
  return used <= _limit;
end $function$;
revoke execute on function public.consume_request_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_request_limit(uuid, text, integer, integer) to service_role;

-- 3. Self-test with synthetic ids only. Every write targets those ids and is
-- rolled back; a failed check aborts the whole migration.
do $$
declare
  adm uuid := gen_random_uuid();
  u uuid := gen_random_uuid();
  g uuid := gen_random_uuid();
  fails text := '';
  r boolean;
  roles_before int; users_before int; docs_before int; purchases_before int; access_before int;
  n int;
begin
  select count(*) into roles_before from public.user_roles;
  select count(*) into users_before from auth.users;
  select count(*) into docs_before from public.docs;
  select count(*) into purchases_before from public.finance_purchases;
  select count(*) into access_before from public.finance_access;
  begin
    insert into auth.users(id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    values (adm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sectest-' || adm::text || '@sectest.invalid', '{}', '{}', now(), now()),
           (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sectest-' || u::text || '@sectest.invalid', '{}', '{}', now(), now());
    insert into public.user_roles(user_id, role) values (adm, 'admin');

    -- no token at all: must not be treated as the service
    perform set_config('request.jwt.claim.role', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    r := public.has_role(adm, 'admin'); if r is distinct from false then fails := fails || ' no-token-admin;'; end if;
    r := public.has_role(adm, 'user');  if r is distinct from false then fails := fails || ' no-token-user;'; end if;
    r := public.has_role(null, 'admin'); if r is distinct from false then fails := fails || ' no-token-null-id;'; end if;
    r := public.has_finance_access(); if r is distinct from false then fails := fails || ' no-token-finance;'; end if;

    -- token with empty claims object
    perform set_config('request.jwt.claims', '{}', true);
    r := public.has_role(adm, 'admin'); if r is distinct from false then fails := fails || ' empty-claims-admin;'; end if;

    -- anon
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    r := public.has_role(adm, 'admin'); if r is distinct from false then fails := fails || ' anon-admin;'; end if;

    -- signed-in admin
    perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    r := public.has_role(adm, 'admin'); if r is distinct from true then fails := fails || ' admin-own-admin;'; end if;
    r := public.has_role(adm, 'user');  if r is distinct from true then fails := fails || ' admin-own-user;'; end if;
    r := public.has_role(u, 'user');    if r is distinct from false then fails := fails || ' admin-reads-other;'; end if;
    r := public.has_role(adm, null);    if r is distinct from false then fails := fails || ' null-role;'; end if;
    r := public.has_role(null, 'admin'); if r is distinct from false then fails := fails || ' null-id;'; end if;
    r := public.has_finance_access();   if r is distinct from true then fails := fails || ' admin-finance;'; end if;

    -- signed-in ordinary user
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    r := public.has_role(u, 'user');    if r is distinct from true then fails := fails || ' user-own-user;'; end if;
    r := public.has_role(u, 'admin');   if r is distinct from false then fails := fails || ' user-is-admin;'; end if;
    r := public.has_role(adm, 'admin'); if r is distinct from false then fails := fails || ' user-reads-admin;'; end if;
    r := public.has_finance_access();   if r is distinct from false then fails := fails || ' user-finance;'; end if;

    -- explicit service role
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    r := public.has_role(adm, 'admin'); if r is distinct from true then fails := fails || ' service-admin;'; end if;
    r := public.has_role(u, 'admin');   if r is distinct from false then fails := fails || ' service-user-admin;'; end if;
    r := public.has_role(null, 'admin'); if r is distinct from false then fails := fails || ' service-null-id;'; end if;
    perform set_config('request.jwt.claims', '', true);

    -- durable limiter
    r := public.consume_request_limit(g, 'checkout', 2, 300); if r is distinct from true then fails := fails || ' limit-1;'; end if;
    r := public.consume_request_limit(g, 'checkout', 2, 300); if r is distinct from true then fails := fails || ' limit-2;'; end if;
    r := public.consume_request_limit(g, 'checkout', 2, 300); if r is distinct from false then fails := fails || ' limit-3;'; end if;
    r := public.consume_request_limit(g, 'checkout', 2, 300); if r is distinct from false then fails := fails || ' limit-4;'; end if;
    r := public.consume_request_limit(g, 'verify', 2, 60);    if r is distinct from true then fails := fails || ' limit-other-action;'; end if;
    r := public.consume_request_limit(u, 'checkout', 2, 300); if r is distinct from true then fails := fails || ' limit-other-account;'; end if;
    update public.request_limits set expires_at = now() - interval '1 second' where user_id = g and action = 'checkout';
    r := public.consume_request_limit(g, 'checkout', 2, 300); if r is distinct from true then fails := fails || ' limit-after-expiry;'; end if;
    select count into n from public.request_limits where user_id = g and action = 'checkout';
    if n is distinct from 1 then fails := fails || ' limit-reset-count;'; end if;
    r := public.consume_request_limit(null, 'checkout', 2, 300); if r is distinct from false then fails := fails || ' limit-null-id;'; end if;
    r := public.consume_request_limit(g, 'checkout', 0, 300);    if r is distinct from false then fails := fails || ' limit-zero;'; end if;

    if has_function_privilege('anon', 'public.has_role(uuid, public.app_role)', 'execute') then fails := fails || ' anon-exec-has-role;'; end if;
    if has_function_privilege('anon', 'public.consume_request_limit(uuid, text, integer, integer)', 'execute')
       or has_function_privilege('authenticated', 'public.consume_request_limit(uuid, text, integer, integer)', 'execute') then fails := fails || ' client-exec-limit;'; end if;
    if has_table_privilege('anon', 'public.request_limits', 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.request_limits', 'select,insert,update,delete') then fails := fails || ' client-table-limit;'; end if;
    if not has_function_privilege('service_role', 'public.consume_request_limit(uuid, text, integer, integer)', 'execute') then fails := fails || ' service-exec-limit;'; end if;

    raise exception 'sectest_rollback';
  exception when others then
    if sqlerrm <> 'sectest_rollback' then fails := fails || ' error: ' || sqlerrm || ';'; end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  select count(*) into n from public.user_roles; if n <> roles_before then fails := fails || ' roles-changed;'; end if;
  select count(*) into n from auth.users; if n <> users_before then fails := fails || ' users-changed;'; end if;
  select count(*) into n from public.docs; if n <> docs_before then fails := fails || ' docs-changed;'; end if;
  select count(*) into n from public.finance_purchases; if n <> purchases_before then fails := fails || ' purchases-changed;'; end if;
  select count(*) into n from public.finance_access; if n <> access_before then fails := fails || ' access-changed;'; end if;
  select count(*) into n from public.request_limits; if n <> 0 then fails := fails || ' limiter-fixtures-left;'; end if;
  if fails <> '' then raise exception 'security self-test failed:%', fails; end if;
end $$;