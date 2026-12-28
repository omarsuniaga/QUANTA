import {budgetUsed,totalsByCurrency,isOutflow,signedOutflow, type CurrentBudget,type Movement,type Snapshot} from './model';
export function budgetsForMonth(budgets:CurrentBudget[],rows:Movement[],month:string){
 const result=[] as {currency:string;total:number;used:number;overlap:boolean;count:number}[];
 for(const currency of [...new Set(budgets.filter(b=>!b.archived&&b.period==='monthly').map(b=>b.currency))]){
  const items=budgets.filter(b=>!b.archived&&b.period==='monthly'&&b.currency===currency);
  const labels=items.map(b=>b.category?.trim()||null);
  const overlap=items.length>1&&(labels.includes(null)||new Set(labels).size!==labels.length);
  result.push({currency,total:items.reduce((s,b)=>s+b.limit_minor,0),used:overlap?(totalsByCurrency(rows.filter(r=>r.currency===currency&&r.occurred_on.startsWith(month)))[currency]?.outflow??0):items.reduce((s,b)=>s+budgetUsed(b,rows,month),0),overlap,count:items.length});
 }
 return result;
}
export function accountTotals(data:Snapshot){
 const active=data.currentAccounts.filter(a=>!a.archived);
 return [...new Set(active.map(a=>a.currency))].map(currency=>{const rows=active.filter(a=>a.currency===currency);return {currency,count:rows.length,reported:rows.filter(a=>a.balance_minor!==null).length,total:rows.filter(a=>a.balance_minor!==null).reduce((s,a)=>s+(a.balance_minor??0),0),dates:[...new Set(rows.filter(a=>a.balance_minor!==null).map(a=>a.as_of??'Sin fecha'))].sort()};});
}
export function shiftMonth(month:string,delta:number){const [y,m]=month.split('-').map(Number);const d=new Date(Date.UTC(y,m-1+delta,1));return d.toISOString().slice(0,7)}
export const monthLabel=(month:string)=>new Intl.DateTimeFormat('es-DO',{year:'numeric',month:'long',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
export function bankBreakdown(rows:Movement[],month:string){
 const groups=new Map<string,{bank:string;currency:string;count:number;income:number;expense:number;withdrawal:number}>();
 for(const r of rows.filter(r=>r.occurred_on.startsWith(month)&&(r.kind==='income'||isOutflow(r.kind))&&r.status!=='void')){
  const bank=r.bank==='Popular'||r.bank==='Banreservas'?r.bank:'Sin banco verificado';const k=bank+'|'+r.currency;let g=groups.get(k);if(!g){g={bank,currency:r.currency,count:0,income:0,expense:0,withdrawal:0};groups.set(k,g)}g.count++;if(r.kind==='income')g.income+=r.amount_minor;else if(r.kind==='withdrawal')g.withdrawal+=r.amount_minor;else g.expense+=signedOutflow(r);
 }
 return [...groups.values()].sort((a,b)=>a.bank.localeCompare(b.bank)||a.currency.localeCompare(b.currency));
}
