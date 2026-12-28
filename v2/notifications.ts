import {type Snapshot,budgetUsed,money,todayInSantoDomingo} from './model';
import {pendingCommitments,nextWindow} from './cash-calendar';
export type NoticeSettings={enabled:boolean,payments:boolean,budgets:boolean,goals:boolean,review:boolean,weekly:boolean,tips:boolean,leadDays:number,quietStart:string,quietEnd:string,maxDaily:number,device:boolean};
export const DEFAULT_NOTICES:NoticeSettings={enabled:true,payments:true,budgets:true,goals:true,review:true,weekly:true,tips:true,leadDays:3,quietStart:'22:00',quietEnd:'08:00',maxDaily:10,device:false};
export type Notice={id:string;title:string;detail:string;kind:'payment'|'budget'|'goal'|'review'|'weekly'|'tip';destination:'calendar'|'plans'|'inbox'|'advisor'};
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
function dayDistance(from:string,to:string){return Math.round((Date.parse(to)-Date.parse(from))/86400000)}
export function createNotices(data:Snapshot,settings:NoticeSettings,now=new Date(),checked:string[]=[]):Notice[]{
 if(!settings.enabled)return [];
 const today=todayInSantoDomingo(now),month=today.slice(0,7),notices:Notice[]=[];
 if(settings.review){
 const pending=data.inbox.filter(e=>['pending','conflict'].includes(e.status));if(pending.length)notices.push({id:'review:'+pending.map(e=>e.id).sort().join('|'),title:'Avisos por conciliar',detail:pending.length+' avisos necesitan revisión.',kind:'review',destination:'inbox'});
 }
 if(settings.payments){
 const openBills=data.invoices.filter(b=>b.due_on&&b.amount_minor!==null&&b.amount_minor>0&&['payment_unverified','payment_reported_unverified'].includes(b.payment_status));
 // Suppress only if the invoice generates its own alert and concerns the same window.
 const matchingBill=(r:Snapshot['recurring'][number],start:string,end:string)=>openBills.some(b=>
  normalize(b.provider??'')===normalize(r.name)&&(!b.currency||b.currency===r.currency)&&
  dayDistance(today,b.due_on!)<=settings.leadDays&&dayDistance(start,b.due_on!)>=-10&&dayDistance(end,b.due_on!)<=10);

 for(const b of openBills){const d=dayDistance(today,b.due_on!);if(d<=settings.leadDays)notices.push({id:'bill:'+b.id+':'+b.due_on,title:d<0?'Vencimiento por comprobar':'Factura próxima a vencer',detail:(b.provider??'Servicio')+' · '+b.due_on+' · '+money(b.amount_minor,b.currency)+' · Pago no comprobado.',kind:'payment',destination:'inbox'});}
 for(const c of pendingCommitments(data.recurring,checked,today))if(c.r.direction==='income'||!matchingBill(c.r,c.start,c.end))notices.push({id:'check:'+c.key,title:c.r.direction==='income'?'Cobro por comprobar':'Pago por comprobar',detail:c.r.name+' · Previsto hasta el '+c.end,kind:'payment',destination:'calendar'});
 for(const r of data.recurring.filter(x=>x.active&&x.direction==='expense')){const [date,end]=nextWindow(r,today);if(date&&!matchingBill(r,date,end??date)){const d=dayDistance(today,date);if(d>=0&&d<=settings.leadDays)notices.push({id:'rec:'+r.id+':'+date,title:'Compromiso previsto',detail:r.name+' · '+date+' · '+(r.amount_minor===null?'Importe por confirmar':money(r.amount_minor,r.currency)),kind:'payment',destination:'calendar'});}}
 }
 if(settings.budgets)for(const b of data.currentBudgets.filter(x=>!x.archived)){const used=budgetUsed(b,data.current,month),ratio=used/b.limit_minor;if(ratio>=0.8)notices.push({id:'budget:'+b.id+':'+(b.period==='yearly'?month.slice(0,4):month)+':'+(ratio>=1?'100':'80'),title:ratio>=1?'Límite de presupuesto alcanzado':'Presupuesto cerca del límite',detail:b.name+' · '+Math.round(ratio*100)+'% registrado',kind:'budget',destination:'plans'});}
 if(settings.goals)for(const g of data.currentGoals.filter(g=>!g.archived&&g.saved_minor>=g.target_minor&&g.target_minor>0))notices.push({id:'goal:'+g.id+':'+g.target_minor,title:'Meta alcanzada',detail:g.name+' · Avance informado',kind:'goal',destination:'plans'});
 if(settings.weekly&&new Date(today+'T12:00:00Z').getUTCDay()===0&&data.current.length>0)notices.push({id:'weekly:'+today,title:'Revisión semanal',detail:'Consulta el calendario y los movimientos registrados de esta semana.',kind:'weekly',destination:'calendar'});
 if(settings.tips&&data.current.some(r=>r.occurred_on.startsWith(month)&&r.kind==='expense'))notices.push({id:'tip:'+month,title:'Revisa tus oportunidades de ahorro',detail:'El Coach financiero puede calcular escenarios con tus gastos confirmados.',kind:'tip',destination:'advisor'});
 return notices;
}
export function inQuietHours(time:string,start:string,end:string){if(start===end)return false;return start<end?time>=start&&time<end:time>=start||time<end}
export const readNoticePrefs=(owner:string):NoticeSettings=>{try{return {...DEFAULT_NOTICES,...JSON.parse(localStorage.getItem('quanta-notice-prefs:'+owner)??'{}')}}catch{return DEFAULT_NOTICES}};
export const readNoticeIds=(owner:string):string[]=>{try{const v=JSON.parse(localStorage.getItem('quanta-notice-read:'+owner)??'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'):[]}catch{return []}};
export function saveNoticePrefs(owner:string,settings:NoticeSettings){try{localStorage.setItem('quanta-notice-prefs:'+owner,JSON.stringify(settings))}catch{}}
export function saveNoticeIds(owner:string,ids:string[]){try{localStorage.setItem('quanta-notice-read:'+owner,JSON.stringify(ids.slice(-500)))}catch{}}
