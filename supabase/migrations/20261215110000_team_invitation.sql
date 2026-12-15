-- MAKLER HUB FINANCE: invitation-only TEST registration.
-- Apply ONLY to the Frankfurt finance project after 20261215103000.
-- No existing finance records or auth accounts are changed.
begin;

create table if not exists finance_private.team_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email ~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$'),
  role text not null check (role in ('accountant','employee')),
  token_hash bytea not null unique check (octet_length(token_hash)=32),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '48 hours'),
  revoked_at timestamptz,
  claim_id uuid,
  claimed_at timestamptz,
  used_at timestamptz,
  used_by uuid references auth.users(id) on delete set null
);
alter table finance_private.team_invites enable row level security;
revoke all on finance_private.team_invites from public, anon, authenticated, service_role;
create unique index if not exists team_invites_one_pending_email
on finance_private.team_invites(email) where used_at is null and revoked_at is null;

-- Only a CURRENT active administrator can create an invitation.
-- Token is returned once; DB stores SHA-256, never the link or plaintext token.
create or replace function finance_private.finance_team_issue(p_email text,p_role text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_token text;
  v_row finance_private.team_invites%rowtype;
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  if v_email is null or v_email !~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$'
     or p_role is null or p_role not in ('accountant','employee') then
    raise exception 'invalid test email or role' using errcode='22023';
  end if;
  if exists(select 1 from auth.users u where lower(u.email)=v_email) then
    raise exception 'account already exists' using errcode='23505';
  end if;
  update finance_private.team_invites i set revoked_at=now()
    where i.email=v_email and i.used_at is null and i.revoked_at is null and i.expires_at<=now();
  v_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into finance_private.team_invites(email,role,token_hash,created_by)
    values(v_email,p_role,sha256(convert_to(v_token,'UTF8')),auth.uid()) returning * into v_row;
  return jsonb_build_object('id',v_row.id,'email',v_row.email,'role',v_row.role,
      'expires_at',v_row.expires_at,'token',v_token);
end $$;

create or replace function finance_private.finance_team_list()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  return jsonb_build_object(
    'members',coalesce((
      select jsonb_agg(jsonb_build_object('user_id',m.user_id,'email',u.email,'role',m.role,
          'active',m.active,'created_at',m.created_at) order by m.created_at)
      from public.finance_members m join auth.users u on u.id=m.user_id
    ),'[]'::jsonb),
    'invites',coalesce((
      select jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'role',i.role,
       'created_at',i.created_at,'expires_at',i.expires_at,'status',
       case when i.used_at is not null then 'used'
            when i.revoked_at is not null then 'revoked'
            when i.expires_at<=now() then 'expired'
            when i.claim_id is not null then 'processing' else 'pending' end)
       order by i.created_at desc)
      from (select * from finance_private.team_invites order by created_at desc limit 100) i
    ),'[]'::jsonb)
  );
end $$;

-- Can never modify an administrator, including the last administrator.
create or replace function finance_private.finance_team_update_member(p_user_id uuid,p_role text,p_active boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  if p_role is null or p_role not in ('accountant','employee') or p_active is null then
    raise exception 'invalid role or status' using errcode='22023';
  end if;
  update public.finance_members m set role=p_role,active=p_active
    where m.user_id=p_user_id and m.user_id<>auth.uid() and m.role in ('accountant','employee');
  return found;
end $$;

create or replace function finance_private.finance_team_revoke(p_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  update finance_private.team_invites i set revoked_at=now()
    where i.id=p_id and i.used_at is null and i.revoked_at is null;
  return found;
end $$;

-- The following three RPCs are SERVER ONLY. No anonymous or logged-in browser
-- can reserve an invite, assign membership, or release a reservation directly.
-- UPDATE atomically claims a single valid invitation before creating an auth user.
create or replace function finance_private.finance_team_claim(p_token text,p_email text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_row finance_private.team_invites%rowtype;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
  if p_email is null or p_email !~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$' then return null; end if;
  update finance_private.team_invites i
    set claim_id=gen_random_uuid(),claimed_at=now()
    where i.token_hash=sha256(convert_to(p_token,'UTF8')) and i.email=p_email
      and i.used_at is null and i.revoked_at is null and i.expires_at>now()
      and i.claim_id is null
    returning * into v_row;
  if not found then return null; end if;
  return jsonb_build_object('id',v_row.id,'claim_id',v_row.claim_id,'email',v_row.email);
end $$;

-- Finish and membership INSERT occur in ONE database transaction.
-- Repeating an acknowledged/ambiguous finish for the same user is idempotent.
create or replace function finance_private.finance_team_finish(p_id uuid,p_claim_id uuid,p_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_row finance_private.team_invites%rowtype;
begin
  select * into v_row from finance_private.team_invites i where i.id=p_id for update;
  if not found or v_row.claim_id is distinct from p_claim_id or p_claim_id is null then return false; end if;
  if v_row.used_at is not null then return v_row.used_by is not distinct from p_user_id; end if;
  if v_row.revoked_at is not null or v_row.expires_at<=now() then return false; end if;
  if not exists(select 1 from auth.users u where u.id=p_user_id and lower(u.email)=v_row.email and u.email_confirmed_at is not null) then
    return false;
  end if;
  -- Never upsert or promote a previously existing membership.
  insert into public.finance_members(user_id,role,active) values(p_user_id,v_row.role,true);
  update finance_private.team_invites i set used_at=now(),used_by=p_user_id where i.id=v_row.id;
  return true;
end $$;

create or replace function finance_private.finance_team_release(p_id uuid,p_claim_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update finance_private.team_invites i set claim_id=null,claimed_at=null
    where i.id=p_id and p_claim_id is not null and i.claim_id=p_claim_id and i.used_at is null;
  return found;
end $$;

-- Privileged implementations live in a non-exposed schema. Only invoker wrappers
-- are exposed through the Data API. Browser and server grants stay separate.
grant usage on schema finance_private to service_role;
create index if not exists team_invites_created_by_idx on finance_private.team_invites(created_by);
create index if not exists team_invites_used_by_idx on finance_private.team_invites(used_by);

create or replace function public.finance_team_issue(p_email text,p_role text)
returns jsonb language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_issue(p_email,p_role); $$;
revoke all on function finance_private.finance_team_issue(text,text), public.finance_team_issue(text,text)
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_issue(text,text), public.finance_team_issue(text,text) to authenticated;

create or replace function public.finance_team_list()
returns jsonb language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_list(); $$;
revoke all on function finance_private.finance_team_list(), public.finance_team_list()
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_list(), public.finance_team_list() to authenticated;

create or replace function public.finance_team_update_member(p_user_id uuid,p_role text,p_active boolean)
returns boolean language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_update_member(p_user_id,p_role,p_active); $$;
revoke all on function finance_private.finance_team_update_member(uuid,text,boolean), public.finance_team_update_member(uuid,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_update_member(uuid,text,boolean), public.finance_team_update_member(uuid,text,boolean) to authenticated;

create or replace function public.finance_team_revoke(p_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_revoke(p_id); $$;
revoke all on function finance_private.finance_team_revoke(uuid), public.finance_team_revoke(uuid)
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_revoke(uuid), public.finance_team_revoke(uuid) to authenticated;

create or replace function public.finance_team_claim(p_token text,p_email text)
returns jsonb language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_claim(p_token,p_email); $$;
revoke all on function finance_private.finance_team_claim(text,text), public.finance_team_claim(text,text)
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_claim(text,text), public.finance_team_claim(text,text) to service_role;

create or replace function public.finance_team_finish(p_id uuid,p_claim_id uuid,p_user_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_finish(p_id,p_claim_id,p_user_id); $$;
revoke all on function finance_private.finance_team_finish(uuid,uuid,uuid), public.finance_team_finish(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_finish(uuid,uuid,uuid), public.finance_team_finish(uuid,uuid,uuid) to service_role;

create or replace function public.finance_team_release(p_id uuid,p_claim_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select finance_private.finance_team_release(p_id,p_claim_id); $$;
revoke all on function finance_private.finance_team_release(uuid,uuid), public.finance_team_release(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function finance_private.finance_team_release(uuid,uuid), public.finance_team_release(uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
