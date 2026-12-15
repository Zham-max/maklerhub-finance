-- MAKLER HUB FINANCE — initial TEST database migration
-- Run once in a NEW Supabase project's SQL Editor, not in another company project.
-- Real employee/client details and actual financial records must not be entered here.
-- Access is denied by default; a test user must be explicitly provisioned.
begin;

create schema if not exists finance_private;
revoke all on schema finance_private from public, anon, authenticated;
grant usage on schema finance_private to authenticated;

create table public.finance_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','accountant','employee')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function finance_private.member_role()
returns text
language sql stable security definer set search_path = ''
as $$
  select m.role from public.finance_members m
  where m.user_id = auth.uid() and m.active
$$;
revoke all on function finance_private.member_role() from public, anon, authenticated;
grant execute on function finance_private.member_role() to authenticated;

create table public.finance_transactions (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('income','expense')),
  date date not null default current_date,
  name text not null check (length(btrim(name)) between 1 and 240),
  category text not null check (length(btrim(category)) between 1 and 120),
  amount numeric(16,2) not null check (amount > 0),
  party text not null default '' check (length(party) <= 240),
  note text not null default '' check (length(note) <= 4000),
  expense_kind text check (expense_kind in ('fixed','variable','unexpected')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (type = 'expense' or expense_kind is null)
);

create table public.finance_deals (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 240),
  agent text not null default '' check (length(agent) <= 240),
  developer text not null default '' check (length(developer) <= 240),
  property_price numeric(16,2) check (property_price > 0),
  fee_rate numeric(7,4) check (fee_rate between 0 and 100),
  advance numeric(16,2) not null default 0 check (advance >= 0),
  fee numeric(16,2) not null default 0 check (fee >= 0),
  expected numeric(16,2) generated always as (advance + fee) stored,
  issue_date date not null default current_date,
  due date check (due >= issue_date),
  received_at date check (received_at >= issue_date),
  status text not null default 'Ожидается' check (status in ('Ожидается','Возвращено','Просрочено')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.finance_bonuses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 240),
  amount numeric(16,2) not null check (amount > 0),
  rate numeric(7,4) not null check (rate between 0 and 100),
  reward numeric(16,2) generated always as (round(amount * rate / 100, 2)) stored,
  issue_date date not null default current_date,
  due date not null default (current_date + 7),
  received_at date check (received_at >= issue_date),
  status text not null default 'Ожидается' check (status in ('Ожидается','Возвращено','Просрочено')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due >= issue_date)
);

create table public.finance_settings (
  id smallint primary key check (id = 1),
  company_name text not null default 'МАКЛЕР ХАБ' check (length(btrim(company_name)) between 1 and 240),
  capital numeric(16,2) not null default 0 check (capital >= 0),
  updated_at timestamptz not null default now()
);

create table public.finance_documents (
  id uuid primary key default gen_random_uuid(),
  object_path text not null unique check (length(object_path) between 1 and 512),
  original_name text not null check (length(original_name) between 1 and 255),
  mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  transaction_id uuid references public.finance_transactions(id) on delete restrict,
  deal_id uuid references public.finance_deals(id) on delete restrict,
  bonus_id uuid references public.finance_bonuses(id) on delete restrict,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(transaction_id, deal_id, bonus_id) <= 1)
);

create table public.finance_audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_key text,
  operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
  actor_id uuid,
  before_data jsonb,
  after_data jsonb,
  happened_at timestamptz not null default now()
);

create index finance_transactions_date_idx on public.finance_transactions(date desc);
create index finance_deals_status_idx on public.finance_deals(status);
create index finance_bonuses_due_idx on public.finance_bonuses(due);
create index finance_documents_transaction_idx on public.finance_documents(transaction_id);
create index finance_audit_happened_idx on public.finance_audit_log(happened_at desc);

-- Every exposed table is secured explicitly, even when dashboard auto-RLS is enabled.
alter table public.finance_members enable row level security;
alter table public.finance_transactions enable row level security;
alter table public.finance_deals enable row level security;
alter table public.finance_bonuses enable row level security;
alter table public.finance_settings enable row level security;
alter table public.finance_documents enable row level security;
alter table public.finance_audit_log enable row level security;

revoke all on table public.finance_members, public.finance_transactions,
  public.finance_deals, public.finance_bonuses, public.finance_settings,
  public.finance_documents, public.finance_audit_log
  from public, anon, authenticated;

grant select on public.finance_members, public.finance_transactions,
  public.finance_deals, public.finance_bonuses, public.finance_settings,
  public.finance_documents, public.finance_audit_log to authenticated;

-- No client can grant membership or edit its own role. Provision from the dashboard.
create policy finance_members_read on public.finance_members for select to authenticated
using (user_id = (select auth.uid()) or (select finance_private.member_role()) = 'admin');

-- Initial role model: admin/accountant can edit; employee can read;
-- deletion is reserved for admin. Every non-member is denied.
do $$
declare t text;
begin
  foreach t in array array['finance_transactions','finance_deals','finance_bonuses','finance_documents']
  loop
    execute format('create policy %I on public.%I for select to authenticated using ((select finance_private.member_role()) in (''admin'',''accountant'',''employee''))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select finance_private.member_role()) in (''admin'',''accountant'') and created_by = (select auth.uid()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select finance_private.member_role()) in (''admin'',''accountant'')) with check ((select finance_private.member_role()) in (''admin'',''accountant''))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select finance_private.member_role()) = ''admin'')', t || '_delete', t);
    execute format('grant delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Column-specific grants protect ownership, timestamps and computed values.
grant insert (id,type,date,name,category,amount,party,note,expense_kind),
      update (type,date,name,category,amount,party,note,expense_kind)
on public.finance_transactions to authenticated;
grant insert (id,name,agent,developer,property_price,fee_rate,advance,fee,issue_date,due,received_at,status),
      update (name,agent,developer,property_price,fee_rate,advance,fee,issue_date,due,received_at,status)
on public.finance_deals to authenticated;
grant insert (id,name,amount,rate,issue_date,due,received_at,status),
      update (name,amount,rate,issue_date,due,received_at,status)
on public.finance_bonuses to authenticated;
grant insert (id,object_path,original_name,mime_type,size_bytes,transaction_id,deal_id,bonus_id),
      update (original_name,transaction_id,deal_id,bonus_id)
on public.finance_documents to authenticated;
grant update (capital,company_name) on public.finance_settings to authenticated;

create policy finance_settings_read on public.finance_settings for select to authenticated
using ((select finance_private.member_role()) in ('admin','accountant','employee'));
create policy finance_settings_edit on public.finance_settings for update to authenticated
using ((select finance_private.member_role()) = 'admin')
with check ((select finance_private.member_role()) = 'admin');
create policy finance_audit_read on public.finance_audit_log for select to authenticated
using ((select finance_private.member_role()) = 'admin');

create or replace function finance_private.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function finance_private.touch_updated_at() from public, anon, authenticated;

create or replace function finance_private.audit_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare before_row jsonb; after_row jsonb;
begin
  if TG_OP in ('UPDATE','DELETE') then before_row := to_jsonb(old); end if;
  if TG_OP in ('INSERT','UPDATE') then after_row := to_jsonb(new); end if;
  insert into public.finance_audit_log (table_name, row_key, operation, actor_id, before_data, after_data)
    values (TG_TABLE_NAME,
            coalesce(after_row->>'id',before_row->>'id',after_row->>'user_id',before_row->>'user_id'),
            TG_OP,auth.uid(),before_row,after_row);
  return null;
end $$;
revoke all on function finance_private.audit_change() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['finance_transactions','finance_deals','finance_bonuses','finance_documents','finance_settings']
  loop
    execute format('create trigger finance_touch before update on public.%I for each row execute function finance_private.touch_updated_at()', t);
  end loop;
  foreach t in array array['finance_members','finance_transactions','finance_deals','finance_bonuses','finance_documents','finance_settings']
  loop
    execute format('create trigger finance_audit after insert or update or delete on public.%I for each row execute function finance_private.audit_change()', t);
  end loop;
end $$;

insert into public.finance_settings (id) values (1);

-- Private receipts/documents: 10 MB per object, PDF and common raster images only.
-- Files stay private; access uses the logged-in member and RLS, never a secret key.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('finance-documents','finance-documents',false,10485760,
        array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

create policy finance_storage_read on storage.objects for select to authenticated
using (bucket_id = 'finance-documents'
       and (select finance_private.member_role()) in ('admin','accountant','employee'));
create policy finance_storage_upload on storage.objects for insert to authenticated
with check (bucket_id = 'finance-documents'
       and (select finance_private.member_role()) in ('admin','accountant')
       and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy finance_storage_delete on storage.objects for delete to authenticated
using (bucket_id = 'finance-documents'
       and (select finance_private.member_role()) = 'admin');

commit;

-- Next step, after creating a fictitious test user in Authentication > Users:
-- run a SEPARATE query in SQL Editor replacing the UUID with the test user's User UID.
-- insert into public.finance_members (user_id, role)
-- values ('00000000-0000-0000-0000-000000000000', 'admin');
-- Disable public sign-up in Authentication settings before using the application.
