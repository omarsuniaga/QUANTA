import React,{useState} from 'react';
import {Building2} from 'lucide-react';
import {type Snapshot,money,monthInSantoDomingo} from './model';
import {bankBreakdown} from './period-summary';
import {MonthPicker} from './FinanceCards';
export default function BankOverview({data,compact=false,selectedMonth}:{data:Snapshot;compact?:boolean;selectedMonth?:string}){
 const [month,setMonth]=useState(monthInSantoDomingo()),groups=bankBreakdown(data.current,selectedMonth??month);
 const verified=groups.filter(g=>g.bank!=='Sin banco verificado');
 const unidentified=groups.filter(g=>g.bank==='Sin banco verificado');
 return <section className="qv2-panel"><div className="qv2-section-header"><h2>{compact?'Mis gastos por banco':'Actividad por banco'}</h2><Building2 size={22}/></div>{!selectedMonth&&<MonthPicker month={month} onChange={setMonth}/>}
 <div className="qv2-goals qv2-bank-grid">{(['Popular','Banreservas'] as const).map(bank=>{
   const entries=verified.filter(g=>g.bank===bank);
   return <article className="qv2-goal qv2-bank-card" key={bank}><h3><span className={"qv2-bank-mark "+(bank==='Popular'?'popular':'reservas')}><Building2 size={17}/></span>{bank}</h3>{entries.length?entries.map(g=><div key={g.currency} className="qv2-bank-currency"><span>{g.currency}</span><div className="qv2-number"><span>Gastado</span><strong>{money(g.expense,g.currency)}</strong></div>{(!compact||g.income>0)&&<div className="qv2-number"><span>Ingresos</span><strong className="qv2-positive">{money(g.income,g.currency)}</strong></div>}{(!compact||g.withdrawal>0)&&<div className="qv2-number"><span>Retiros de efectivo</span><strong>{money(g.withdrawal,g.currency)}</strong></div>}</div>):<p className="qv2-note">Sin registros confirmados en este mes.</p>}</article>
 })}</div>
 {unidentified.length>0&&<p className="qv2-note">También hay {unidentified.reduce((sum,g)=>sum+g.count,0)} movimientos sin banco verificado; no se asignan a Popular ni Banreservas.</p>}
 <p className="qv2-note">Según avisos conciliados. Los retiros no cuentan como compras. El banco no acredita el titular ni la tarjeta específica.</p></section>
}
