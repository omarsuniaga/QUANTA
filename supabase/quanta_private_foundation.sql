create schema quanta;
revoke all on schema quanta from public, anon, authenticated, service_role;

create table quanta.owners (
  id uuid primary key default gen_random_uuid(),
  legacy_user_id text unique,
  auth_user_id uuid unique,
  created_at timestamptz not null default now()
);

create table quanta.import_runs (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id uuid not null default gen_random_uuid(),
  source text not null check (source in ('firebase','gmail','apptividades','musa','manual')),
  source_key text not null,
  status text not null default 'staged' check (status in ('staged','validated','committed','failed')),
  expected_count integer check (expected_count >= 0),
  created_at timestamptz not null default now(),
  primary key(owner_id,id), unique(owner_id,source,source_key)
);
create table quanta.source_records (
  owner_id uuid not null,
  id uuid not null default gen_random_uuid(),
  run_id uuid not null,
  source text not null check (source in ('firebase','gmail','apptividades','musa','manual')),
  record_kind text not null,
  source_key text not null,
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  status text not null default 'pending' check (status in ('pending','validated','linked','rejected','duplicate','conflict')),
  received_at timestamptz not null default now(),
  primary key(owner_id,id),
  unique(owner_id,source,record_kind,source_key),
  foreign key(owner_id,run_id) references quanta.import_runs(owner_id,id) on delete restrict
);
create index source_records_run_idx on quanta.source_records(owner_id,run_id);
create index source_records_status_idx on quanta.source_records(owner_id,status);

create table quanta.accounts (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id text not null default gen_random_uuid()::text,
  name text not null,
  institution text,
  account_type text,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  balance_snapshot numeric(20,4),
  snapshot_at timestamptz,
  excluded_from_total boolean not null default false,
  legacy_payload jsonb not null default '{}'::jsonb,
  primary key(owner_id,id)
);
create table quanta.categories (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id text not null default gen_random_uuid()::text,
  name text not null,
  kind text not null check(kind in ('income','expense','both','transfer')),
  legacy_payload jsonb not null default '{}'::jsonb,
  primary key(owner_id,id)
);
create table quanta.transactions (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id text not null default gen_random_uuid()::text,
  account_id text,
  category_id text,
  kind text not null check(kind in ('income','expense','transfer','refund','withdrawal')),
  occurred_on date not null,
  amount_minor bigint not null check(amount_minor>=0),
  currency text not null check(currency ~ '^[A-Z]{3}$'),
  base_currency text check(base_currency ~ '^[A-Z]{3}$'),
  base_amount_minor bigint check(base_amount_minor>=0),
  exchange_rate numeric(24,10) check(exchange_rate>0),
  description text not null default '',
  source text not null check(source in ('firebase','gmail','apptividades','musa','manual')),
  source_key text not null,
  status text not null default 'pending' check(status in ('pending','confirmed','void')),
  included_in_balance boolean,
  legacy_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key(owner_id,id),unique(owner_id,source,source_key),
  foreign key(owner_id,account_id) references quanta.accounts(owner_id,id) on delete restrict,
  foreign key(owner_id,category_id) references quanta.categories(owner_id,id) on delete restrict
);
create index transactions_date_idx on quanta.transactions(owner_id,occurred_on desc);
create index transactions_account_idx on quanta.transactions(owner_id,account_id);
create index transactions_category_idx on quanta.transactions(owner_id,category_id);
create table quanta.transaction_evidence (
  owner_id uuid not null,
  transaction_id text not null,
  evidence_id uuid not null,
  primary key(owner_id,transaction_id,evidence_id),
  unique(owner_id,evidence_id),
  foreign key(owner_id,transaction_id) references quanta.transactions(owner_id,id) on delete restrict,
  foreign key(owner_id,evidence_id) references quanta.source_records(owner_id,id) on delete restrict
);
create table quanta.budgets (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id text not null default gen_random_uuid()::text,
  category_id text,
  period_start date,
  period_end date,
  amount_minor bigint check(amount_minor>=0),
  currency text check(currency ~ '^[A-Z]{3}$'),
  legacy_payload jsonb not null default '{}'::jsonb,
  primary key(owner_id,id),
  check(period_end is null or period_start is null or period_end>=period_start),
  foreign key(owner_id,category_id) references quanta.categories(owner_id,id) on delete restrict
);
create index budgets_category_idx on quanta.budgets(owner_id,category_id);
create table quanta.goals (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id text not null default gen_random_uuid()::text,
  name text not null,
  target_minor bigint check(target_minor>=0),
  saved_minor bigint check(saved_minor>=0),
  currency text check(currency ~ '^[A-Z]{3}$'),
  due_date date,
  legacy_payload jsonb not null default '{}'::jsonb,
  primary key(owner_id,id)
);
create table quanta.subscriptions (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  id text not null default gen_random_uuid()::text,
  merchant text not null,
  amount_minor bigint check(amount_minor>=0),
  currency text check(currency ~ '^[A-Z]{3}$'),
  next_due_on date,
  status text not null default 'unverified' check(status in ('unverified','active','paused','cancelled')),
  legacy_payload jsonb not null default '{}'::jsonb,
  primary key(owner_id,id)
);
create table quanta.preferences (
  owner_id uuid primary key references quanta.owners(id) on delete restrict,
  settings jsonb not null default '{}'::jsonb check(jsonb_typeof(settings)='object')
);
create table quanta.legacy_objects (
  owner_id uuid not null references quanta.owners(id) on delete restrict,
  object_type text not null,
  id text not null,
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  primary key(owner_id,object_type,id)
);
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname='quanta' loop
    execute format('alter table quanta.%I enable row level security',t.tablename);
    execute format('alter table quanta.%I force row level security',t.tablename);
  end loop;
end $$;
revoke all on all tables in schema quanta from public, anon, authenticated, service_role;
revoke all on all sequences in schema quanta from public, anon, authenticated, service_role;
revoke all on all routines in schema quanta from public, anon, authenticated, service_role;
alter default privileges in schema quanta revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema quanta revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges in schema quanta revoke execute on functions from public, anon, authenticated, service_role;
comment on schema quanta is 'Private QUANTA workspace. Not exposed to clients; no access policy or authentication binding until verified. Shared project, no writes to other schemas.';
comment on table quanta.accounts is 'Balance snapshots from verified sources; not a running ledger until opening balances are reconciled.';
comment on table quanta.source_records is 'Staging only. No automatic recognition of expenses, income or account balance changes.';
