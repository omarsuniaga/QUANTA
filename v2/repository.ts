import { createClient } from '@supabase/supabase-js';
import type { AdvisorConfig, AdvisorPrompt, AdvisorProvider, AdvisorUsage, CurrentAccount, CurrentBudget, CurrentGoal, Evidence, HistoricalAccount, HistoricalBudget, HistoricalGoal, LearnedRule, InvoiceObligation, RecurringCommitment, Movement, Snapshot, TransactionRevision, GoalHistory } from './model';
import { AccessDeniedError, SessionRenewalError, validMinor } from './model';
import {quantaSessionStorage} from './session-preferences';

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;
export function createQuantaClient() {
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) || !key?.startsWith('sb_publishable_')) {
    throw new Error('Configuración de Supabase incompleta; no se intentará usar Firebase.');
  }
  return createClient(url, key, {
    db: { schema: 'public' },
    auth: {
      storage: quantaSessionStorage,
      storageKey: 'quanta-v2-auth',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false
    }
  });
}
export type QuantaClient = ReturnType<typeof createQuantaClient>;
type RequestError={code?:string;status?:number};
const sessionCodes=new Set(['PGRST301','PGRST302','PGRST303']);
const sessionFailure=()=>new SessionRenewalError('No se pudo renovar tu sesión. Reintenta o vuelve a entrar.');
async function sessionIsCurrent(client:QuantaClient):Promise<boolean>{
 try {
  const {data,error}=await client.auth.getSession();
  const session=data?.session;
  return !error&&!!session?.access_token&&typeof session.expires_at==='number'&&session.expires_at>Date.now()/1000;
 } catch { return false; }
}
/** Only trusted permission responses with a current session establish revoked access.
 * A proxy/captive portal 401/403 without a PostgREST code is a connection failure. */
async function snapshotError(client:QuantaClient,error:RequestError|null,status:number|undefined,message:string):Promise<Error>{
 const code=error?.code??'',http=status??error?.status;
 if(sessionCodes.has(code))return sessionFailure();
 if(code==='42501'||(http===403&&/^PGRST\d{3}$/.test(code))){
  if(await sessionIsCurrent(client))return new AccessDeniedError('Esta cuenta no tiene acceso autorizado a QUANTA.');
  return sessionFailure();
 }
 if(http===401&&/^PGRST\d{3}$/.test(code)&&!await sessionIsCurrent(client))return sessionFailure();
 return new Error(message);
}
async function all<T>(client: QuantaClient, name: string, order: string): Promise<T[]> {
  const result: T[] = [];
  const size = 500;
  for (let offset = 0; offset < 100_000; offset += size) {
    const { data, error, status } = await client.from('quanta_' + name).select('*').order(order, { ascending: false }).order('id').range(offset, offset + size - 1);
    if(error)throw await snapshotError(client,error,status,'No se pudo consultar '+(name==='current_movements'?'los movimientos actuales':name)+'.');
    if (!data) throw new Error('Respuesta de datos vacía.');
    result.push(...data as T[]);
    if (data.length < size) return result;
  }
  throw new Error('El volumen supera el límite de carga; reduce el período.');
}
/**
 * Confirmed movements are essential: without them the load fails. Any other section that
 * fails keeps its previous value (or stays empty) and is reported in `unavailable`.
 */
export async function loadSnapshot(client: QuantaClient, previous?: Snapshot): Promise<Snapshot> {
  const { data, error, status } = await client.from('quanta_profile').select('owner_id').maybeSingle();
  if(error)throw await snapshotError(client,error,status,'No se pudo conectar a QUANTA.');
  if (!data?.owner_id) throw new AccessDeniedError('Esta cuenta no tiene acceso autorizado a QUANTA.');
  const ownerId: string = data.owner_id;
  const known = previous?.ownerId === ownerId ? previous : undefined;
  const unavailable: string[] = [];
  async function optional<T>(label: string, last: T[] | undefined, load: () => Promise<T[]>): Promise<T[]> {
    try { return await load(); }
    catch { unavailable.push(label); return last ?? []; }
  }
  const exact = <T extends { amount_minor: number }>(rows: T[]) => rows.map(x => ({ ...x, amount_minor: validMinor(x.amount_minor) }));

  const [current, history, inbox, accounts, budgets, goals, currentAccounts, currentBudgets, currentGoals, rules, invoices, recurring, advisorPrompts, advisorConfigs, advisorUsage, voided, revisions, goalHistory] = await Promise.all([
    all<Movement>(client, 'current_movements', 'occurred_on').then(exact).catch(error=>{if(previous?.ownerId && previous.ownerId!==ownerId) throw new AccessDeniedError('Cambió el propietario. Vuelve a cargar los datos.'); throw error;}),
    optional('historial anterior', known?.history, () => all<Movement>(client, 'history_transactions', 'occurred_on').then(exact)),
    optional('avisos por conciliar', known?.inbox, async () => (await all<Evidence>(client, 'bank_inbox', 'occurred_on'))
      .map(x => ({ ...x, amount_minor: x.amount_minor === null ? null : validMinor(x.amount_minor),extra_fee_minor:x.extra_fee_minor==null?null:validMinor(x.extra_fee_minor) }))),
    optional('cuentas históricas', known?.accounts, () => all<HistoricalAccount>(client, 'history_accounts', 'id')),
    optional('presupuestos históricos', known?.budgets, () => all<HistoricalBudget>(client, 'history_budgets', 'id')),
    optional('metas históricas', known?.goals, () => all<HistoricalGoal>(client, 'history_goals', 'id')),
    optional('cuentas', known?.currentAccounts, () => all<CurrentAccount>(client, 'current_accounts', 'id')),
    optional('presupuestos', known?.currentBudgets, () => all<CurrentBudget>(client, 'current_budgets', 'id')),
    optional('metas', known?.currentGoals, () => all<CurrentGoal>(client, 'current_goals', 'id')),
    optional('reglas aprendidas', known?.rules, () => all<LearnedRule>(client, 'reconciliation_rules', 'updated_at')),
    optional('facturas', known?.invoices, () => all<InvoiceObligation>(client, 'invoice_obligations', 'received_on')),
    optional('compromisos recurrentes', known?.recurring, () => all<RecurringCommitment>(client, 'recurring_schedule', 'next_on')),
    optional('plantillas del Coach', known?.advisorPrompts, () => all<AdvisorPrompt>(client, 'advisor_prompts', 'version')),
    optional('configuración del Coach', known?.advisorConfigs, async () => {
      const result = await client.from('quanta_advisor_config').select('*').order('provider');
      if (result.error) throw result.error;
      return (result.data ?? []) as AdvisorConfig[];
    }),
    optional('uso del Coach',known?.advisorUsage,async()=>{const result=await client.from('quanta_advisor_usage').select('*').order('day',{ascending:false}).limit(400);if(result.error||!result.data)throw new Error('Monitor no disponible');return result.data as AdvisorUsage[];}),
    optional('movimientos anulados',known?.voided,()=>all<Movement>(client,'void_movements','occurred_on').then(exact)),
    optional('revisiones de movimientos',known?.revisions,()=>all<TransactionRevision>(client,'transaction_revisions','created_at')),
    optional('historial de metas',known?.goalHistory,()=>all<GoalHistory>(client,'goal_history','created_at'))
  ]);
  return {
    ownerId, unavailable, current, history, inbox, accounts, budgets, goals,
    currentAccounts, currentBudgets, currentGoals, rules, invoices, recurring, advisorPrompts, advisorConfigs,
    advisorUsage,voided,revisions,goalHistory
  };
}
export async function confirmBankNotice(client: QuantaClient, evidenceId: string): Promise<string> {
  const { data, error } = await client.rpc('quanta_confirm_bank_notice', { p_evidence_id: evidenceId });
  if (error || typeof data !== 'string') throw new Error('No se confirmó el aviso. Actualiza la bandeja y revisa si requiere conciliación manual.');
  return data;
}

type PlanKind='current_accounts'|'current_budgets'|'current_goals';
export async function savePlan(client:QuantaClient,kind:PlanKind,ownerId:string,record:Record<string,unknown>,id?:string) {
 const table=client.from('quanta_'+kind);
 const result=id?await table.update(record).eq('owner_id',ownerId).eq('id',id).select('id').single():await table.insert({...record,owner_id:ownerId}).select('id').single();
 if(result.error||!result.data?.id)throw new Error('No se guardó el registro. Verifica los campos e intenta otra vez.');
 return result.data.id;
}
export async function recordManual(client:QuantaClient,payload:{p_key:string;p_kind:string;p_date:string;p_amount_minor:number;p_currency:string;p_description:string;p_category:string|null}){
 const result=await client.rpc('quanta_record_manual_movement',payload);
 if(result.error||typeof result.data!=='string')throw new Error('No se pudo registrar. Puedes reintentar sin duplicar el movimiento.');
 return result.data;
}

export async function correctCategory(client:QuantaClient,evidenceId:string,category:string,remember:boolean){
 const {error}=await client.rpc('quanta_correct_category',{p_evidence_id:evidenceId,p_category:category,p_remember:remember});
 if(error)throw new Error('No se guardó la corrección. Verifica que el aviso esté conciliado y vuelva a intentarlo.');
}
export async function setRuleEnabled(client:QuantaClient,ruleId:string,enabled:boolean){
 const {error}=await client.rpc('quanta_set_rule_enabled',{p_rule_id:ruleId,p_enabled:enabled});
 if(error)throw new Error('No se pudo cambiar la regla.');
}

export async function publishPrompt(client:QuantaClient,template:string,body:string){const r=await client.rpc('quanta_publish_prompt',{p_template:template,p_body:body});if(r.error||typeof r.data!=='string')throw new Error('La nueva versión del prompt no fue guardada.');return r.data;}
export async function activatePrompt(client:QuantaClient,id:string){const r=await client.rpc('quanta_activate_prompt',{p_version_id:id});if(r.error)throw new Error('No se pudo activar la versión.');}
export async function invokeAdvisor(client:QuantaClient,body:Record<string,unknown>){
 const r=await client.functions.invoke('quanta-advisor',{body});
 if(r.error||r.data?.error)throw new Error(typeof r.data?.error==='string'?r.data.error:'No se completó la consulta al asesor. Verifica la configuración; no se reintentó.');
 return r.data;
}
export async function saveProvider(client:QuantaClient,provider:AdvisorProvider,model:string,key:string,enabled:boolean){return invokeAdvisor(client,{action:'save-config',provider,model,key,enabled});}
export async function deleteProviderKey(client:QuantaClient,provider:AdvisorProvider){return invokeAdvisor(client,{action:'delete-key',provider});}
export async function fetchProviderModels(client:QuantaClient,provider:AdvisorProvider):Promise<string[]>{const d=await invokeAdvisor(client,{action:'list-models',provider});if(!Array.isArray(d?.models))throw new Error('Catálogo no disponible.');return d.models.filter((m:unknown)=>typeof m==='string');}

export async function saveRecurring(client:QuantaClient,ownerId:string,record:Record<string,unknown>,id?:string){
 const table=client.from('quanta_recurring_schedule');
 const result=id?await table.update(record).eq('owner_id',ownerId).eq('id',id).select('id').single():await table.insert({...record,owner_id:ownerId,service_key:'manual:'+crypto.randomUUID(),source_type:'manual',date_basis:'manual_window',frequency:'monthly'}).select('id').single();
 if(result.error||!result.data?.id)throw new Error('No se guardó el compromiso recurrente.');
 return result.data.id;
}

export type CorrectionPayload={p_id:string;p_revision:number;p_reason:string};
export type EditMovementPayload=CorrectionPayload&{p_kind:string;p_date:string;p_amount_minor:number;p_currency:string;p_description:string;p_category:string|null};
export async function applyMovementCorrection(client:QuantaClient,action:'edit'|'void'|'restore',payload:CorrectionPayload|EditMovementPayload){
 const fn=action==='edit'?'quanta_edit_manual_movement':action==='void'?'quanta_void_movement':'quanta_restore_movement';
 const {error}=await client.rpc(fn,payload);
 if(error)throw new Error('No se guardó la corrección. Puede haber otra revisión o datos inválidos. Actualiza y revisa antes de reintentar.');
}
export type NoticeResolution={p_evidence_id:string;p_action:string;p_movement_id:string|null;p_reason:string};
export async function resolveNotice(client:QuantaClient,payload:NoticeResolution){
 const {error}=await client.rpc('quanta_resolve_notice',payload);
 if(error)throw new Error('No se pudo resolver el aviso. Actualiza y comprueba que la evidencia sigue disponible y coincide.');
}
