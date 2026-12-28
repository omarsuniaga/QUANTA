import React,{useState} from 'react';
import {ArrowDownLeft,ArrowUpRight,CalendarDays,ChevronRight,Inbox,Plus,Wallet,Target,History,Lightbulb} from 'lucide-react';
import {type Snapshot,money,monthInSantoDomingo,totalsByCurrency} from './model';
import {MonthPicker} from './FinanceCards';
import BankOverview from './BankOverview';
import {preferredCurrencySort,getFinancialPrefs} from './financial-preferences';
import {accountTotals} from './period-summary';

type Destination='income'|'expenses'|'inbox'|'calendar'|'history'|'advisor';
type Props={data:Snapshot;pending:number;navigate:(view:Destination,month?:string)=>void;openAccounts:()=>void;openGoals:()=>void;add:()=>void;children?:React.ReactNode};
export default function HomeOverview({data,pending,navigate,openAccounts,openGoals,add,children}:Props){
 const [month,setMonth]=useState(monthInSantoDomingo());const [currencyChoice,setCurrencyChoice]=useState<string>(getFinancialPrefs().currency);
 const rows=data.current.filter(m=>m.occurred_on.startsWith(month));
 const totals=totalsByCurrency(rows),currencies=preferredCurrencySort(Object.keys(totals));
 const currency=currencies.includes(currencyChoice)?currencyChoice:currencies[0];
 const accounts=accountTotals(data);const goals=data.currentGoals.filter(g=>!g.archived);
 return <div className="qv2-home-grid">
  <section className="qv2-home-hero" aria-label="Resumen financiero del mes">
   <div className="qv2-home-hero-heading"><div><p className="qv2-kicker">RESUMEN DEL MES</p><h2>Tu dinero de un vistazo</h2></div><button className="qv2-add-button" aria-label="Registrar manualmente" onClick={add}><Plus size={20}/><span>Registrar</span></button></div>
   <MonthPicker month={month} onChange={setMonth}/>
   {currencies.length>1&&<div className="qv2-home-currency-tabs" aria-label="Moneda del resumen">{currencies.map(c=><button key={c} aria-pressed={currency===c} onClick={()=>setCurrencyChoice(c)}>{c}</button>)}</div>}
   {currency?<div className="qv2-home-currencies">{[currency].map(currency=>{
    const t=totals[currency],net=t.income-t.outflow,withdrawal=rows.filter(r=>r.currency===currency&&r.kind==='withdrawal').reduce((sum,r)=>sum+r.amount_minor,0);
    return <article key={currency} className="qv2-home-flow"><div className="qv2-home-net"><span>Flujo neto registrado · {currency}</span><strong>{money(net,currency)}</strong></div>
     <div className="qv2-home-metrics"><button onClick={()=>navigate('income',month)} className="qv2-home-metric income"><span><ArrowDownLeft size={17}/> Ingresos</span><strong>{money(t.income,currency)}</strong></button><button onClick={()=>navigate('expenses',month)} className="qv2-home-metric expense"><span><ArrowUpRight size={17}/> Salidas</span><strong>{money(t.outflow,currency)}</strong></button></div>
     {withdrawal>0&&<p className="qv2-home-caption">Incluye {money(withdrawal,currency)} en retiros.</p>}
    </article>
   })}</div>:<p className="qv2-home-empty">Aún no hay movimientos confirmados en este período.</p>}
   <p className="qv2-home-caption">Movimientos registrados, no saldo bancario en tiempo real.</p>
  </section>
  <div className="qv2-home-shortcuts" aria-label="Accesos rápidos">
   <button onClick={()=>navigate('inbox')}><span className="qv2-shortcut-icon warn"><Inbox size={21}/>{pending>0&&<small>{Math.min(pending,99)}</small>}</span><span>Por revisar</span></button>
   <button onClick={()=>navigate('calendar')}><span className="qv2-shortcut-icon blue"><CalendarDays size={21}/></span><span>Calendario</span></button>
   <button onClick={openGoals}><span className="qv2-shortcut-icon violet"><Target size={21}/></span><span>Metas</span></button>
   <button onClick={()=>navigate('history')}><span className="qv2-shortcut-icon"><History size={21}/></span><span>Historial</span></button>
  </div>
  <div className="qv2-home-aside">
  <section className="qv2-panel qv2-home-target"><div className="qv2-section-header"><h2><Target size={19}/> Mis metas</h2><button className="qv2-text-action" onClick={openGoals}>Ver metas <ChevronRight size={16}/></button></div>
    {goals.length?goals.slice(0,2).map(g=>{const percent=Math.max(0,Math.min(100,100*g.saved_minor/g.target_minor));return <article className="qv2-target-card" key={g.id}><div className="qv2-target-top"><strong>{g.name}</strong><span>{Math.round(percent)}%</span></div><div className="qv2-target-amount"><strong>{money(g.saved_minor,g.currency)}</strong><span>de {money(g.target_minor,g.currency)}</span></div><progress aria-label={'Progreso de '+g.name} max={100} value={percent}/><span className="qv2-target-remaining">Faltan {money(Math.max(0,g.target_minor-g.saved_minor),g.currency)}</span></article>}):data.unavailable?.includes('metas')?<p className="qv2-empty">Metas no disponibles en esta carga.</p>:<div className="qv2-setup-card"><p>Define cuánto quieres ahorrar y sigue tu progreso.</p><button className="qv2-small" onClick={openGoals}>Crear una meta</button></div>}
  </section>
  <BankOverview data={data} compact selectedMonth={month}/>
  <section className="qv2-panel qv2-home-accounts"><div className="qv2-section-header"><h2><Wallet size={19}/> Mis cuentas</h2><button className="qv2-text-action" onClick={openAccounts}>Gestionar <ChevronRight size={16}/></button></div>
   {accounts.length?accounts.map(g=><div className="qv2-account-line" key={g.currency}><div><span>Saldo informado · {g.currency}</span><strong>{g.reported?money(g.total,g.currency):'Por confirmar'}</strong></div><small>{g.reported} de {g.count} cuentas{g.dates.length===1?' · '+g.dates[0]:g.dates.length>1?' · fechas distintas':''}</small></div>):data.unavailable?.includes('cuentas')?<p className="qv2-empty">Cuentas no disponibles en esta carga.</p>:<div className="qv2-setup-card"><p>Agrega tus cuentas y sus saldos actuales para conocer tu efectivo disponible.</p><button className="qv2-small" onClick={openAccounts}>Configurar cuentas</button></div>}
  </section>
  <button className="qv2-coach-link" onClick={()=>navigate('advisor')}><span className="qv2-shortcut-icon violet"><Lightbulb size={21}/></span><span><strong>Coach financiero</strong><small>Comprende tus hábitos y explora alternativas de ahorro.</small></span><ChevronRight size={19}/></button>
 </div><div className="qv2-home-secondary-content">{children}</div></div>;
}
