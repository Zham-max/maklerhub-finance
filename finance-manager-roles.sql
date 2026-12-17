-- Add operational manager and invitation-based leaders; protect original administrators.
alter table public.finance_members drop constraint finance_members_role_check;
alter table public.finance_members add constraint finance_members_role_check check(role in ('admin','accountant','employee','manager'));
alter table public.finance_members add column protected_admin boolean not null default false;
update public.finance_members set protected_admin=true where role='admin';
alter table finance_private.team_invites drop constraint team_invites_role_check;
alter table finance_private.team_invites add constraint team_invites_role_check check(role in ('admin','accountant','employee','manager'));
CREATE OR REPLACE FUNCTION finance_private.finance_team_issue(p_email text, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := lower(btrim(p_email));
  v_token text;
  v_row finance_private.team_invites%rowtype;
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  if v_email is null or v_email !~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$'
     or p_role is null or p_role not in ('admin','accountant','employee','manager') then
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
end $function$
;
CREATE OR REPLACE FUNCTION finance_private.finance_team_issue_v2(p_email text, p_role text, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text:=lower(btrim(p_email));
  v_hash bytea;
  v_row finance_private.team_invites%rowtype;
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  if v_email is null or v_email !~ '^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$'
    or p_role is null or p_role not in ('admin','accountant','employee','manager')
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
end $function$
;
CREATE OR REPLACE FUNCTION finance_private.finance_team_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  return jsonb_build_object(
    'members',coalesce((
      select jsonb_agg(jsonb_build_object('user_id',m.user_id,'email',u.email,'role',m.role,
          'active',m.active,'protected_admin',m.protected_admin,'created_at',m.created_at) order by m.created_at)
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
end $function$
;
CREATE OR REPLACE FUNCTION finance_private.finance_team_update_member(p_user_id uuid, p_role text, p_active boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if finance_private.member_role() is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  if p_role is null or p_role not in ('admin','accountant','employee','manager') or p_active is null then
    raise exception 'invalid role or status' using errcode='22023';
  end if;
  update public.finance_members m set role=p_role,active=p_active
    where m.user_id=p_user_id and m.user_id<>auth.uid() and not m.protected_admin;
  return found;
end $function$
;
CREATE OR REPLACE FUNCTION public.finance_bulk_edit_properties(p_items jsonb, p_patch jsonb, p_confirm_booked boolean DEFAULT false)
 RETURNS SETOF finance_bonuses
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 n integer;
 changed integer;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant','manager') or auth.uid() is null then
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
$function$
;
CREATE OR REPLACE FUNCTION public.finance_confirm_cash_deal_return(p_id uuid, p_date date, p_amount numeric, p_account uuid, p_principal uuid, p_profit uuid, p_confirm_new boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x public.finance_transactions%rowtype; t public.finance_transactions%rowtype; v_principal uuid:=p_principal; v_profit uuid:=p_profit; v_margin numeric;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant','manager') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 select * into x from public.finance_transactions where id=p_id for update;
 if not found or x.type<>'expense' or not x.cash_only or x.category<>'Расчёты по сделке' or x.direction<>'bonus' then raise exception 'Операция не является выдачей по сделке «Бонус»'; end if;
 if exists(select 1 from public.finance_cash_deal_receipts where id=p_id) then raise exception 'Возврат этой сделки уже подтверждён'; end if;
 if p_date is null or p_date<x.date or p_date>(now() at time zone 'Asia/Irkutsk')::date then raise exception 'Некорректная дата возврата'; end if;
 if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<x.amount or p_amount>99999999999999.99 or p_amount<>round(p_amount,2) then raise exception 'Для полного возврата сумма должна быть не меньше выданной (до копеек)'; end if;
 if p_account is null or not exists(select 1 from public.finance_accounts where id=p_account and opening_date<=p_date) then raise exception 'Выберите денежный счёт с подходящей датой открытия'; end if;
 v_margin:=p_amount-x.amount;
 if v_margin=0 and p_profit is not null then raise exception 'При возврате без комиссии доход не требуется'; end if;
 if (p_principal is null or (v_margin>0 and p_profit is null)) and p_confirm_new is distinct from true then raise exception 'Подтвердите, что новые поступления ещё не внесены'; end if;
 if p_principal is not null then
  select * into t from public.finance_transactions where id=p_principal for update;
  if not found or t.type<>'income' or not t.cash_only or t.amount is distinct from x.amount or t.date is distinct from p_date or t.account_id is distinct from p_account or t.direction<>'bonus' or t.category not in ('Средства на сделку','Прочее движение') or exists(select 1 from public.finance_cash_deal_receipts r where t.id in (r.id,r.principal_id,r.profit_id)) then raise exception 'Выбранное поступление капитала не соответствует возврату или уже связано'; end if;
 else
  insert into public.finance_transactions(type,date,name,category,amount,party,note,account_id,direction,cash_only)
  values('income',p_date,left('Возврат капитала: '||x.name,240),'Средства на сделку',x.amount,x.party,'Возврат по операции '||x.id::text,p_account,'bonus',true) returning id into v_principal;
 end if;
 if v_margin>0 then
  if p_profit is not null then
   select * into t from public.finance_transactions where id=p_profit for update;
   if not found or t.type<>'income' or t.cash_only or t.source_mode is not null or t.amount is distinct from v_margin or t.date is distinct from p_date or t.account_id is distinct from p_account or t.category<>'Доход программы «Бонус»' or exists(select 1 from public.finance_cash_deal_receipts r where t.id in(r.id,r.principal_id,r.profit_id)) then raise exception 'Выбранный доход не соответствует сделке или уже связан'; end if;
  else
   insert into public.finance_transactions(type,date,name,category,amount,party,note,account_id,direction,cash_only)
   values('income',p_date,left('Доход по сделке: '||x.name,240),'Доход программы «Бонус»',v_margin,x.party,'Комиссия сверх выданной суммы по операции '||x.id::text,p_account,'bonus',false) returning id into v_profit;
  end if;
 end if;
 insert into public.finance_cash_deal_receipts(id,principal_id,profit_id,principal_generated,profit_generated)
 values(p_id,v_principal,v_profit,p_principal is null,v_margin>0 and p_profit is null);
 return p_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.finance_confirm_plan(p_id uuid, p_date date, p_existing uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare p public.finance_planned_payments%rowtype; tr public.finance_transactions%rowtype; v_id uuid;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant','manager') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 select * into p from public.finance_planned_payments where id=p_id for update;
 if not found then raise exception 'FINANCE_PLAN_NOT_FOUND'; end if;
 if p.status='paid' then return p.actual_transaction_id; end if;
 if p.status<>'pending' then raise exception 'FINANCE_PLAN_CANCELLED'; end if;
 if p_existing is not null then
  select * into tr from public.finance_transactions where id=p_existing for update;
  if not found or tr.type<>p.type or tr.category<>p.category or tr.amount<>p.amount or tr.source_mode is not null or (p.account_id is not null and tr.account_id is distinct from p.account_id) then raise exception 'FINANCE_PAYMENT_NOT_MATCHING' using errcode='23514'; end if;
  v_id:=p_existing;
 else
  if p_date is null or p_date>(now() at time zone 'Asia/Irkutsk')::date then raise exception 'FINANCE_INVALID_PAYMENT_DATE' using errcode='23514'; end if;
  insert into public.finance_transactions(type,date,name,category,amount,note,expense_kind,account_id,direction)
  values(p.type,p_date,p.name,p.category,p.amount,p.note,case when p.type='expense' then 'variable' end,p.account_id,p.direction) returning id into v_id;
 end if;
 update public.finance_planned_payments set status='paid',actual_transaction_id=v_id where id=p_id;
 return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.finance_confirm_receipt(p_kind text, p_id uuid, p_date date, p_account uuid, p_existing uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_fee numeric; v_issue date; v_name text; v_cat text; v_status text; v_link uuid; v_account uuid:=p_account; v_date date:=p_date; tr public.finance_transactions%rowtype;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant','manager') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 if p_kind='deal' then
  select fee,issue_date,name,status into v_fee,v_issue,v_name,v_status from public.finance_deals where id=p_id for update;
  if not found then raise exception 'FINANCE_RECORD_NOT_FOUND'; end if;
  v_cat:='Комиссия застройщика';
  select id into v_link from public.finance_transactions where source_deal_id=p_id;
 elsif p_kind='bonus' then
  select reward,issue_date,name,status into v_fee,v_issue,v_name,v_status from public.finance_bonuses where id=p_id for update;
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
  if not found or tr.type<>'income' or tr.category<>v_cat or tr.amount is distinct from v_fee or tr.source_mode is not null or tr.cash_only then raise exception 'FINANCE_INCOME_NOT_MATCHING' using errcode='23514'; end if;
  v_date:=tr.date;v_account:=coalesce(tr.account_id,p_account);
 end if;
 if v_date is null or v_date<v_issue or v_date>(now() at time zone 'Asia/Irkutsk')::date then raise exception 'FINANCE_INVALID_RECEIPT_DATE' using errcode='23514'; end if;
 if p_kind='deal' then update public.finance_deals set status='Возвращено',received_at=v_date,return_account_id=v_account where id=p_id;
 else update public.finance_bonuses set status='Возвращено',received_at=v_date,return_account_id=v_account where id=p_id; end if;
 if v_fee=0 then return null; end if;
 if p_existing is null then
  insert into public.finance_transactions(type,date,name,category,amount,note,account_id,direction,source_deal_id,source_bonus_id,source_mode)
  values('income',v_date,left(v_cat||': '||v_name,240),v_cat,v_fee,'Доход подтверждённого возврата; основная сумма не входит в выручку',v_account,case when p_kind='deal' then 'commission' else 'bonus' end,case when p_kind='deal' then p_id end,case when p_kind='bonus' then p_id end,'generated') returning id into v_link;
 else
  update public.finance_transactions set account_id=v_account,direction=case when p_kind='deal' then 'commission' else 'bonus' end,source_deal_id=case when p_kind='deal' then p_id end,source_bonus_id=case when p_kind='bonus' then p_id end,source_mode='linked' where id=p_existing returning id into v_link;
 end if;
 return v_link;
end $function$
;
CREATE OR REPLACE FUNCTION public.finance_reopen_cash_deal_return(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.finance_cash_deal_receipts%rowtype;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','manager') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 perform 1 from public.finance_transactions where id=p_id for update;
 select * into r from public.finance_cash_deal_receipts where id=p_id for update;
 if not found then return false; end if;
 if exists(select 1 from public.finance_documents d where (r.principal_generated and d.transaction_id=r.principal_id) or (r.profit_generated and d.transaction_id=r.profit_id)) then raise exception 'Сначала перенесите документы с автоматически созданных поступлений'; end if;
 -- Remove relation first so generated records can be removed, keeping manually-linked records.
 delete from public.finance_cash_deal_receipts where id=p_id;
 if r.principal_generated then delete from public.finance_transactions where id=r.principal_id; end if;
 if r.profit_generated then delete from public.finance_transactions where id=r.profit_id; end if;
 return true;
end $function$
;
CREATE OR REPLACE FUNCTION public.finance_reopen_receipt(p_kind text, p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare tr public.finance_transactions%rowtype; v_id uuid;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','manager') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 if p_kind='deal' then
  select id into v_id from public.finance_deals where id=p_id and status='Возвращено' for update;
  select * into tr from public.finance_transactions where source_deal_id=p_id for update;
 elsif p_kind='bonus' then
  select id into v_id from public.finance_bonuses where id=p_id and status='Возвращено' for update;
  select * into tr from public.finance_transactions where source_bonus_id=p_id for update;
 else raise exception 'FINANCE_INVALID_KIND'; end if;
 if v_id is null then return false; end if;
 if tr.id is not null then
  if tr.source_mode='generated' then delete from public.finance_transactions where id=tr.id;
  else update public.finance_transactions set source_deal_id=null,source_bonus_id=null,source_mode=null where id=tr.id; end if;
 end if;
 if p_kind='deal' then update public.finance_deals set status='Ожидается',received_at=null,return_account_id=null where id=p_id;
 else update public.finance_bonuses set status='Ожидается',received_at=null,return_account_id=null where id=p_id; end if;
 return true;
end $function$
;
create policy manager_read on public.finance_accounts for select to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_insert on public.finance_accounts for insert to authenticated with check (((select finance_private.member_role())='manager') and created_by=(select auth.uid()));
create policy manager_update on public.finance_accounts for update to authenticated using (((select finance_private.member_role())='manager')) with check (((select finance_private.member_role())='manager'));
create policy manager_delete on public.finance_accounts for delete to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_read on public.finance_bonuses for select to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_insert on public.finance_bonuses for insert to authenticated with check (((select finance_private.member_role())='manager') and created_by=(select auth.uid()));
create policy manager_update on public.finance_bonuses for update to authenticated using (((select finance_private.member_role())='manager')) with check (((select finance_private.member_role())='manager'));
create policy manager_delete on public.finance_bonuses for delete to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_read on public.finance_deals for select to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_insert on public.finance_deals for insert to authenticated with check (((select finance_private.member_role())='manager') and created_by=(select auth.uid()));
create policy manager_update on public.finance_deals for update to authenticated using (((select finance_private.member_role())='manager')) with check (((select finance_private.member_role())='manager'));
create policy manager_delete on public.finance_deals for delete to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_read on public.finance_planned_payments for select to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_insert on public.finance_planned_payments for insert to authenticated with check (((select finance_private.member_role())='manager') and created_by=(select auth.uid()));
create policy manager_update on public.finance_planned_payments for update to authenticated using (((select finance_private.member_role())='manager')) with check (((select finance_private.member_role())='manager'));
create policy manager_delete on public.finance_planned_payments for delete to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_read on public.finance_transfers for select to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_insert on public.finance_transfers for insert to authenticated with check (((select finance_private.member_role())='manager') and created_by=(select auth.uid()));
create policy manager_update on public.finance_transfers for update to authenticated using (((select finance_private.member_role())='manager')) with check (((select finance_private.member_role())='manager'));
create policy manager_delete on public.finance_transfers for delete to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_read on public.finance_transactions for select to authenticated using (((select finance_private.member_role())='manager'));
create policy manager_insert on public.finance_transactions for insert to authenticated with check (((select finance_private.member_role())='manager') and investor_id is null and created_by=(select auth.uid()));
create policy manager_update on public.finance_transactions for update to authenticated using (((select finance_private.member_role())='manager') and investor_id is null) with check (((select finance_private.member_role())='manager') and investor_id is null);
create policy manager_delete on public.finance_transactions for delete to authenticated using (((select finance_private.member_role())='manager') and investor_id is null);
create policy manager_read on public.finance_documents for select to authenticated using (((select finance_private.member_role())='manager') and (transaction_id is not null or deal_id is not null or bonus_id is not null));
create policy manager_insert on public.finance_documents for insert to authenticated with check (((select finance_private.member_role())='manager') and (transaction_id is not null or deal_id is not null or bonus_id is not null) and created_by=(select auth.uid()));
create policy manager_update on public.finance_documents for update to authenticated using (((select finance_private.member_role())='manager') and (transaction_id is not null or deal_id is not null or bonus_id is not null)) with check (((select finance_private.member_role())='manager') and (transaction_id is not null or deal_id is not null or bonus_id is not null));
create policy manager_delete on public.finance_documents for delete to authenticated using (((select finance_private.member_role())='manager') and (transaction_id is not null or deal_id is not null or bonus_id is not null));
create policy manager_read on public.finance_cash_deal_receipts for select to authenticated using (((select finance_private.member_role())='manager'));
create or replace function finance_private.manager_document_path(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
 select finance_private.member_role()='manager' and (
  exists(select 1 from public.finance_documents d where d.object_path=p_name and (d.transaction_id is not null or d.deal_id is not null or d.bonus_id is not null))
  or ((storage.foldername(p_name))[1]=auth.uid()::text and not exists(select 1 from public.finance_documents d where d.object_path=p_name))
 )
$$;
revoke all on function finance_private.manager_document_path(text) from public, anon, authenticated;
grant execute on function finance_private.manager_document_path(text) to authenticated;
create policy manager_storage_read on storage.objects for select to authenticated using (bucket_id='finance-documents' and (select finance_private.member_role())='manager' and finance_private.manager_document_path(name));
create policy manager_storage_upload on storage.objects for insert to authenticated with check (bucket_id='finance-documents' and (select finance_private.member_role())='manager' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy manager_storage_delete on storage.objects for delete to authenticated using (bucket_id='finance-documents' and (select finance_private.member_role())='manager' and finance_private.manager_document_path(name));

-- Only expose settings relevant to permitted finance/treasury pages; never reveal or overwrite growth strategy.
create or replace function finance_private.manager_settings(p_patch jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.finance_settings%rowtype;
begin
 if finance_private.member_role() is distinct from 'manager' or auth.uid() is null then raise exception 'manager required' using errcode='42501'; end if;
 if p_patch is null or jsonb_typeof(p_patch)<>'object' or length(p_patch::text)>250000 or (p_patch - array['capital','fixed','fundVersions','fundTargets']) <> '{}'::jsonb then raise exception 'invalid patch' using errcode='22023'; end if;
 if p_patch?'capital' and (jsonb_typeof(p_patch->'capital')<>'number' or (p_patch->>'capital')::numeric<0 or (p_patch->>'capital')::numeric>1000000000000) then raise exception 'invalid capital' using errcode='22023'; end if;
 if (p_patch?'fixed' and jsonb_typeof(p_patch->'fixed')<>'array') or (p_patch?'fundVersions' and jsonb_typeof(p_patch->'fundVersions')<>'array') or (p_patch?'fundTargets' and jsonb_typeof(p_patch->'fundTargets')<>'object') then raise exception 'invalid finance configuration' using errcode='22023'; end if;
 if p_patch<>'{}'::jsonb then
  update public.finance_settings set capital=case when p_patch?'capital' then (p_patch->>'capital')::numeric else capital end,
  strategy_config=coalesce(strategy_config,'{}'::jsonb)||(p_patch-'capital') where id=1 returning * into s;
 else select * into s from public.finance_settings where id=1; end if;
 return jsonb_build_object('capital',s.capital,'company_name',s.company_name,'tax_rate',s.tax_rate,'tax_base',s.tax_base,'strategy_config',
  coalesce((select jsonb_object_agg(k,v) from jsonb_each(coalesce(s.strategy_config,'{}'::jsonb)) as e(k,v) where k in ('fixed','fundVersions','fundTargets')),'{}'::jsonb));
end $$;
revoke all on function finance_private.manager_settings(jsonb) from public, anon, authenticated;
grant execute on function finance_private.manager_settings(jsonb) to authenticated;
create or replace function public.finance_manager_settings(p_patch jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$ select finance_private.manager_settings(p_patch) $$;
revoke all on function public.finance_manager_settings(jsonb) from public, anon, authenticated;
grant execute on function public.finance_manager_settings(jsonb) to authenticated;
