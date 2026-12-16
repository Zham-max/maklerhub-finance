-- Link actual booking and realtor compensation to an existing Bonus deal.
alter table public.finance_transactions
 add column if not exists bonus_operation_id uuid references public.finance_bonuses(id) on delete restrict;
alter table public.finance_transactions
 add constraint finance_tx_bonus_operation_check check (
  bonus_operation_id is null or (
   not cash_only and direction='bonus'
   and source_mode is null and source_deal_id is null and source_bonus_id is null
   and property_bonus_id is null and investor_id is null
   and ((type='income' and category in ('Бронь / задаток','Невозвратная бронь'))
     or (type='expense' and category in ('КВ риелторам','Возврат брони / задатка')))
  )
 );
create index if not exists finance_tx_bonus_operation_idx on public.finance_transactions(bonus_operation_id) where bonus_operation_id is not null;
grant insert (bonus_operation_id), update (bonus_operation_id) on public.finance_transactions to authenticated;
notify pgrst, 'reload schema';
