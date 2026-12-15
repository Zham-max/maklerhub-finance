-- Registration status for a retry after a lost network response.
-- Token possession and matching test login are required; no account secrets returned.
begin;
create or replace function finance_private.finance_team_registration_status(p_token text,p_email text)
returns text language plpgsql stable security definer set search_path=''
as $$
declare v_row finance_private.team_invites%rowtype;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' or p_email is null
     or p_email !~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$' then return 'invalid'; end if;
  select * into v_row from finance_private.team_invites i
    where i.token_hash=sha256(convert_to(p_token,'UTF8')) and i.email=p_email;
  if not found then return 'invalid'; end if;
  if v_row.used_at is not null then
    if exists(select 1 from public.finance_members m join auth.users u on m.user_id=u.id
      where m.user_id=v_row.used_by and m.active and lower(u.email)=v_row.email) then
      return 'completed';
    end if;
    return 'invalid';
  end if;
  if v_row.revoked_at is not null or v_row.expires_at<=now() then return 'invalid'; end if;
  if v_row.claim_id is not null then return 'processing'; end if;
  return 'pending';
end $$;
create or replace function public.finance_team_registration_status(p_token text,p_email text)
returns text language sql stable security invoker set search_path=''
as $$ select finance_private.finance_team_registration_status(p_token,p_email); $$;
revoke all on function finance_private.finance_team_registration_status(text,text),public.finance_team_registration_status(text,text)
from public,anon,authenticated,service_role;
grant execute on function finance_private.finance_team_registration_status(text,text),public.finance_team_registration_status(text,text) to service_role;
notify pgrst,'reload schema';
commit;