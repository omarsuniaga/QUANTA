-- Revert behavior only, preserving every financial record, revision, goal
-- history and notice decision. Apply only with separate authorization.
-- On old UI, refunds/transfers and voided records are not included in totals.
begin;
drop trigger if exists audit_transaction_change on quanta.transactions;
drop trigger if exists validate_bank_insert on quanta.transactions;
drop trigger if exists ensure_bank_link on quanta.transactions;
drop trigger if exists audit_goal_change on quanta.current_goals;
drop trigger if exists audit_notice_decision on quanta.source_records;
drop policy if exists quanta_correct_own on quanta.transactions;
revoke update(kind,occurred_on,amount_minor,currency,description,legacy_payload,status,revision,correction_reason) on quanta.transactions from authenticated;
revoke select(revision,correction_reason) on quanta.transactions from authenticated;
revoke update(correction_note,correction_movement_id) on quanta.source_records from authenticated;
revoke insert on quanta.transaction_revisions,quanta.goal_history,quanta.notice_decisions from authenticated;
-- Keep history tables, views, RLS, and immutable trigger guards; old frontend
-- ignores them. Keep revision columns so a later reapply continues numbering.
drop function if exists public.quanta_edit_manual_movement(text,int,text,date,bigint,text,text,text,text);
drop function if exists public.quanta_void_movement(text,int,text);
drop function if exists public.quanta_restore_movement(text,int,text);
drop function if exists quanta.change_movement_status(text,int,text,text);
drop function if exists public.quanta_resolve_notice(uuid,text,text,text);
alter policy quanta_review_gmail on quanta.source_records
using (source='gmail' and record_kind='bank_notice' and status in ('pending','conflict') and
 exists (select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())))
with check (source='gmail' and record_kind='bank_notice' and status='linked' and
 exists (select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())));
alter policy quanta_insert_manual_movement on quanta.transactions
with check(source='manual' and status='confirmed' and account_id is null and category_id is null and kind in ('expense','income','withdrawal') and
 exists(select 1 from quanta.owners o where o.id=transactions.owner_id and o.auth_user_id=(select auth.uid())));
create or replace function public.quanta_record_manual_movement(p_key uuid,p_kind text,p_date date,p_amount_minor bigint,p_currency text,p_description text,p_category text default null)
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
create or replace function quanta.auto_reconcile_bank_notices(p_owner_id uuid,p_start_date date)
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
create or replace function quanta.reconcile_invoice_evidence(p_owner_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $bills$
declare pair record; n int:=0;
begin
 if not exists(select 1 from quanta.owners where id=p_owner_id) then raise exception 'Unknown QUANTA owner';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':invoice-reconcile',0));
 for pair in
   with invoices as (
    select s.id,s.payload->>'provider' provider,s.payload->>'currency' currency,
     case when s.payload->>'amount_cents' ~ '^[0-9]{1,15}$' then (s.payload->>'amount_cents')::bigint end amount,
     case when left(s.payload->>'date_received',10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then left(s.payload->>'date_received',10) end received
    from quanta.source_records s where owner_id=p_owner_id and source='gmail' and record_kind='provider_invoice' and status='pending'
    and s.payload->>'status' in ('invoice_only_not_expense','payment_acknowledged_amount_to_reconcile')
   ), candidate as (
    select i.id invoice_id,t.id tx_id,
     count(*) over(partition by i.id) per_invoice,count(*) over(partition by t.id) per_tx
    from invoices i join quanta.transactions t
     on t.owner_id=p_owner_id and t.source='gmail' and t.status='confirmed' and t.kind='expense'
     and t.currency=i.currency and t.amount_minor=i.amount and i.amount>0
     and i.received is not null and t.occurred_on::text>=i.received
     and t.occurred_on::text<=((case when pg_input_is_valid(i.received,'date') then i.received::date else null end)+45)::text
     and quanta.invoice_provider_matches(i.provider,t.description)
    where not exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id and s.record_kind='provider_invoice' where e.owner_id=p_owner_id and e.transaction_id=t.id)
   )
   select invoice_id,tx_id from candidate where per_invoice=1 and per_tx=1
 loop
   insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(p_owner_id,pair.tx_id,pair.invoice_id) on conflict(owner_id,evidence_id) do nothing;
   if exists(select 1 from quanta.transaction_evidence where owner_id=p_owner_id and transaction_id=pair.tx_id and evidence_id=pair.invoice_id) then
    update quanta.source_records set status='linked',decision_reason='invoice_exact_unique_bank_payment'
    where owner_id=p_owner_id and id=pair.invoice_id and status='pending';
    n:=n+1;
   end if;
 end loop;
 return jsonb_build_object('invoices_linked',n);
end $bills$;
create or replace function quanta.refresh_recurring_schedule(p_owner_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $refresh$
declare g record; today date:=(now() at time zone 'America/Santo_Domingo')::date;
 start_date date;end_date date;basis text;dmin int;dmax int; n_inv int:=0;n_bank int:=0;n_income int:=0;
begin
 if not exists(select 1 from quanta.owners where id=p_owner_id) then raise exception 'Unknown owner';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':recurring',0));
 -- Manual commitments use a calendar window, not a paid status; never assume
 -- that the income/lodging amount is known when it hasn't been entered.
 update quanta.recurring_schedule r set next_on=quanta.month_day(case when quanta.month_day(today,r.day_end)<today then (today+interval '1 month')::date else today end,r.day_start),
 next_window_end=quanta.month_day(case when quanta.month_day(today,r.day_end)<today then (today+interval '1 month')::date else today end,r.day_end),date_basis='manual_window',updated_at=now()
 where r.owner_id=p_owner_id and r.source_type='manual' and r.active and r.day_start is not null and r.day_end is not null;
 for g in
 with invoices as(
 select s.payload->>'provider' provider,s.payload->>'currency' currency,s.payload->>'invoice_month' period,
 nullif(s.payload->>'account_reference_masked','') account_ref,
 case when s.payload->>'amount_cents' ~ '^[0-9]{1,15}$' then (s.payload->>'amount_cents')::bigint end amount_minor,
 coalesce(d.due_on,case when pg_input_is_valid(s.payload->>'due_date','date') then (s.payload->>'due_date')::date end) due_on,
 coalesce(d.basis,s.payload->>'due_basis') due_basis,s.status='linked' as paid
 from quanta.source_records s left join quanta.invoice_due_evidence d on d.owner_id=s.owner_id and d.evidence_id=s.id
 where s.owner_id=p_owner_id and s.source='gmail' and s.record_kind='provider_invoice'
 and s.payload->>'status' in ('invoice_only_not_expense','payment_acknowledged_amount_to_reconcile')
 and s.payload->>'invoice_month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and s.payload->>'currency' in ('DOP','USD')
 and quanta.normalize_merchant(s.payload->>'provider') in ('claro','seguro universal','cepm')
 )
 select provider,currency,account_ref,count(distinct period) as months,count(*) as notices,max(due_on) latest_due,
 min(extract(day from due_on))::int min_day,max(extract(day from due_on))::int max_day,
 (array_agg(amount_minor order by period desc,due_on desc nulls last))[1] latest_amount,
 (array_agg(due_basis order by period desc,due_on desc nulls last))[1] latest_basis,
 (array_agg(paid order by period desc,due_on desc nulls last))[1] latest_paid
 from invoices group by provider,currency,account_ref having count(distinct period)>=2
 loop
 start_date:=null;end_date:=null;dmin:=null;dmax:=null;basis:='unknown';
 if g.months<>g.notices then basis:='pattern_not_stable';
 elsif g.latest_due is not null then
  if g.latest_due>=today and not g.latest_paid then start_date:=g.latest_due;end_date:=g.latest_due;basis:=coalesce(g.latest_basis,'unknown');
  elsif g.latest_due>=today-60 and g.max_day-g.min_day<=5 then
   dmin:=g.min_day;dmax:=g.max_day;start_date:=quanta.month_day((g.latest_due+interval '1 month')::date,dmin);end_date:=quanta.month_day((g.latest_due+interval '1 month')::date,dmax);
   if end_date<today then start_date:=null;end_date:=null;basis:='pattern_not_stable';else basis:='estimated_from_invoice_history';end if;
  else basis:='pattern_not_stable';end if;
 end if;
 if basis not in ('explicit_invoice_pdf','explicit_invoice_email','calculated_from_stated_payment_terms','estimated_from_invoice_history','pattern_not_stable','unknown') then basis:='unknown';end if;
 insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,latest_due_on,next_on,next_window_end,date_basis,source_type,observed_months)
 values(p_owner_id,'invoice:'||quanta.normalize_merchant(g.provider)||':'||g.currency||':'||coalesce(g.account_ref,'unassigned'),g.provider,'expense',g.currency,g.latest_amount,'monthly',dmin,dmax,g.latest_due,start_date,end_date,basis,'invoice',g.months)
 on conflict(owner_id,service_key) do update set amount_minor=excluded.amount_minor,day_start=excluded.day_start,day_end=excluded.day_end,latest_due_on=excluded.latest_due_on,next_on=excluded.next_on,next_window_end=excluded.next_window_end,date_basis=excluded.date_basis,observed_months=excluded.observed_months,updated_at=now();
 n_inv:=n_inv+1;
 end loop;
 -- Inference only for the set of services Omar explicitly recognizes.
 -- Multiple charges per month or unstable payment dates remain uncertain.
 for g in
 with paid as(select t.amount_minor,t.currency,t.occurred_on,quanta.normalize_merchant(t.description) merchant,
 coalesce(nullif(t.legacy_payload->>'account_last4',''),'unassigned') account_ref,
 case when lower(t.description) like '%openai%' then 'OpenAI'
 when lower(t.description) like '%anthropic%' then 'Anthropic'
 when lower(t.description) like '%google%one%' then 'Google One'
 when lower(t.description) like '%manus%' then 'Manus'
 when lower(t.description) like '%cepm%' then 'CEPM'
 else null end provider
 from quanta.transactions t where t.owner_id=p_owner_id and t.source='gmail' and t.kind='expense' and t.status='confirmed' and t.currency in ('DOP','USD'))
 select provider,currency,merchant,account_ref,count(distinct to_char(occurred_on,'YYYY-MM')) months,count(*) notices,max(occurred_on) latest,
 min(extract(day from occurred_on))::int min_day,max(extract(day from occurred_on))::int max_day,
 (array_agg(amount_minor order by occurred_on desc))[1] latest_amount
 from paid where provider is not null group by provider,currency,merchant,account_ref having count(distinct to_char(occurred_on,'YYYY-MM'))>=2
 loop
 start_date:=null;end_date:=null;dmin:=null;dmax:=null;basis:='pattern_not_stable';
 if g.months=g.notices and g.max_day-g.min_day<=5 and g.latest>=today-45 then
 dmin:=g.min_day;dmax:=g.max_day;
 start_date:=quanta.month_day((g.latest+interval '1 month')::date,dmin);end_date:=quanta.month_day((g.latest+interval '1 month')::date,dmax);
 if end_date>=today then basis:='estimated_from_bank_history';else start_date:=null;end_date:=null;end if;
 end if;
 insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,latest_due_on,next_on,next_window_end,date_basis,source_type,observed_months)
 values(p_owner_id,'bank:'||g.merchant||':'||g.currency||':'||g.account_ref,g.provider,'expense',g.currency,g.latest_amount,case when g.months=g.notices then 'monthly' else 'unknown' end,dmin,dmax,null,start_date,end_date,basis,'bank',g.months)
 on conflict(owner_id,service_key) do update set amount_minor=excluded.amount_minor,frequency=excluded.frequency,day_start=excluded.day_start,day_end=excluded.day_end,next_on=excluded.next_on,next_window_end=excluded.next_window_end,date_basis=excluded.date_basis,observed_months=excluded.observed_months,updated_at=now();
 n_bank:=n_bank+1;
 end loop;
 -- Repeated credits from an identifiable payer can form a separate expected
 -- income series in the first or second half of the month. Never label an
 -- unidentified transfer as a reliable salary or a guaranteed receivable.
 for g in
 with paid as(select t.amount_minor,t.currency,t.occurred_on,quanta.normalize_merchant(t.description) merchant,
 coalesce(nullif(t.legacy_payload->>'account_last4',''),'unassigned') account_ref,
 case when extract(day from t.occurred_on)<=15 then 'first_half' else 'second_half' end half
 from quanta.transactions t where t.owner_id=p_owner_id and t.source='gmail' and t.kind='income' and t.status='confirmed' and t.currency in ('DOP','USD'))
 select merchant,currency,account_ref,half,count(distinct to_char(occurred_on,'YYYY-MM')) months,count(*) notices,max(occurred_on) latest,
 min(extract(day from occurred_on))::int min_day,max(extract(day from occurred_on))::int max_day,
 (array_agg(amount_minor order by occurred_on desc))[1] latest_amount
 from paid where length(merchant)>=4 and merchant not in ('transferencia','ingreso','depósito','deposito','transferencia recibida','abono','crédito','credito','pago','cobro','banco popular','banreservas')
 group by merchant,currency,account_ref,half having count(distinct to_char(occurred_on,'YYYY-MM'))>=2
 loop
 start_date:=null;end_date:=null;dmin:=null;dmax:=null;basis:='pattern_not_stable';
 if g.months=g.notices and g.max_day-g.min_day<=5 and g.latest>=today-45 then
 dmin:=g.min_day;dmax:=g.max_day;start_date:=quanta.month_day((g.latest+interval '1 month')::date,dmin);end_date:=quanta.month_day((g.latest+interval '1 month')::date,dmax);
 if end_date>=today then basis:='estimated_from_bank_history';else start_date:=null;end_date:=null;end if;
 end if;
 insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,next_on,next_window_end,date_basis,source_type,observed_months)
 values(p_owner_id,'income:'||g.merchant||':'||g.currency||':'||g.account_ref||':'||g.half,left(g.merchant,100),'income',g.currency,g.latest_amount,case when g.months=g.notices then 'monthly' else 'unknown' end,dmin,dmax,start_date,end_date,basis,'bank',g.months)
 on conflict(owner_id,service_key) do update set amount_minor=excluded.amount_minor,frequency=excluded.frequency,day_start=excluded.day_start,day_end=excluded.day_end,next_on=excluded.next_on,next_window_end=excluded.next_window_end,date_basis=excluded.date_basis,observed_months=excluded.observed_months,updated_at=now();
 n_income:=n_income+1;
 end loop;
 return jsonb_build_object('invoice_series',n_inv,'bank_series',n_bank,'income_series',n_income);
end $refresh$;
-- PostgreSQL cannot remove appended view columns using CREATE OR REPLACE.
-- Rebuild only these QUANTA views in dependency order with original grants.
drop view if exists public.quanta_void_movements;
drop view public.quanta_current_movements;
drop view quanta_api.current_movements;
drop view if exists quanta_api.movement_corrections;
drop view public.quanta_bank_inbox;
drop view quanta_api.bank_inbox;
drop view public.quanta_recurring_schedule;
create or replace view quanta_api.current_movements with (security_invoker=true) as
select t.id,t.occurred_on,t.kind,t.amount_minor,t.currency,t.description,t.source,t.status,
coalesce(a.category,t.category_id,t.legacy_payload->>'category_suggested') as category,
b.bank
from quanta.transactions t left join quanta.transaction_annotations a on a.owner_id=t.owner_id and a.transaction_id=t.id
left join lateral (
 select case when count(distinct s.payload->>'bank')=1 and bool_and(coalesce(s.payload->>'bank' in ('Popular','Banreservas'),false)) then min(s.payload->>'bank') else null end as bank
 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=t.owner_id and e.transaction_id=t.id and s.record_kind='bank_notice' and s.source='gmail' and s.status='linked' and s.payload->>'status'='approved'
) b on true where t.source<>'firebase' and t.status='confirmed';
create or replace view public.quanta_current_movements with (security_invoker=true) as
select id,occurred_on,kind,amount_minor,currency,description,source,status,category,bank from quanta_api.current_movements;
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
create or replace view public.quanta_invoice_obligations with (security_invoker=true) as
select s.id,s.payload->>'provider' as provider,s.payload->>'invoice_month' as invoice_month,
 s.payload->>'date_received' as received_on,coalesce(d.due_on::text,s.payload->>'due_date') as due_on,
 case when jsonb_typeof(s.payload->'amount_cents')='number' and s.payload->>'amount_cents' ~ '^[0-9]{1,15}$' then (s.payload->>'amount_cents')::bigint end amount_minor,
 s.payload->>'currency' currency,
 case when s.status='linked' and e.transaction_id is not null then 'paid_confirmed'
 when s.payload->>'status'='zero_due' then 'no_amount_due'
 when s.payload->>'status'='payment_acknowledged_amount_to_reconcile' then 'payment_reported_unverified'
 else 'payment_unverified' end payment_status,
 t.occurred_on as paid_on,s.decision_reason,
 coalesce(d.basis,s.payload->>'due_basis') as due_basis
from quanta.source_records s left join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
left join quanta.transactions t on t.owner_id=e.owner_id and t.id=e.transaction_id
left join quanta.invoice_due_evidence d on d.owner_id=s.owner_id and d.evidence_id=s.id
where s.source='gmail' and s.record_kind='provider_invoice';
create view public.quanta_recurring_schedule with(security_invoker=true) as
select owner_id,id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,latest_due_on,next_on,next_window_end,date_basis,source_type,observed_months,active,updated_at
from quanta.recurring_schedule;
revoke all on public.quanta_recurring_schedule from public,anon,authenticated,service_role;
grant select on public.quanta_recurring_schedule to authenticated;
grant insert(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,date_basis,source_type,active) on public.quanta_recurring_schedule to authenticated;
grant update(name,currency,amount_minor,day_start,day_end,active,updated_at) on public.quanta_recurring_schedule to authenticated;
revoke all on quanta_api.current_movements,quanta_api.bank_inbox,public.quanta_current_movements,public.quanta_bank_inbox from public,anon,authenticated,service_role;
grant select on quanta_api.current_movements,quanta_api.bank_inbox,public.quanta_current_movements,public.quanta_bank_inbox to authenticated;
-- Clear private pending windows on the next re-application through refresh,
-- not by rewriting existing records during rollback.
commit;
