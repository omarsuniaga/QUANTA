import React from 'react';
import {ChevronLeft,ChevronRight,Wallet,TrendingUp,TrendingDown} from 'lucide-react';
import {money,monthInSantoDomingo,totalsByCurrency,refundTotal,type Snapshot} from './model';
import {accountTotals,budgetsForMonth,monthLabel,shiftMonth} from './period-summary';
import {commitmentsForMonth} from './cash-calendar';
export function MonthPicker({month,onChange,max=monthInSantoDomingo()}:{month:string;onChange:(month:string)=>void;max?:string}){
 return <div className="qv2-month-picker"><button className="qv2-icon" aria-label="Mes anterior" onClick={()=>onChange(shiftMonth(month,-1))}><ChevronLeft size={20}/></button><strong>{monthLabel(month)}</strong><button className="qv2-icon" aria-label="Mes siguiente" disabled={month>=max} onClick={()=>onChange(shiftMonth(month,1))}><ChevronRight size={20}/></button></div>
}
export function BudgetOverview({data,month}:{data:Snapshot;month:string}){
 const groups=budgetsForMonth(data.currentBudgets,data.current,month);
 return <>{groups.map(b=><article className="qv2-summary-card budget" key={b.currency}><div className="qv2-summary-label">Presupuesto mensual · {b.currency}</div><div className="qv2-summary-big">{money(b.total,b.currency)}</div><div className="qv2-number"><span>{b.overlap?'Salidas confirmadas del mes':'Consumido en categorías presupuestadas'}</span><strong>{money(b.used,b.currency)}</strong></div>{b.overlap?<p className="qv2-note">Hay presupuestos que se solapan; no se calcula restante agregado para evitar contar gastos dos veces.</p>:<><progress aria-label={'Presupuesto utilizado '+b.currency} max={100} value={Math.min(100,100*b.used/b.total)}/><div className="qv2-number"><span>{b.used>b.total?'Excedido':'Restante'}</span><strong>{money(Math.abs(b.total-b.used),b.currency)}</strong></div></>}</article>)}</>;
}
export function AccountOverview({data}:{data:Snapshot}){
 const groups=accountTotals(data);
 return <>{groups.map(g=><article className="qv2-summary-card accounts" key={g.currency}><div className="qv2-summary-label"><Wallet size={17}/> Saldos informados · {g.currency}</div><div className="qv2-summary-big">{g.reported?money(g.total,g.currency):'Por confirmar'}</div><p className="qv2-note">{g.reported} de {g.count} cuentas con saldo informado{g.dates.length===1?' al '+g.dates[0]:g.dates.length>1?' · fechas distintas':''}. No es saldo bancario en tiempo real.</p></article>)}</>;
}
export function MoneyFlowCard({data,month,direction}:{data:Snapshot;month:string;direction:'income'|'expenses'}){
 const confirmed=totalsByCurrency(data.current.filter(r=>r.occurred_on.startsWith(month)));
 const planned=commitmentsForMonth(data.recurring,month).filter(c=>c.state==='expected'&&c.r.direction===(direction==='income'?'income':'expense')).map(c=>c.r);
 const currencies=[...new Set([...Object.keys(confirmed),...planned.map(x=>x.currency),...data.currentBudgets.filter(b=>!b.archived&&b.period==='monthly').map(b=>b.currency)])];
 return <div className="qv2-summary-grid">{(currencies.length?currencies:['DOP']).map(c=>{const amount=direction==='income'?confirmed[c]?.income??0:confirmed[c]?.outflow??0;const refunds=refundTotal(data.current.filter(r=>r.occurred_on.startsWith(month)),c);const p=planned.filter(r=>r.currency===c),expected=p.reduce((s,r)=>s+(r.amount_minor??0),0);return <article className={'qv2-summary-card '+(direction==='income'?'income':'expense')} key={c}><div className="qv2-summary-label">{direction==='income'?<TrendingUp size={18}/>:<TrendingDown size={18}/>} {direction==='income'?'Ingresos recibidos':'Egresos registrados'} · {c}</div><div className="qv2-summary-big">{money(amount,c)}</div>{direction==='expenses'&&refunds>0&&<p className="qv2-note">Reembolsos descontados: {money(refunds,c)}</p>}<div className="qv2-number"><span>{direction==='income'?'Compromisos previstos':'Salidas previstas'}</span><strong>{p.length?money(expected,c):data.unavailable?.includes('compromisos recurrentes')?'No disponible':'Sin previsiones'}</strong></div>{p.some(r=>r.amount_minor===null)&&<p className="qv2-note">Hay compromisos sin importe confirmado.</p>}<p className="qv2-note">No se suma lo previsto a lo confirmado. Datos registrados, no saldo disponible.</p></article>})}</div>
}
