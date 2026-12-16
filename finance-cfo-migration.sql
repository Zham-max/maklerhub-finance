begin;
create table public.finance_investors (
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(btrim(name)) between 1 and 240),
 contract_ref text not null default '' check(length(contract_ref)<=160),
 principal numeric(16,2) not null check(principal>0),
 rate numeric(9,4) not null check(rate>=0 and rate<=1000),
 rate_basis text not null default 'annual' check(rate_basis in ('annual','monthly')),
 start_at date not null,
 due_at date not null check(due_at>=start_at),
 interest_schedule text not null default 'monthly' check(interest_schedule in ('monthly','maturity')),
 account_id uuid references public.finance_accounts(id) on delete restrict,
 note text not null default '' check(length(note)<=4000),
 archived boolean not null default false,
 created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.finance_investors enable row level security;
revoke all on public.finance_investors from public,anon,authenticated;
grant select,delete on public.finance_investors to authenticated;
grant insert (name,contract_ref,principal,rate,rate_basis,start_at,due_at,interest_schedule,account_id,note,archived) on public.finance_investors to authenticated;
grant update (name,contract_ref,principal,rate,rate_basis,start_at,due_at,interest_schedule,account_id,note,archived) on public.finance_investors to authenticated;
create policy finance_investors_read on public.finance_investors for select to authenticated using ((select finance_private.member_role()) in ('admin','accountant'));
create policy finance_investors_insert on public.finance_investors for insert to authenticated with check ((select finance_private.member_role()) in ('admin','accountant') and created_by=(select auth.uid()));
create policy finance_investors_update on public.finance_investors for update to authenticated using ((select finance_private.member_role()) in ('admin','accountant')) with check ((select finance_private.member_role()) in ('admin','accountant'));
create policy finance_investors_delete on public.finance_investors for delete to authenticated using ((select finance_private.member_role())='admin');
create trigger finance_touch before update on public.finance_investors for each row execute function finance_private.touch_updated_at();
create trigger finance_audit after insert or update or delete on public.finance_investors for each row execute function finance_private.audit_change();
alter table public.finance_transactions add column investor_id uuid references public.finance_investors(id) on delete restrict;
alter table public.finance_transactions add constraint finance_tx_investor_check check (investor_id is null or (source_mode is null and property_bonus_id is null and ((type='income' and cash_only and category='Привлечённые средства') or (type='expense' and cash_only and category='Возврат привлечённых средств') or (type='expense' and not cash_only and category='Проценты инвесторам'))));
create index finance_transactions_investor_idx on public.finance_transactions(investor_id) where investor_id is not null;
grant insert (investor_id), update (investor_id) on public.finance_transactions to authenticated;
alter table public.finance_transactions drop constraint finance_tx_fund_key_check;
alter table public.finance_transactions add constraint finance_tx_fund_key_check check (fund_key is null or (type='expense' and not cash_only and fund_key in ('salary','ads','reserve','tests','tax','none')));
commit;