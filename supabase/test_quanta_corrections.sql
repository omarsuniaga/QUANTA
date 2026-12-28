-- Only synthetic data in an isolated PostgreSQL cluster. Never use the live project.
begin;
insert into quanta.owners(id,legacy_user_id,auth_user_id) values
('11111111-1111-4111-8111-111111111111','synthetic-corrections','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
('22222222-2222-4222-8222-222222222222','synthetic-other','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into quanta.import_runs(owner_id,id,source,source_key) values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','gmail','synthetic-correction-run');
insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status)
values('11111111-1111-4111-8111-111111111111','history','expense','2001-01-01',900,'DOP','Ficticio histórico','firebase','history','confirmed'),
('22222222-2222-4222-8222-222222222222','other','expense','2001-01-01',900,'DOP','Ficticio otro','manual','other','confirmed');

set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
select public.quanta_record_manual_movement('aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa','expense',(now() at time zone 'America/Santo_Domingo')::date-1,150000,'DOP','Claro ficticio','Servicios');
do $manual$
begin
 begin perform public.quanta_record_manual_movement(gen_random_uuid(),'expense','2062-12-11',1,'DOP','Futuro',null);raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.quanta_record_manual_movement(gen_random_uuid(),'expense','1999-12-31',1,'DOP','Antiguo',null);raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
end $manual$;
reset role;

-- Manual candidate; same amount no reference pair; distinct references for ATM;
-- approved refund, own transfer, unrelated notice, and bank-declined event.
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload)
select '11111111-1111-4111-8111-111111111111',id::uuid,'33333333-3333-4333-8333-333333333333','gmail','bank_notice',label,'pending',
 jsonb_build_object('status',source_status,'review_status',review,'type',kind,'date',((now() at time zone 'America/Santo_Domingo')::date-1)::text,
 'amount_cents',amount,'extra_fee_cents',fee,'currency','DOP','merchant',merchant,'bank','Popular','ref',ref)
from (values
 ('44444444-4444-4444-8444-444444444441','manual-match','approved','candidate','expense',150000,0,'Claro ficticio','ref-manual'),
 ('44444444-4444-4444-8444-444444444442','same-1','approved','candidate','expense',4800,0,'Ficticio café',null),
 ('44444444-4444-4444-8444-444444444443','same-2','approved','candidate','expense',4800,0,'Ficticio café',null),
 ('44444444-4444-4444-8444-444444444444','atm-1','approved','review_cash','cash_withdrawal',10000,125,'Ficticio cajero','atm-ref-1'),
 ('44444444-4444-4444-8444-444444444445','atm-2','approved','review_cash','cash_withdrawal',10000,125,'Ficticio cajero','atm-ref-2'),
 ('44444444-4444-4444-8444-444444444446','refund','approved','review_transfer','income',9900,0,'Ficticio devolución','refund-ref'),
 ('44444444-4444-4444-8444-444444444447','transfer','approved','review_transfer','income',6000,0,'Ficticio traslado','transfer-ref'),
 ('44444444-4444-4444-8444-444444444448','reject','approved','review_transfer','expense',1000,0,'Ficticio ajeno','reject-ref'),
 ('44444444-4444-4444-8444-444444444449','declined','declined','excluded_declined','expense',1000,0,'Ficticio rechazado','declined-ref')
) fixture(id,label,source_status,review,kind,amount,fee,merchant,ref);
do $auto$
declare r jsonb;
begin
 r:=quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111',(now() at time zone 'America/Santo_Domingo')::date-2);
 if r->>'posted'<>'2' or r->>'conflicts'<>'3' then raise exception 'Unexpected initial auto result %',r;end if;
 if (select decision_reason from quanta.source_records where source_key='manual-match')<>'possible_manual_duplicate' then raise exception 'Manual duplicate not held';end if;
 if (select count(*) from quanta.source_records where source_key in ('same-1','same-2') and status='conflict')<>2 then raise exception 'Same-day ambiguity not held';end if;
 if (select sum(amount_minor) from quanta.transactions where source_key in ('atm-1','atm-2'))<>20250 then raise exception 'ATM fee or distinct references lost';end if;
end $auto$;

set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $resolve$
declare m text; x text; a text; copy_id text; r int;
begin
 select id into m from public.quanta_current_movements where source='manual';
 -- Must explicitly match existing manual item; no duplicate movement.
 perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444441','match_manual',m,'Mismo movimiento ficticio');
 if (select count(*) from public.quanta_current_movements where amount_minor=150000)<>1
 or (select bank from public.quanta_current_movements where id=m)<>'Popular' then raise exception 'Manual match bank attribution missing';end if;
 a:=public.quanta_resolve_notice('44444444-4444-4444-8444-444444444442','expense',null,'Compra ficticia distinta');
 copy_id:=public.quanta_resolve_notice('44444444-4444-4444-8444-444444444443','expense',null,'Segunda compra ficticia distinta');
 if a=copy_id or (select count(*) from public.quanta_current_movements where amount_minor=4800)<>2 then raise exception 'Distinct explicit purchases not preserved';end if;
 perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444446','refund',null,'Reembolso ficticio');
 perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444447','transfer',null,'Transferencia propia ficticia');
 if (select coalesce(sum(amount_minor) filter (where kind='income'),0) from public.quanta_current_movements)<>0
 or (select sum(case when kind in ('expense','withdrawal') then amount_minor when kind='refund' then -amount_minor else 0 end) from public.quanta_current_movements)<>169950 then raise exception 'Incorrect DOP ledger totals';end if;
 begin
  insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
  select owner_id,'naked','expense',(payload->>'date')::date,1000,'DOP','Naked ficticio','gmail',source_key,'confirmed',payload
  from quanta.source_records where id='44444444-4444-4444-8444-444444444448';
  set constraints all immediate;
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444448','reject',null,'No es una operación propia');
 perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444448','undo_reject',null,'Revisar nuevamente');
 if (select status from public.quanta_bank_inbox where id='44444444-4444-4444-8444-444444444448')<>'conflict' then raise exception 'Undo rejection failed';end if;
 begin perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444449','expense',null,'No debe registrar');raise exception 'unexpected success';exception when insufficient_privilege then null;when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin update quanta.source_records set status='linked' where id='44444444-4444-4444-8444-444444444448';raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 if (select count(*) from public.quanta_notice_decisions)<>7 then raise exception 'Decision history mismatch';end if;
 -- Correct independent manual movement and check old values and optimistic lock.
 x:=public.quanta_record_manual_movement(gen_random_uuid(),'expense',(now() at time zone 'America/Santo_Domingo')::date,1000,'DOP','Editable ficticio','Prueba');
 perform public.quanta_edit_manual_movement(x,0,'expense',(now() at time zone 'America/Santo_Domingo')::date,2000,'DOP','Editado ficticio','Prueba','Corrección de importe');
 if (select amount_minor from public.quanta_current_movements where id=x)<>2000
 or (select before_values->>'amount_minor' from public.quanta_transaction_revisions where transaction_id=x)<>'1000' then raise exception 'Revision audit mismatch';end if;
 begin perform public.quanta_edit_manual_movement(x,0,'expense',(now() at time zone 'America/Santo_Domingo')::date,3000,'DOP','Rival','Prueba','Edición concurrente');raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.quanta_edit_manual_movement(x,1,'expense','2062-12-11',2000,'DOP','Futuro','Prueba','Fecha futura');raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.quanta_edit_manual_movement('history',0,'expense','2001-01-01',1000,'DOP','Historia','Prueba','No permitido');raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;when insufficient_privilege then null;end;
 begin perform public.quanta_edit_manual_movement(a,0,'expense',(now() at time zone 'America/Santo_Domingo')::date,1,'DOP','Alterado','Prueba','No permitido');raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin update quanta.transactions set amount_minor=10000 where id=x;raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin insert into quanta.transaction_revisions(owner_id,transaction_id,revision,action,before_values,after_values,reason,actor_id)
  values('11111111-1111-4111-8111-111111111111',x,2,'edit','{}','{}','Falsificación','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin delete from quanta.transaction_revisions where transaction_id=x;raise exception 'unexpected success';exception when insufficient_privilege then null;end;
 select id into x from public.quanta_current_movements where description='Ficticio cajero' order by id limit 1;
 perform public.quanta_void_movement(x,0,'Anulado en prueba');
 perform public.quanta_void_movement(x,0,'Repetición misma solicitud');
 if (select count(*) from public.quanta_transaction_revisions where transaction_id=x)<>1 or not exists(select 1 from public.quanta_void_movements where id=x) then raise exception 'Void not idempotent';end if;
 if exists(select 1 from public.quanta_current_movements where id=x) then raise exception 'Void in current totals';end if;
 -- Test restore as well, then re-void with current version.
 perform public.quanta_restore_movement(x,1,'Restaurado en prueba');
 perform public.quanta_void_movement(x,2,'Anulado nuevamente');
 if (select revision from public.quanta_void_movements where id=x)<>3 then raise exception 'Revision sequence mismatch';end if;
 insert into public.quanta_current_goals(owner_id,name,currency,target_minor,saved_minor) values('11111111-1111-4111-8111-111111111111','Meta ficticia','DOP',10000,0);
 update public.quanta_current_goals set saved_minor=500,target_minor=11000 where name='Meta ficticia';
 if (select count(*) from public.quanta_goal_history)<>1 or (select after_values->>'target_minor' from public.quanta_goal_history)<>'11000' then raise exception 'Goal history failed';end if;
end $resolve$;

-- Repeat an already linked reference after void; no reposting. Another
-- reference-less notice can explicitly be marked as duplicate with audit target.
reset role;
insert into quanta.source_records(owner_id,run_id,source,record_kind,source_key,status,payload)
select s.owner_id,s.run_id,s.source,s.record_kind,'repeat-void','pending',s.payload
from quanta.source_records s join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
join quanta.transactions t on t.owner_id=e.owner_id and t.id=e.transaction_id
where t.status='void' and s.record_kind='bank_notice';
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload)
select owner_id,'44444444-4444-4444-8444-444444444450',run_id,source,record_kind,'duplicate-choose','conflict',payload
from quanta.source_records where source_key='same-1';
do $repeat$
declare r jsonb;
begin
 r:=quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111',(now() at time zone 'America/Santo_Domingo')::date-2);
 if r->>'posted'<>'0' or (select status from quanta.source_records where source_key='repeat-void')<>'duplicate' then raise exception 'Voided reference reposted %',r;end if;
 r:=quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111',(now() at time zone 'America/Santo_Domingo')::date-2);
 if r->>'posted'<>'0' then raise exception 'Idempotency lost';end if;
end $repeat$;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
select public.quanta_resolve_notice('44444444-4444-4444-8444-444444444450','match_bank',(select id from public.quanta_current_movements where amount_minor=4800 order by id limit 1),'Aviso duplicado ficticio');
do $linked$
begin
 if (select status from public.quanta_bank_inbox where id='44444444-4444-4444-8444-444444444450')<>'duplicate'
 or (select linked_transaction_id from public.quanta_bank_inbox where id='44444444-4444-4444-8444-444444444450') is null then raise exception 'Duplicate target lost';end if;
 begin insert into quanta.notice_decisions(owner_id,evidence_id,action,reason,previous_status,final_status,actor_id)
 values('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444450','reject','Falso','pending','rejected','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 raise exception 'unexpected success';exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
end $linked$;

select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $other$
begin
 if exists(select 1 from public.quanta_transaction_revisions) or exists(select 1 from public.quanta_void_movements)
 or exists(select 1 from public.quanta_goal_history) or exists(select 1 from public.quanta_notice_decisions) then raise exception 'Cross-owner audit leak';end if;
 begin perform public.quanta_resolve_notice('44444444-4444-4444-8444-444444444450','reject',null,'Otra cuenta');raise exception 'unexpected success';exception when insufficient_privilege then null;end;
end $other$;
reset role;
set local role anon;
do $anon$
begin
 begin perform 1 from public.quanta_transaction_revisions;raise exception 'unexpected success';exception when insufficient_privilege then null;end;
 begin perform public.quanta_void_movement('history',0,'Anónimo');raise exception 'unexpected success';exception when insufficient_privilege then null;end;
end $anon$;
reset role;
-- Ensure deferred link checks actually execute before rolling back fixtures.
set constraints all immediate;
-- Explicit overdue and forecast windows must coexist; month-end cutoffs are civil dates.
do $recurring$
declare today date:=(now() at time zone 'America/Santo_Domingo')::date; d date:=date_trunc('month',today)::date;
begin
 if not quanta.window_is_recent('2026-12-31','2027-01-15') or quanta.window_is_recent('2026-12-31','2027-01-16') or not quanta.window_is_recent('2026-12-01','2026-12-31')
 then raise exception 'Recent overdue boundary incorrect';end if;
 -- Two observed invoices and two bank debits, with dates based on the current month.
 insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload)
 select '11111111-1111-4111-8111-111111111111',gen_random_uuid(),'33333333-3333-4333-8333-333333333333','gmail','provider_invoice','recurrence-'||mo,'pending',
 jsonb_build_object('provider','CEPM','status','invoice_only_not_expense','invoice_month',to_char(mo,'YYYY-MM'),'due_date',mo::text,'due_basis','explicit_invoice_email','date_received',mo::text,'amount_cents',1800,'currency','DOP')
 from (values(d),((d-interval '1 month')::date)) recurrence_dates(mo);
 -- Correct fixture source selection: two prior payment receipts support a bank pattern.
 insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status)
 values('11111111-1111-4111-8111-111111111111','series1','expense',(d-interval '2 months')::date,123,'DOP','OpenAI TEST','gmail','series1','confirmed'),
 ('11111111-1111-4111-8111-111111111111','series2','expense',(d-interval '1 month')::date,123,'DOP','Manual linked ficticio','manual','series2','confirmed');
 insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload)
 values('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444451','33333333-3333-4333-8333-333333333333','gmail','bank_notice','series2-bank','linked',
 jsonb_build_object('merchant','OpenAI TEST','status','approved','amount_cents',123,'currency','DOP','bank','Popular','date',((d-interval '1 month')::date)::text,'type','expense'));
 insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id)
 values('11111111-1111-4111-8111-111111111111','series2','44444444-4444-4444-8444-444444444451');
 -- An existing matched manual item can settle the invoice from its bank evidence.
 insert into quanta.source_records(owner_id,run_id,source,record_kind,source_key,status,payload)
 values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','manual-matched-invoice','pending',
 jsonb_build_object('provider','Claro','status','invoice_only_not_expense','date_received',(today-2)::text,'amount_cents',150000,'currency','DOP'));
 perform quanta.reconcile_invoice_evidence('11111111-1111-4111-8111-111111111111');
 if (select status from quanta.source_records where source_key='manual-matched-invoice')<>'linked' then raise exception 'Linked manual bank movement not used for invoice';end if;
 perform quanta.refresh_recurring_schedule('11111111-1111-4111-8111-111111111111');
 if today>d and not exists(select 1 from quanta.recurring_schedule where name='CEPM' and pending_window_start=d and pending_window_end=d and next_on>d) then raise exception 'Invoice overdue lost while forecasting';end if;
 if not exists(select 1 from quanta.recurring_schedule where name='OpenAI' and next_on=d and next_window_end=d) then raise exception 'Expired estimated window removed';end if;
end $recurring$;
-- C: invoice evidence alone may move from a void payment to a uniquely matched replacement.
-- Separate fictional owner, amounts and bank notices exercise the actual public correction RPC.
insert into quanta.owners(id,legacy_user_id,auth_user_id) values
('55555555-5555-4555-8555-555555555555','invoice-closure-fiction','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
insert into quanta.import_runs(owner_id,id,source,source_key) values
('55555555-5555-4555-8555-555555555555','55555555-5555-4555-8555-555555555556','gmail','invoice-closure-fixture');
-- A comes after void; B comes before void; C has two confirmed candidates;
-- D has none; E has two competing invoices for its one confirmed candidate.
insert into quanta.source_records(owner_id,run_id,source,record_kind,source_key,status,payload)
select '55555555-5555-4555-8555-555555555555','55555555-5555-4555-8555-555555555556','gmail','provider_invoice','invoice-'||label,'pending',
jsonb_build_object('provider','Claro','status','invoice_only_not_expense','date_received','2026-12-10','amount_cents',amount,'currency','DOP')
from (values('a',150000),('b',160000),('c',170000),('d',180000),('e',190000)) fixtures(label,amount);
insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status)
select '55555555-5555-4555-8555-555555555555','old-'||label,'expense','2026-12-11',amount,'DOP','Claro Ficticio','gmail','bank-old-'||label,'confirmed'
from (values('a',150000),('b',160000),('c',170000),('d',180000),('e',190000)) fixtures(label,amount);
insert into quanta.source_records(owner_id,run_id,source,record_kind,source_key,status,payload)
select t.owner_id,'55555555-5555-4555-8555-555555555556','gmail','bank_notice',t.source_key,'linked',
jsonb_build_object('merchant','Claro Ficticio','amount_cents',t.amount_minor,'currency',t.currency,'status','approved','ref',t.source_key,'type','expense','date',t.occurred_on::text,'bank','Popular')
from quanta.transactions t where t.owner_id='55555555-5555-4555-8555-555555555555';
insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id)
select t.owner_id,t.id,s.id from quanta.transactions t join quanta.source_records s on s.owner_id=t.owner_id and s.source_key=t.source_key
where t.owner_id='55555555-5555-4555-8555-555555555555';
do $initial_invoice$
begin
 if quanta.reconcile_invoice_evidence('55555555-5555-4555-8555-555555555555')->>'invoices_linked'<>'5' then raise exception 'C initial invoices not reconciled';end if;
end $initial_invoice$;
insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status)
values ('55555555-5555-4555-8555-555555555555','new-b','expense','2026-12-12',160000,'DOP','Claro Ficticio','gmail','bank-new-b','confirmed');
do $before_void$
begin
 if quanta.reconcile_invoice_evidence('55555555-5555-4555-8555-555555555555')->>'invoices_linked'<>'0' then raise exception 'C relinked before void';end if;
end $before_void$;
set local role authenticated;
select set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true);
select public.quanta_void_movement(id,revision,'Anular pago equivocado ficticio') from public.quanta_current_movements where id in ('old-a','old-b','old-c','old-d','old-e');
do $unverified$
begin
 if (select count(*) from public.quanta_invoice_obligations where payment_status='payment_unverified')<>5 then raise exception 'C void invoice should be unverified';end if;
end $unverified$;
reset role;
insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status)
select '55555555-5555-4555-8555-555555555555',label,'expense','2026-12-12',amount,'DOP','Claro Ficticio','gmail','bank-'||label,'confirmed'
from (values('new-a',150000),('new-c-1',170000),('new-c-2',170000),('new-e',190000)) fixtures(label,amount);
insert into quanta.source_records(owner_id,run_id,source,record_kind,source_key,status,payload)
select t.owner_id,'55555555-5555-4555-8555-555555555556','gmail','bank_notice',t.source_key,'linked',
jsonb_build_object('merchant','Claro Ficticio','amount_cents',t.amount_minor,'currency',t.currency,'status','approved','ref',t.source_key,'type','expense','date',t.occurred_on::text,'bank','Popular')
from quanta.transactions t where t.owner_id='55555555-5555-4555-8555-555555555555' and t.id like 'new-%';
insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id)
select t.owner_id,t.id,s.id from quanta.transactions t join quanta.source_records s on s.owner_id=t.owner_id and s.source_key=t.source_key
where t.owner_id='55555555-5555-4555-8555-555555555555' and t.id like 'new-%';
insert into quanta.source_records(owner_id,run_id,source,record_kind,source_key,status,payload)
values('55555555-5555-4555-8555-555555555555','55555555-5555-4555-8555-555555555556','gmail','provider_invoice','competing-invoice-e','pending',
'{"provider":"Claro","status":"invoice_only_not_expense","date_received":"2026-12-10","amount_cents":190000,"currency":"DOP"}');
do $relink_invoice$
declare o uuid:='55555555-5555-4555-8555-555555555555'; x jsonb;
begin
 x:=quanta.reconcile_invoice_evidence(o);
 if x->>'invoices_linked'<>'2' then raise exception 'C relink expected two unique replacements, got %',x;end if;
 if (select count(*) from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
     where e.owner_id=o and (s.source_key,e.transaction_id) in (('invoice-a','new-a'),('invoice-b','new-b')))<>2 then raise exception 'C replacements not linked';end if;
 if (select count(*) from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
     where e.owner_id=o and (s.source_key,e.transaction_id) in (('invoice-c','old-c'),('invoice-d','old-d'),('invoice-e','old-e')))<>3 then raise exception 'C ambiguous or absent replacement moved';end if;
 if (select count(*) from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
     where e.owner_id=o and s.record_kind='bank_notice' and s.source_key='bank-'||e.transaction_id)<>10 then raise exception 'C bank notice association altered';end if;
 if (select count(*) from quanta.transactions where owner_id=o)<>10 then raise exception 'C ledger changed';end if;
 if quanta.reconcile_invoice_evidence(o)->>'invoices_linked'<>'0' then raise exception 'C retry not idempotent';end if;
end $relink_invoice$;
set local role authenticated;
select set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true);
select public.quanta_restore_movement('old-a',1,'Restauración ficticia para comprobar vínculo');
do $restored_invoice$
begin
 if (select count(*) from public.quanta_invoice_obligations where payment_status='paid_confirmed')<>2 then raise exception 'C replacement not exposed as paid';end if;
end $restored_invoice$;
reset role;
do $restore_keeps_replacement$
declare o uuid:='55555555-5555-4555-8555-555555555555';
begin
 if quanta.reconcile_invoice_evidence(o)->>'invoices_linked'<>'0' then raise exception 'C restored payment changed reconciled invoice';end if;
 if (select count(*) from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
     where e.owner_id=o and s.source_key='invoice-a' and e.transaction_id='new-a')<>1 then raise exception 'C restored payment stole invoice';end if;
 if (select count(*) from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
     where e.owner_id=o and s.record_kind='bank_notice' and s.source_key='bank-'||e.transaction_id)<>10 then raise exception 'C restored bank notice changed';end if;
end $restore_keeps_replacement$;
rollback;
