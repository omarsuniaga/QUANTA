import React,{useState} from 'react';
import {Building2} from 'lucide-react';
import {type Snapshot,money,monthInSantoDomingo} from './model';
import {bankBreakdown} from './period-summary';
import {MonthPicker} from './FinanceCards';
export default function BankOverview({data}:{data:Snapshot}){
 const [month,setMonth]=useState(monthInSantoDomingo()),groups=bankBreakdown(data.current,month);
 return <section className="qv2-panel"><div className="qv2-section-header"><h2>Actividad por banco</h2><Building2 size={22}/></div><MonthPicker month={month} onChange={setMonth}/><p className="qv2-note">El banco procede del aviso original conciliado. Si hay varias cuentas del mismo banco, esta vista no supone cuál se utilizó.</p><div className="qv2-goals">{groups.map(g=><article className="qv2-goal" key={g.bank+'|'+g.currency}><h3>{g.bank} · {g.currency}</h3><div className="qv2-number"><span>Ingresos</span><strong className="qv2-positive">{money(g.income,g.currency)}</strong></div><div className="qv2-number"><span>Gastos registrados</span><strong>{money(g.expense,g.currency)}</strong></div><div className="qv2-number"><span>Retiros de efectivo</span><strong>{money(g.withdrawal,g.currency)}</strong></div><p className="qv2-note">{g.count} movimientos. Los retiros no se repiten como gasto al mostrar el total por banco.</p></article>)}</div>{!groups.length&&<p className="qv2-empty">No hay movimientos confirmados en este período.</p>}</section>
}
