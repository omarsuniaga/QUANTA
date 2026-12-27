-- Synthetic fixtures only; dedicated PostgreSQL test DB, never production.
begin;
insert into quanta.owners(id,legacy_user_id,auth_user_id) values('11111111-1111-4111-8111-111111111111','synthetic-auto','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into quanta.import_runs(owner_id,id,source,source_key) values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','gmail','learning-fixture');
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload) values
('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','gmail','bank_notice','msg-a','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-24","amount_cents":10000,"currency":"DOP","merchant":"CEPM TEST","bank":"Popular","ref":"ref-a"}'),
('11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','gmail','provider_receipt','receipt-a','pending','{"status":"matched_bank","bank_source_id":"msg-a","amount_cents":10000,"currency":"DOP","provider":"CEPM TEST"}'),
('11111111-1111-4111-8111-111111111111','66666666-6666-4666-8666-666666666666','33333333-3333-4333-8333-333333333333','gmail','bank_notice','declined','rejected','{"status":"declined","review_status":"excluded_declined","type":"expense","date":"2026-12-24","amount_cents":10000,"currency":"DOP","merchant":"CEPM TEST","bank":"Popular","ref":"ref-x"}'),
('11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','invoice','pending','{"status":"invoice_only_not_expense","amount_cents":10000,"currency":"DOP","provider":"CEPM TEST"}'),
('11111111-1111-4111-8111-111111111111','88888888-8888-4888-8888-888888888888','33333333-3333-4333-8333-333333333333','gmail','bank_notice','atm','pending','{"status":"approved","review_status":"review_cash","type":"cash_withdrawal","date":"2026-12-25","amount_cents":12345,"extra_fee_cents":100,"currency":"DOP","merchant":"ATM TEST","bank":"Popular","ref":"ref-atm"}'),
('11111111-1111-4111-8111-111111111111','99999999-9999-4999-8999-999999999999','33333333-3333-4333-8333-333333333333','gmail','bank_notice','ambiguous-1','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-25","amount_cents":5555,"currency":"DOP","merchant":"TEST DUP","bank":"Banreservas","ref":"ref-1"}'),
('11111111-1111-4111-8111-111111111111','10101010-1010-4010-8010-101010101010','33333333-3333-4333-8333-333333333333','gmail','bank_notice','ambiguous-2','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-25","amount_cents":5555,"currency":"DOP","merchant":"TEST DUP","bank":"Banreservas","ref":"ref-2"}'),
('11111111-1111-4111-8111-111111111111','12121212-1212-4212-8212-121212121212','33333333-3333-4333-8333-333333333333','gmail','bank_notice','income','pending','{"status":"approved","review_status":"candidate","type":"income","date":"2026-12-25","amount_cents":20000,"currency":"DOP","merchant":"COBRO TEST","bank":"Popular"}');

do $checks$
declare x jsonb;
begin
 x:=quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111','2026-09-26');
 if x->>'posted'<>'3' or x->>'matched_receipts'<>'1' or x->>'conflicts'<>'2' then raise exception 'Unexpected automation outcome %',x;end if;
 if (select amount_minor from quanta.transactions where source_key='atm')<>12445 then raise exception 'Cash/fee mismatch';end if;
 if (select count(*) from quanta.transactions)<>3 then raise exception 'Incorrect expense count';end if;
 if (select status from quanta.source_records where source_key='invoice')<>'pending' then raise exception 'Unpaid invoice counted';end if;
 x:=quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111','2026-09-26');
 if x->>'posted'<>'0' then raise exception 'Repeat duplicated confirmed movements';end if;
end $checks$;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
select public.quanta_correct_category('44444444-4444-4444-8444-444444444444','Electricidad',true);
do $checks$
begin
 if (select category from public.quanta_current_movements where description='CEPM TEST')<>'Electricidad' then raise exception 'Correction did not apply';end if;
 if (select count(*) from public.quanta_reconciliation_rules where category='Electricidad' and enabled)<>1 then raise exception 'Learning missing';end if;
 begin perform quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111','2026-09-26');raise exception 'Authenticated user triggered admin routine';exception when insufficient_privilege then null;end;
end $checks$;
reset role;
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload)
values('11111111-1111-4111-8111-111111111111','13131313-1313-4313-8313-131313131313','33333333-3333-4333-8333-333333333333','gmail','bank_notice','next','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-26","amount_cents":14321,"currency":"DOP","merchant":"  cepm  test  ","bank":"Popular","ref":"ref-b"}'),
('11111111-1111-4111-8111-111111111111','14141414-1414-4414-8414-141414141414','33333333-3333-4333-8333-333333333333','gmail','bank_notice','repeat','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-24","amount_cents":10000,"currency":"DOP","merchant":"CEPM TEST","bank":"Popular","ref":"ref-a"}');
do $checks$
declare x jsonb;
begin
 x:=quanta.auto_reconcile_bank_notices('11111111-1111-4111-8111-111111111111','2026-09-26');
 if x->>'posted'<>'1' or x->>'learned_categories'<>'1' or x->>'duplicates'<>'1' then raise exception 'Expected learned and duplicate %',x;end if;
 if not exists(select 1 from quanta.transaction_annotations where category='Electricidad' and origin='rule') then raise exception 'Learned category not applied';end if;
end $checks$;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
select public.quanta_set_rule_enabled((select id from public.quanta_reconciliation_rules limit 1),false);
do $checks$
begin
 if exists(select 1 from public.quanta_reconciliation_rules where enabled) then raise exception 'Rule could not be disabled';end if;
end $checks$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $checks$
begin
 if exists(select 1 from public.quanta_reconciliation_rules) then raise exception 'Rules leaked to another user';end if;
 begin perform public.quanta_correct_category('44444444-4444-4444-8444-444444444444','Tamper',true);raise exception 'Foreign rule change allowed';exception when insufficient_privilege then null;end;
end $checks$;
reset role;
rollback;
