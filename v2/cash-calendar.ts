import {type Movement,type RecurringCommitment,validMinor,todayInSantoDomingo,isOutflow,signedOutflow} from './model';
export const BLOCKS=['01–07','08–14','15–21','22–fin'] as const;
export function weekOf(date:string){const d=Number(date.slice(8,10));return d<=7?0:d<=14?1:d<=21?2:3;}
export function weeklyFlows(rows:Movement[],month:string){
 const groups=new Map<string,{period:string;currency:string;income:number;outflow:number;count:number}>();
 for(const r of rows.filter(r=>r.occurred_on.startsWith(month)&&(r.kind==='income'||isOutflow(r.kind))&&r.status!=='void')){
  const period=BLOCKS[weekOf(r.occurred_on)],tag=r.currency+period,g=groups.get(tag)??{period,currency:r.currency,income:0,outflow:0,count:0};
  if(r.kind==='income')g.income+=validMinor(r.amount_minor);else g.outflow+=signedOutflow(r);g.count++;groups.set(tag,g);
 }
 return [...groups.values()].sort((a,b)=>a.currency.localeCompare(b.currency)||BLOCKS.indexOf(a.period as typeof BLOCKS[number])-BLOCKS.indexOf(b.period as typeof BLOCKS[number]));
}
export function nextWindow(r:RecurringCommitment,today=todayInSantoDomingo()):[string|null,string|null]{
 if(r.source_type!=='manual'||!r.day_start||!r.day_end)return[r.next_on,r.next_window_end];
 const [year,month,day]=today.split('-').map(Number);
 const startMonth=new Date(Date.UTC(year,month-1+(day>Math.min(r.day_end,new Date(Date.UTC(year,month,0)).getUTCDate())?1:0),1));
 const y=startMonth.getUTCFullYear(),m=startMonth.getUTCMonth()+1,max=new Date(Date.UTC(y,m,0)).getUTCDate();
 const date=(d:number)=>y+'-'+String(m).padStart(2,'0')+'-'+String(Math.min(d,max)).padStart(2,'0');
 return[date(r.day_start),date(r.day_end)];
}
export type MonthCommitment={r:RecurringCommitment;key:string;start:string;end:string;state:'expected'|'to_check'};
function previousMonth(today:string):string {
 const [year,month]=today.split('-').map(Number);
 return new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,7);
}
function windowForMonth(r:RecurringCommitment,month:string):[string|null,string|null] {
 if(r.source_type==='manual'&&r.day_start&&r.day_end)return nextWindow(r,month+'-01');
 return [r.next_on,r.next_window_end??r.next_on];
}
function commitment(r:RecurringCommitment,start:string,end:string,today:string):MonthCommitment {
 return {r,key:r.id+':'+start,start,end,state:end<today?'to_check':'expected'};
}
const ordered=(rows:MonthCommitment[])=>rows.sort((a,b)=>a.start.localeCompare(b.start)||a.key.localeCompare(b.key));

/** Unchecked, ended windows: all from this month, plus the preceding 15 civil days. */
export function pendingCommitments(rows:RecurringCommitment[],checked:string[]=[],today=todayInSantoDomingo()):MonthCommitment[] {
 const current=today.slice(0,7),previous=previousMonth(today);
 const cutoff=new Date(Date.parse(today+'T00:00:00Z')-15*86400000).toISOString().slice(0,10);
 const seen=new Map<string,MonthCommitment>();
 for(const r of rows){
  if(!r.active)continue;
  const dates=r.source_type==='manual'?[windowForMonth(r,previous),windowForMonth(r,current)]:[windowForMonth(r,current),[r.pending_window_start??null,r.pending_window_end??null] as [string|null,string|null]];
  for(const [start,end] of dates){
   if(!start||!end||end>=today||end<start||(!end.startsWith(current)&&end<cutoff))continue;
   const c=commitment(r,start,end,today);
   if(!checked.includes(c.key))seen.set(c.key,c);
  }
 }
 return ordered([...seen.values()]);
}

/** Selected-month forecasts and recent unchecked windows. Past months never create forecasts. */
export function commitmentsForMonth(rows:RecurringCommitment[],month:string,checked:string[]=[],today=todayInSantoDomingo()):MonthCommitment[]{
 const current=today.slice(0,7);
 const result=pendingCommitments(rows,checked,today).filter(c=>c.start.startsWith(month));
 if(month>=current)for(const r of rows){
  if(!r.active)continue;
  const [start,end]=windowForMonth(r,month);
  if(!start||!end||end<today||end<start||!start.startsWith(month))continue;
  result.push(commitment(r,start,end,today));
 }
 return ordered(result);
}
export const basisLabels:Record<string,string>={manual_window:'Ventana indicada por ti',explicit_invoice_pdf:'Fecha explícita en factura',explicit_invoice_email:'Fecha explícita en correo',calculated_from_stated_payment_terms:'Fecha calculada por plazo de pago',estimated_from_invoice_history:'Estimación por facturas previas',estimated_from_bank_history:'Estimación por cobros observados',pattern_not_stable:'Patrón todavía inestable',unknown:'Fecha no confirmada'};
