// Always used through quanta-phase2-sql-check.sh against its disposable cluster.
const fs=require('node:fs');
const path=require('node:path');
const pg=require(process.env.QUANTA_TEST_PG_MODULE);
const port=Number(process.env.QUANTA_TEST_PORT);
if(!/^quanta_phase2_[a-f0-9]{24}$/.test(process.env.QUANTA_TEST_CLUSTER??'')||!Number.isInteger(port)||port<1024)throw new Error('Requires temporary isolated PostgreSQL port');
const client=new pg.Client({host:'127.0.0.1',port,user:'postgres',database:'postgres',ssl:false,password:''});
const root=path.resolve(__dirname,'../supabase');
const migrations=['quanta_private_foundation.sql','quanta_v2_api.sql','quanta_v2_plans.sql','quanta_v2_reconciliation.sql','quanta_v2_invoices.sql','quanta_v2_advisor_catalog.sql','quanta_v2_cash_calendar.sql','quanta_v2_cash_calendar_paid_fix.sql','quanta_v2_cash_flow_prompt_versions.sql','quanta_v2_bank_usage.sql'];
const existing=['test_quanta_v2.sql','test_quanta_reconciliation.sql','test_quanta_invoices.sql','test_quanta_advisor_catalog.sql','test_quanta_cash_calendar.sql'];
const migration='quanta_v2_corrections.sql',rollback='quanta_v2_corrections_rollback.sql',acceptance='test_quanta_corrections.sql';
async function file(f){await client.query(fs.readFileSync(path.join(root,f),'utf8'));console.log('PASS',f)}
async function legacy(){for(const f of existing) await file(f)}
async function preserved(){
 const r=(await client.query(`select
 (select count(*)::int from quanta.transaction_revisions where owner_id='33333333-3333-4333-8333-333333333333') revisions,
 (select count(*)::int from quanta.goal_history where owner_id='33333333-3333-4333-8333-333333333333') goals,
 (select count(*)::int from quanta.notice_decisions where owner_id='33333333-3333-4333-8333-333333333333') decisions,
 (select status from quanta.transactions where owner_id='33333333-3333-4333-8333-333333333333') status`)).rows[0];
 if(r.revisions!==1||r.goals!==1||r.decisions!==1||r.status!=='void')throw new Error('Rollback lost durable history: '+JSON.stringify(r))
}
(async()=>{await client.connect();try{
 const cluster=(await client.query("select current_setting('cluster_name') as name")).rows[0].name;
 if(cluster!==process.env.QUANTA_TEST_CLUSTER)throw new Error('Refusing non-disposable cluster');
 console.log((await client.query('select version(), now()')).rows);
 await client.query(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to anon,authenticated,service_role; grant execute on function auth.uid() to anon,authenticated,service_role;`);
 for(const f of migrations)await file(f);
 console.log('BASELINE');await legacy();
 console.log('MIGRATION');await file(migration);await legacy();await file(acceptance);
 console.log('ROLLBACK');await file(rollback);await legacy();
 console.log('REAPPLY');await file(migration);await file(acceptance);
 // Commit synthetic records, unlike the rollback-only test files. Exercise
 // rollback/reapply with real persisted audit rows in this disposable cluster.
 await client.query(`insert into quanta.owners(id,legacy_user_id,auth_user_id) values('33333333-3333-4333-8333-333333333333','persistent-fiction','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
 insert into quanta.import_runs(owner_id,id,source,source_key) values('33333333-3333-4333-8333-333333333333','dddddddd-dddd-4ddd-8ddd-dddddddddddd','gmail','fiction');
 insert into quanta.source_records(owner_id,id,run_id,source,record_kind,source_key,status,payload) values('33333333-3333-4333-8333-333333333333','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','gmail','bank_notice','notice-fiction','conflict','{"status":"approved"}');
 begin; set local role authenticated; select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);
 select public.quanta_record_manual_movement('ffffffff-ffff-4fff-8fff-ffffffffffff','expense',(now() at time zone 'America/Santo_Domingo')::date,123,'DOP','Ficticio','Prueba');
 select public.quanta_void_movement((select id from public.quanta_current_movements),0,'Anular ficticio');
 insert into public.quanta_current_goals(owner_id,name,currency,target_minor,saved_minor) values('33333333-3333-4333-8333-333333333333','Meta ficticia','DOP',1000,0);
 update public.quanta_current_goals set saved_minor=50;
 select public.quanta_resolve_notice('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','reject',null,'Aviso ficticio');
 commit;`);
 await preserved();await file(rollback);await preserved();await file(migration);await preserved();
 await client.query(`begin;set local role authenticated;select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);select public.quanta_restore_movement((select id from public.quanta_void_movements),1,'Restauración ficticia');commit;`);
 const r=(await client.query("select revision,status from quanta.transactions where owner_id='33333333-3333-4333-8333-333333333333'")).rows[0];
 if(r.revision!==2||r.status!=='confirmed')throw new Error('Revision sequence lost after reapply');
 console.log('PASS persisted revisions, goals, decisions and void state preserved; restore continues revision 2');
 }catch(e){console.error('FAIL',e.message,e.where,e.code,e.detail);process.exitCode=1;}finally{await client.end()}
})()
