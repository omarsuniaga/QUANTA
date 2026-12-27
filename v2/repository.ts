import { createClient } from '@supabase/supabase-js';
import type { CurrentAccount, CurrentBudget, CurrentGoal, Evidence, HistoricalAccount, HistoricalBudget, HistoricalGoal, LearnedRule, InvoiceObligation, Movement, Snapshot } from './model';
import { validMinor } from './model';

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
      storage: window.sessionStorage,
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
  const [current, history, inbox, accounts, budgets, goals, currentAccounts, currentBudgets, currentGoals, rules, invoices] = await Promise.all([
    all<Movement>(client,'current_movements','occurred_on'), all<Movement>(client,'history_transactions','occurred_on'),
    all<Evidence>(client,'bank_inbox','occurred_on'), all<HistoricalAccount>(client,'history_accounts','id'),
    all<HistoricalBudget>(client,'history_budgets','id'), all<HistoricalGoal>(client,'history_goals','id'),
    all<CurrentAccount>(client,'current_accounts','id'),all<CurrentBudget>(client,'current_budgets','id'),all<CurrentGoal>(client,'current_goals','id'),all<LearnedRule>(client,'reconciliation_rules','updated_at'),all<InvoiceObligation>(client,'invoice_obligations','received_on')
  ]);
  return {
    ownerId:data.owner_id,currentAccounts,currentBudgets,currentGoals,rules,invoices,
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
