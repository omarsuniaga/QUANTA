export type Currency = string;
export type Movement = {
  id: string; occurred_on: string; kind: string; amount_minor: number;
  currency: Currency; description: string; category_id?: string | null;
  category?: string | null; source?: string; account_reference_unmatched?: boolean; bank?:string|null; revision?:number; status?:string;
};
export type Evidence = {
  id: string; record_kind: string; status: string; occurred_on: string | null;
  merchant: string | null; bank: string | null; kind: string | null;
  amount_minor: number | null; currency: Currency | null; review_reason: string | null;
  suggested_category: string | null; can_confirm: boolean;
  source_status?:string|null; effective_category?:string|null; can_learn?:boolean; decision_reason?:string|null; can_resolve?:boolean; linked_transaction_id?:string|null; extra_fee_minor?:number|null;
};
export type HistoricalAccount = {
  id: string; name: string; institution: string | null; account_type: string;
  currency: Currency; balance_snapshot: number | null; snapshot_at: string | null;
  excluded_from_total: boolean;
};
export type HistoricalBudget = {
  id: string; category_id: string | null; amount_minor: number | null;
  currency: Currency; name: string | null; period: string | null; was_active: string | null;
};
export type HistoricalGoal = {
  id: string; name: string; target_minor: number | null; saved_minor: number | null;
  currency: Currency; due_date: string | null;
};
export type CurrentAccount = {owner_id:string;id:string;name:string;currency:Currency;balance_minor:number|null;as_of:string|null;archived:boolean};
export type CurrentBudget = {owner_id:string;id:string;name:string;category:string|null;currency:Currency;limit_minor:number;period:'monthly'|'yearly';archived:boolean};
export type CurrentGoal = {owner_id:string;id:string;name:string;currency:Currency;target_minor:number;saved_minor:number;target_date:string|null;archived:boolean};
export type LearnedRule={id:string;merchant_key:string;bank:string;currency:Currency;kind:string;category:string;enabled:boolean;updated_at:string};
export type InvoiceObligation={id:string;provider:string|null;invoice_month:string|null;received_on:string|null;due_on:string|null;amount_minor:number|null;currency:string|null;payment_status:string;paid_on:string|null;decision_reason:string|null;due_basis?:string|null};
export type AdvisorUsage={provider:string;day:string;status:string;attempts:number};
export type AdvisorProvider='groq'|'gemini'|'xai'|'minimax';
export type AdvisorConfig={provider:AdvisorProvider;model:string|null;configured:boolean;enabled:boolean;updated_at:string};
export type AdvisorPrompt={id:string;template_key:'overview'|'budget'|'savings'|'trends';version:number;title:string;body:string;origin:string;created_at:string;active:boolean};
export type RecurringCommitment={owner_id:string;id:string;service_key:string;name:string;direction:'income'|'expense';currency:Currency;amount_minor:number|null;frequency:string;day_start:number|null;day_end:number|null;latest_due_on:string|null;next_on:string|null;next_window_end:string|null;date_basis:string;source_type:'manual'|'invoice'|'bank';observed_months:number;active:boolean;pending_window_start?:string|null;pending_window_end?:string|null};
export type TransactionRevision={id:string;transaction_id:string;revision:number;action:'edit'|'void'|'restore';before_values:Record<string,unknown>;after_values:Record<string,unknown>;reason:string;actor_id:string;created_at:string};
export type GoalHistory={id:string;goal_id:string;before_values:Record<string,unknown>;after_values:Record<string,unknown>;created_at:string};
export type Snapshot = {
  voided?:Movement[]; revisions?:TransactionRevision[]; goalHistory?:GoalHistory[];
  /** Labels of secondary sections that could not be read in the last load. */
  unavailable?: string[];
  ownerId: string; advisorUsage?:AdvisorUsage[]; recurring:RecurringCommitment[]; rules:LearnedRule[]; invoices:InvoiceObligation[]; advisorPrompts:AdvisorPrompt[]; advisorConfigs:AdvisorConfig[]; currentAccounts: CurrentAccount[]; currentBudgets: CurrentBudget[]; currentGoals: CurrentGoal[];
  current: Movement[]; history: Movement[]; inbox: Evidence[];
  accounts: HistoricalAccount[]; budgets: HistoricalBudget[]; goals: HistoricalGoal[];
};
/** The signed-in account is not linked to a QUANTA owner: no previously loaded data may stay on screen. */
export class AccessDeniedError extends Error {}
/** Transient failure to obtain a fresh session; not evidence of revoked membership. */
export class SessionRenewalError extends Error {}
export const EMPTY_SNAPSHOT: Snapshot = {
  ownerId:'',voided:[],revisions:[],goalHistory:[],advisorUsage:[],recurring:[],rules:[],invoices:[],advisorPrompts:[],advisorConfigs:[], currentAccounts:[], currentBudgets:[], currentGoals:[], current: [], history: [], inbox: [], accounts: [], budgets: [], goals: []
};

export function money(minor: number | null, currency: string | null): string {
  if (minor === null || !currency || !Number.isFinite(minor)) return '—';
  try { return new Intl.NumberFormat('es-DO', { style: 'currency', currency }).format(minor / 100); }
  catch { return `${currency} ${(minor / 100).toFixed(2)}`; }
}
export function validMinor(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Importe fuera del rango exacto admitido.');
  return n;
}
export type Totals = { income: number; outflow: number; count: number };
export function totalsByCurrency(rows: Movement[]): Record<string, Totals> {
  const totals: Record<string, Totals> = Object.create(null);
  for (const row of rows) {
    const m = validMinor(row.amount_minor);
    if (row.status==='void'||!['income', 'expense', 'withdrawal','refund'].includes(row.kind)) continue;
    if (!/^[A-Z]{3}$/.test(row.currency)) throw new Error('Moneda inválida.');
    const t = totals[row.currency] ?? (totals[row.currency] = { income: 0, outflow: 0, count: 0 });
    if (row.kind === 'income') t.income += m;
    else t.outflow += row.kind==='refund'?-m:m;
    t.count++;
    if (!Number.isSafeInteger(t.income) || !Number.isSafeInteger(t.outflow)) throw new Error('Total fuera del rango exacto admitido.');
  }
  return totals;
}
export function monthlyTrend(rows: Movement[], currency: string) {
  const buckets = new Map<string, Movement[]>();
  for (const row of rows.filter(r => r.currency === currency)) {
    const month = row.occurred_on.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const entries = buckets.get(month) ?? [];
    entries.push(row); buckets.set(month, entries);
  }
  return Array.from(buckets.entries()).sort(([a], [b]) => a.localeCompare(b))
    .map(([month, entries]) => {
      const t = totalsByCurrency(entries)[currency] ?? { income: 0, outflow: 0, count: 0 };
      return { month, income: t.income / 100, expense: t.outflow / 100, count: t.count };
    });
}
export function monthInSantoDomingo(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit' }).formatToParts(now);
  return `${parts.find(p => p.type === 'year')?.value}-${parts.find(p => p.type === 'month')?.value}`;
}
export function labelStatus(status: string): string {
  return ({ pending: 'Pendiente', linked: 'Conciliado', rejected: 'Rechazado', duplicate: 'Duplicado', conflict: 'Revisar coincidencia', validated: 'Validado' } as Record<string,string>)[status] ?? status;
}

export function parseMinor(input:string,allowNegative=false):number {
 // "1,500.00" and "1,500" use thousands separators, as amounts are displayed; "0,05" is a decimal comma.
 const trimmed=input.trim();
 const value=/^-?[1-9]\d{0,2}(,\d{3})+(\.\d{1,2})?$/.test(trimmed)?trimmed.replace(/,/g,''):trimmed.replace(',','.');
 if(!/^-?\d+(\.\d{1,2})?$/.test(value)||(!allowNegative&&value.startsWith('-')))throw new Error('Introduce un importe válido, con un máximo de dos decimales.');
 const [whole,fraction='']=value.replace('-','').split('.');
 const minor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(minor))throw new Error('El importe supera el límite admitido.');
 return value.startsWith('-')?-minor:minor;
}
export function todayInSantoDomingo(now:Date=new Date()):string {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santo_Domingo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 return ['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value??'').join('-');
}
export function validMovementDate(date:string,today=todayInSantoDomingo()):boolean {
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<'2000-01-01'||date>today)return false;
 const parsed=new Date(date+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date;
}
export function isOutflow(kind:string){return ['expense','withdrawal','refund'].includes(kind);}
export function signedOutflow(row:Movement){return isOutflow(row.kind)&&row.status!=='void'?(row.kind==='refund'?-1:1)*validMinor(row.amount_minor):0;}
export function similarBankMovements(rows:Movement[],kind:string,date:string,amount:number,currency:string){
 const time=Date.parse(date+'T00:00:00Z');
 return rows.filter(r=>(r.source==='gmail'||!!r.bank)&&r.status!=='void'&&r.kind===kind&&r.currency===currency&&r.amount_minor===amount&&Math.abs(Date.parse(r.occurred_on+'T00:00:00Z')-time)<=2*86400000);
}
export function refundTotal(rows:Movement[],currency:string){return rows.filter(r=>r.currency===currency&&r.kind==='refund'&&r.status!=='void').reduce((total,r)=>total+validMinor(r.amount_minor),0);}
export function budgetUsed(b:CurrentBudget, rows:Movement[], month:string):number {
 const period=b.period==='yearly'?month.slice(0,4):month;
 return rows.filter(r=>r.currency===b.currency && isOutflow(r.kind) && r.occurred_on.startsWith(period) && (!b.category||r.category===b.category)).reduce((sum,r)=>sum+signedOutflow(r),0);
}

export function evidenceExplanation(reason?:string|null,status?:string|null):string|null{
 const explanations:Record<string,string>={possible_manual_duplicate:'Coincide con un movimiento manual. Revisa y vincula sin duplicar el gasto.',auto_confirmed_bank_evidence:'Registrado automáticamente por evidencia bancaria',auto_confirmed_learned_category:'Registrado y clasificado con una regla aprendida',provider_receipt_matches_bank:'Recibo vinculado al cargo, sin gasto adicional',same_booked_reference:'Referencia bancaria ya contabilizada',reused_reference_different_facts:'La referencia coincide, pero los detalles difieren',possible_duplicate_reference_or_fingerprint:'Posible coincidencia; revisar ambos avisos antes de confirmar',user_confirmed_bank_evidence:'Confirmación manual',missing_or_invalid_financial_fields:'Faltan datos verificables',amount_or_fee_requires_review:'Importe o comisión requiere revisión',invalid_date:'Fecha no válida',review_same_day_amount_different_auth:'Mismo importe y día, referencias distintas',review_transfer:'Transferencia por clasificar',review_cash:'Retiro de efectivo por revisar',outside_window_prior_day:'Fuera del período inicial',invoice_only_not_expense:'Factura emitida, no es pago',zero_due:'Sin importe pendiente',matched_bank:'Recibo asociado a cargo bancario',paid_receipt_no_bank_match:'Recibo pagado sin aviso bancario conciliado',payment_acknowledged_amount_to_reconcile:'Pago informado; falta conciliar importe'};
 return explanations[reason??'']??explanations[status??'']??null;
}
