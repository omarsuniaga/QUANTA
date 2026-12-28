import {type Movement,type RecurringCommitment,validMinor,todayInSantoDomingo} from './model';
export const BLOCKS=['01–07','08–14','15–21','22–fin'] as const;
export function weekOf(date:string){const d=Number(date.slice(8,10));return d<=7?0:d<=14?1:d<=21?2:3;}
export function weeklyFlows(rows:Movement[],month:string){
 const groups=new Map<string,{period:string;currency:string;income:number;outflow:number;count:number}>();
 for(const r of rows.filter(r=>r.occurred_on.startsWith(month)&&['income','expense','withdrawal'].includes(r.kind))){
  const period=BLOCKS[weekOf(r.occurred_on)],tag=r.currency+period,g=groups.get(tag)??{period,currency:r.currency,income:0,outflow:0,count:0};
  if(r.kind==='income')g.income+=validMinor(r.amount_minor);else g.outflow+=validMinor(r.amount_minor);g.count++;groups.set(tag,g);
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
/** Commitments of one month. Once the window ends without proof of payment they stay as "to check". */
export function commitmentsForMonth(rows:RecurringCommitment[],month:string,checked:string[]=[],today=todayInSantoDomingo()):MonthCommitment[]{
 const result:MonthCommitment[]=[];
 for(const r of rows){
  if(!r.active)continue;
  let start=r.next_on,end=r.next_window_end??r.next_on;
  if(r.source_type==='manual'&&r.day_start&&r.day_end){
   // Past months are left out: there is no record of when a manual commitment began.
   if(month<today.slice(0,7))continue;
   [start,end]=nextWindow(r,month+'-01');
  }
  if(!start||!end||!start.startsWith(month))continue;
  const key=r.id+':'+start;
  if(end<today&&checked.includes(key))continue;
  result.push({r,key,start,end,state:end<today?'to_check':'expected'});
 }
 return result.sort((a,b)=>a.start.localeCompare(b.start));
}
export const basisLabels:Record<string,string>={manual_window:'Ventana indicada por ti',explicit_invoice_pdf:'Fecha explícita en factura',explicit_invoice_email:'Fecha explícita en correo',calculated_from_stated_payment_terms:'Fecha calculada por plazo de pago',estimated_from_invoice_history:'Estimación por facturas previas',estimated_from_bank_history:'Estimación por cobros observados',pattern_not_stable:'Patrón todavía inestable',unknown:'Fecha no confirmada'};
