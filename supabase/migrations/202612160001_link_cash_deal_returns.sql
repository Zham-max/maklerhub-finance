begin;
create table public.finance_cash_deal_receipts (
 id uuid primary key references public.finance_transactions(id) on delete restrict,
 principal_id uuid not null unique references public.finance_transactions(id) on delete restrict,
 profit_id uuid unique references public.finance_transactions(id) on delete restrict,
 principal_generated boolean not null,
 profit_generated boolean not null default false,
 created_by uuid default auth.uid(),
 created_at timestamptz not null default now(),
 check (id <> principal_id and (profit_id is null or (id <> profit_id and principal_id <> profit_id))),
 check (profit_id is not null or not profit_generated)
);
alter table public.finance_cash_deal_receipts enable row level security;
revoke all on public.finance_cash_deal_receipts from public, anon, authenticated;
grant select on public.finance_cash_deal_receipts to authenticated;
create policy cash_deal_receipts_read on public.finance_cash_deal_receipts for select to authenticated using ((select finance_private.member_role()) in ('admin','accountant','employee'));
create trigger finance_audit after insert or update or delete on public.finance_cash_deal_receipts for each row execute function finance_private.audit_change();
create function finance_private.guard_cash_deal_receipt() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.finance_cash_deal_receipts r where old.id in (r.id,r.principal_id,r.profit_id)) then
  raise exception 'Сначала отмените подтверждение возврата сделки' using errcode='23514';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function finance_private.guard_cash_deal_receipt() from public, anon, authenticated;
create trigger finance_cash_deal_receipt_guard before update or delete on public.finance_transactions for each row execute function finance_private.guard_cash_deal_receipt();
create function public.finance_confirm_cash_deal_return(p_id uuid,p_date date,p_amount numeric,p_account uuid,p_principal uuid,p_profit uuid,p_confirm_new boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare x public.finance_transactions%rowtype; t public.finance_transactions%rowtype; v_principal uuid:=p_principal; v_profit uuid:=p_profit; v_margin numeric;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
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
end $$;
revoke all on function public.finance_confirm_cash_deal_return(uuid,date,numeric,uuid,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.finance_confirm_cash_deal_return(uuid,date,numeric,uuid,uuid,uuid,boolean) to authenticated;
create function public.finance_reopen_cash_deal_return(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.finance_cash_deal_receipts%rowtype;
begin
 if coalesce(finance_private.member_role(),'')<>'admin' then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
 perform 1 from public.finance_transactions where id=p_id for update;
 select * into r from public.finance_cash_deal_receipts where id=p_id for update;
 if not found then return false; end if;
 if exists(select 1 from public.finance_documents d where (r.principal_generated and d.transaction_id=r.principal_id) or (r.profit_generated and d.transaction_id=r.profit_id)) then raise exception 'Сначала перенесите документы с автоматически созданных поступлений'; end if;
 -- Remove relation first so generated records can be removed, keeping manually-linked records.
 delete from public.finance_cash_deal_receipts where id=p_id;
 if r.principal_generated then delete from public.finance_transactions where id=r.principal_id; end if;
 if r.profit_generated then delete from public.finance_transactions where id=r.profit_id; end if;
 return true;
end $$;
revoke all on function public.finance_reopen_cash_deal_return(uuid) from public, anon, authenticated;
grant execute on function public.finance_reopen_cash_deal_return(uuid) to authenticated;
commit;