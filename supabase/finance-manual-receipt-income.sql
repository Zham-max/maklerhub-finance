-- A confirmed funding receipt records only the returned principal.
-- Any income must be entered by an employee, optionally linking that existing transaction.
create or replace function public.finance_confirm_receipt(p_kind text,p_id uuid,p_date date,p_account uuid,p_existing uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare v_fee numeric; v_issue date; v_status text; v_link uuid; v_received date; v_return uuid; v_cat text;
 v_account uuid:=p_account; v_date date:=p_date; tr public.finance_transactions%rowtype;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 if p_kind='deal' then
  select fee,issue_date,status,received_at,return_account_id into v_fee,v_issue,v_status,v_received,v_return from public.finance_deals where id=p_id for update;
  if not found then raise exception 'FINANCE_RECORD_NOT_FOUND'; end if;
  v_cat:='Комиссия застройщика';
  select id into v_link from public.finance_transactions where source_deal_id=p_id;
 elsif p_kind='bonus' then
  select reward,issue_date,status,received_at,return_account_id into v_fee,v_issue,v_status,v_received,v_return from public.finance_bonuses where id=p_id for update;
  if not found then raise exception 'FINANCE_RECORD_NOT_FOUND'; end if;
  v_cat:='Доход программы «Бонус»';
  select id into v_link from public.finance_transactions where source_bonus_id=p_id;
 else raise exception 'FINANCE_INVALID_KIND';
 end if;
 if v_link is not null then
  if p_existing is not null and p_existing<>v_link then raise exception 'FINANCE_ALREADY_CONFIRMED'; end if;
  return v_link;
 end if;
 if p_existing is not null then
  select * into tr from public.finance_transactions where id=p_existing for update;
  if not found or tr.type<>'income' or tr.category<>v_cat or tr.amount is distinct from v_fee or tr.source_mode is not null or tr.cash_only or v_fee<=0 then raise exception 'FINANCE_INCOME_NOT_MATCHING' using errcode='23514'; end if;
  v_date:=tr.date;v_account:=coalesce(tr.account_id,p_account);
 end if;
 if v_status='Возвращено' then
  if p_existing is null then return null; end if;
  if v_date is distinct from v_received or v_account is distinct from v_return then raise exception 'FINANCE_INCOME_NOT_MATCHING' using errcode='23514';end if;
 else
  if v_date is null or v_date<v_issue or v_date>(now() at time zone 'Asia/Irkutsk')::date then raise exception 'FINANCE_INVALID_RECEIPT_DATE' using errcode='23514'; end if;
  if p_kind='deal' then update public.finance_deals set status='Возвращено',received_at=v_date,return_account_id=v_account where id=p_id;
  else update public.finance_bonuses set status='Возвращено',received_at=v_date,return_account_id=v_account where id=p_id; end if;
 end if;
 if p_existing is null then return null; end if;
 update public.finance_transactions set account_id=v_account,direction=case when p_kind='deal' then 'commission' else 'bonus' end,source_deal_id=case when p_kind='deal' then p_id end,source_bonus_id=case when p_kind='bonus' then p_id end,source_mode='linked' where id=p_existing returning id into v_link;
 return v_link;
end $$;
-- Reopening a receipt never deletes any income, including historical generated transactions.
create or replace function public.finance_reopen_receipt(p_kind text,p_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare tr public.finance_transactions%rowtype; v_id uuid;
begin
 if coalesce(finance_private.member_role(),'')<>'admin' then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 if p_kind='deal' then
  select id into v_id from public.finance_deals where id=p_id and status='Возвращено' for update;
  select * into tr from public.finance_transactions where source_deal_id=p_id for update;
 elsif p_kind='bonus' then
  select id into v_id from public.finance_bonuses where id=p_id and status='Возвращено' for update;
  select * into tr from public.finance_transactions where source_bonus_id=p_id for update;
 else raise exception 'FINANCE_INVALID_KIND'; end if;
 if v_id is null then return false; end if;
 if tr.id is not null then update public.finance_transactions set source_deal_id=null,source_bonus_id=null,source_mode=null where id=tr.id; end if;
 if p_kind='deal' then update public.finance_deals set status='Ожидается',received_at=null,return_account_id=null where id=p_id;
 else update public.finance_bonuses set status='Ожидается',received_at=null,return_account_id=null where id=p_id; end if;
 return true;
end $$;
revoke all on function public.finance_confirm_receipt(text,uuid,date,uuid,uuid) from public,anon;
grant execute on function public.finance_confirm_receipt(text,uuid,date,uuid,uuid) to authenticated;
revoke all on function public.finance_reopen_receipt(text,uuid) from public,anon;
grant execute on function public.finance_reopen_receipt(text,uuid) to authenticated;