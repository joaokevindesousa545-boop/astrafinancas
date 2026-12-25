-- 1. Signup never grants admin. Existing roles are untouched.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  insert into public.profiles(id,name,email,avatar_url) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'), new.email, new.raw_user_meta_data->>'avatar_url');
  insert into public.user_roles(user_id, role) values (new.id,'user') on conflict do nothing;
  return new;
end $function$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 2. A signed-in caller may only ask about their own role. Requests without a
-- user token (service role, internal connections) keep the full check.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select (_user_id = (select auth.uid()) or coalesce((select auth.role()), 'service_role') = 'service_role')
    and exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$function$;
do $$
begin
  if exists (select 1 from pg_policies where roles && array['public', 'anon']::name[] and concat(qual, ' ', with_check) ~ '(^|[^A-Za-z0-9_.]|public\.)has_role\(') then
    raise exception 'a policy that calls has_role still applies to anon';
  end if;
end $$;
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;
revoke execute on function public.has_finance_access() from public, anon;
revoke execute on function public.start_finance_trial() from public, anon;

-- 3. Only the three namespaces the app writes are valid, each bound to its owner.
create or replace function public.docs_namespace(_path text, _parent text, _owner uuid)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when _owner is null or _path is null or _parent is null then null
    when _parent = 'contas' and _path = 'contas/' || _owner::text then 'account'
    when _parent = 'data/users/' || _owner::text and _path = _parent || '/ledger' then 'ledger'
    when _parent = 'data/users/' || _owner::text || '/ledger/items'
      and left(_path, length(_parent) + 1) = _parent || '/'
      and length(_path) > length(_parent) + 1
      and strpos(substr(_path, length(_parent) + 2), '/') = 0 then 'item'
  end
$function$;
revoke execute on function public.docs_namespace(text, text, uuid) from public, anon;
grant execute on function public.docs_namespace(text, text, uuid) to authenticated, service_role;

create or replace function public.docs_keep_identity()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.path is distinct from old.path or new.parent is distinct from old.parent or new.owner is distinct from old.owner then
    raise exception 'Alteração não permitida.' using errcode = '42501';
  end if;
  return new;
end $function$;
revoke execute on function public.docs_keep_identity() from public, anon, authenticated;
drop trigger if exists docs_keep_identity on public.docs;
create trigger docs_keep_identity before update on public.docs for each row execute function public.docs_keep_identity();

alter policy "insert own" on public.docs with check (
  owner = (select auth.uid())
  and (
    public.docs_namespace(path, parent, owner) = 'account'
    or (public.docs_namespace(path, parent, owner) in ('ledger', 'item') and (select public.has_finance_access()))
  )
);
alter policy "update own" on public.docs
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()) and public.docs_namespace(path, parent, owner) is not null);
alter policy "delete own" on public.docs using (owner = (select auth.uid()));
alter policy "read own or admin contas" on public.docs using (
  owner = (select auth.uid())
  or (parent = 'contas' and path = 'contas/' || owner::text and (select public.has_role((select auth.uid()), 'admin'::public.app_role)))
);

-- 4. Purchases, access grants and roles are written by the server only.
revoke insert, update, delete, truncate, references, trigger on public.docs, public.profiles, public.finance_access, public.finance_purchases, public.user_roles from anon;
revoke insert, update, delete, truncate, references, trigger on public.finance_access, public.finance_purchases, public.user_roles from authenticated;
revoke insert, delete, truncate, references, trigger on public.profiles from authenticated;
revoke truncate, references, trigger on public.docs from authenticated;

-- 5. Self-test with synthetic accounts. Everything it creates is rolled back;
-- a failed check aborts the whole migration.
do $$
declare
  a uuid := gen_random_uuid();   -- paid (live)
  b uuid := gen_random_uuid();   -- manual lifetime
  x uuid := gen_random_uuid();   -- expired trial
  s uuid := gen_random_uuid();   -- sandbox-only purchase
  adm uuid := gen_random_uuid(); -- admin
  u uuid;
  fails text := '';
  n int;
  ok boolean;
  admins_before int;
  docs_before int;
  t text[];
  deny text[][];
begin
  select count(*) into admins_before from public.user_roles where role = 'admin';
  select count(*) into docs_before from public.docs;
  begin
    foreach u in array array[a, b, x, s, adm] loop
      insert into auth.users(id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
      values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sectest-' || u::text || '@sectest.invalid', '{}', '{}', now(), now());
    end loop;
    select count(*) into n from public.user_roles where user_id in (a, b, x, s, adm) and role = 'admin';
    if n <> 0 then fails := fails || ' signup-became-admin;'; end if;
    select count(*) into n from public.profiles where id in (a, b, x, s, adm);
    if n <> 5 then fails := fails || ' signup-profile-missing;'; end if;
    select count(*) into n from public.user_roles where user_id in (a, b, x, s, adm) and role = 'user';
    if n <> 5 then fails := fails || ' signup-user-role-missing;'; end if;

    insert into public.user_roles(user_id, role) values (adm, 'admin');
    insert into public.finance_purchases(session_id, user_id, environment, paid) values ('cs_live_sectest_' || a::text, a, 'live', true), ('cs_test_sectest_' || s::text, s, 'sandbox', true);
    insert into public.finance_access(user_id, trial_started_at, legacy_access) values (b, null, true), (x, now() - interval '10 days', false);
    insert into public.docs(path, parent, owner, data) values
      ('contas/' || b::text, 'contas', b, '{}'),
      ('data/users/' || b::text || '/ledger/items/b1', 'data/users/' || b::text || '/ledger/items', b, '{}'),
      ('contas/' || x::text, 'contas', x, '{}'),
      ('data/users/' || x::text || '/ledger/items/x1', 'data/users/' || x::text || '/ledger/items', x, '{}'),
      ('contas/forged-' || b::text, 'contas', b, '{}');

    perform set_config('request.jwt.claim.role', 'authenticated', true);
    set local role authenticated;

    -- A: paid subscriber
    perform set_config('request.jwt.claim.sub', a::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    if not public.has_finance_access() then fails := fails || ' paid-live-no-access;'; end if;
    if public.has_role(adm, 'admin') then fails := fails || ' user-reads-other-role;'; end if;
    if public.has_role(a, 'admin') then fails := fails || ' user-is-admin;'; end if;
    begin
      insert into public.docs(path, parent, owner, data) values
        ('contas/' || a::text, 'contas', a, '{}'),
        ('data/users/' || a::text || '/ledger', 'data/users/' || a::text, a, '{}'),
        ('data/users/' || a::text || '/ledger/items/a1', 'data/users/' || a::text || '/ledger/items', a, '{"v":1}');
      insert into public.docs(path, parent, owner, data) values ('data/users/' || a::text || '/ledger/items/a1', 'data/users/' || a::text || '/ledger/items', a, '{"v":2}')
        on conflict (path) do update set data = excluded.data, parent = excluded.parent, owner = excluded.owner;
    exception when others then fails := fails || ' paid-own-write-blocked(' || sqlstate || ');';
    end;
    select count(*) into n from public.docs where owner <> a;
    if n <> 0 then fails := fails || ' a-reads-others;'; end if;
    select count(*) into n from public.docs where owner = a;
    if n <> 3 then fails := fails || ' a-own-read;'; end if;
    update public.docs set data = '{"hacked":true}' where owner = b; get diagnostics n = row_count;
    if n <> 0 then fails := fails || ' a-updates-b;'; end if;
    delete from public.docs where owner = b; get diagnostics n = row_count;
    if n <> 0 then fails := fails || ' a-deletes-b;'; end if;
    deny := array[
      array['insert-as-b', format('insert into public.docs(path,parent,owner,data) values (%L,%L,%L,''{}'')', 'data/users/' || b::text || '/ledger/items/z', 'data/users/' || b::text || '/ledger/items', b)],
      array['insert-b-account', format('insert into public.docs(path,parent,owner,data) values (%L,''contas'',%L,''{}'')', 'contas/zz-' || b::text, a)],
      array['insert-b-path', format('insert into public.docs(path,parent,owner,data) values (%L,%L,%L,''{}'')', 'data/users/' || b::text || '/ledger/items/z', 'data/users/' || b::text || '/ledger/items', a)],
      array['insert-wrong-parent', format('insert into public.docs(path,parent,owner,data) values (%L,''contas'',%L,''{}'')', 'data/users/' || a::text || '/ledger/items/z', a)],
      array['insert-nested', format('insert into public.docs(path,parent,owner,data) values (%L,%L,%L,''{}'')', 'data/users/' || a::text || '/ledger/items/z/y', 'data/users/' || a::text || '/ledger/items', a)],
      array['insert-empty-id', format('insert into public.docs(path,parent,owner,data) values (%L,%L,%L,''{}'')', 'data/users/' || a::text || '/ledger/items/', 'data/users/' || a::text || '/ledger/items', a)],
      array['insert-other-namespace', format('insert into public.docs(path,parent,owner,data) values (%L,%L,%L,''{}'')', 'data/users/' || a::text || '/other/q', 'data/users/' || a::text || '/other', a)],
      array['upsert-over-b', format('insert into public.docs(path,parent,owner,data) values (%L,%L,%L,''{}'') on conflict (path) do update set owner = excluded.owner, data = excluded.data', 'data/users/' || b::text || '/ledger/items/b1', 'data/users/' || b::text || '/ledger/items', a)],
      array['rename-path', format('update public.docs set path = %L where path = %L', 'data/users/' || a::text || '/ledger/items/a2', 'data/users/' || a::text || '/ledger/items/a1')],
      array['change-owner', format('update public.docs set owner = %L where path = %L', b, 'data/users/' || a::text || '/ledger/items/a1')],
      array['change-parent', format('update public.docs set parent = ''contas'' where path = %L', 'data/users/' || a::text || '/ledger/items/a1')],
      array['write-purchase', format('insert into public.finance_purchases(session_id,user_id,environment,paid) values (''cs_live_forged'',%L,''live'',true)', a)],
      array['write-access', format('insert into public.finance_access(user_id,legacy_access) values (%L,true)', a)],
      array['write-role', format('insert into public.user_roles(user_id,role) values (%L,''admin'')', a)],
      array['update-purchase', 'update public.finance_purchases set paid = true'],
      array['delete-role', 'delete from public.user_roles']
    ];
    foreach t slice 1 in array deny loop
      begin
        execute t[2];
        fails := fails || ' allowed:' || t[1] || ';';
      exception when others then
        if sqlstate <> '42501' then fails := fails || ' ' || t[1] || '(' || sqlstate || ');'; end if;
      end;
    end loop;

    -- S: sandbox purchase only
    perform set_config('request.jwt.claim.sub', s::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
    if public.has_finance_access() then fails := fails || ' sandbox-grants-access;'; end if;
    begin
      insert into public.docs(path, parent, owner, data) values ('contas/' || s::text, 'contas', s, '{}');
    exception when others then fails := fails || ' unpaid-account-blocked(' || sqlstate || ');';
    end;
    begin
      insert into public.docs(path, parent, owner, data) values ('data/users/' || s::text || '/ledger/items/s1', 'data/users/' || s::text || '/ledger/items', s, '{}');
      fails := fails || ' unpaid-inserts-entry;';
    exception when others then
      if sqlstate <> '42501' then fails := fails || ' unpaid-insert(' || sqlstate || ');'; end if;
    end;

    -- X: expired trial keeps reading, editing and deleting, but not creating
    perform set_config('request.jwt.claim.sub', x::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
    if public.has_finance_access() then fails := fails || ' expired-has-access;'; end if;
    select count(*) into n from public.docs where owner = x;
    if n <> 2 then fails := fails || ' expired-read;'; end if;
    update public.docs set data = '{"edited":true}' where path = 'data/users/' || x::text || '/ledger/items/x1'; get diagnostics n = row_count;
    if n <> 1 then fails := fails || ' expired-edit;'; end if;
    begin
      insert into public.docs(path, parent, owner, data) values ('contas/' || x::text, 'contas', x, '{"c":1}')
        on conflict (path) do update set data = excluded.data, parent = excluded.parent, owner = excluded.owner;
    exception when others then fails := fails || ' expired-account-save(' || sqlstate || ');';
    end;
    begin
      insert into public.docs(path, parent, owner, data) values ('data/users/' || x::text || '/ledger/items/x2', 'data/users/' || x::text || '/ledger/items', x, '{}');
      fails := fails || ' expired-inserts-entry;';
    exception when others then
      if sqlstate <> '42501' then fails := fails || ' expired-insert(' || sqlstate || ');'; end if;
    end;
    delete from public.docs where path = 'data/users/' || x::text || '/ledger/items/x1'; get diagnostics n = row_count;
    if n <> 1 then fails := fails || ' expired-delete;'; end if;

    -- B: manual lifetime access
    perform set_config('request.jwt.claim.sub', b::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    if not public.has_finance_access() then fails := fails || ' lifetime-no-access;'; end if;
    select count(*) into n from public.docs where owner = b and path like 'data/users/%';
    if n <> 1 then fails := fails || ' lifetime-backup-read;'; end if;

    -- Admin: lists valid account records only
    perform set_config('request.jwt.claim.sub', adm::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    if not public.has_role(adm, 'admin') then fails := fails || ' admin-role;'; end if;
    if not public.has_finance_access() then fails := fails || ' admin-access;'; end if;
    select count(*) into n from public.docs where owner in (a, b, x, s) and parent = 'contas';
    if n <> 4 then fails := fails || ' admin-account-list(' || n || ');'; end if;
    select count(*) into n from public.docs where owner <> adm and parent <> 'contas';
    if n <> 0 then fails := fails || ' admin-reads-entries;'; end if;
    update public.docs set data = '{}' where owner = b; get diagnostics n = row_count;
    if n <> 0 then fails := fails || ' admin-updates-others;'; end if;
    delete from public.docs where owner = b; get diagnostics n = row_count;
    if n <> 0 then fails := fails || ' admin-deletes-others;'; end if;

    -- Visitor without sign-in
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', 'anon', true);
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
    select count(*) into n from public.docs;
    if n <> 0 then fails := fails || ' anon-reads-docs;'; end if;
    begin
      ok := public.has_role(adm, 'admin');
      fails := fails || ' anon-calls-has-role;';
    exception when others then
      if sqlstate <> '42501' then fails := fails || ' anon-has-role(' || sqlstate || ');'; end if;
    end;

    -- Server
    reset role;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
    if not public.has_role(adm, 'admin') then fails := fails || ' server-role-check;'; end if;
    reset role;

    raise exception 'sectest-rollback' using errcode = 'P0999';
  exception when sqlstate 'P0999' then null;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);

  select count(*) into n from auth.users where email like '%@sectest.invalid';
  if n <> 0 then fails := fails || ' fixtures-left-behind;'; end if;
  select count(*) into n from public.user_roles where role = 'admin';
  if n <> admins_before then fails := fails || ' admin-count-changed;'; end if;
  select count(*) into n from public.docs;
  if n <> docs_before then fails := fails || ' docs-count-changed;'; end if;
  if fails <> '' then raise exception 'Security self-test failed:%', fails; end if;
end $$;