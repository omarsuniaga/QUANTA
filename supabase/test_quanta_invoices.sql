begin;
insert into quanta.owners(id,legacy_user_id,auth_user_id) values('11111111-1111-4111-8111-111111111111','synthetic-invoices','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into quanta.import_runs(owner_id,id,source,source_key) values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','gmail','bill-fixture');
insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status) values
('11111111-1111-4111-8111-111111111111','payment-1','expense','2026-12-15',150000,'DOP','CLARO TEST','gmail','charge1','confirmed'),
('11111111-1111-4111-8111-111111111111','payment-2','expense','2026-12-15',250000,'DOP','SEGURO UNIVERSAL TEST','gmail','charge2','confirmed');
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload) values
('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','bill1','pending','{"provider":"Claro","status":"invoice_only_not_expense","date_received":"2026-12-10","due_date":"2026-12-20","invoice_month":"2026-12","amount_cents":150000,"currency":"DOP"}'),
('11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','bill2','pending','{"provider":"Seguro Universal","status":"invoice_only_not_expense","date_received":"2026-12-10","amount_cents":250000,"currency":"DOP"}'),
('11111111-1111-4111-8111-111111111111','66666666-6666-4666-8666-666666666666','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','possible-reminder','pending','{"provider":"Seguro Universal","status":"invoice_only_not_expense","date_received":"2026-12-11","amount_cents":250000,"currency":"DOP"}'),
('11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','zero','pending','{"provider":"Google Cloud","status":"zero_due","date_received":"2026-12-10","amount_cents":0,"currency":"USD"}');
do $checks$
declare x jsonb;
begin
 x:=quanta.reconcile_invoice_evidence('11111111-1111-4111-8111-111111111111');
 if x->>'invoices_linked'<>'1' then raise exception 'Invoice matching must be exact and unique %',x;end if;
 if (select count(*) from quanta.transactions)<>2 then raise exception 'Invoices changed ledger count';end if;
 if (select status from quanta.source_records where source_key='bill1')<>'linked' then raise exception 'Unique payment not linked';end if;
 if (select count(*) from quanta.source_records where source_key in ('bill2','possible-reminder') and status='pending')<>2 then raise exception 'Ambiguous reminder treated as paid';end if;
 x:=quanta.reconcile_invoice_evidence('11111111-1111-4111-8111-111111111111');
 if x->>'invoices_linked'<>'0' then raise exception 'Repeated invoice check not idempotent';end if;
end $checks$;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $checks$
begin
 if (select count(*) from public.quanta_invoice_obligations where payment_status='paid_confirmed')<>1 or (select count(*) from public.quanta_invoice_obligations where payment_status='no_amount_due')<>1 then raise exception 'Bill states not exposed correctly';end if;
end $checks$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $checks$ begin if exists(select 1 from public.quanta_invoice_obligations) then raise exception 'Other user can read bills';end if;end $checks$;
rollback;
