-- QUANTA v2: narrow, authenticated API for the private QUANTA schema.
-- Apply only after quanta_private_foundation. Neither private schema is exposed.
-- Prefix-only PostgREST façades in public avoid changing shared API settings.
-- Owner binding is a separate, audited operation, not hardcoded here.
begin;
create schema quanta_api;
revoke all on schema quanta_api from public, anon, authenticated, service_role;
grant usage on schema quanta_api to authenticated;
grant usage on schema quanta to authenticated;

-- No account can authorize itself. Owners are bound by an administrator.
grant select (id, auth_user_id) on quanta.owners to authenticated;
create policy quanta_owner_self on quanta.owners for select to authenticated
  using (auth_user_id = (select auth.uid()));

-- These tables remain private to the API: RLS is applied at the underlying row.
do $policy$
declare n text;
begin
  foreach n in array array['accounts','categories','transactions','budgets','goals','source_records','transaction_evidence','preferences','legacy_objects'] loop
    execute format('create policy quanta_owner_read on quanta.%I for select to authenticated using (exists (select 1 from quanta.owners o where o.id = %I.owner_id and o.auth_user_id = (select auth.uid())))',n,n);
  end loop;
end $policy$;

-- Explicit column grants. No raw financial documents, owner email, credentials,
-- or legacy settings are exposed by the view projections.
grant select (owner_id,id,name,institution,account_type,currency,balance_snapshot,snapshot_at,excluded_from_total,legacy_payload) on quanta.accounts to authenticated;
grant select (owner_id,id,account_id,category_id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload) on quanta.transactions to authenticated;
grant select (owner_id,id,name,kind) on quanta.categories to authenticated;
grant select (owner_id,id,category_id,amount_minor,currency,legacy_payload) on quanta.budgets to authenticated;
grant select (owner_id,id,name,target_minor,saved_minor,currency,due_date) on quanta.goals to authenticated;
grant select (owner_id,id,record_kind,source,source_key,status,payload,received_at) on quanta.source_records to authenticated;
grant select (owner_id,transaction_id,evidence_id) on quanta.transaction_evidence to authenticated;

create view quanta_api.profile with (security_invoker=true) as
select id as owner_id from quanta.owners;

create view quanta_api.history_transactions with (security_invoker=true) as
select id,occurred_on,kind,amount_minor,currency,category_id,description,
       account_id, (account_id is null and legacy_payload->>'paymentMethodId' is not null) as account_reference_unmatched
from quanta.transactions where source='firebase' and status='confirmed';

create view quanta_api.history_accounts with (security_invoker=true) as
select id,name,institution,account_type,currency,balance_snapshot,snapshot_at,excluded_from_total
from quanta.accounts where legacy_payload <> '{}'::jsonb;

create view quanta_api.history_budgets with (security_invoker=true) as
select id,category_id,amount_minor,currency,legacy_payload->>'name' as name,
       legacy_payload->>'period' as period, legacy_payload->>'isActive' as was_active
from quanta.budgets where legacy_payload <> '{}'::jsonb;

create view quanta_api.history_goals with (security_invoker=true) as
select id,name,target_minor,saved_minor,currency,due_date from quanta.goals;

create view quanta_api.bank_inbox with (security_invoker=true) as
select id,record_kind,status,
       coalesce(payload->>'date',payload->>'date_received') as occurred_on,
       coalesce(payload->>'merchant',payload->>'provider') as merchant,
       payload->>'bank' as bank,payload->>'type' as kind,
       case when jsonb_typeof(payload->'amount_cents')='number'
             and (payload->>'amount_cents') ~ '^[0-9]{1,15}$'
             then (payload->>'amount_cents')::bigint end as amount_minor,
       payload->>'currency' as currency,
       payload->>'review_status' as review_reason,
       payload->>'category_suggested' as suggested_category,
       (record_kind='bank_notice' and status='pending' and payload->>'status'='approved'
         and payload->>'review_status'='candidate'
         and payload->>'type' in ('income','expense')
         and coalesce(payload->>'extra_fee_cents','0')='0') as can_confirm
from quanta.source_records where source='gmail';

create view quanta_api.current_movements with (security_invoker=true) as
select id,occurred_on,kind,amount_minor,currency,description,source,status,
       coalesce(category_id,legacy_payload->>'category_suggested') as category
from quanta.transactions where source <> 'firebase' and status='confirmed';

-- Only the RPC may ask the client to perform this operation. Supabase's
-- exposed schema contains an invoker function, not an elevated definer.
-- Table grants are tightly scoped and all writes are constrained by RLS.
grant update (status) on quanta.source_records to authenticated;
grant insert (owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload) on quanta.transactions to authenticated;
grant insert (owner_id,transaction_id,evidence_id) on quanta.transaction_evidence to authenticated;

create policy quanta_review_gmail on quanta.source_records for update to authenticated
using (source='gmail' and record_kind='bank_notice' and status='pending' and
 exists (select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())))
with check (source='gmail' and record_kind='bank_notice' and status='linked' and
 exists (select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())));

create policy quanta_insert_gmail_movement on quanta.transactions for insert to authenticated
with check (source='gmail' and status='confirmed' and account_id is null and category_id is null and
 exists (select 1 from quanta.owners o where o.id=transactions.owner_id and o.auth_user_id=(select auth.uid())));

create policy quanta_link_own_evidence on quanta.transaction_evidence for insert to authenticated
with check (exists (select 1 from quanta.owners o where o.id=transaction_evidence.owner_id and o.auth_user_id=(select auth.uid())));

create function quanta_api.confirm_bank_notice(p_evidence_id uuid)
returns text language plpgsql security invoker set search_path='' as $rpc$
declare o uuid; ev record; tx text; k text; dt date; amt bigint; cur text; rr text; bk text; current_status text;
begin
  select id into o from quanta.owners where auth_user_id=(select auth.uid());
  if o is null then raise exception 'QUANTA access denied' using errcode='42501'; end if;
  select id,owner_id,source,record_kind,source_key,status,payload into ev
    from quanta.source_records where owner_id=o and id=p_evidence_id;
  if not found then raise exception 'Evidence not available' using errcode='42501'; end if;
  if ev.source<>'gmail' or ev.record_kind<>'bank_notice' then raise exception 'Not a bank event'; end if;
  if ev.status='linked' then
    select transaction_id into tx from quanta.transaction_evidence where owner_id=o and evidence_id=ev.id;
    if tx is not null then return tx; end if;
    raise exception 'Evidence already linked';
  end if;
  if ev.status is distinct from 'pending' or ev.payload->>'status' is distinct from 'approved'
     or ev.payload->>'review_status' is distinct from 'candidate'
     or coalesce(ev.payload->>'extra_fee_cents','0')<>'0' then
      raise exception 'Requires manual reconciliation';
  end if;
  k:=ev.payload->>'type'; cur:=ev.payload->>'currency';
  if k is null or k not in ('expense','income') or cur is null or cur not in ('DOP','USD') or
     coalesce(ev.payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' or
     coalesce(ev.payload->>'amount_cents','') !~ '^[0-9]{1,15}$' then raise exception 'Invalid financial data'; end if;
  dt:=left(ev.payload->>'date',10)::date;
  amt:=(ev.payload->>'amount_cents')::bigint;
  if amt<=0 then raise exception 'Nonpositive amount'; end if;
  rr:=nullif(trim(ev.payload->>'ref'),''); bk:=ev.payload->>'bank';
  -- Advisory transaction lock serializes confirming notices sharing a bank/ref.
  -- If reference is missing, message ID still guarantees idempotency.
  perform pg_advisory_xact_lock(hashtextextended(o::text||':'||coalesce(bk,'')||':'||coalesce(rr,ev.source_key),0));
  -- Recheck after locking in case another client completed the same notice.
  select status into current_status from quanta.source_records where owner_id=o and id=p_evidence_id;
  if current_status='linked' then
    select transaction_id into tx from quanta.transaction_evidence where owner_id=o and evidence_id=ev.id;
    if tx is not null then return tx; end if;
  end if;
  if current_status is distinct from 'pending' then raise exception 'Evidence is no longer pending'; end if;
  if rr is not null and exists (
      select 1 from quanta.transactions t where t.owner_id=o and t.source='gmail'
      and t.legacy_payload->>'bank'=bk and trim(t.legacy_payload->>'ref')=rr
      and t.currency=cur and t.status='confirmed'
  ) then raise exception 'Bank reference already recorded; reconcile manually'; end if;
  tx:=gen_random_uuid()::text;
  insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
  values(o,tx,k,dt,amt,cur,coalesce(ev.payload->>'merchant','Aviso bancario'),'gmail',ev.source_key,'confirmed',ev.payload);
  insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(o,tx,ev.id);
  update quanta.source_records set status='linked' where owner_id=o and id=ev.id;
  return tx;
end $rpc$;

revoke all on all tables in schema quanta_api from public, anon, service_role, authenticated;
grant select on all tables in schema quanta_api to authenticated;
revoke execute on function quanta_api.confirm_bank_notice(uuid) from public, anon, service_role, authenticated;
grant execute on function quanta_api.confirm_bank_notice(uuid) to authenticated;
alter default privileges in schema quanta_api revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema quanta_api revoke execute on functions from public, anon, authenticated, service_role;
comment on schema quanta_api is 'Private authenticated QUANTA view layer; never expose quanta or change global Data API settings.';
-- Public is already a shared PostgREST entry point. These NEW, prefixed views
-- carry the same invoker/RLS semantics and do not alter existing public objects.
create view public.quanta_profile with (security_invoker=true) as select * from quanta_api.profile;
create view public.quanta_history_transactions with (security_invoker=true) as select * from quanta_api.history_transactions;
create view public.quanta_history_accounts with (security_invoker=true) as select * from quanta_api.history_accounts;
create view public.quanta_history_budgets with (security_invoker=true) as select * from quanta_api.history_budgets;
create view public.quanta_history_goals with (security_invoker=true) as select * from quanta_api.history_goals;
create view public.quanta_bank_inbox with (security_invoker=true) as select * from quanta_api.bank_inbox;
create view public.quanta_current_movements with (security_invoker=true) as select * from quanta_api.current_movements;
create function public.quanta_confirm_bank_notice(p_evidence_id uuid)
returns text language sql security invoker set search_path='' as $facade$
  select quanta_api.confirm_bank_notice(p_evidence_id)
$facade$;
revoke all on public.quanta_profile,public.quanta_history_transactions,public.quanta_history_accounts,
 public.quanta_history_budgets,public.quanta_history_goals,public.quanta_bank_inbox,public.quanta_current_movements
 from public,anon,authenticated,service_role;
grant select on public.quanta_profile,public.quanta_history_transactions,public.quanta_history_accounts,
 public.quanta_history_budgets,public.quanta_history_goals,public.quanta_bank_inbox,public.quanta_current_movements to authenticated;
revoke execute on function public.quanta_confirm_bank_notice(uuid) from public,anon,authenticated,service_role;
grant execute on function public.quanta_confirm_bank_notice(uuid) to authenticated;
commit;
