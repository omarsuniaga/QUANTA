-- Automatic posting of clear bank evidence and explicit user feedback.
-- Apply after quanta_v2_api.sql and quanta_v2_plans.sql.
begin;
alter table quanta.source_records add column decision_reason text;
create table quanta.reconciliation_rules(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 id uuid not null default gen_random_uuid(),
 merchant_key text not null check(length(merchant_key) between 1 and 200),
 bank text not null check(length(bank) between 1 and 80),
 currency text not null check(currency in ('DOP','USD')),
 kind text not null check(kind in ('income','expense','withdrawal')),
 category text not null check(length(trim(category)) between 1 and 100),
 enabled boolean not null default true,
 learned_from_evidence uuid not null,
 updated_at timestamptz not null default now(),
 primary key(owner_id,id),
 unique(owner_id,merchant_key,bank,currency,kind),
 foreign key(owner_id,learned_from_evidence) references quanta.source_records(owner_id,id) on delete restrict
);
create index reconciliation_rules_evidence_idx on quanta.reconciliation_rules(owner_id,learned_from_evidence);
create table quanta.transaction_annotations(
 owner_id uuid not null,
 transaction_id text not null,
 category text not null check(length(trim(category)) between 1 and 100),
 origin text not null check(origin in ('rule','user')),
 evidence_id uuid not null,
 updated_at timestamptz not null default now(),
 primary key(owner_id,transaction_id),
 foreign key(owner_id,transaction_id) references quanta.transactions(owner_id,id) on delete restrict,
 foreign key(owner_id,evidence_id) references quanta.source_records(owner_id,id) on delete restrict
);
create index annotations_evidence_idx on quanta.transaction_annotations(owner_id,evidence_id);
create table quanta.reconciliation_feedback(
 owner_id uuid not null,
 id uuid not null default gen_random_uuid(),
 evidence_id uuid not null,
 transaction_id text not null,
 prior_category text,
 category text not null check(length(trim(category)) between 1 and 100),
 remembered boolean not null,
 created_at timestamptz not null default now(),
 primary key(owner_id,id),
 foreign key(owner_id,evidence_id) references quanta.source_records(owner_id,id) on delete restrict,
 foreign key(owner_id,transaction_id) references quanta.transactions(owner_id,id) on delete restrict
);
create index reconciliation_feedback_evidence_idx on quanta.reconciliation_feedback(owner_id,evidence_id);
create index reconciliation_feedback_transaction_idx on quanta.reconciliation_feedback(owner_id,transaction_id);

do $policies$
declare n text;
begin
 foreach n in array array['reconciliation_rules','transaction_annotations','reconciliation_feedback'] loop
  execute format('alter table quanta.%I enable row level security',n);
  execute format('alter table quanta.%I force row level security',n);
  execute format('revoke all on quanta.%I from public,anon,authenticated,service_role',n);
  execute format('grant select,insert on quanta.%I to authenticated',n);
  execute format('create policy quanta_learning_owner_read on quanta.%I for select to authenticated using (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n);
  execute format('create policy quanta_learning_owner_insert on quanta.%I for insert to authenticated with check (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n);
  if n <> 'reconciliation_feedback' then
   execute format('create policy quanta_learning_owner_update on quanta.%I for update to authenticated using (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid()))) with check (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n,n);
  end if;
 end loop;
end $policies$;
grant update(category,enabled,learned_from_evidence,updated_at) on quanta.reconciliation_rules to authenticated;
grant update(category,origin,evidence_id,updated_at) on quanta.transaction_annotations to authenticated;
grant select(decision_reason) on quanta.source_records to authenticated;

create function quanta.normalize_merchant(p_text text) returns text
language sql immutable security invoker set search_path='' as $norm$
 select regexp_replace(lower(btrim(coalesce(p_text,''))),'[[:space:]]+',' ','g')
$norm$;
revoke execute on function quanta.normalize_merchant(text) from public,anon,authenticated,service_role;
grant execute on function quanta.normalize_merchant(text) to authenticated;

create or replace view quanta_api.current_movements with (security_invoker=true) as
select t.id,t.occurred_on,t.kind,t.amount_minor,t.currency,t.description,t.source,t.status,
       coalesce(a.category,t.category_id,t.legacy_payload->>'category_suggested') as category
from quanta.transactions t left join quanta.transaction_annotations a
 on a.owner_id=t.owner_id and a.transaction_id=t.id
where t.source <> 'firebase' and t.status='confirmed';

create or replace view quanta_api.bank_inbox with (security_invoker=true) as
select s.id,s.record_kind,s.status,
       coalesce(s.payload->>'date',s.payload->>'date_received') as occurred_on,
       coalesce(s.payload->>'merchant',s.payload->>'provider') as merchant,
       s.payload->>'bank' as bank,s.payload->>'type' as kind,
       case when jsonb_typeof(s.payload->'amount_cents')='number'
             and (s.payload->>'amount_cents') ~ '^[0-9]{1,15}$'
             then (s.payload->>'amount_cents')::bigint end as amount_minor,
       s.payload->>'currency' as currency,
       s.payload->>'review_status' as review_reason,
       s.payload->>'category_suggested' as suggested_category,
       (s.record_kind='bank_notice' and s.status in ('pending','conflict') and s.payload->>'status'='approved'
         and ((s.status='pending' and s.payload->>'review_status' in ('candidate','review_category'))
              or (s.status='conflict' and s.payload->>'review_status' in ('candidate','review_category','review_same_day_amount_different_auth')
                  and nullif(btrim(s.payload->>'ref'),'') is not null))
         and s.payload->>'type' in ('income','expense')
         and coalesce(s.payload->>'extra_fee_cents','0')='0') as can_confirm,
       s.payload->>'status' as source_status,
       coalesce(a.category,s.payload->>'category_suggested') as effective_category,
       (s.record_kind='bank_notice' and s.status='linked' and s.payload->>'status'='approved' and e.transaction_id is not null) as can_learn,
       s.decision_reason
from quanta.source_records s left join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
left join quanta.transaction_annotations a on a.owner_id=e.owner_id and a.transaction_id=e.transaction_id
where s.source='gmail';
create or replace view public.quanta_bank_inbox with (security_invoker=true) as select * from quanta_api.bank_inbox;
create view public.quanta_reconciliation_rules with (security_invoker=true) as
select id,merchant_key,bank,currency,kind,category,enabled,updated_at from quanta.reconciliation_rules;
revoke all on public.quanta_reconciliation_rules from public,anon,authenticated,service_role;
grant select on public.quanta_reconciliation_rules to authenticated;

-- Explicit user override of a conflict with a distinct bank reference; no
-- override of rejected messages or same-reference duplicates.
grant update(decision_reason) on quanta.source_records to authenticated;
alter policy quanta_review_gmail on quanta.source_records
using (source='gmail' and record_kind='bank_notice' and status in ('pending','conflict') and
 exists (select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())))
with check (source='gmail' and record_kind='bank_notice' and status='linked' and
 exists (select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())));
create or replace function quanta_api.confirm_bank_notice(p_evidence_id uuid)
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
  if ev.status not in ('pending','conflict') or ev.payload->>'status' is distinct from 'approved'
     or not ((ev.status='pending' and ev.payload->>'review_status' in ('candidate','review_category')) or
       (ev.status='conflict' and ev.payload->>'review_status' in ('candidate','review_category','review_same_day_amount_different_auth') and nullif(trim(ev.payload->>'ref'),'') is not null))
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
  if current_status not in ('pending','conflict') then raise exception 'Evidence is no longer pending'; end if;
  if rr is not null and exists (
      select 1 from quanta.transactions t where t.owner_id=o and t.source='gmail'
      and t.legacy_payload->>'bank'=bk and trim(t.legacy_payload->>'ref')=rr
      and t.currency=cur and t.status='confirmed'
  ) then raise exception 'Bank reference already recorded; reconcile manually'; end if;
  tx:=gen_random_uuid()::text;
  insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
  values(o,tx,k,dt,amt,cur,coalesce(ev.payload->>'merchant','Aviso bancario'),'gmail',ev.source_key,'confirmed',ev.payload);
  insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(o,tx,ev.id);
  update quanta.source_records set status='linked',decision_reason='user_confirmed_bank_evidence' where owner_id=o and id=ev.id;
  return tx;
end $rpc$;


-- Let Omar explicitly categorize a posted bank event, optionally remembering
-- the exact merchant/bank/moneda/type combination. The financial source remains immutable.
create function public.quanta_correct_category(p_evidence_id uuid,p_category text,p_remember boolean)
returns void language plpgsql security invoker set search_path='' as $learn$
declare o uuid; ev record; tx record; old_label text; mk text; bk text; cat text;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 cat:=btrim(coalesce(p_category,''));
 if length(cat) not between 1 and 100 or p_remember is null then raise exception 'Invalid classification';end if;
 select s.id,s.status,s.payload,s.record_kind,s.source,e.transaction_id into ev
 from quanta.source_records s join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
 where s.owner_id=o and s.id=p_evidence_id;
 if not found then raise exception 'Evidence is not available' using errcode='42501';end if;
 if ev.source<>'gmail' or ev.record_kind<>'bank_notice' or ev.status<>'linked' or ev.payload->>'status'<>'approved' then raise exception 'Unconfirmed evidence';end if;
 select id,kind,currency,legacy_payload into strict tx from quanta.transactions where owner_id=o and id=ev.transaction_id and source='gmail' and status='confirmed';
 mk:=quanta.normalize_merchant(ev.payload->>'merchant');bk:=quanta.normalize_merchant(ev.payload->>'bank');
 if p_remember and (mk='' or length(mk)>200 or bk not in ('popular','banreservas') or tx.currency not in ('DOP','USD') or tx.kind not in ('income','expense','withdrawal')) then raise exception 'Insufficient stable identifiers to remember';end if;
 select category into old_label from quanta.transaction_annotations where owner_id=o and transaction_id=tx.id;
 old_label:=coalesce(old_label,tx.legacy_payload->>'category_suggested');
 insert into quanta.transaction_annotations(owner_id,transaction_id,category,origin,evidence_id) values(o,tx.id,cat,'user',ev.id)
 on conflict(owner_id,transaction_id) do update set category=excluded.category,origin='user',evidence_id=excluded.evidence_id,updated_at=now();
 insert into quanta.reconciliation_feedback(owner_id,evidence_id,transaction_id,prior_category,category,remembered)
 values(o,ev.id,tx.id,old_label,cat,p_remember);
 if p_remember then
  insert into quanta.reconciliation_rules(owner_id,merchant_key,bank,currency,kind,category,enabled,learned_from_evidence)
  values(o,mk,bk,tx.currency,tx.kind,cat,true,ev.id)
  on conflict(owner_id,merchant_key,bank,currency,kind) do update set category=excluded.category,enabled=true,learned_from_evidence=excluded.learned_from_evidence,updated_at=now();
 end if;
end $learn$;
revoke execute on function public.quanta_correct_category(uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.quanta_correct_category(uuid,text,boolean) to authenticated;
create function public.quanta_set_rule_enabled(p_rule_id uuid,p_enabled boolean)
returns void language plpgsql security invoker set search_path='' as $rule$
declare o uuid;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if p_enabled is null then raise exception 'Invalid rule state';end if;
 update quanta.reconciliation_rules set enabled=p_enabled,updated_at=now() where owner_id=o and id=p_rule_id;
 if not found then raise exception 'Rule not found' using errcode='42501';end if;
end $rule$;
revoke execute on function public.quanta_set_rule_enabled(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.quanta_set_rule_enabled(uuid,boolean) to authenticated;

-- Private routine, callable only from an authenticated administration connection.
-- Exact source identity remains the binding key. Learned categories NEVER override
-- an ambiguity, rejected charge, date/currency/amount or duplicate decision.
create function quanta.auto_reconcile_bank_notices(p_owner_id uuid,p_start_date date)
returns jsonb language plpgsql security invoker set search_path='' as $auto$
declare s record; other_count int; tx text; k text; cur text; dt date; amt bigint; fee bigint; rr text; mk text; bk text; learned text;
 posted int:=0; conflicts int:=0; duplicates int:=0; matched_receipts int:=0; learned_count int:=0;
begin
 if p_owner_id is null or p_start_date is null or not exists(select 1 from quanta.owners where id=p_owner_id) then raise exception 'Invalid QUANTA owner or window';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':auto-bank-reconcile',0));
 for s in select id,source_key,payload from quanta.source_records
  where owner_id=p_owner_id and source='gmail' and record_kind='bank_notice' and status='pending'
  and payload->>'status'='approved' and payload->>'review_status' in ('candidate','review_category','review_cash')
  order by received_at,id
 loop
  k:=case s.payload->>'type' when 'cash_withdrawal' then 'withdrawal' when 'expense' then 'expense' when 'income' then 'income' else null end;
  cur:=s.payload->>'currency';mk:=quanta.normalize_merchant(s.payload->>'merchant');bk:=quanta.normalize_merchant(s.payload->>'bank');
  rr:=nullif(btrim(s.payload->>'ref'),'');
  if k is null or cur is null or cur not in ('DOP','USD') or mk='' or bk not in ('popular','banreservas')
   or coalesce(s.payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or coalesce(s.payload->>'amount_cents','') !~ '^[0-9]{1,15}$'
   or coalesce(s.payload->>'extra_fee_cents','0') !~ '^[0-9]{1,15}$' then
    update quanta.source_records set status='conflict',decision_reason='missing_or_invalid_financial_fields' where owner_id=p_owner_id and id=s.id and status='pending';
    conflicts:=conflicts+1; continue;
  end if;
  begin dt:=(s.payload->>'date')::date; exception when datetime_field_overflow or invalid_datetime_format then
    update quanta.source_records set status='conflict',decision_reason='invalid_date' where owner_id=p_owner_id and id=s.id and status='pending';conflicts:=conflicts+1;continue;
  end;
  if dt<p_start_date or dt>(now() at time zone 'America/Santo_Domingo')::date then continue;end if;
  amt:=(s.payload->>'amount_cents')::bigint;fee:=coalesce((s.payload->>'extra_fee_cents')::bigint,0);
  if amt<=0 or (fee<>0 and k<>'withdrawal') or amt+fee>9007199254740991 then
   update quanta.source_records set status='conflict',decision_reason='amount_or_fee_requires_review' where owner_id=p_owner_id and id=s.id and status='pending';conflicts:=conflicts+1;continue;
  end if;
  -- Shared lock with interactive confirmation uses the raw stable bank label.
  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||coalesce(s.payload->>'bank','')||':'||coalesce(rr,s.source_key),0));
  if not exists(select 1 from quanta.source_records where owner_id=p_owner_id and id=s.id and status='pending') then continue;end if;
  -- Previously booked reference may be a true duplicate only when the facts agree.
  if rr is not null and exists(select 1 from quanta.transactions t where t.owner_id=p_owner_id and t.source='gmail' and t.status='confirmed' and quanta.normalize_merchant(t.legacy_payload->>'bank')=bk and trim(t.legacy_payload->>'ref')=rr and t.currency=cur) then
   if exists(select 1 from quanta.transactions t where t.owner_id=p_owner_id and t.source='gmail' and t.status='confirmed' and quanta.normalize_merchant(t.legacy_payload->>'bank')=bk and trim(t.legacy_payload->>'ref')=rr and t.currency=cur and t.amount_minor=amt+fee and t.occurred_on=dt and t.kind=k and quanta.normalize_merchant(t.legacy_payload->>'merchant')=mk) then
    update quanta.source_records set status='duplicate',decision_reason='same_booked_reference' where owner_id=p_owner_id and id=s.id and status='pending';duplicates:=duplicates+1;
   else update quanta.source_records set status='conflict',decision_reason='reused_reference_different_facts' where owner_id=p_owner_id and id=s.id and status='pending';conflicts:=conflicts+1;
   end if;
   continue;
  end if;
  -- Missing reference is not itself an error. But any matching same-day
  -- fingerprint or unresolved reference blocks automatic posting.
  select count(*) into other_count from quanta.source_records x
   where x.owner_id=p_owner_id and x.id<>s.id and x.source='gmail' and x.record_kind='bank_notice'
   and x.status not in ('rejected','duplicate') and x.payload->>'status'='approved'
   and quanta.normalize_merchant(x.payload->>'bank')=bk and x.payload->>'currency'=cur
   and ((rr is not null and trim(x.payload->>'ref')=rr) or
      (x.payload->>'date'=s.payload->>'date' and x.payload->>'amount_cents'=s.payload->>'amount_cents'
       and x.payload->>'type'=s.payload->>'type' and quanta.normalize_merchant(x.payload->>'merchant')=mk
       and (nullif(x.payload->>'account_last4','') is null or nullif(s.payload->>'account_last4','') is null or x.payload->>'account_last4'=s.payload->>'account_last4')));
  if other_count>0 then update quanta.source_records set status='conflict',decision_reason='possible_duplicate_reference_or_fingerprint' where owner_id=p_owner_id and id=s.id and status='pending';conflicts:=conflicts+1;continue;end if;
  insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
   values(p_owner_id,gen_random_uuid()::text,k,dt,amt+fee,cur,s.payload->>'merchant','gmail',s.source_key,'confirmed',s.payload)
   on conflict(owner_id,source,source_key) do nothing returning id into tx;
  if tx is null then
   select id into tx from quanta.transactions where owner_id=p_owner_id and source='gmail' and source_key=s.source_key;
   if tx is null then raise exception 'Unable to reconcile stable source key';end if;
  else posted:=posted+1;end if;
  insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(p_owner_id,tx,s.id) on conflict(owner_id,evidence_id) do nothing;
  if not exists(select 1 from quanta.transaction_evidence where owner_id=p_owner_id and evidence_id=s.id and transaction_id=tx) then raise exception 'Conflicting evidence binding';end if;
  select category into learned from quanta.reconciliation_rules where owner_id=p_owner_id and merchant_key=mk and bank=bk and currency=cur and kind=k and enabled;
  if learned is not null then
   insert into quanta.transaction_annotations(owner_id,transaction_id,category,origin,evidence_id) values(p_owner_id,tx,learned,'rule',s.id) on conflict(owner_id,transaction_id) do nothing;
   learned_count:=learned_count+1;
  end if;
  update quanta.source_records set status='linked',decision_reason=case when learned is not null then 'auto_confirmed_learned_category' else 'auto_confirmed_bank_evidence' end where owner_id=p_owner_id and id=s.id and status='pending';
 end loop;
 -- Provider receipts can only SUPPORT an existing booked bank notice; never
 -- create a second expense. The matching source and exact amount are required.
 for s in select p.id,p.payload,b.id bank_evidence,t.id tx_id from quanta.source_records p
 join quanta.source_records b on b.owner_id=p.owner_id and b.source='gmail' and b.record_kind='bank_notice' and b.source_key=p.payload->>'bank_source_id' and b.status='linked'
 join quanta.transaction_evidence e on e.owner_id=b.owner_id and e.evidence_id=b.id
 join quanta.transactions t on t.owner_id=e.owner_id and t.id=e.transaction_id and t.source='gmail' and t.status='confirmed'
 where p.owner_id=p_owner_id and p.source='gmail' and p.record_kind='provider_receipt' and p.status='pending' and p.payload->>'status'='matched_bank'
 and p.payload->>'currency'=b.payload->>'currency' and p.payload->>'amount_cents'=b.payload->>'amount_cents'
 loop
  insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(p_owner_id,s.tx_id,s.id) on conflict(owner_id,evidence_id) do nothing;
  if exists(select 1 from quanta.transaction_evidence where owner_id=p_owner_id and transaction_id=s.tx_id and evidence_id=s.id) then
    update quanta.source_records set status='linked',decision_reason='provider_receipt_matches_bank' where owner_id=p_owner_id and id=s.id and status='pending';
    matched_receipts:=matched_receipts+1;
  end if;
 end loop;
 return jsonb_build_object('posted',posted,'conflicts',conflicts,'duplicates',duplicates,'matched_receipts',matched_receipts,'learned_categories',learned_count);
end $auto$;
revoke execute on function quanta.auto_reconcile_bank_notices(uuid,date) from public,anon,authenticated,service_role;
commit;
