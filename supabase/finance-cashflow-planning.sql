
-- Additive migration for the Finance test project. Existing financial records are not rewritten.
create table public.finance_accounts (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 1 and 120),
 kind text not null check(kind in ('bank','cash','other')),
 opening_date date not null,
 opening_balance numeric(16,2) not null default 0,
 active boolean not null default true,
 created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.finance_transactions
 add column account_id uuid references public.finance_accounts(id) on delete restrict,
 add column direction text not null default 'general' check(direction in ('general','commission','bonus')),
 add column source_deal_id uuid unique references public.finance_deals(id) on delete restrict,
 add column source_bonus_id uuid unique references public.finance_bonuses(id) on delete restrict,
 add column source_mode text check(source_mode in ('generated','linked')),
 add constraint finance_tx_single_source check(num_nonnulls(source_deal_id,source_bonus_id)<=1 and (source_mode is not null)=(num_nonnulls(source_deal_id,source_bonus_id)=1));
alter table public.finance_deals
 add column issue_account_id uuid references public.finance_accounts(id) on delete restrict,
 add column return_account_id uuid references public.finance_accounts(id) on delete restrict;
alter table public.finance_bonuses
 add column issue_account_id uuid references public.finance_accounts(id) on delete restrict,
 add column return_account_id uuid references public.finance_accounts(id) on delete restrict;
create table public.finance_planned_payments (
 id uuid primary key default gen_random_uuid(), name text not null check(length(btrim(name)) between 1 and 240),
 type text not null check(type in ('income','expense')), category text not null check(length(btrim(category)) between 1 and 120),
 amount numeric(16,2) not null check(amount>0), due date not null,
 account_id uuid references public.finance_accounts(id) on delete restrict,
 direction text not null default 'general' check(direction in ('general','commission','bonus')),
 status text not null default 'pending' check(status in ('pending','paid','cancelled')),
 actual_transaction_id uuid unique references public.finance_transactions(id) on delete restrict,
 note text not null default '' check(length(note)<=4000),
 created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check((status='paid')=(actual_transaction_id is not null))
);
create table public.finance_budgets (
 id uuid primary key default gen_random_uuid(), month date not null check(extract(day from month)=1),
 type text not null check(type in ('income','expense')), category text not null check(length(btrim(category)) between 1 and 120),
 amount numeric(16,2) not null check(amount>=0),
 created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(month,type,category)
);
create table public.finance_transfers (
 id uuid primary key default gen_random_uuid(), date date not null,
 from_account_id uuid not null references public.finance_accounts(id) on delete restrict,
 to_account_id uuid not null references public.finance_accounts(id) on delete restrict,
 amount numeric(16,2) not null check(amount>0), note text not null default '' check(length(note)<=4000),
 created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(from_account_id<>to_account_id)
);
create index finance_tx_account_date_idx on public.finance_transactions(account_id,date);
create index finance_deals_issue_account_idx on public.finance_deals(issue_account_id);
create index finance_deals_return_account_idx on public.finance_deals(return_account_id);
create index finance_bonus_issue_account_idx on public.finance_bonuses(issue_account_id);
create index finance_bonus_return_account_idx on public.finance_bonuses(return_account_id);
create index finance_plan_account_idx on public.finance_planned_payments(account_id);
create index finance_plan_due_idx on public.finance_planned_payments(due) where status='pending';
create index finance_transfer_from_idx on public.finance_transfers(from_account_id,date);
create index finance_transfer_to_idx on public.finance_transfers(to_account_id,date);
do $$
declare t text;
begin
 foreach t in array array['finance_accounts','finance_planned_payments','finance_budgets','finance_transfers'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon, public',t);
  execute format('grant select,insert,update,delete on public.%I to authenticated',t);
  execute format('create policy finance_read on public.%I for select to authenticated using ((select finance_private.member_role()) in (''admin'',''accountant'',''employee''))',t);
  if t='finance_accounts' then
   execute format('create policy finance_insert on public.%I for insert to authenticated with check ((select finance_private.member_role())=''admin'' and created_by=(select auth.uid()))',t);
   execute format('create policy finance_update on public.%I for update to authenticated using ((select finance_private.member_role())=''admin'') with check ((select finance_private.member_role())=''admin'')',t);
  else
   execute format('create policy finance_insert on public.%I for insert to authenticated with check ((select finance_private.member_role()) in (''admin'',''accountant'') and created_by=(select auth.uid()))',t);
   execute format('create policy finance_update on public.%I for update to authenticated using ((select finance_private.member_role()) in (''admin'',''accountant'')) with check ((select finance_private.member_role()) in (''admin'',''accountant''))',t);
  end if;
  execute format('create policy finance_delete on public.%I for delete to authenticated using ((select finance_private.member_role())=''admin'')',t);
  execute format('create trigger finance_touch before update on public.%I for each row execute function finance_private.touch_updated_at()',t);
  execute format('create trigger finance_audit after insert or update or delete on public.%I for each row execute function finance_private.audit_change()',t);
 end loop;
end $$;
-- A linked income must match the confirmed receipt, not the principal.
create function finance_private.check_funding_income() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_fee numeric; v_date date; v_status text; v_account uuid; v_cat text;
begin
 if new.source_deal_id is null and new.source_bonus_id is null then return new; end if;
 if new.source_deal_id is not null then
  select fee,received_at,status,return_account_id into v_fee,v_date,v_status,v_account from public.finance_deals where id=new.source_deal_id;
  v_cat:='Комиссия застройщика';
 else
  select reward,received_at,status,return_account_id into v_fee,v_date,v_status,v_account from public.finance_bonuses where id=new.source_bonus_id;
  v_cat:='Доход программы «Бонус»';
 end if;
 if v_status is distinct from 'Возвращено' or new.type<>'income' or new.category<>v_cat or new.amount is distinct from v_fee or new.date is distinct from v_date or new.account_id is distinct from v_account then
  raise exception 'FINANCE_RECEIPT_MISMATCH' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function finance_private.check_funding_income() from public,anon;
create trigger finance_funding_income_check before insert or update on public.finance_transactions for each row execute function finance_private.check_funding_income();
-- A financial correction first has to explicitly reopen the recognized receipt.
create function finance_private.guard_confirmed_funding() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_linked boolean;
begin
 if tg_table_name='finance_deals' then
  select exists(select 1 from public.finance_transactions where source_deal_id=old.id) into v_linked;
  if v_linked and (new.status,new.received_at,new.return_account_id,new.advance,new.fee,new.issue_date) is distinct from (old.status,old.received_at,old.return_account_id,old.advance,old.fee,old.issue_date) then raise exception 'FINANCE_REOPEN_RECEIPT_FIRST' using errcode='23514'; end if;
 else
  select exists(select 1 from public.finance_transactions where source_bonus_id=old.id) into v_linked;
  if v_linked and (new.status,new.received_at,new.return_account_id,new.amount,new.rate,new.issue_date) is distinct from (old.status,old.received_at,old.return_account_id,old.amount,old.rate,old.issue_date) then raise exception 'FINANCE_REOPEN_RECEIPT_FIRST' using errcode='23514'; end if;
 end if;
 return new;
end $$;
revoke all on function finance_private.guard_confirmed_funding() from public,anon;
create trigger finance_guard_receipt before update on public.finance_deals for each row execute function finance_private.guard_confirmed_funding();
create trigger finance_guard_receipt before update on public.finance_bonuses for each row execute function finance_private.guard_confirmed_funding();
-- One atomic, idempotent server operation: confirm funding and recognize margin only.
create function public.finance_confirm_receipt(p_kind text,p_id uuid,p_date date,p_account uuid,p_existing uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare v_fee numeric; v_issue date; v_name text; v_cat text; v_status text; v_link uuid; v_account uuid:=p_account; v_date date:=p_date; tr public.finance_transactions%rowtype;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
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
  if not found or tr.type<>'income' or tr.category<>v_cat or tr.amount is distinct from v_fee or tr.source_mode is not null then raise exception 'FINANCE_INCOME_NOT_MATCHING' using errcode='23514'; end if;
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
end $$;
revoke all on function public.finance_confirm_receipt(text,uuid,date,uuid,uuid) from public,anon;
grant execute on function public.finance_confirm_receipt(text,uuid,date,uuid,uuid) to authenticated;
-- Admin-only correction; generated income is removed only if no dependent documents/payments exist.
create function public.finance_reopen_receipt(p_kind text,p_id uuid) returns boolean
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
 if tr.id is not null then
  if tr.source_mode='generated' then delete from public.finance_transactions where id=tr.id;
  else update public.finance_transactions set source_deal_id=null,source_bonus_id=null,source_mode=null where id=tr.id; end if;
 end if;
 if p_kind='deal' then update public.finance_deals set status='Ожидается',received_at=null,return_account_id=null where id=p_id;
 else update public.finance_bonuses set status='Ожидается',received_at=null,return_account_id=null where id=p_id; end if;
 return true;
end $$;
revoke all on function public.finance_reopen_receipt(text,uuid) from public,anon;
grant execute on function public.finance_reopen_receipt(text,uuid) to authenticated;
create function public.finance_confirm_plan(p_id uuid,p_date date,p_existing uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare p public.finance_planned_payments%rowtype; tr public.finance_transactions%rowtype; v_id uuid;
begin
 if coalesce(finance_private.member_role(),'') not in ('admin','accountant') then raise exception 'NO_MEMBERSHIP' using errcode='42501'; end if;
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
end $$;
revoke all on function public.finance_confirm_plan(uuid,date,uuid) from public,anon;
grant execute on function public.finance_confirm_plan(uuid,date,uuid) to authenticated;

-- Extend existing column-level grants, without giving clients audit/owner columns.
grant insert (issue_account_id,return_account_id), update (issue_account_id,return_account_id) on public.finance_deals to authenticated;
grant insert (issue_account_id,return_account_id), update (issue_account_id,return_account_id) on public.finance_bonuses to authenticated;
grant insert (account_id,direction,source_deal_id,source_bonus_id,source_mode), update (account_id,direction,source_deal_id,source_bonus_id,source_mode) on public.finance_transactions to authenticated;
