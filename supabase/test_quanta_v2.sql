-- Synthetic fixtures only. Run on an isolated PostgreSQL instance with the
-- Supabase roles and auth.uid() stub; do not run in the live project.
begin;
insert into quanta.owners(id,legacy_user_id,auth_user_id)
values('11111111-1111-4111-8111-111111111111','synthetic-owner','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      ('22222222-2222-4222-8222-222222222222','synthetic-other','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into quanta.accounts(owner_id,id,name,currency,balance_snapshot,legacy_payload)
values('11111111-1111-4111-8111-111111111111','test-old-account','Histórico de prueba','DOP',500,'{"id":"test-old-account"}');
insert into quanta.transactions(owner_id,id,account_id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
values('11111111-1111-4111-8111-111111111111','old-tx','test-old-account','expense','2026-01-02',10000,'DOP','Histórico','firebase','old-tx','confirmed','{}'),
('22222222-2222-4222-8222-222222222222','test-other-tx',null,'income','2026-02-01',50000,'DOP','Other','firebase','other-tx','confirmed','{}');
insert into quanta.import_runs(owner_id,id,source,source_key) values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','gmail','fixture');
insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload) values
('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','gmail','bank_notice','msg1','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-27","amount_cents":12345,"currency":"DOP","merchant":"Prueba","bank":"TestBank","ref":"ref123","extra_fee_cents":0}'),
('11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','gmail','bank_notice','msg2','pending','{"status":"approved","review_status":"candidate","type":"expense","date":"2026-12-27","amount_cents":12345,"currency":"DOP","merchant":"Prueba","bank":"TestBank","ref":"ref123"}'),
('11111111-1111-4111-8111-111111111111','66666666-6666-4666-8666-666666666666','33333333-3333-4333-8333-333333333333','gmail','bank_notice','msg3','rejected','{"status":"declined","review_status":"excluded_declined","type":"expense","date":"2026-12-27","amount_cents":12345,"currency":"DOP","merchant":"Prueba"}'),
('11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','33333333-3333-4333-8333-333333333333','gmail','provider_invoice','msg4','pending','{"status":"invoice_only_not_expense","date_received":"2026-12-27","amount_cents":9000,"currency":"DOP","provider":"Prueba"}'),
('11111111-1111-4111-8111-111111111111','88888888-8888-4888-8888-888888888888','33333333-3333-4333-8333-333333333333','gmail','bank_notice','msg5','conflict','{"status":"approved","review_status":"review_same_day_amount_different_auth","type":"expense","date":"2026-12-27","amount_cents":1000,"currency":"DOP"}');

set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $test$
declare tx text; tx2 text;
begin
  if (select count(*) from public.quanta_profile)<>1 then raise exception 'Profile mismatch'; end if;
  if (select count(*) from public.quanta_history_transactions)<>1 then raise exception 'Historical owner isolation failed'; end if;
  if (select count(*) from public.quanta_current_movements)<>0 then raise exception 'History leaked into current'; end if;
  if (select count(*) from public.quanta_bank_inbox where can_confirm)<>2 then raise exception 'Incorrect eligibility'; end if;
  tx:=public.quanta_confirm_bank_notice('44444444-4444-4444-8444-444444444444');
  tx2:=public.quanta_confirm_bank_notice('44444444-4444-4444-8444-444444444444');
  if tx<>tx2 then raise exception 'Idempotency failed'; end if;
  if (select count(*) from public.quanta_current_movements)<>1 or (select amount_minor from public.quanta_current_movements)<>12345 then raise exception 'Confirmed movement mismatch'; end if;
  if (select status from public.quanta_bank_inbox where id='44444444-4444-4444-8444-444444444444')<>'linked' then raise exception 'Evidence linkage failed'; end if;
  if (select balance_snapshot from public.quanta_history_accounts)<>500 then raise exception 'Historical account snapshot changed'; end if;
  begin perform public.quanta_confirm_bank_notice('55555555-5555-4555-8555-555555555555'); raise exception 'duplicate reference accepted'; exception when raise_exception then if sqlerrm='duplicate reference accepted' then raise; end if; end;
  begin perform public.quanta_confirm_bank_notice('66666666-6666-4666-8666-666666666666'); raise exception 'declined accepted'; exception when raise_exception then if sqlerrm='declined accepted' then raise; end if; end;
  begin perform public.quanta_confirm_bank_notice('77777777-7777-4777-8777-777777777777'); raise exception 'invoice accepted'; exception when raise_exception then if sqlerrm='invoice accepted' then raise; end if; end;
  begin perform public.quanta_confirm_bank_notice('88888888-8888-4888-8888-888888888888'); raise exception 'conflict accepted'; exception when raise_exception then if sqlerrm='conflict accepted' then raise; end if; end;
  if (select count(*) from public.quanta_current_movements)<>1 then raise exception 'Invalid record persisted'; end if;
end $test$;
do $plans$
declare m text; retry text;
begin
 insert into public.quanta_current_accounts(owner_id,name,currency,balance_minor,as_of) values('11111111-1111-4111-8111-111111111111','Cuenta actual de prueba','DOP',5000,'2026-12-27');
 insert into public.quanta_current_budgets(owner_id,name,category,currency,limit_minor,period) values('11111111-1111-4111-8111-111111111111','Presupuesto actual','Compras','DOP',10000,'monthly');
 insert into public.quanta_current_goals(owner_id,name,currency,target_minor,saved_minor) values('11111111-1111-4111-8111-111111111111','Meta actual','USD',100000,2000);
 update public.quanta_current_goals set saved_minor=3000 where name='Meta actual';
 if (select saved_minor from public.quanta_current_goals)<>3000 then raise exception 'Current goal update failed'; end if;
 if (select count(*) from public.quanta_history_accounts)<>1 or (select balance_snapshot from public.quanta_history_accounts)<>500 then raise exception 'Current account changed history'; end if;
 begin insert into public.quanta_current_accounts(owner_id,name,currency) values('22222222-2222-4222-8222-222222222222','Cross owner','DOP');raise exception 'Cross owner insert accepted';exception when insufficient_privilege then null;end;
 m:=public.quanta_record_manual_movement('99999999-9999-4999-8999-999999999999','income','2026-12-27',2000,'DOP','Manual de prueba','Eventos');
 retry:=public.quanta_record_manual_movement('99999999-9999-4999-8999-999999999999','income','2026-12-27',2000,'DOP','Manual de prueba','Eventos');
 if retry<>m then raise exception 'Manual retry duplicated';end if;
 if (select count(*) from public.quanta_current_movements)<>2 then raise exception 'Manual count mismatch';end if;
 if (select balance_minor from public.quanta_current_accounts)<>5000 then raise exception 'Account snapshot modified by transaction';end if;
end $plans$;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);
do $unauthorized$
begin
  if exists(select 1 from public.quanta_profile) or exists(select 1 from public.quanta_history_transactions) or exists(select 1 from public.quanta_bank_inbox) or exists(select 1 from public.quanta_current_movements) or exists(select 1 from public.quanta_current_accounts) or exists(select 1 from public.quanta_current_budgets) or exists(select 1 from public.quanta_current_goals) then
    raise exception 'Unbound Supabase user can read financial records';
  end if;
  begin perform public.quanta_confirm_bank_notice('44444444-4444-4444-8444-444444444444'); raise exception 'Foreign confirmation succeeded'; exception when insufficient_privilege then null; end;
end $unauthorized$;
reset role;
set local role anon;
do $anon$
begin
 begin perform 1 from public.quanta_history_transactions; raise exception 'Anonymous read succeeded'; exception when insufficient_privilege then null; end;
end $anon$;
rollback;
