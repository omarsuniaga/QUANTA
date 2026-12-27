export type Currency = string;
export type Movement = {
  id: string; occurred_on: string; kind: string; amount_minor: number;
  currency: Currency; description: string; category_id?: string | null;
  category?: string | null; source?: string; account_reference_unmatched?: boolean;
};
export type Evidence = {
  id: string; record_kind: string; status: string; occurred_on: string | null;
  merchant: string | null; bank: string | null; kind: string | null;
  amount_minor: number | null; currency: Currency | null; review_reason: string | null;
  suggested_category: string | null; can_confirm: boolean;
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
export type Snapshot = {
  ownerId: string; currentAccounts: CurrentAccount[]; currentBudgets: CurrentBudget[]; currentGoals: CurrentGoal[];
  current: Movement[]; history: Movement[]; inbox: Evidence[];
  accounts: HistoricalAccount[]; budgets: HistoricalBudget[]; goals: HistoricalGoal[];
};
export const EMPTY_SNAPSHOT: Snapshot = {
  ownerId:'', currentAccounts:[], currentBudgets:[], currentGoals:[], current: [], history: [], inbox: [], accounts: [], budgets: [], goals: []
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
    if (!['income', 'expense', 'withdrawal'].includes(row.kind)) continue;
    if (!/^[A-Z]{3}$/.test(row.currency)) throw new Error('Moneda inválida.');
    const t = totals[row.currency] ?? (totals[row.currency] = { income: 0, outflow: 0, count: 0 });
    if (row.kind === 'income') t.income += m;
    else t.outflow += m;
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
 const value=input.trim().replace(',','.');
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
export function budgetUsed(b:CurrentBudget, rows:Movement[], month:string):number {
 const period=b.period==='yearly'?month.slice(0,4):month;
 return rows.filter(r=>r.currency===b.currency && ['expense','withdrawal'].includes(r.kind) && r.occurred_on.startsWith(period) && (!b.category||r.category===b.category)).reduce((sum,r)=>sum+validMinor(r.amount_minor),0);
}
