-- Add accounting classification for cash-only movements and precise historical receipts.
alter table public.finance_transactions add column cash_only boolean not null default false;
alter table public.finance_transactions add constraint finance_tx_linked_profit check(not cash_only or source_mode is null);
grant insert(cash_only), update(cash_only) on public.finance_transactions to authenticated;
alter table public.finance_bonuses add column reward_exact numeric(16,2) check(reward_exact >= 0),
 add column reward_unknown boolean not null default false,
 add column ledger_note text not null default '' check(length(ledger_note)<=4000);
alter table public.finance_bonuses alter column reward set expression as (coalesce(reward_exact, round(amount * rate / 100,2)));
alter table public.finance_bonuses add constraint finance_bonus_unknown_rate check(not reward_unknown or (reward_exact is null and rate=0));
grant insert(reward_exact,reward_unknown,ledger_note), update(reward_exact,reward_unknown,ledger_note) on public.finance_bonuses to authenticated;
-- Prevent altering a confirmed receipt's exact reward, same as other guarded fields.
create function finance_private.guard_exact_bonus_reward() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.status='Возвращено' and (new.reward_exact,new.reward_unknown) is distinct from (old.reward_exact,old.reward_unknown) then raise exception 'FINANCE_REOPEN_RECEIPT_FIRST' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function finance_private.guard_exact_bonus_reward() from public,anon;
create trigger finance_guard_exact_reward before update on public.finance_bonuses for each row execute function finance_private.guard_exact_bonus_reward();
-- Staged observations do not affect financial totals until manually resolved.
create table public.finance_import_review (
 id uuid primary key default gen_random_uuid(), date_label text not null check(length(date_label)<=120),
 description text not null check(length(btrim(description)) between 1 and 1000),
 amount numeric(16,2), flow text not null check(flow in ('in','out','unknown','check')),
 reason text not null check(length(reason)<=2000),
 resolved boolean not null default false, created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.finance_import_review enable row level security;
revoke all on public.finance_import_review from public,anon,authenticated;
grant select on public.finance_import_review to authenticated;
grant update(resolved) on public.finance_import_review to authenticated;
create policy finance_review_read on public.finance_import_review for select to authenticated using ((select finance_private.member_role()) in ('admin','accountant','employee'));
create policy finance_review_update on public.finance_import_review for update to authenticated using ((select finance_private.member_role()) in ('admin','accountant')) with check ((select finance_private.member_role()) in ('admin','accountant'));
create trigger finance_touch before update on public.finance_import_review for each row execute function finance_private.touch_updated_at();
create trigger finance_audit after insert or update or delete on public.finance_import_review for each row execute function finance_private.audit_change();