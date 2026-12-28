import { createClient } from '@supabase/supabase-js';
import type { AdvisorConfig, AdvisorPrompt, AdvisorProvider, AdvisorUsage, CurrentAccount, CurrentBudget, CurrentGoal, Evidence, HistoricalAccount, HistoricalBudget, HistoricalGoal, LearnedRule, InvoiceObligation, RecurringCommitment, Movement, Snapshot } from './model';
import { validMinor } from './model';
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
async function all<T>(client: QuantaClient, name: string, order: string): Promise<T[]> {
  const result: T[] = [];
  const size = 500;
  for (let offset = 0; offset < 100_000; offset += size) {
    const { data, error } = await client.from('quanta_' + name).select('*').order(order, { ascending: false }).order('id').range(offset, offset + size - 1);
    if (error) throw new Error('No se pudo consultar ' + name + '.');
    if (!data) throw new Error('Respuesta de datos vacía.');
    result.push(...data as T[]);
    if (data.length < size) return result;
  }
  throw new Error('El volumen supera el límite de carga; reduce el período.');
}
export async function loadSnapshot(client: QuantaClient): Promise<Snapshot> {
  const { data, error } = await client.from('quanta_profile').select('owner_id').maybeSingle();
  if (error || !data?.owner_id) throw new Error('Esta cuenta no tiene acceso autorizado a QUANTA.');
  const [current, history, inbox, accounts, budgets, goals, currentAccounts, currentBudgets, currentGoals, rules, invoices, advisorPrompts, advisorConfigResult, recurring, usageResult] = await Promise.all([
    all<Movement>(client,'current_movements','occurred_on'), all<Movement>(client,'history_transactions','occurred_on'),
    all<Evidence>(client,'bank_inbox','occurred_on'), all<HistoricalAccount>(client,'history_accounts','id'),
    all<HistoricalBudget>(client,'history_budgets','id'), all<HistoricalGoal>(client,'history_goals','id'),
    all<CurrentAccount>(client,'current_accounts','id'),all<CurrentBudget>(client,'current_budgets','id'),all<CurrentGoal>(client,'current_goals','id'),all<LearnedRule>(client,'reconciliation_rules','updated_at'),all<InvoiceObligation>(client,'invoice_obligations','received_on'),all<AdvisorPrompt>(client,'advisor_prompts','version'),client.from('quanta_advisor_config').select('*').order('provider'),all<RecurringCommitment>(client,'recurring_schedule','next_on'),client.from('quanta_advisor_usage').select('*').order('day',{ascending:false}).limit(400)
  ]);
  if(advisorConfigResult.error)throw new Error('No se pudo consultar la configuración del asesor.');
  return {
    ownerId:data.owner_id,advisorUsage:usageResult.error?undefined:(usageResult.data??[]) as AdvisorUsage[],currentAccounts,currentBudgets,currentGoals,rules,invoices,recurring,advisorPrompts,advisorConfigs:(advisorConfigResult.data??[]) as AdvisorConfig[],
    current: current.map(x => ({ ...x, amount_minor: validMinor(x.amount_minor) })),
    history: history.map(x => ({ ...x, amount_minor: validMinor(x.amount_minor) })),
    inbox: inbox.map(x => ({ ...x, amount_minor: x.amount_minor === null ? null : validMinor(x.amount_minor) })),
    accounts, budgets, goals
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
