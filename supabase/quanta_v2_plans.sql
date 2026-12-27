-- Active planning data is intentionally separate from Firestore's snapshots.
-- Apply after quanta_v2_api.sql. No original tables outside quanta are altered.
begin;
create table quanta.current_accounts(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 id uuid not null default gen_random_uuid(),
 name text not null check(length(trim(name)) between 1 and 100),
 currency text not null check(currency in ('DOP','USD')),
 balance_minor bigint,
 as_of date,
 archived boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(owner_id,id),
 check((balance_minor is null)=(as_of is null))
);
create table quanta.current_budgets(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 id uuid not null default gen_random_uuid(),
 name text not null check(length(trim(name)) between 1 and 100),
 category text,
 currency text not null check(currency in ('DOP','USD')),
 limit_minor bigint not null check(limit_minor>0),
 period text not null check(period in ('monthly','yearly')),
 archived boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(owner_id,id),
 check(category is null or length(trim(category)) between 1 and 100)
);
create table quanta.current_goals(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 id uuid not null default gen_random_uuid(),
 name text not null check(length(trim(name)) between 1 and 100),
 currency text not null check(currency in ('DOP','USD')),
 target_minor bigint not null check(target_minor>0),
 saved_minor bigint not null default 0 check(saved_minor>=0),
 target_date date,
 archived boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(owner_id,id)
);
do $policies$
declare n text;
begin
 foreach n in array array['current_accounts','current_budgets','current_goals'] loop
  execute format('alter table quanta.%I enable row level security',n);
  execute format('alter table quanta.%I force row level security',n);
  execute format('revoke all on quanta.%I from public,anon,authenticated,service_role',n);
  execute format('grant select,insert,update on quanta.%I to authenticated',n);
  execute format('create policy quanta_active_owner on quanta.%I for all to authenticated using (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid()))) with check (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n,n);
 end loop;
end $policies$;
create view public.quanta_current_accounts with (security_invoker=true) as
select owner_id,id,name,currency,balance_minor,as_of,archived,created_at from quanta.current_accounts;
create view public.quanta_current_budgets with (security_invoker=true) as
select owner_id,id,name,category,currency,limit_minor,period,archived,created_at from quanta.current_budgets;
create view public.quanta_current_goals with (security_invoker=true) as
select owner_id,id,name,currency,target_minor,saved_minor,target_date,archived,created_at from quanta.current_goals;
revoke all on public.quanta_current_accounts,public.quanta_current_budgets,public.quanta_current_goals from public,anon,authenticated,service_role;
grant select,insert,update on public.quanta_current_accounts,public.quanta_current_budgets,public.quanta_current_goals to authenticated;

create policy quanta_insert_manual_movement on quanta.transactions for insert to authenticated
with check(source='manual' and status='confirmed' and account_id is null and category_id is null and kind in ('expense','income','withdrawal') and
 exists(select 1 from quanta.owners o where o.id=transactions.owner_id and o.auth_user_id=(select auth.uid())));

create function public.quanta_record_manual_movement(p_key uuid,p_kind text,p_date date,p_amount_minor bigint,p_currency text,p_description text,p_category text default null)
returns text language plpgsql security invoker set search_path='' as $manual$
declare o uuid; tx text; existing record;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if p_key is null or p_kind is null or p_kind not in ('income','expense','withdrawal') or p_date is null
 or p_currency is null or p_currency not in ('DOP','USD') or p_amount_minor is null or p_amount_minor<=0
 or p_amount_minor>9007199254740991 or length(trim(coalesce(p_description,''))) not between 1 and 160
 or length(coalesce(p_category,''))>100 then raise exception 'Invalid movement';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':manual:'||p_key::text,0));
 select id,kind,occurred_on,amount_minor,currency,description,legacy_payload into existing from quanta.transactions
 where owner_id=o and source='manual' and source_key=p_key::text;
 if found then
  if existing.kind<>p_kind or existing.occurred_on<>p_date or existing.amount_minor<>p_amount_minor or existing.currency<>p_currency
   or existing.description<>trim(p_description) or coalesce(existing.legacy_payload->>'category_suggested','')<>coalesce(nullif(trim(p_category),''),'') then
   raise exception 'Conflicting retry; not duplicated';
  end if;
  return existing.id;
 end if;
 tx:=gen_random_uuid()::text;
 insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
 values(o,tx,p_kind,p_date,p_amount_minor,p_currency,trim(p_description),'manual',p_key::text,'confirmed',jsonb_build_object('category_suggested',nullif(trim(p_category),''),'balance_effect','none'));
 return tx;
end $manual$;
revoke execute on function public.quanta_record_manual_movement(uuid,text,date,bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.quanta_record_manual_movement(uuid,text,date,bigint,text,text,text) to authenticated;
commit;
