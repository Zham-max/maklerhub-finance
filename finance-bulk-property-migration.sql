begin;
create or replace function public.finance_bulk_edit_properties(p_items jsonb, p_patch jsonb, p_confirm_booked boolean default false)
returns setof public.finance_bonuses
language plpgsql
security invoker
set search_path = ''
as $function$
declare
 n integer;
 changed integer;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant') or auth.uid() is null then
  raise exception 'FINANCE_FORBIDDEN' using errcode='42501';
 end if;
 if coalesce(jsonb_typeof(p_items),'') <> 'array' or coalesce(jsonb_typeof(p_patch),'') <> 'object' or p_patch='{}'::jsonb then
  raise exception 'FINANCE_INVALID_BULK_SELECTION' using errcode='22023';
 end if;
 n := jsonb_array_length(p_items);
 if n < 1 or n > 1000 then raise exception 'FINANCE_INVALID_BULK_SELECTION' using errcode='22023'; end if;
 if exists(select 1 from jsonb_to_recordset(p_items) as i(id uuid, updated_at timestamptz) where i.id is null or i.updated_at is null)
    or (select count(distinct i.id) from jsonb_to_recordset(p_items) as i(id uuid, updated_at timestamptz)) <> n then
  raise exception 'FINANCE_INVALID_BULK_SELECTION' using errcode='22023';
 end if;
 if p_patch - array['commission_due','commission_account_id','developer','mode','rate'] <> '{}'::jsonb then
  raise exception 'FINANCE_INVALID_BULK_FIELDS' using errcode='22023';
 end if;
 if p_patch ? 'developer' and (jsonb_typeof(p_patch->'developer') <> 'string' or length(p_patch->>'developer') > 200) then
  raise exception 'FINANCE_INVALID_DEVELOPER' using errcode='22023';
 end if;
 if p_patch ? 'commission_due' and p_patch->'commission_due' <> 'null'::jsonb then
  if jsonb_typeof(p_patch->'commission_due') <> 'string' or p_patch->>'commission_due' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'FINANCE_INVALID_DATE' using errcode='22023'; end if;
  if to_char((p_patch->>'commission_due')::date,'YYYY-MM-DD') <> p_patch->>'commission_due' then raise exception 'FINANCE_INVALID_DATE' using errcode='22023'; end if;
 end if;
 if p_patch ? 'commission_account_id' and p_patch->'commission_account_id' <> 'null'::jsonb then
  if jsonb_typeof(p_patch->'commission_account_id') <> 'string' or not exists(select 1 from public.finance_accounts a where a.id=(p_patch->>'commission_account_id')::uuid and a.active) then
   raise exception 'FINANCE_INVALID_ACCOUNT' using errcode='22023';
  end if;
 end if;
 if (p_patch ? 'mode') <> (p_patch ? 'rate') then raise exception 'FINANCE_INVALID_COMMISSION' using errcode='22023'; end if;
 if p_patch ? 'mode' then
  if coalesce(p_patch->>'mode','') not in ('sqm','object') or jsonb_typeof(p_patch->'rate') <> 'number' then raise exception 'FINANCE_INVALID_COMMISSION' using errcode='22023'; end if;
  if (p_patch->>'rate')::numeric < 0 or (p_patch->>'rate')::numeric > 1000000000 or round((p_patch->>'rate')::numeric,2) <> (p_patch->>'rate')::numeric then raise exception 'FINANCE_INVALID_COMMISSION' using errcode='22023'; end if;
 end if;
 -- Validate selected versions and lock the same rows before applying a patch.
 perform b.id from public.finance_bonuses b join jsonb_to_recordset(p_items) as i(id uuid, updated_at timestamptz)
    on b.id=i.id and b.updated_at=i.updated_at order by b.id for update of b;
 get diagnostics changed = row_count;
 if changed <> n then raise exception 'FINANCE_BULK_STALE' using errcode='40001'; end if;
 if p_patch->>'mode'='sqm' and exists(
   select 1 from public.finance_bonuses b join jsonb_to_recordset(p_items) as i(id uuid, updated_at timestamptz) on b.id=i.id
   where case when jsonb_typeof(b.property_details->'area')='number' then (b.property_details->>'area')::numeric <= 0 or (b.property_details->>'area')::numeric > 100000 else true end
 ) then raise exception 'FINANCE_BULK_AREA_REQUIRED' using errcode='22023'; end if;
 if p_patch ? 'mode' and not coalesce(p_confirm_booked,false) and exists(
   select 1 from public.finance_transactions t join jsonb_to_recordset(p_items) as i(id uuid, updated_at timestamptz) on t.property_bonus_id=i.id
   where t.type='income' and not t.cash_only and t.category='Комиссия застройщика'
 ) then raise exception 'FINANCE_BULK_BOOKED_CONFIRMATION' using errcode='22023'; end if;
 return query update public.finance_bonuses b set property_details=b.property_details || p_patch
 from jsonb_to_recordset(p_items) as i(id uuid, updated_at timestamptz)
 where b.id=i.id and b.updated_at=i.updated_at
 returning b.*;
 get diagnostics changed = row_count;
 if changed <> n then raise exception 'FINANCE_BULK_STALE' using errcode='40001'; end if;
end
$function$;
revoke all on function public.finance_bulk_edit_properties(jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.finance_bulk_edit_properties(jsonb,jsonb,boolean) to authenticated;
commit;