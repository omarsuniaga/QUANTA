-- Keep paid invoice out of the upcoming window.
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
