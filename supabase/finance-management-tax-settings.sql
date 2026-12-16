-- Already applied to the Frankfurt test project. Run once on a new deployment after the initial schema.
alter table public.finance_settings
  add column tax_rate numeric(5,2) check (tax_rate between 0 and 100),
  add column tax_base text not null default 'income' check (tax_base in ('income','profit'));
comment on column public.finance_settings.tax_rate is 'Optional management estimate rate; null means not configured, not a statutory tax rate.';
comment on column public.finance_settings.tax_base is 'Management estimate base: recorded income or positive recorded income less operating expense.';
