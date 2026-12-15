-- Network-safe invitation creation: client retains a cryptographically random token in
-- memory and sends only its SHA-256 hash. Replaying the same request is safe.
begin;
create or replace function finance_private.finance_team_issue_v2(p_email text,p_role text,p_token_hash text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_email text:=lower(btrim(p_email));
  v_hash bytea;
  v_row finance_private.team_invites%rowtype;
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  if v_email is null or v_email !~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$'
    or p_role is null or p_role not in ('accountant','employee')
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid invitation request' using errcode='22023';
  end if;
  v_hash:=decode(p_token_hash,'hex');
  if exists(select 1 from auth.users u where lower(u.email)=v_email) then
    raise exception 'account already exists' using errcode='23505';
  end if;
  update finance_private.team_invites i set revoked_at=now()
    where i.email=v_email and i.used_at is null and i.revoked_at is null and i.expires_at<=now();
  insert into finance_private.team_invites(email,role,token_hash,created_by)
    values(v_email,p_role,v_hash,auth.uid()) on conflict do nothing returning * into v_row;
  if not found then
    select * into v_row from finance_private.team_invites i
    where i.token_hash=v_hash and i.email=v_email and i.role=p_role
      and i.created_by=auth.uid() and i.used_at is null and i.revoked_at is null and i.expires_at>now();
    if not found then raise exception 'active invitation already exists or token unavailable' using errcode='23505'; end if;
  end if;
  return jsonb_build_object('id',v_row.id,'email',v_row.email,'role',v_row.role,'expires_at',v_row.expires_at);
end $$;
create or replace function public.finance_team_issue_v2(p_email text,p_role text,p_token_hash text)
returns jsonb language sql security invoker set search_path=''
as $$ select finance_private.finance_team_issue_v2(p_email,p_role,p_token_hash); $$;
revoke all on function finance_private.finance_team_issue_v2(text,text,text), public.finance_team_issue_v2(text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function finance_private.finance_team_issue_v2(text,text,text), public.finance_team_issue_v2(text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;