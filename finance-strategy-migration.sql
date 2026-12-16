-- Applied to the existing Frankfurt database: strategy/funds/property metadata.
begin;
alter table public.finance_settings add column if not exists strategy_config jsonb not null default '{}'::jsonb;
alter table public.finance_settings add constraint finance_strategy_config_shape check (jsonb_typeof(strategy_config)='object' and octet_length(strategy_config::text)<=100000);
alter table public.finance_bonuses add column if not exists property_details jsonb not null default '{}'::jsonb;
alter table public.finance_bonuses add constraint finance_bonus_property_shape check (jsonb_typeof(property_details)='object' and octet_length(property_details::text)<=10000);
alter table public.finance_transactions add column if not exists fund_key text;
alter table public.finance_transactions add constraint finance_tx_fund_key_check check (fund_key is null or (type='expense' and not cash_only and fund_key in ('salary','ads','reserve','tests','none')));
alter table public.finance_transactions add column if not exists property_bonus_id uuid references public.finance_bonuses(id) on delete restrict;
alter table public.finance_transactions add constraint finance_tx_property_commission_check check (property_bonus_id is null or (type='income' and not cash_only and category='Комиссия застройщика' and source_mode is null));
create index if not exists finance_transactions_property_bonus_idx on public.finance_transactions(property_bonus_id) where property_bonus_id is not null;
commit;

begin;
grant update (strategy_config) on public.finance_settings to authenticated;
grant insert (property_details), update (property_details) on public.finance_bonuses to authenticated;
grant insert (fund_key,property_bonus_id), update (fund_key,property_bonus_id) on public.finance_transactions to authenticated;
commit;
