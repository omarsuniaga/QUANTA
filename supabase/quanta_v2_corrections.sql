-- Phase 2: additive correction history. Apply after all ten existing migrations.
-- No data backfill; no change to Gmail scheduling. Test only on isolated PostgreSQL.
begin;

alter table quanta.transactions add column if not exists revision integer not null default 0;
alter table quanta.transactions add column if not exists correction_reason text;
create table if not exists quanta.transaction_revisions(
 owner_id uuid not null, id uuid not null default gen_random_uuid(), transaction_id text not null,
 revision integer not null check(revision>0), action text not null check(action in ('edit','void','restore')),
 before_values jsonb not null, after_values jsonb not null,
 reason text not null check(length(btrim(reason)) between 3 and 200),
 actor_id uuid not null, created_at timestamptz not null default now(),
 primary key(owner_id,id), unique(owner_id,transaction_id,revision),
 foreign key(owner_id,transaction_id) references quanta.transactions(owner_id,id) on delete restrict
);
create table if not exists quanta.goal_history(
 owner_id uuid not null, id uuid not null default gen_random_uuid(),goal_id uuid not null,
 before_values jsonb not null, after_values jsonb not null, created_at timestamptz not null default now(),
 primary key(owner_id,id), foreign key(owner_id,goal_id) references quanta.current_goals(owner_id,id) on delete restrict
);
create table if not exists quanta.notice_decisions(
 owner_id uuid not null,id uuid not null default gen_random_uuid(),evidence_id uuid not null,
 movement_id text, action text not null, reason text not null check(length(btrim(reason)) between 3 and 200),
 previous_status text not null, final_status text not null,
 actor_id uuid not null, created_at timestamptz not null default now(),
 primary key(owner_id,id),
 foreign key(owner_id,evidence_id) references quanta.source_records(owner_id,id) on delete restrict,
 foreign key(owner_id,movement_id) references quanta.transactions(owner_id,id) on delete restrict
);
create index if not exists goal_history_lookup on quanta.goal_history(owner_id,goal_id,created_at desc);
create index if not exists notice_decisions_lookup on quanta.notice_decisions(owner_id,evidence_id,created_at desc);

do $rls$
declare n text;
begin
 foreach n in array array['transaction_revisions','goal_history','notice_decisions'] loop
  execute format('alter table quanta.%I enable row level security',n);
  execute format('alter table quanta.%I force row level security',n);
  execute format('revoke all on quanta.%I from public,anon,authenticated,service_role',n);
  execute format('grant select,insert on quanta.%I to authenticated',n);
  execute format('drop policy if exists corrections_read on quanta.%I',n);
  execute format('drop policy if exists corrections_insert on quanta.%I',n);
  execute format('create policy corrections_read on quanta.%I for select to authenticated using (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n);
  execute format('create policy corrections_insert on quanta.%I for insert to authenticated with check (exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n);
 end loop;
end $rls$;
-- Privileges exclude UPDATE/DELETE, and this trigger prevents accidental even
-- privileged history mutation. Revision/goal inserts must come from triggers.
create or replace function quanta.guard_history() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op <> 'INSERT' or pg_trigger_depth()<2 then raise exception 'Immutable history'; end if;
 return new;
end $$;
revoke all on function quanta.guard_history() from public,anon,authenticated,service_role;
drop trigger if exists guard_history on quanta.transaction_revisions;
create trigger guard_history before insert or update or delete on quanta.transaction_revisions for each row execute function quanta.guard_history();
drop trigger if exists guard_history on quanta.goal_history;
create trigger guard_history before insert or update or delete on quanta.goal_history for each row execute function quanta.guard_history();
-- The same append-only trigger protects notice decisions from forged inserts.
drop trigger if exists guard_notice_history on quanta.notice_decisions;
drop trigger if exists guard_history on quanta.notice_decisions;
create trigger guard_history before insert or update or delete on quanta.notice_decisions for each row execute function quanta.guard_history();
drop policy corrections_insert on quanta.notice_decisions;
create policy corrections_insert on quanta.notice_decisions for insert to authenticated
with check(actor_id=(select auth.uid()) and exists(select 1 from quanta.owners o where o.id=notice_decisions.owner_id and o.auth_user_id=(select auth.uid())));

create or replace function quanta.valid_manual_date(p_date date) returns boolean
language sql stable security invoker set search_path='' as $$
 select p_date is not null and p_date between date '2000-01-01' and (now() at time zone 'America/Santo_Domingo')::date
$$;
revoke all on function quanta.valid_manual_date(date) from public,anon,authenticated,service_role;
grant execute on function quanta.valid_manual_date(date) to authenticated;

create or replace function quanta.audit_transaction_change() returns trigger
language plpgsql security invoker set search_path='' as $$
declare a text; u uuid:=(select auth.uid()); prev jsonb; next_values jsonb;
begin
 if tg_op='INSERT' then
  if new.source='manual' and not quanta.valid_manual_date(new.occurred_on) then raise exception 'Invalid manual date';end if;
  return new;
 end if;
 if old.source not in ('manual','gmail') then raise exception 'Immutable movement';end if;
 if new.owner_id<>old.owner_id or new.id<>old.id or new.source<>old.source or new.source_key<>old.source_key then raise exception 'Immutable origin';end if;
 if new.revision<>old.revision+1 then raise exception 'Revision conflict';end if;
 if length(btrim(coalesce(new.correction_reason,''))) not between 3 and 200 or u is null then raise exception 'Reason and actor required';end if;
 if old.status='confirmed' and new.status='void' then a:='void';
 elsif old.status='void' and new.status='confirmed' then a:='restore';
 elsif old.status='confirmed' and new.status='confirmed' and old.source='manual' then a:='edit';
 else raise exception 'Invalid correction';end if;
 if a<>'edit' and row(new.kind,new.occurred_on,new.amount_minor,new.currency,new.description,new.legacy_payload)
   is distinct from row(old.kind,old.occurred_on,old.amount_minor,old.currency,old.description,old.legacy_payload) then raise exception 'Status correction cannot edit values';end if;
 if a='edit' then
  if not quanta.valid_manual_date(new.occurred_on) or new.kind not in ('income','expense','withdrawal','refund','transfer')
   or new.currency not in ('DOP','USD') or new.amount_minor not between 1 and 9007199254740991
   or length(btrim(new.description)) not between 1 and 160 or length(coalesce(new.legacy_payload->>'category_suggested',''))>100
   or new.legacy_payload-'category_suggested' is distinct from old.legacy_payload-'category_suggested' then raise exception 'Invalid manual edit';end if;
  -- A linked manual item may be relabeled but may not contradict its evidence.
  if row(new.kind,new.occurred_on,new.amount_minor,new.currency) is distinct from row(old.kind,old.occurred_on,old.amount_minor,old.currency)
   and exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
     where e.owner_id=old.owner_id and e.transaction_id=old.id and s.record_kind='bank_notice') then raise exception 'Linked bank evidence prevents changing financial facts';end if;
 end if;
 prev:=jsonb_build_object('kind',old.kind,'occurred_on',old.occurred_on,'amount_minor',old.amount_minor,'currency',old.currency,'description',old.description,'status',old.status,'category',old.legacy_payload->>'category_suggested');
 next_values:=jsonb_build_object('kind',new.kind,'occurred_on',new.occurred_on,'amount_minor',new.amount_minor,'currency',new.currency,'description',new.description,'status',new.status,'category',new.legacy_payload->>'category_suggested');
 insert into quanta.transaction_revisions(owner_id,transaction_id,revision,action,before_values,after_values,reason,actor_id)
 values(old.owner_id,old.id,new.revision,a,prev,next_values,btrim(new.correction_reason),u);
 return new;
end $$;
revoke all on function quanta.audit_transaction_change() from public,anon,authenticated,service_role;
drop trigger if exists audit_transaction_change on quanta.transactions;
create trigger audit_transaction_change before insert or update on quanta.transactions for each row execute function quanta.audit_transaction_change();
grant select(revision,correction_reason) on quanta.transactions to authenticated;
grant update(kind,occurred_on,amount_minor,currency,description,legacy_payload,status,revision,correction_reason) on quanta.transactions to authenticated;
drop policy if exists quanta_correct_own on quanta.transactions;
create policy quanta_correct_own on quanta.transactions for update to authenticated
using (source in ('manual','gmail') and exists(select 1 from quanta.owners o where o.id=transactions.owner_id and o.auth_user_id=(select auth.uid())))
with check (source in ('manual','gmail') and exists(select 1 from quanta.owners o where o.id=transactions.owner_id and o.auth_user_id=(select auth.uid())));

create or replace function public.quanta_edit_manual_movement(p_id text,p_revision int,p_kind text,p_date date,p_amount_minor bigint,p_currency text,p_description text,p_category text,p_reason text)
returns text language plpgsql security invoker set search_path='' as $$
declare o uuid; t record;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':auto-bank-reconcile',0));
 select id,source,status,revision into t from quanta.transactions where owner_id=o and id=p_id for update;
 if not found then raise exception 'Movement unavailable' using errcode='42501';end if;
 if t.source<>'manual' or t.status<>'confirmed' then raise exception 'Only confirmed manual movements can be edited';end if;
 if p_revision is null or t.revision<>p_revision then raise exception 'Revision conflict';end if;
 update quanta.transactions set kind=p_kind,occurred_on=p_date,amount_minor=p_amount_minor,currency=p_currency,
 description=btrim(p_description),legacy_payload=jsonb_set(legacy_payload,'{category_suggested}',coalesce(to_jsonb(nullif(btrim(p_category),'')),'null'::jsonb)),
 revision=revision+1,correction_reason=p_reason where owner_id=o and id=p_id;
 return p_id;
end $$;
create or replace function quanta.change_movement_status(p_id text,p_revision int,p_reason text,p_status text)
returns text language plpgsql security invoker set search_path='' as $$
declare o uuid; t record;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if length(btrim(coalesce(p_reason,''))) not between 3 and 200 or p_status not in ('void','confirmed') then raise exception 'Invalid correction';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':auto-bank-reconcile',0));
 select id,source,status,revision into t from quanta.transactions where owner_id=o and id=p_id for update;
 if not found then raise exception 'Movement unavailable' using errcode='42501';end if;
 if t.source not in ('manual','gmail') or t.status not in ('void','confirmed') then raise exception 'Movement is immutable';end if;
 if t.status=p_status and p_revision in (t.revision,t.revision-1) then return p_id;end if;
 if p_revision is null or t.revision<>p_revision then raise exception 'Revision conflict';end if;
 update quanta.transactions set status=p_status,revision=revision+1,correction_reason=p_reason where owner_id=o and id=p_id;
 return p_id;
end $$;
create or replace function public.quanta_void_movement(p_id text,p_revision int,p_reason text)
returns text language sql security invoker set search_path='' as $$ select quanta.change_movement_status(p_id,p_revision,p_reason,'void') $$;
create or replace function public.quanta_restore_movement(p_id text,p_revision int,p_reason text)
returns text language sql security invoker set search_path='' as $$ select quanta.change_movement_status(p_id,p_revision,p_reason,'confirmed') $$;
revoke all on function public.quanta_edit_manual_movement(text,int,text,date,bigint,text,text,text,text),quanta.change_movement_status(text,int,text,text),public.quanta_void_movement(text,int,text),public.quanta_restore_movement(text,int,text) from public,anon,authenticated,service_role;
grant execute on function public.quanta_edit_manual_movement(text,int,text,date,bigint,text,text,text,text),quanta.change_movement_status(text,int,text,text),public.quanta_void_movement(text,int,text),public.quanta_restore_movement(text,int,text) to authenticated;

create or replace function quanta.audit_goal_change() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if row(old.saved_minor,old.target_minor) is distinct from row(new.saved_minor,new.target_minor) then
  insert into quanta.goal_history(owner_id,goal_id,before_values,after_values)
  values(old.owner_id,old.id,jsonb_build_object('saved_minor',old.saved_minor,'target_minor',old.target_minor),jsonb_build_object('saved_minor',new.saved_minor,'target_minor',new.target_minor));
 end if;
 return new;
end $$;
revoke all on function quanta.audit_goal_change() from public,anon,authenticated,service_role;
drop trigger if exists audit_goal_change on quanta.current_goals;
create trigger audit_goal_change before update on quanta.current_goals for each row execute function quanta.audit_goal_change();

create or replace view public.quanta_transaction_revisions with(security_invoker=true) as
select id,transaction_id,revision,action,before_values,after_values,reason,actor_id,created_at from quanta.transaction_revisions;
create or replace view public.quanta_goal_history with(security_invoker=true) as
select id,goal_id,before_values,after_values,created_at from quanta.goal_history;
create or replace view public.quanta_notice_decisions with(security_invoker=true) as
select id,evidence_id,movement_id,action,reason,previous_status,final_status,actor_id,created_at from quanta.notice_decisions;
revoke all on public.quanta_transaction_revisions,public.quanta_goal_history,public.quanta_notice_decisions from public,anon,authenticated,service_role;
grant select on public.quanta_transaction_revisions,public.quanta_goal_history,public.quanta_notice_decisions to authenticated;

-- Same owner-wide lock as unattended reconciliation, also used on manual records.
-- Reference remains reserved even after voiding; a bank notice matched to manual
-- evidence is equivalent to an originally bank-sourced movement.
create or replace function quanta.bank_reference_movement(p_owner uuid,p_bank text,p_ref text,p_currency text)
returns table(movement_id text) language sql stable security invoker set search_path='' as $$
 select distinct t.id from quanta.transactions t
 where t.owner_id=p_owner and p_ref is not null and t.currency=p_currency and t.source<>'firebase'
 and ((t.source='gmail' and quanta.normalize_merchant(t.legacy_payload->>'bank')=p_bank and btrim(t.legacy_payload->>'ref')=p_ref)
 or exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=t.owner_id and e.transaction_id=t.id and s.record_kind='bank_notice' and s.source='gmail'
 and quanta.normalize_merchant(s.payload->>'bank')=p_bank and btrim(s.payload->>'ref')=p_ref))
$$;
revoke all on function quanta.bank_reference_movement(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function quanta.bank_reference_movement(uuid,text,text,text) to authenticated;

-- New authenticated bank transactions must have a valid own approved notice
-- with the same immutable facts. A deferred constraint requires the evidence
-- link and final status in the same transaction; no naked ledger insert.
create or replace function quanta.validate_bank_insert() returns trigger
language plpgsql security invoker set search_path='' as $$
declare s record; rr text; bk text; fee bigint;
begin
 if new.source<>'gmail' or current_user<>'authenticated' then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text||':auto-bank-reconcile',0));
 select payload into s from quanta.source_records where owner_id=new.owner_id and source='gmail' and record_kind='bank_notice' and source_key=new.source_key
 and status in ('pending','conflict') and payload->>'status'='approved';
 if not found or s.payload is distinct from new.legacy_payload then raise exception 'Missing approved source notice';end if;
 if coalesce(s.payload->>'amount_cents','') !~ '^[0-9]{1,15}$' or coalesce(s.payload->>'extra_fee_cents','0') !~ '^[0-9]{1,15}$'
 or not coalesce(pg_input_is_valid(s.payload->>'date','date'),false) then raise exception 'Invalid evidence';end if;
 fee:=coalesce((s.payload->>'extra_fee_cents')::bigint,0);
 if new.currency is distinct from s.payload->>'currency' or new.occurred_on is distinct from (s.payload->>'date')::date
 or new.amount_minor is distinct from (s.payload->>'amount_cents')::bigint+fee or new.amount_minor not between 1 and 9007199254740991
 or (fee<>0 and new.kind<>'withdrawal') or not quanta.valid_manual_date(new.occurred_on) then raise exception 'Bank facts do not match';end if;
 rr:=nullif(btrim(s.payload->>'ref'),'');bk:=quanta.normalize_merchant(s.payload->>'bank');
 if exists(select 1 from quanta.bank_reference_movement(new.owner_id,bk,rr,new.currency)) then raise exception 'Bank reference already recorded';end if;
 return new;
end $$;
revoke all on function quanta.validate_bank_insert() from public,anon,authenticated,service_role;
drop trigger if exists validate_bank_insert on quanta.transactions;
create trigger validate_bank_insert before insert on quanta.transactions for each row execute function quanta.validate_bank_insert();
create or replace function quanta.ensure_bank_link() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if current_user='authenticated' and new.source='gmail' and not exists(select 1 from quanta.transaction_evidence e
 join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=new.owner_id and e.transaction_id=new.id and s.source='gmail' and s.record_kind='bank_notice' and s.status='linked'
 and s.source_key=new.source_key and s.payload->>'status'='approved') then raise exception 'Bank transaction requires linked approved evidence';end if;
 return new;
end $$;
revoke all on function quanta.ensure_bank_link() from public,anon,authenticated,service_role;
drop trigger if exists ensure_bank_link on quanta.transactions;
create constraint trigger ensure_bank_link after insert on quanta.transactions deferrable initially deferred for each row execute function quanta.ensure_bank_link();

create or replace function quanta.has_manual_candidate(p_owner uuid,p_kind text,p_currency text,p_amount bigint,p_date date)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from quanta.transactions t where t.owner_id=p_owner and t.source='manual' and t.status='confirmed'
 and t.kind=p_kind and t.currency=p_currency and t.amount_minor=p_amount and abs(t.occurred_on-p_date)<=2
 and not exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=t.owner_id and e.transaction_id=t.id and s.record_kind='bank_notice' and s.source='gmail'))
$$;
revoke all on function quanta.has_manual_candidate(uuid,text,text,bigint,date) from public,anon,authenticated,service_role;
grant execute on function quanta.has_manual_candidate(uuid,text,text,bigint,date) to authenticated;

alter policy quanta_review_gmail on quanta.source_records
using (source='gmail' and record_kind='bank_notice' and status in ('pending','conflict','rejected') and payload->>'status'='approved' and
 exists(select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())))
with check(source='gmail' and record_kind='bank_notice' and status in ('linked','duplicate','rejected','conflict') and payload->>'status'='approved' and
 exists(select 1 from quanta.owners o where o.id=source_records.owner_id and o.auth_user_id=(select auth.uid())));

-- Preserve the existing manual accepted actions and add refund/transfer.
alter policy quanta_insert_manual_movement on quanta.transactions
with check(source='manual' and status='confirmed' and account_id is null and category_id is null and kind in ('expense','income','withdrawal','refund','transfer') and
 exists(select 1 from quanta.owners o where o.id=transactions.owner_id and o.auth_user_id=(select auth.uid())));

alter table quanta.source_records add column if not exists correction_note text;
alter table quanta.source_records add column if not exists correction_movement_id text;
grant update(correction_note,correction_movement_id) on quanta.source_records to authenticated;

create or replace function quanta.audit_notice_decision() returns trigger
language plpgsql security invoker set search_path='' as $$
declare a text:=regexp_replace(coalesce(new.decision_reason,''),'^user_',''); u uuid:=(select auth.uid());
begin
 -- Internal routine stores its decision_reason in the source record and is not
 -- a user decision. For the browser, every final transition must be audited.
 if current_user<>'authenticated' then return new;end if;
 if old.status=new.status then raise exception 'Notice transition required';end if;
 if old.source<>'gmail' or old.record_kind<>'bank_notice' or old.payload->>'status' is distinct from 'approved'
  or length(btrim(coalesce(new.correction_note,''))) not between 3 and 200 or u is null
  or new.decision_reason is distinct from 'user_'||a then raise exception 'Invalid notice correction';end if;
 if (a in ('expense','income','withdrawal','refund','transfer','match_manual') and new.status='linked' and old.status in ('pending','conflict')
  and exists(select 1 from quanta.transaction_evidence e where e.owner_id=old.owner_id and e.evidence_id=old.id and e.transaction_id=new.correction_movement_id))
 or (a='match_bank' and new.status='duplicate' and old.status in ('pending','conflict') and exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
   where e.owner_id=old.owner_id and e.transaction_id=new.correction_movement_id and s.source='gmail' and s.record_kind='bank_notice'))
 or (a='reject' and new.status='rejected' and old.status in ('pending','conflict') and new.correction_movement_id is null)
 or (a='undo_reject' and new.status='conflict' and old.status='rejected' and new.correction_movement_id is null
   and exists(select 1 from quanta.notice_decisions d where d.owner_id=old.owner_id and d.evidence_id=old.id and d.action='reject'))
 then
  insert into quanta.notice_decisions(owner_id,evidence_id,movement_id,action,reason,previous_status,final_status,actor_id)
  values(old.owner_id,old.id,new.correction_movement_id,a,btrim(new.correction_note),old.status,new.status,u);
 else raise exception 'Notice transition not permitted';end if;
 return new;
end $$;
revoke all on function quanta.audit_notice_decision() from public,anon,authenticated,service_role;
drop trigger if exists audit_notice_decision on quanta.source_records;
create trigger audit_notice_decision before update of status,decision_reason,correction_note,correction_movement_id on quanta.source_records
for each row execute function quanta.audit_notice_decision();

create or replace function public.quanta_resolve_notice(p_evidence_id uuid,p_action text,p_movement_id text,p_reason text)
returns text language plpgsql security invoker set search_path='' as $$
declare o uuid; ev record; target record; tx text; next_status text; k text; amt bigint; fee bigint; cur text; dt date; rr text; bk text;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if length(btrim(coalesce(p_reason,''))) not between 3 and 200 or p_action is null or
 p_action not in ('expense','income','withdrawal','refund','transfer','match_manual','match_bank','reject','undo_reject') then raise exception 'Invalid decision';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':auto-bank-reconcile',0));
 select id,source,record_kind,source_key,status,payload into ev from quanta.source_records where owner_id=o and id=p_evidence_id for update;
 if not found then raise exception 'Evidence unavailable' using errcode='42501';end if;
 if ev.source<>'gmail' or ev.record_kind<>'bank_notice' or ev.payload->>'status' is distinct from 'approved' then raise exception 'Bank approval required';end if;
 if p_action='undo_reject' then
  if ev.status<>'rejected' or not exists(select 1 from quanta.notice_decisions d where d.owner_id=o and d.evidence_id=ev.id and d.action='reject') then raise exception 'Cannot undo this rejection';end if;
  next_status:='conflict';
 elsif ev.status not in ('pending','conflict') then raise exception 'Evidence already resolved';
 elsif p_action='reject' then next_status:='rejected';
 else
  k:=case ev.payload->>'type' when 'cash_withdrawal' then 'withdrawal' when 'expense' then 'expense' when 'income' then 'income' when 'refund' then 'refund' when 'transfer' then 'transfer' else null end;
  cur:=ev.payload->>'currency'; bk:=quanta.normalize_merchant(ev.payload->>'bank');rr:=nullif(btrim(ev.payload->>'ref'),'');
  if cur is null or cur not in ('DOP','USD') or coalesce(ev.payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or coalesce(ev.payload->>'amount_cents','') !~ '^[0-9]{1,15}$' or coalesce(ev.payload->>'extra_fee_cents','0') !~ '^[0-9]{1,15}$' then raise exception 'Invalid financial fields';end if;
  dt:=(ev.payload->>'date')::date;amt:=(ev.payload->>'amount_cents')::bigint;fee:=coalesce((ev.payload->>'extra_fee_cents')::bigint,0);
  if not quanta.valid_manual_date(dt) or amt<=0 or amt+fee>9007199254740991 then raise exception 'Invalid amount or date';end if;
  if p_action in ('match_manual','match_bank') then
   select id,source,status,kind,occurred_on,amount_minor,currency into target from quanta.transactions where owner_id=o and id=p_movement_id;
   if not found then raise exception 'Movement unavailable' using errcode='42501';end if;
   if target.source='firebase' or target.currency<>cur or target.amount_minor<>amt+fee or abs(target.occurred_on-dt)>2 or (k is not null and target.kind<>k)
    or (fee<>0 and target.kind<>'withdrawal') then raise exception 'Movement facts differ';end if;
   -- A distinct known reference is not the same transaction.
   if exists(select 1 from quanta.bank_reference_movement(o,bk,rr,cur) r where r.movement_id<>target.id) then raise exception 'Bank reference belongs to another movement';end if;
   if p_action='match_manual' then
    if target.source<>'manual' or target.status<>'confirmed' or exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
      where e.owner_id=o and e.transaction_id=target.id and s.record_kind='bank_notice' and s.source='gmail') then raise exception 'Manual movement already has bank evidence';end if;
    tx:=target.id;next_status:='linked';
    insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(o,tx,ev.id);
   else
    if target.source not in ('gmail','manual') or not exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
      where e.owner_id=o and e.transaction_id=target.id and s.record_kind='bank_notice' and s.source='gmail'
      and (rr is null or nullif(btrim(s.payload->>'ref'),'') is null or btrim(s.payload->>'ref')=rr)) then raise exception 'Not a matching bank movement';end if;
    tx:=target.id;next_status:='duplicate';
   end if;
  else
   if p_movement_id is not null or (fee<>0 and p_action<>'withdrawal') then raise exception 'Invalid registration';end if;
   if exists(select 1 from quanta.bank_reference_movement(o,bk,rr,cur)) then raise exception 'Bank reference already recorded';end if;
   -- Explicitly reviewed classification can resolve ambiguous transfers, refunds,
   -- and repeated same-day purchases with no reference; the UI shows candidates.
   tx:=gen_random_uuid()::text;
   insert into quanta.transactions(owner_id,id,kind,occurred_on,amount_minor,currency,description,source,source_key,status,legacy_payload)
   values(o,tx,p_action,dt,amt+fee,cur,coalesce(ev.payload->>'merchant','Aviso bancario'),'gmail',ev.source_key,'confirmed',ev.payload);
   insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id) values(o,tx,ev.id);
   next_status:='linked';
  end if;
 end if;
 update quanta.source_records set status=next_status,decision_reason='user_'||p_action,correction_note=btrim(p_reason),correction_movement_id=tx where owner_id=o and id=ev.id;
 if not found then raise exception 'Notice update denied' using errcode='42501';end if;
 return coalesce(tx,'');
end $$;
revoke all on function public.quanta_resolve_notice(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.quanta_resolve_notice(uuid,text,text,text) to authenticated;

-- Compatibility RPC: the old UI still accepts ordinary clearly described
-- bank notices, but cannot bypass manual/fingerprint/reference conflict checks.
create or replace function quanta_api.confirm_bank_notice(p_evidence_id uuid)
returns text language plpgsql security invoker set search_path='' as $$
declare o uuid; ev record; tx text; k text; amt bigint; dt date; cur text; bk text; rr text;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':auto-bank-reconcile',0));
 select id,source,record_kind,status,payload into ev from quanta.source_records where owner_id=o and id=p_evidence_id;
 if not found then raise exception 'Evidence unavailable' using errcode='42501';end if;
 if ev.source<>'gmail' or ev.record_kind<>'bank_notice' or ev.payload->>'status' is distinct from 'approved' then raise exception 'Bank approval required';end if;
 if ev.status='linked' then
  select transaction_id into tx from quanta.transaction_evidence where owner_id=o and evidence_id=ev.id;
  if tx is not null then return tx;end if;
 end if;
 k:=ev.payload->>'type';cur:=ev.payload->>'currency';bk:=quanta.normalize_merchant(ev.payload->>'bank');rr:=nullif(btrim(ev.payload->>'ref'),'');
 if ev.status not in ('pending','conflict') or k is null or k not in ('income','expense') or coalesce(ev.payload->>'extra_fee_cents','0')<>'0'
 or not ((ev.status='pending' and ev.payload->>'review_status' in ('candidate','review_category')) or
 (ev.status='conflict' and ev.payload->>'review_status' in ('candidate','review_category','review_same_day_amount_different_auth') and rr is not null))
 or coalesce(ev.payload->>'amount_cents','') !~ '^[0-9]{1,15}$' or not coalesce(pg_input_is_valid(ev.payload->>'date','date'),false)
 then raise exception 'Requires manual reconciliation';end if;
 dt:=(ev.payload->>'date')::date;amt:=(ev.payload->>'amount_cents')::bigint;
 if quanta.has_manual_candidate(o,k,cur,amt,dt) or (rr is null and exists(select 1 from quanta.source_records s where s.owner_id=o and s.id<>ev.id and s.record_kind='bank_notice' and s.source='gmail'
 and s.status not in ('duplicate','rejected') and s.payload->>'status'='approved' and s.payload->>'date'=ev.payload->>'date'
 and s.payload->>'currency'=cur and s.payload->>'amount_cents'=ev.payload->>'amount_cents' and s.payload->>'type'=k
 and quanta.normalize_merchant(s.payload->>'bank')=bk and quanta.normalize_merchant(s.payload->>'merchant')=quanta.normalize_merchant(ev.payload->>'merchant')))
 then raise exception 'Requires comparison and explicit resolution';end if;
 return public.quanta_resolve_notice(p_evidence_id,k,null,'Confirmación de aviso bancario');
end $$;

create or replace function public.quanta_record_manual_movement(p_key uuid,p_kind text,p_date date,p_amount_minor bigint,p_currency text,p_description text,p_category text default null)
returns text language plpgsql security invoker set search_path='' as $manual$
declare o uuid; tx text; existing record;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if p_key is null or p_kind is null or p_kind not in ('income','expense','withdrawal','refund','transfer') or not quanta.valid_manual_date(p_date)
 or p_currency is null or p_currency not in ('DOP','USD') or p_amount_minor is null or p_amount_minor<=0
 or p_amount_minor>9007199254740991 or length(trim(coalesce(p_description,''))) not between 1 and 160
 or length(coalesce(p_category,''))>100 then raise exception 'Invalid movement';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':auto-bank-reconcile',0));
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
  -- Do not re-register linked/void movements, including manual records with bank evidence.
  if rr is not null and exists(select 1 from quanta.bank_reference_movement(p_owner_id,bk,rr,cur)) then
   if exists(select 1 from quanta.bank_reference_movement(p_owner_id,bk,rr,cur) r
     join quanta.transactions t on t.owner_id=p_owner_id and t.id=r.movement_id
     where t.amount_minor=amt+fee and t.kind=k and
       ((t.source='gmail' and t.occurred_on=dt and quanta.normalize_merchant(t.legacy_payload->>'merchant')=mk)
        or (t.source='manual' and abs(t.occurred_on-dt)<=2))) then
    update quanta.source_records set status='duplicate',decision_reason='same_booked_reference' where owner_id=p_owner_id and id=s.id and status='pending'; duplicates:=duplicates+1;
   else
    update quanta.source_records set status='conflict',decision_reason='reused_reference_different_facts' where owner_id=p_owner_id and id=s.id and status='pending'; conflicts:=conflicts+1;
   end if;
   continue;
  end if;
  if quanta.has_manual_candidate(p_owner_id,k,cur,amt+fee,dt) then
   update quanta.source_records set status='conflict',decision_reason='possible_manual_duplicate' where owner_id=p_owner_id and id=s.id and status='pending';
   conflicts:=conflicts+1;continue;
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
       and not (k='withdrawal' and rr is not null and nullif(btrim(x.payload->>'ref'),'') is not null and btrim(x.payload->>'ref')<>rr)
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
 join quanta.transactions t on t.owner_id=e.owner_id and t.id=e.transaction_id and t.source in ('gmail','manual') and t.status='confirmed'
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
 -- Serialize with posting, void/restore and edits before taking the invoice lock.
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':auto-bank-reconcile',0));
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':invoice-reconcile',0));
 for pair in
   with invoices as (
    select s.id,s.status prior_status,e.transaction_id old_tx_id,s.payload->>'provider' provider,s.payload->>'currency' currency,
     case when s.payload->>'amount_cents' ~ '^[0-9]{1,15}$' then (s.payload->>'amount_cents')::bigint end amount,
     case when left(s.payload->>'date_received',10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then left(s.payload->>'date_received',10) end received
    from quanta.source_records s
    left join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
    left join quanta.transactions old_tx on old_tx.owner_id=e.owner_id and old_tx.id=e.transaction_id
    where s.owner_id=p_owner_id and s.source='gmail' and s.record_kind='provider_invoice'
      and ((s.status='pending' and e.evidence_id is null)
        -- Each evidence_id is unique per owner. Only a sole linked void payment is replaceable.
        or (s.status='linked' and old_tx.status='void'))
    and s.payload->>'status' in ('invoice_only_not_expense','payment_acknowledged_amount_to_reconcile')
   ), candidate as (
    select i.id invoice_id,t.id tx_id,i.prior_status,i.old_tx_id,
     count(*) over(partition by i.id) per_invoice,count(*) over(partition by t.id) per_tx
    from invoices i join quanta.transactions t
     on t.owner_id=p_owner_id and t.source in ('gmail','manual') and t.status='confirmed' and (t.source='gmail' or exists(select 1 from quanta.transaction_evidence be join quanta.source_records bs on bs.owner_id=be.owner_id and bs.id=be.evidence_id where be.owner_id=t.owner_id and be.transaction_id=t.id and bs.record_kind='bank_notice' and bs.source='gmail' and bs.status='linked')) and t.kind='expense'
     and t.currency=i.currency and t.amount_minor=i.amount and i.amount>0
     and i.received is not null and t.occurred_on::text>=i.received
     and t.occurred_on::text<=((case when pg_input_is_valid(i.received,'date') then i.received::date else null end)+45)::text
     and (quanta.invoice_provider_matches(i.provider,t.description) or exists(select 1 from quanta.transaction_evidence be join quanta.source_records bs on bs.owner_id=be.owner_id and bs.id=be.evidence_id where be.owner_id=t.owner_id and be.transaction_id=t.id and bs.record_kind='bank_notice' and bs.source='gmail' and bs.status='linked' and quanta.invoice_provider_matches(i.provider,bs.payload->>'merchant')))
    where not exists(select 1 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id and s.record_kind='provider_invoice' where e.owner_id=p_owner_id and e.transaction_id=t.id)
   )
   select invoice_id,tx_id,prior_status,old_tx_id from candidate where per_invoice=1 and per_tx=1
 loop
   if pair.prior_status='pending' then
    insert into quanta.transaction_evidence(owner_id,transaction_id,evidence_id)
    values(p_owner_id,pair.tx_id,pair.invoice_id) on conflict(owner_id,evidence_id) do nothing;
    if not found then continue;end if;
    update quanta.source_records set status='linked',decision_reason='invoice_exact_unique_bank_payment'
    where owner_id=p_owner_id and id=pair.invoice_id and status='pending';
   else
    -- Move this invoice evidence only, never the associated bank notices. The
    -- owner/evidence unique key remains intact; restoring the old movement later
    -- cannot steal an invoice that is already linked to a confirmed replacement.
    update quanta.transaction_evidence e set transaction_id=pair.tx_id
    where e.owner_id=p_owner_id and e.evidence_id=pair.invoice_id and e.transaction_id=pair.old_tx_id
      and exists(select 1 from quanta.source_records s where s.owner_id=e.owner_id and s.id=e.evidence_id and s.record_kind='provider_invoice' and s.status='linked')
      and exists(select 1 from quanta.transactions t where t.owner_id=e.owner_id and t.id=e.transaction_id and t.status='void')
      and exists(select 1 from quanta.transactions t where t.owner_id=e.owner_id and t.id=pair.tx_id and t.status='confirmed');
    if not found then continue;end if;
    update quanta.source_records set decision_reason='invoice_exact_unique_bank_payment_after_void'
    where owner_id=p_owner_id and id=pair.invoice_id and status='linked';
   end if;
   if not found then raise exception 'Invoice evidence status changed during reconciliation';end if;
   n:=n+1;
 end loop;
 return jsonb_build_object('invoices_linked',n);
end $bills$;

-- Preserve an observed overdue invoice separately from the next forecast.
alter table quanta.recurring_schedule add column if not exists pending_window_start date;
alter table quanta.recurring_schedule add column if not exists pending_window_end date;
create or replace view public.quanta_recurring_schedule with(security_invoker=true) as
select owner_id,id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,latest_due_on,next_on,next_window_end,date_basis,source_type,observed_months,active,updated_at,pending_window_start,pending_window_end
from quanta.recurring_schedule;

create or replace function quanta.window_is_recent(p_end date,p_today date) returns boolean
language sql immutable security invoker set search_path='' as $$
 select coalesce(p_end>=p_today-15 or date_trunc('month',p_end)=date_trunc('month',p_today),false)
$$;
revoke all on function quanta.window_is_recent(date,date) from public,anon,authenticated,service_role;
create or replace function quanta.refresh_recurring_schedule(p_owner_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $refresh$
declare g record; today date:=(now() at time zone 'America/Santo_Domingo')::date;
 start_date date;end_date date;basis text;dmin int;dmax int; n_inv int:=0;n_bank int:=0;n_income int:=0; seen_keys text[]:=array[]::text[]; invoice_key text; pending_date date;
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
 coalesce(d.basis,s.payload->>'due_basis') due_basis,(s.status='linked' and exists(select 1 from quanta.transaction_evidence e join quanta.transactions tx on tx.owner_id=e.owner_id and tx.id=e.transaction_id where e.owner_id=s.owner_id and e.evidence_id=s.id and tx.status='confirmed')) as paid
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
   if not quanta.window_is_recent(end_date,today) then start_date:=null;end_date:=null;basis:='pattern_not_stable';else basis:='estimated_from_invoice_history';end if;
  else basis:='pattern_not_stable';end if;
 end if;
 pending_date:=case when not g.latest_paid and g.latest_due<today and quanta.window_is_recent(g.latest_due,today) then g.latest_due end;
 invoice_key:='invoice:'||quanta.normalize_merchant(g.provider)||':'||g.currency||':'||coalesce(g.account_ref,'unassigned');
 seen_keys:=array_append(seen_keys,invoice_key);
 if basis not in ('explicit_invoice_pdf','explicit_invoice_email','calculated_from_stated_payment_terms','estimated_from_invoice_history','pattern_not_stable','unknown') then basis:='unknown';end if;
 insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,latest_due_on,next_on,next_window_end,date_basis,source_type,observed_months,pending_window_start,pending_window_end)
 values(p_owner_id,invoice_key,g.provider,'expense',g.currency,g.latest_amount,'monthly',dmin,dmax,g.latest_due,start_date,end_date,basis,'invoice',g.months,pending_date,pending_date)
 on conflict(owner_id,service_key) do update set amount_minor=excluded.amount_minor,day_start=excluded.day_start,day_end=excluded.day_end,latest_due_on=excluded.latest_due_on,next_on=excluded.next_on,next_window_end=excluded.next_window_end,date_basis=excluded.date_basis,observed_months=excluded.observed_months,pending_window_start=excluded.pending_window_start,pending_window_end=excluded.pending_window_end,updated_at=now();
 n_inv:=n_inv+1;
 end loop;
 -- Inference only for the set of services Omar explicitly recognizes.
 -- Multiple charges per month or unstable payment dates remain uncertain.
 for g in
 with paid as(select t.amount_minor,t.currency,t.occurred_on,quanta.normalize_merchant(coalesce(be.payload->>'merchant',t.description)) merchant,
 coalesce(nullif(coalesce(be.payload->>'account_last4',t.legacy_payload->>'account_last4'),''),'unassigned') account_ref,
 case when lower(coalesce(be.payload->>'merchant',t.description)) like '%openai%' then 'OpenAI'
 when lower(coalesce(be.payload->>'merchant',t.description)) like '%anthropic%' then 'Anthropic'
 when lower(coalesce(be.payload->>'merchant',t.description)) like '%google%one%' then 'Google One'
 when lower(coalesce(be.payload->>'merchant',t.description)) like '%manus%' then 'Manus'
 when lower(coalesce(be.payload->>'merchant',t.description)) like '%cepm%' then 'CEPM'
 else null end provider
 from quanta.transactions t left join lateral (
 select s.payload from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=t.owner_id and e.transaction_id=t.id and s.record_kind='bank_notice' and s.source='gmail' and s.status='linked'
 order by s.received_at,s.id limit 1
 ) be on true where t.owner_id=p_owner_id and (t.source='gmail' or (t.source='manual' and be.payload is not null)) and t.kind='expense' and t.status='confirmed' and t.currency in ('DOP','USD'))
 select provider,currency,merchant,account_ref,count(distinct to_char(occurred_on,'YYYY-MM')) months,count(*) notices,max(occurred_on) latest,
 min(extract(day from occurred_on))::int min_day,max(extract(day from occurred_on))::int max_day,
 (array_agg(amount_minor order by occurred_on desc))[1] latest_amount
 from paid where provider is not null group by provider,currency,merchant,account_ref having count(distinct to_char(occurred_on,'YYYY-MM'))>=2
 loop
 start_date:=null;end_date:=null;dmin:=null;dmax:=null;basis:='pattern_not_stable';
 if g.months=g.notices and g.max_day-g.min_day<=5 and g.latest>=today-62 then
 dmin:=g.min_day;dmax:=g.max_day;
 start_date:=quanta.month_day((g.latest+interval '1 month')::date,dmin);end_date:=quanta.month_day((g.latest+interval '1 month')::date,dmax);
 if quanta.window_is_recent(end_date,today) then basis:='estimated_from_bank_history';else start_date:=null;end_date:=null;end if;
 end if;
 insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,latest_due_on,next_on,next_window_end,date_basis,source_type,observed_months)
 values(p_owner_id,'bank:'||g.merchant||':'||g.currency||':'||g.account_ref,g.provider,'expense',g.currency,g.latest_amount,case when g.months=g.notices then 'monthly' else 'unknown' end,dmin,dmax,null,start_date,end_date,basis,'bank',g.months)
 on conflict(owner_id,service_key) do update set amount_minor=excluded.amount_minor,frequency=excluded.frequency,day_start=excluded.day_start,day_end=excluded.day_end,next_on=excluded.next_on,next_window_end=excluded.next_window_end,date_basis=excluded.date_basis,observed_months=excluded.observed_months,updated_at=now();
 seen_keys:=array_append(seen_keys,'bank:'||g.merchant||':'||g.currency||':'||g.account_ref);
 n_bank:=n_bank+1;
 end loop;
 -- Repeated credits from an identifiable payer can form a separate expected
 -- income series in the first or second half of the month. Never label an
 -- unidentified transfer as a reliable salary or a guaranteed receivable.
 for g in
 with paid as(select t.amount_minor,t.currency,t.occurred_on,quanta.normalize_merchant(coalesce(be.payload->>'merchant',t.description)) merchant,
 coalesce(nullif(coalesce(be.payload->>'account_last4',t.legacy_payload->>'account_last4'),''),'unassigned') account_ref,
 case when extract(day from t.occurred_on)<=15 then 'first_half' else 'second_half' end half
 from quanta.transactions t left join lateral (
 select s.payload from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=t.owner_id and e.transaction_id=t.id and s.record_kind='bank_notice' and s.source='gmail' and s.status='linked'
 order by s.received_at,s.id limit 1
 ) be on true where t.owner_id=p_owner_id and (t.source='gmail' or (t.source='manual' and be.payload is not null)) and t.kind='income' and t.status='confirmed' and t.currency in ('DOP','USD'))
 select merchant,currency,account_ref,half,count(distinct to_char(occurred_on,'YYYY-MM')) months,count(*) notices,max(occurred_on) latest,
 min(extract(day from occurred_on))::int min_day,max(extract(day from occurred_on))::int max_day,
 (array_agg(amount_minor order by occurred_on desc))[1] latest_amount
 from paid where length(merchant)>=4 and merchant not in ('transferencia','ingreso','depósito','deposito','transferencia recibida','abono','crédito','credito','pago','cobro','banco popular','banreservas')
 group by merchant,currency,account_ref,half having count(distinct to_char(occurred_on,'YYYY-MM'))>=2
 loop
 start_date:=null;end_date:=null;dmin:=null;dmax:=null;basis:='pattern_not_stable';
 if g.months=g.notices and g.max_day-g.min_day<=5 and g.latest>=today-62 then
 dmin:=g.min_day;dmax:=g.max_day;start_date:=quanta.month_day((g.latest+interval '1 month')::date,dmin);end_date:=quanta.month_day((g.latest+interval '1 month')::date,dmax);
 if quanta.window_is_recent(end_date,today) then basis:='estimated_from_bank_history';else start_date:=null;end_date:=null;end if;
 end if;
 insert into quanta.recurring_schedule(owner_id,service_key,name,direction,currency,amount_minor,frequency,day_start,day_end,next_on,next_window_end,date_basis,source_type,observed_months)
 values(p_owner_id,'income:'||g.merchant||':'||g.currency||':'||g.account_ref||':'||g.half,left(g.merchant,100),'income',g.currency,g.latest_amount,case when g.months=g.notices then 'monthly' else 'unknown' end,dmin,dmax,start_date,end_date,basis,'bank',g.months)
 on conflict(owner_id,service_key) do update set amount_minor=excluded.amount_minor,frequency=excluded.frequency,day_start=excluded.day_start,day_end=excluded.day_end,next_on=excluded.next_on,next_window_end=excluded.next_window_end,date_basis=excluded.date_basis,observed_months=excluded.observed_months,updated_at=now();
 seen_keys:=array_append(seen_keys,'income:'||g.merchant||':'||g.currency||':'||g.account_ref||':'||g.half);
 n_income:=n_income+1;
 end loop;
 -- A void may invalidate an inferred series; do not leave its old expectation live.
 update quanta.recurring_schedule set next_on=null,next_window_end=null,pending_window_start=null,pending_window_end=null,date_basis='pattern_not_stable',updated_at=now()
 where owner_id=p_owner_id and source_type in ('invoice','bank') and not(service_key=any(seen_keys));
 return jsonb_build_object('invoice_series',n_inv,'bank_series',n_bank,'income_series',n_income);
end $refresh$;

-- Append columns so the existing clients and views keep their original order.
create or replace view quanta_api.movement_corrections with(security_invoker=true) as
select t.id,t.occurred_on,t.kind,t.amount_minor,t.currency,t.description,t.source,t.status,
coalesce(a.category,t.category_id,t.legacy_payload->>'category_suggested') as category,
b.bank,t.revision
from quanta.transactions t left join quanta.transaction_annotations a on a.owner_id=t.owner_id and a.transaction_id=t.id
left join lateral (
 select case when count(distinct lower(s.payload->>'bank'))=1 and bool_and(coalesce(lower(s.payload->>'bank') in ('popular','banreservas'),false)) then initcap(min(lower(s.payload->>'bank'))) else null end as bank
 from quanta.transaction_evidence e join quanta.source_records s on s.owner_id=e.owner_id and s.id=e.evidence_id
 where e.owner_id=t.owner_id and e.transaction_id=t.id and s.record_kind='bank_notice' and s.source='gmail' and s.status='linked' and s.payload->>'status'='approved'
) b on true where t.source<>'firebase' and t.status in ('confirmed','void');
create or replace view quanta_api.current_movements with(security_invoker=true) as
select * from quanta_api.movement_corrections where status='confirmed';
create or replace view public.quanta_current_movements with(security_invoker=true) as
select id,occurred_on,kind,amount_minor,currency,description,source,status,category,bank,revision from quanta_api.current_movements;
create or replace view public.quanta_void_movements with(security_invoker=true) as
select * from quanta_api.movement_corrections where status='void';
revoke all on quanta_api.movement_corrections,public.quanta_void_movements from public,anon,authenticated,service_role;
grant select on quanta_api.movement_corrections,public.quanta_void_movements to authenticated;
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
         and coalesce(s.decision_reason,'')<>'possible_manual_duplicate' and s.payload->>'type' in ('income','expense')
         and coalesce(s.payload->>'extra_fee_cents','0')='0') as can_confirm,
       s.payload->>'status' as source_status,
       coalesce(a.category,s.payload->>'category_suggested') as effective_category,
       (s.record_kind='bank_notice' and s.status='linked' and s.payload->>'status'='approved' and e.transaction_id is not null and exists(select 1 from quanta.transactions t where t.owner_id=s.owner_id and t.id=e.transaction_id and t.source='gmail' and t.status='confirmed')) as can_learn,
       s.decision_reason,
       (s.record_kind='bank_notice' and s.payload->>'status'='approved' and (s.status in ('pending','conflict') or
        (s.status='rejected' and exists(select 1 from quanta.notice_decisions d where d.owner_id=s.owner_id and d.evidence_id=s.id and d.action='reject')))) as can_resolve,
       coalesce(e.transaction_id,(select d.movement_id from quanta.notice_decisions d where d.owner_id=s.owner_id and d.evidence_id=s.id and d.movement_id is not null order by d.created_at desc,d.id desc limit 1)) as linked_transaction_id,
       case when coalesce(s.payload->>'extra_fee_cents','0') ~ '^[0-9]{1,15}$' then coalesce(s.payload->>'extra_fee_cents','0')::bigint end as extra_fee_minor
from quanta.source_records s left join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
left join quanta.transaction_annotations a on a.owner_id=e.owner_id and a.transaction_id=e.transaction_id
where s.source='gmail';
create or replace view public.quanta_bank_inbox with (security_invoker=true) as select * from quanta_api.bank_inbox;

create or replace view public.quanta_invoice_obligations with (security_invoker=true) as
select s.id,s.payload->>'provider' as provider,s.payload->>'invoice_month' as invoice_month,
 s.payload->>'date_received' as received_on,coalesce(d.due_on::text,s.payload->>'due_date') as due_on,
 case when jsonb_typeof(s.payload->'amount_cents')='number' and s.payload->>'amount_cents' ~ '^[0-9]{1,15}$' then (s.payload->>'amount_cents')::bigint end amount_minor,
 s.payload->>'currency' currency,
 case when s.status='linked' and e.transaction_id is not null and t.status='confirmed' then 'paid_confirmed'
 when s.payload->>'status'='zero_due' then 'no_amount_due'
 when s.payload->>'status'='payment_acknowledged_amount_to_reconcile' then 'payment_reported_unverified'
 else 'payment_unverified' end payment_status,
 case when t.status='confirmed' then t.occurred_on end as paid_on,s.decision_reason,
 coalesce(d.basis,s.payload->>'due_basis') as due_basis
from quanta.source_records s left join quanta.transaction_evidence e on e.owner_id=s.owner_id and e.evidence_id=s.id
left join quanta.transactions t on t.owner_id=e.owner_id and t.id=e.transaction_id
left join quanta.invoice_due_evidence d on d.owner_id=s.owner_id and d.evidence_id=s.id
where s.source='gmail' and s.record_kind='provider_invoice';


commit;
