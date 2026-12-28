-- Bills are obligations/evidence, not a second expense. The only ledger row
-- is the confirmed bank charge; invoices attach to that row when validated.
begin;
create view public.quanta_invoice_obligations with (security_invoker=true) as
select s.id,s.payload->>'provider' as provider,s.payload->>'invoice_month' as invoice_month,
       s.payload->>'date_received' as received_on,s.payload->>'due_date' as due_on,
       case when jsonb_typeof(s.payload->'amount_cents')='number' and s.payload->>'amount_cents' ~ '^[0-9]{1,15}$' then (s.payload->>'amount_cents')::bigint end amount_minor,
       s.payload->>'currency' currency,
       case when s.status='linked' and e.transaction_id is not null then 'paid_confirmed'
         when s.payload->>'status'='zero_due' then 'no_amount_due'
         when s.payload->>'status'='payment_acknowledged_amount_to_reconcile' then 'payment_reported_unverified'
         else 'payment_unverified' end payment_status,
       t.occurred_on as paid_on,s.decision_reason
from quanta.source_records s left join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
left join quanta.transactions t on t.owner_id=e.owner_id and t.id=e.transaction_id
where s.source='gmail' and s.record_kind='provider_invoice';
revoke all on public.quanta_invoice_obligations from public,anon,authenticated,service_role;
grant select on public.quanta_invoice_obligations to authenticated;

-- Known provider names only. Broad category labels or AI guesses are not a match.
create function quanta.invoice_provider_matches(p_provider text,p_merchant text)
returns boolean language sql immutable security invoker set search_path='' as $provider$
select case quanta.normalize_merchant(p_provider)
 when 'claro' then quanta.normalize_merchant(p_merchant) ~ '(^|[^a-z])claro([^a-z]|$)'
 when 'seguro universal' then quanta.normalize_merchant(p_merchant) ~ '(^|[^a-z])universal([^a-z]|$)'
 when 'cepm' then quanta.normalize_merchant(p_merchant) ~ '(^|[^a-z])cepm([^a-z]|$)'
 else false end
$provider$;
revoke execute on function quanta.invoice_provider_matches(text,text) from public,anon,authenticated,service_role;

-- Automatically link only an exact and unique candidate in BOTH directions.
-- If multiple lines, reminders, partial payments or discrepancies exist, leave pending.
create function quanta.reconcile_invoice_evidence(p_owner_id uuid)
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
revoke execute on function quanta.reconcile_invoice_evidence(uuid) from public,anon,authenticated,service_role;
commit;
