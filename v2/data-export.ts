import {type Snapshot,type Movement,totalsByCurrency,money,todayInSantoDomingo} from './model';
export function financialBackup(data:Snapshot,now=new Date()){
 const {advisorConfigs,advisorPrompts,...financial}=data;
 return {format:'quanta-v2-financial-backup',version:1,created_at:now.toISOString(),note:'Datos financieros visibles para la cuenta autenticada. No contiene API keys ni contraseñas. Archivo histórico separado de movimientos actuales.',financial};
}
function csvCell(value:unknown){let s=String(value??'');if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
export function movementsCsv(data:Snapshot){
 const rows=[['origen','fecha','tipo','moneda','importe','categoría','concepto'],...[...data.current.map(m=>({m,source:'actual confirmado'})),...data.history.map(m=>({m,source:'histórico Firebase'}))].map(({m,source})=>[source,m.occurred_on,m.kind,m.currency,(m.amount_minor/100).toFixed(2),m.category??m.category_id??'',m.description])];
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
}
export function exportFinancialFile(content:string,mime:string,extension:string){const url=URL.createObjectURL(new Blob([content],{type:mime}));const link=document.createElement('a');link.href=url;link.download='QUANTA-'+todayInSantoDomingo()+'.'+extension;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export async function downloadFinancialReport(data:Snapshot){
 const {jsPDF}=await import('jspdf');const pdf=new jsPDF({unit:'mm',format:'a4'});let y=22;
 const put=(text:string,size=11)=>{pdf.setFontSize(size);const lines=pdf.splitTextToSize(text,170);if(y+lines.length*6>275){pdf.addPage();y=20;}pdf.text(lines,20,y);y+=lines.length*6+2;};
 pdf.setTextColor(17,52,47);put('QUANTA | Estado financiero registrado',19);pdf.setTextColor(45,58,62);put('Generado: '+todayInSantoDomingo()+' · Uso privado');put('Este documento contiene operaciones registradas. No certifica saldos bancarios, ingresos completos o obligaciones pagadas.');
 for(const [title,rows] of [['Movimientos actuales confirmados',data.current],['Archivo histórico Firebase',data.history]] as [string,Movement[]][]){
  y+=5;put(title,15);const totals=totalsByCurrency(rows);put(rows.length+' movimientos · monedas separadas');for(const [currency,t] of Object.entries(totals))put(currency+' | Ingresos '+money(t.income,currency)+' | Egresos '+money(t.outflow,currency)+' | Neto '+money(t.income-t.outflow,currency));
 }
 y+=5;put('Metas vigentes',15);for(const g of data.currentGoals.filter(x=>!x.archived))put(g.name+': '+money(g.saved_minor,g.currency)+' / '+money(g.target_minor,g.currency));
 y+=5;put('Saldos informados (no tiempo real)',15);for(const a of data.currentAccounts.filter(x=>!x.archived))put(a.name+': '+money(a.balance_minor,a.currency)+' · '+(a.as_of??'sin fecha'));
 pdf.save('QUANTA-Informe-'+todayInSantoDomingo()+'.pdf');
}
