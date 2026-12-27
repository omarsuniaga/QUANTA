begin;
insert into quanta.owners(id,legacy_user_id,auth_user_id) values('11111111-1111-4111-8111-111111111111','synthetic-calendar','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into quanta.import_runs(owner_id,id,source,source_key) values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','gmail','calendar-fixture');
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload) values
('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','bill1','pending','{"provider":"Claro","status":"invoice_only_not_expense","invoice_month":"2026-11","date_received":"2026-11-10","amount_cents":150000,"currency":"DOP"}'),
('11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','bill2','pending','{"provider":"Claro","status":"invoice_only_not_expense","invoice_month":"2026-12","date_received":"2026-12-10","amount_cents":150000,"currency":"DOP"}');
insert into quanta.invoice_due_evidence(owner_id,evidence_id,due_on,basis) values
('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','2026-11-17','explicit_invoice_pdf'),
('11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','2026-12-17','explicit_invoice_pdf');
insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload) values
('11111111-1111-4111-8111-111111111111','i1','income','2026-11-15',100000,'DOP','PAGADOR TEST','gmail','i1','confirmed','{}'),
('11111111-1111-4111-8111-111111111111','i2','income','2026-12-15',100000,'DOP','PAGADOR TEST','gmail','i2','confirmed','{}');
insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,frequency,day_start,day_end,date_basis,source_type)
values('11111111-1111-4111-8111-111111111111','manual:test-home','Vivienda prueba','expense','DOP','monthly',27,29,'manual_window','manual');
do $checks$
declare x jsonb;
begin
 x:=quanta.refresh_recurring_schedule('11111111-1111-4111-8111-111111111111');
 if x->>'invoice_series'<>'1' or x->>'income_series'<>'1' then raise exception 'Incorrect recurring series %',x;end if;
 if (select count(*) from quanta.transactions)<>2 then raise exception 'Recurring projections created ledger movements';end if;
 if (select count(*) from quanta.recurring_schedule)<>3 then raise exception 'Unexpected recurring count';end if;
 if (select next_on from quanta.recurring_schedule where name='Claro')<>'2027-01-17' then raise exception 'Invoice prediction date invalid';end if;
 if (select next_on from quanta.recurring_schedule where direction='income')<>'2027-01-15' then raise exception 'Income prediction date invalid';end if;
 x:=quanta.refresh_recurring_schedule('11111111-1111-4111-8111-111111111111');
 if (select count(*) from quanta.recurring_schedule)<>3 then raise exception 'Duplicate recurring services';end if;
end $checks$;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $checks$ begin
 if (select count(*) from public.quanta_recurring_schedule)<>3 then raise exception 'Wrong owner schedule';end if;
 update public.quanta_recurring_schedule set amount_minor=2000000 where name='Vivienda prueba';
 if (select amount_minor from public.quanta_recurring_schedule where name='Vivienda prueba')<>2000000 then raise exception 'Manual update failed';end if;
 if (select due_on from public.quanta_invoice_obligations where invoice_month='2026-12')<>'2026-12-17' then raise exception 'Missing invoice date';end if;
end $checks$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $other$ begin if exists(select 1 from public.quanta_recurring_schedule) or exists(select 1 from public.quanta_invoice_obligations) then raise exception 'Other account access';end if;end $other$;
rollback;
