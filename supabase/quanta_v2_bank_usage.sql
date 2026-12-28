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
create or replace view quanta_api.advisor_usage with (security_invoker=true) as
select provider,(created_at at time zone 'America/Santo_Domingo')::date as day,status,count(*)::int as attempts
from quanta.advisor_runs group by provider,(created_at at time zone 'America/Santo_Domingo')::date,status;
create or replace view public.quanta_advisor_usage with (security_invoker=true) as select provider,day,status,attempts from quanta_api.advisor_usage;
revoke all on quanta_api.advisor_usage,public.quanta_advisor_usage from public,anon,service_role;
grant select on quanta_api.advisor_usage,public.quanta_advisor_usage to authenticated;
