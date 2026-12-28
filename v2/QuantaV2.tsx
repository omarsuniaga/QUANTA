import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {Bar,BarChart,CartesianGrid,Legend,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import type { Session } from '@supabase/supabase-js';
import { Activity, Archive, Lightbulb, CalendarDays, ArrowDownLeft, ArrowUpRight, Bell, CheckCircle2, ChevronRight, CircleAlert, Database, LogOut, RefreshCw, ShieldCheck, Wallet, Menu, X, Sun, Moon, Settings, TrendingUp, TrendingDown, Eye, EyeOff } from 'lucide-react';
import { createQuantaClient, loadSnapshot, confirmBankNotice, savePlan, recordManual, correctCategory, setRuleEnabled, publishPrompt, activatePrompt, invokeAdvisor, saveProvider, deleteProviderKey, fetchProviderModels, saveRecurring, type QuantaClient } from './repository';
import { EMPTY_SNAPSHOT, labelStatus, evidenceExplanation, money, monthInSantoDomingo, monthlyTrend, totalsByCurrency, todayInSantoDomingo, budgetUsed, type Evidence, type Movement, type Snapshot, type AdvisorProvider } from './model';
import ActivePlans from './ActivePlans';
import Advisor from './Advisor';
import AdvisorSettings from './AdvisorSettings';
import InstallPwa,{useInstallPwa} from './InstallPwa';
import {CategoryIcon} from './category-visual';
import {MonthPicker,MoneyFlowCard,AccountOverview} from './FinanceCards';
import DataSettings from './DataSettings';
import BankOverview from './BankOverview';
import UsageMonitor from './UsageMonitor';
import NotificationCenter from './NotificationCenter';
import FinancialPreferences from './FinancialPreferences';
import {getFinancialPrefs,preferredCurrencySort} from './financial-preferences';
import {createNotices,readNoticePrefs,readNoticeIds,saveNoticePrefs,saveNoticeIds} from './notifications';
import {nextWindow} from './cash-calendar';
import {rememberedEmail,remembersSession,setSessionPreference} from './session-preferences';
import CashCalendar from './CashCalendar';
import InvoicePanel from './InvoicePanel';
import {LearningPanel,CategoryModal} from './LearningPanel';
import ManualMovement, {type ManualPayload} from './ManualMovement';
import {primaryViews,swipeDestination,canStartSwipe,pageScroller,type SwipePoint} from './view-navigation';
import './quanta.css';

type Screen = 'overview' | 'inbox' | 'history' | 'plans' | 'calendar' | 'advisor' | 'archive' | 'income' | 'expenses' | 'settings' | 'notifications';
type Theme = 'dark' | 'light' | 'system';
const mainScreens: readonly Screen[] = primaryViews;
const readTheme=():Theme=>{try{const value=localStorage.getItem('quanta-v2-theme');return value==='light'||value==='system'?value:'dark'}catch{return 'dark'}};
const navigation = [
  { id: 'overview', label: 'Panorama', Icon: Activity },
  { id: 'inbox', label: 'Conciliación', Icon: Bell },
  { id: 'history', label: 'Historial', Icon: Archive },
  { id: 'plans', label: 'Planes', Icon: Wallet },
  { id: 'calendar', label: 'Calendario', Icon: CalendarDays },
  { id: 'advisor', label: 'Coach financiero', Icon: Lightbulb },
  { id: 'archive', label: 'Configuración histórica', Icon: Database },
  { id: 'income', label: 'Ingresos', Icon: TrendingUp },
  { id: 'expenses', label: 'Egresos', Icon: TrendingDown, Eye, EyeOff },
  { id: 'settings', label: 'Configuración', Icon: Settings },
  { id: 'notifications', label: 'Notificaciones', Icon: Bell }
] as const;
function dateLabel(value: string | null) {
  if (!value) return 'Sin fecha';
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return value;
  const date = new Date(day + 'T12:00:00Z');
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'America/Santo_Domingo' }).format(date);
}
function Login({ client,theme }: { client: QuantaClient;theme:Theme }) {
  const [email, setEmail] = useState(rememberedEmail);
  const [remember,setRemember]=useState(remembersSession);const [showPassword,setShowPassword]=useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setErr('');
    try {
      setSessionPreference(remember,email.trim());
      const res = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (res.error) throw res.error;
    } catch { setErr('No pudimos iniciar sesión. Verifica tu cuenta de Supabase autorizada.'); }
    finally { setBusy(false); setPassword(''); }
  }
  return <div className="qv2-shell qv2-login" data-theme={theme}><div className="qv2-login-card"><span className="qv2-brand"><span className="qv2-logo">Q</span> QUANTA <small>2.0</small></span><p className="qv2-eyebrow">FINANZAS PERSONALES</p><h1>Tu dinero, con claridad.</h1><p>Inicia sesión con tu cuenta autorizada. Tus registros se conservan en un espacio privado.</p>
    <form onSubmit={submit}><label>Correo electrónico<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label><label>Contraseña<span className="qv2-password-field"><input type={showPassword?"text":"password"} autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" className="qv2-icon" aria-label={showPassword?"Ocultar contraseña":"Mostrar contraseña"} onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label><label className="qv2-remember"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/> Mantener sesión y recordar mi correo en este dispositivo</label><p className="qv2-note qv2-login-note">Solo en un dispositivo personal. QUANTA no guarda tu contraseña.</p>
      {err && <p role="alert" className="qv2-error">{err}</p>}<button className="qv2-primary" disabled={busy}>{busy ? 'Conectando…' : 'Entrar a QUANTA'}</button></form>
    <span className="qv2-secure"><ShieldCheck size={17} /> Acceso personal · Sin registro automático</span></div></div>;
}
function MovementList({ rows, empty }: { rows: Movement[]; empty: string }) {
  if (!rows.length) return <div className="qv2-empty">{empty}</div>;
  return <div className="qv2-list">{rows.map(r => <div className="qv2-row" key={r.id}>
    <CategoryIcon category={r.category??r.category_id} kind={r.kind}/>
    <div className="qv2-row-info"><strong>{r.description || 'Movimiento'}</strong><span>{dateLabel(r.occurred_on)} · {r.category ?? (/^[A-Za-z0-9]{20}$/.test(r.category_id??'')?'Categoría del archivo':r.category_id) ?? 'Sin categoría'}{r.account_reference_unmatched ? ' · Cuenta histórica sin vínculo' : ''}{r.bank?' · '+r.bank:''}</span></div>
    <strong className={r.kind === 'income' ? 'qv2-positive' : ''}>{r.kind === 'income' ? '+' : '−'}{money(r.amount_minor,r.currency)}</strong>
  </div>)}</div>;
}
function Summary({rows, title}: {rows: Movement[]; title: string}) {
  const totals=totalsByCurrency(rows);
  return <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">FLUJO REGISTRADO</p><h2>{title}</h2></div></div>
    {Object.entries(totals).length ? <div className="qv2-summary-grid">{preferredCurrencySort(Object.keys(totals)).map(currency=>[currency,totals[currency]] as const).map(([currency,t]) => <div key={currency} className="qv2-currency"><span>{currency} · {t.count} movimientos</span><div className="qv2-number"><span>Ingresos</span><strong className="qv2-positive">{money(t.income,currency)}</strong></div><div className="qv2-number"><span>Salidas</span><strong>{money(t.outflow,currency)}</strong></div><div className="qv2-number qv2-net"><span>Flujo neto registrado</span><strong>{money(t.income-t.outflow,currency)}</strong></div></div>)}</div> : <div className="qv2-empty">Aún no hay movimientos confirmados en este período.</div>}
    <p className="qv2-note">Es un flujo parcial de operaciones registradas, no un saldo bancario ni una estimación de dinero disponible. No se suman monedas diferentes.</p>
  </section>;
}
function TimelineTrends({data}:{data:Snapshot}){
 const currencies=[...new Set([...data.history,...data.current].map(r=>r.currency))].sort();
 const [currency,setCurrency]=useState(getFinancialPrefs().currency),[open,setOpen]=useState(false);
 const selected=currencies.includes(currency)?currency:currencies[0]??'DOP';
 return <details className="qv2-panel" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Tendencias mensuales</summary>{open&&<><label className="qv2-inline-label">Moneda de tendencia<select value={selected} onChange={e=>setCurrency(e.target.value)}>{(currencies.length?currencies:['DOP']).map(c=><option key={c}>{c}</option>)}</select></label>
 {([{title:'QUANTA actual',rows:data.current},{title:'Origen Firebase',rows:data.history}]).map(({title,rows})=>{const trend=monthlyTrend(rows,selected);return <div key={title}><h3>{title}</h3>{trend.length?<div className="qv2-chart"><ResponsiveContainer width="100%" height={230}><BarChart data={trend}><CartesianGrid stroke="var(--border)" strokeDasharray="4 4" vertical={false}/><XAxis dataKey="month" tick={{fill:'var(--muted)',fontSize:11}}/><YAxis tick={{fill:'var(--muted)',fontSize:11}} width={64}/><Tooltip formatter={(value:number)=>money(Math.round(value*100),selected)}/><Legend/><Bar dataKey="income" name="Ingresos" fill="#35d3a4"/><Bar dataKey="expense" name="Salidas" fill="#e3b467"/></BarChart></ResponsiveContainer></div>:<p className="qv2-note">Sin registros en esta moneda.</p>}</div>})}<p className="qv2-note">Las series permanecen separadas para no duplicar importes; los meses ausentes no equivalen a cero gasto.</p></>}</details>;
}
function History({data}:{data:Snapshot}){
 const [month,setMonth]=useState(monthInSantoDomingo()),[kind,setKind]=useState('all'),[currency,setCurrency]=useState('all'),[search,setSearch]=useState('');
 const match=(r:Movement)=>r.occurred_on.startsWith(month)&&(kind==='all'||(kind==='income'?r.kind==='income':['expense','withdrawal'].includes(r.kind)))&&(currency==='all'||r.currency===currency)&&[r.description,r.category,r.category_id].join(' ').toLowerCase().includes(search.toLowerCase());
 const current=data.current.filter(match),historical=data.history.filter(match);
 const months=[...new Set([monthInSantoDomingo(),...data.current.map(r=>r.occurred_on.slice(0,7)),...data.history.map(r=>r.occurred_on.slice(0,7))])].sort().reverse();
 const hasCurrent=data.current.some(r=>r.occurred_on.startsWith(month)),hasHistorical=data.history.some(r=>r.occurred_on.startsWith(month));
 return <><MonthPicker month={month} onChange={setMonth}/><section className="qv2-panel"><label className="qv2-inline-label">Ir a un mes registrado<select aria-label="Mes de la línea de tiempo" value={month} onChange={e=>setMonth(e.target.value)}>{[...new Set([month,...months])].sort().reverse().map(m=><option key={m} value={m}>{m}</option>)}</select></label><p className="qv2-note">Una sola línea de tiempo. Los registros importados de Firebase se identifican por su origen; no son saldos actuales.</p></section>
 <section className="qv2-panel"><div className="qv2-section-header"><h2>Buscar movimientos</h2><input aria-label="Buscar transacciones" placeholder="Buscar concepto…" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Tipo de movimiento" value={kind} onChange={e=>setKind(e.target.value)}><option value="all">Todos</option><option value="income">Ingresos</option><option value="expense">Egresos</option></select><select aria-label="Moneda" value={currency} onChange={e=>setCurrency(e.target.value)}><option value="all">Todas las monedas</option>{[...new Set([...data.current,...data.history].map(r=>r.currency))].sort().map(c=><option key={c}>{c}</option>)}</select></div></section>
 {hasCurrent&&<><Summary rows={current} title="Movimientos actuales del mes"/><section className="qv2-panel"><h2>Movimientos confirmados</h2><MovementList rows={current} empty="Sin movimientos confirmados para este filtro."/></section></>}
 {hasHistorical&&<><Summary rows={historical} title="Movimientos de Firebase del mes"/><section className="qv2-panel"><h2>Archivo de Firebase · este mes</h2><p className="qv2-note">Importado de QUANTA anterior. Conservamos los registros originales; no se suman con datos actuales si ambos existen en el mismo mes.</p><MovementList rows={historical} empty="Sin movimientos históricos para este filtro."/></section></>}
 {!hasCurrent&&!hasHistorical&&<section className="qv2-panel"><p className="qv2-empty">No hay registros de este mes. Esto no significa que no hubiera actividad.</p></section>}<TimelineTrends data={data}/>
 </>;
}
function Inbox({data, onConfirm, onCorrect, onToggle, busyId}: {data: Snapshot; onConfirm: (e: Evidence)=>void; onCorrect:(e:Evidence)=>void; onToggle:(id:string,enabled:boolean)=>Promise<void>; busyId: string|null}) {
  const [filter,setFilter]=useState('pending');const [limit,setLimit]=useState(30);
  const visible=data.inbox.filter(e=>filter==='all'||(filter==='pending'?(e.status==='pending'||e.status==='conflict'):e.status===filter));
  function title(e: Evidence) { return e.merchant || e.bank || 'Aviso financiero'; }
  return <><div className="qv2-callout"><CircleAlert size={22}/><div><strong>La bandeja no es un saldo</strong><p>Los avisos claros se registran automáticamente. Solo necesitas revisar las excepciones. Facturas pendientes, rechazos y duplicados no se cuentan como gastos.</p></div></div>
    <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">IMPORTACIÓN AUTOMÁTICA</p><h2>Bandeja financiera</h2></div><select aria-label="Filtrar avisos" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(30);}}><option value="pending">Pendientes y conflictos</option><option value="linked">Conciliados</option><option value="rejected">Rechazados</option><option value="duplicate">Duplicados</option><option value="all">Todos</option></select></div>
    <div className="qv2-list">{visible.slice(0,limit).map(e=><div className="qv2-row qv2-evidence" key={e.id}><CategoryIcon category={e.effective_category??e.suggested_category} kind={e.kind}/><div className="qv2-row-info"><strong>{title(e)}</strong><span>{dateLabel(e.occurred_on)} · {e.bank ?? ({provider_invoice:'Factura',provider_receipt:'Recibo',provider_evidence:'Evidencia',bank_notice:'Aviso bancario'} as Record<string,string>)[e.record_kind] ?? 'Evidencia'}</span><small className={'qv2-badge '+e.status}>{labelStatus(e.status)}{(e.effective_category??e.suggested_category) ? ' · '+(e.effective_category??e.suggested_category) : ''}</small>{evidenceExplanation(e.decision_reason??e.review_reason,e.source_status)&&<span>{evidenceExplanation(e.decision_reason??e.review_reason,e.source_status)}</span>}</div><div className="qv2-evidence-right"><strong>{money(e.amount_minor,e.currency)}</strong>{e.can_confirm && <button className="qv2-small" disabled={busyId!==null} onClick={()=>onConfirm(e)}>{busyId===e.id?'Validando…':'Confirmar'}</button>}{e.can_learn&&<button className="qv2-small" onClick={()=>onCorrect(e)}>Categorizar</button>}</div></div>)}</div>{!visible.length&&<div className="qv2-empty">No hay avisos en este filtro.</div>}{visible.length>limit&&<button className="qv2-secondary" onClick={()=>setLimit(x=>x+30)}>Ver más ({visible.length-limit})</button>}</section><InvoicePanel invoices={data.invoices??[]}/><LearningPanel rules={data.rules??[]} onToggle={onToggle}/></>;
}
function ArchiveView({ data }: {data: Snapshot}) {
  return <><section className="qv2-callout"><Archive size={22}/><div><strong>Configuraciones originales conservadas</strong><p>Estas cuentas, metas y presupuestos pertenecen al archivo. No se activan automáticamente en el ciclo financiero actual.</p></div></section>
    <section className="qv2-panel"><h2>Cuentas históricas</h2><div className="qv2-list">{data.accounts.map(a=><div className="qv2-row" key={a.id}><div className="qv2-row-info"><strong>{a.name}</strong><span>{a.institution??a.account_type} · {a.snapshot_at?dateLabel(a.snapshot_at):'Fecha no disponible'}{a.excluded_from_total?' · Excluida del total histórico':''}</span></div><strong>{a.balance_snapshot!==null?money(Math.round(Number(a.balance_snapshot)*100),a.currency):'—'}</strong></div>)}</div></section>
    <section className="qv2-panel"><h2>Presupuestos históricos</h2><div className="qv2-list">{data.budgets.map(b=><div className="qv2-row" key={b.id}><div className="qv2-row-info"><strong>{b.name??b.category_id}</strong><span>{b.period==='monthly'?'Mensual':b.period==='yearly'?'Anual':'Período no especificado'}</span></div><strong>{money(b.amount_minor,b.currency)}</strong></div>)}</div></section>
    <section className="qv2-panel"><h2>Metas de ahorro históricas</h2><div className="qv2-goals">{data.goals.map(g=>{const p=g.target_minor&&g.saved_minor!==null?Math.round(100*g.saved_minor/g.target_minor):0;return <article className="qv2-goal" key={g.id}><strong>{g.name}</strong><p>{money(g.saved_minor,g.currency)} / {money(g.target_minor,g.currency)}</p><progress max={100} value={Math.min(100,Math.max(0,p))}/><span>{p}% · {g.due_date?dateLabel(g.due_date):'Sin fecha límite'}</span></article>})}</div></section></>;
}
function CurrentMovements({data,direction}:{data:Snapshot;direction:'income'|'expenses'}) {
  const [month,setMonth]=useState(monthInSantoDomingo()),[currency,setCurrency]=useState('all'),[search,setSearch]=useState(''),[category,setCategory]=useState('all'),[sort,setSort]=useState('recent');
  const months=[...new Set([monthInSantoDomingo(),...data.current.map(r=>r.occurred_on.slice(0,7))])].sort().reverse();
  const rows=data.current.filter(r=>r.occurred_on.startsWith(month)&&(direction==='income'?r.kind==='income':['expense','withdrawal'].includes(r.kind)));
  const currencies=[...new Set(rows.map(r=>r.currency))].sort();
  const categories=[...new Set(rows.map(r=>r.category??'Sin categoría'))].sort();
  const visible=rows.filter(r=>(currency==='all'||r.currency===currency)&&(category==='all'||(r.category??'Sin categoría')===category)&&[r.description,r.category].join(' ').toLowerCase().includes(search.toLowerCase())).sort((a,b)=>sort==='recent'?b.occurred_on.localeCompare(a.occurred_on):a.occurred_on.localeCompare(b.occurred_on));
  const commitments=data.recurring.filter(r=>r.active&&r.direction===(direction==='income'?'income':'expense')).map(r=>({r,window:nextWindow(r)})).filter(({window})=>window[0]?.startsWith(month));
  return <><MonthPicker month={month} onChange={m=>{setMonth(m);setCurrency('all');setCategory('all')}}/><MoneyFlowCard data={data} month={month} direction={direction}/><section className="qv2-panel"><h2>{direction==='income'?'Ingresos recurrentes previstos':'Servicios recurrentes previstos'}</h2>{commitments.length?commitments.map(({r,window})=><div className="qv2-row" key={r.id}><CategoryIcon category={r.name} kind={r.direction}/><div className="qv2-row-info"><strong>{r.name}</strong><span>{dateLabel(window[0])} · Previsión, no pago comprobado</span></div><strong>{r.amount_minor===null?'Por confirmar':money(r.amount_minor,r.currency)}</strong></div>):<p className="qv2-empty">Sin compromisos previstos para este mes.</p>}<p className="qv2-note">Registra las recurrencias en Calendario.</p></section><Summary rows={visible} title={direction==='income'?'Ingresos confirmados':'Egresos confirmados'}/><section className="qv2-panel"><div className="qv2-section-header"><h2>Movimientos del período</h2><select aria-label="Período" value={month} onChange={e=>{setMonth(e.target.value);setCurrency('all');setCategory('all')}}>{months.map(m=><option key={m}>{m}</option>)}</select><select aria-label="Moneda" value={currency} onChange={e=>setCurrency(e.target.value)}><option value="all">Todas las monedas</option>{currencies.map(c=><option key={c}>{c}</option>)}</select><input aria-label="Buscar movimiento" placeholder="Buscar concepto…" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Filtrar categoría" value={category} onChange={e=>setCategory(e.target.value)}><option value="all">Todas las categorías</option>{categories.map(c=><option key={c}>{c}</option>)}</select><select aria-label="Orden" value={sort} onChange={e=>setSort(e.target.value)}><option value="recent">Más reciente</option><option value="old">Más antiguo</option></select></div><MovementList rows={visible} empty="No hay movimientos confirmados en este filtro."/></section></>;
}
function DashboardExtras({data,navigate}:{data:Snapshot;navigate:(screen:Screen)=>void}){
 const goals=data.currentGoals.filter(g=>!g.archived);
 const today=todayInSantoDomingo();
 const commitments=data.recurring.filter(r=>r.active).map(r=>({r,window:nextWindow(r,today)})).filter(({window})=>window[0]).sort((a,b)=>a.window[0]!.localeCompare(b.window[0]!));
 const bills=data.invoices.filter(i=>i.due_on&&i.amount_minor!==null&&i.amount_minor>0&&!['paid_confirmed','no_amount_due'].includes(i.payment_status)).sort((a,b)=>a.due_on!.localeCompare(b.due_on!));
 const budgetList=data.currentBudgets.filter(b=>!b.archived);
 return <><div className="qv2-dashboard-grid"><section className="qv2-panel"><div className="qv2-section-header"><h2>Metas de ahorro</h2><button className="qv2-small" onClick={()=>navigate('plans')}>Ver metas</button></div>{goals.length?goals.map(g=><div className="qv2-goal qv2-dashboard-goal" key={g.id}><strong>{g.name}</strong><div className="qv2-number"><span>Ahorrado</span><strong>{money(g.saved_minor,g.currency)}</strong></div><progress aria-label={'Progreso de '+g.name} max={100} value={Math.min(100,100*g.saved_minor/g.target_minor)}/><div className="qv2-number"><span>Falta para {money(g.target_minor,g.currency)}</span><strong>{money(Math.max(0,g.target_minor-g.saved_minor),g.currency)}</strong></div></div>):<p className="qv2-empty">Aún no tienes metas vigentes. Las metas antiguas siguen en el archivo.</p>}</section>
 <section className="qv2-panel"><div className="qv2-section-header"><h2>Próximos compromisos</h2><button className="qv2-small" onClick={()=>navigate('calendar')}>Calendario</button></div>{(['income','expense'] as const).map(direction=><div key={direction}><h3>{direction==='income'?'Por cobrar (previsto)':'Por pagar (previsto)'}</h3>{commitments.filter(({r})=>r.direction===direction).slice(0,3).map(({r,window})=><div className="qv2-row" key={r.id}><CategoryIcon category={r.name} kind={r.direction}/><div className="qv2-row-info"><strong>{r.name}</strong><span>{dateLabel(window[0])}{window[1]&&window[1]!==window[0]?' a '+dateLabel(window[1]):''} · Estimación</span></div><strong>{r.amount_minor===null?'Por confirmar':money(r.amount_minor,r.currency)}</strong></div>)}{!commitments.some(({r})=>r.direction===direction)&&<p className="qv2-note">Sin fechas confirmadas o estimadas.</p>}</div>)}<p className="qv2-note">Previsiones, no dinero cobrado ni deuda confirmada.</p></section></div>
 {bills.length>0&&<section className="qv2-panel"><div className="qv2-section-header"><h2>Facturas pendientes de comprobar</h2><button className="qv2-small" onClick={()=>navigate('inbox')}>Conciliar</button></div>{bills.slice(0,4).map(b=><div className="qv2-row" key={b.id}><CategoryIcon category={b.provider} kind="expense"/><div className="qv2-row-info"><strong>{b.provider??'Servicio'}</strong><span>{b.due_on!<today?'Vencimiento pasado':'Vence'} · {dateLabel(b.due_on)} · Pago por comprobar</span></div><strong>{money(b.amount_minor,b.currency)}</strong></div>)}<p className="qv2-note">No se suman con las previsiones, pueden corresponder al mismo servicio.</p></section>}
 <section className="qv2-panel"><div className="qv2-section-header"><h2>Presupuestos</h2><button className="qv2-small" onClick={()=>navigate('plans')}>Gestionar</button></div>{budgetList.length?budgetList.slice(0,4).map(b=>{const spent=budgetUsed(b,data.current,monthInSantoDomingo());return <div className="qv2-goal qv2-dashboard-goal" key={b.id}><strong>{b.name}</strong><p>{money(spent,b.currency)} / {money(b.limit_minor,b.currency)}</p><progress aria-label={'Uso de '+b.name} max={100} value={Math.min(100,100*spent/b.limit_minor)}/><span>{Math.round(100*spent/b.limit_minor)}% utilizado · {b.period==='monthly'?'mes':'año'}</span></div>}):<p className="qv2-empty">Configura un presupuesto vigente en Planes.</p>}</section></>;
}
function Workspace({client, session,theme,themePreference,setTheme,installState}: {client: QuantaClient; session: Session;theme:'dark'|'light';themePreference:Theme;setTheme:(theme:Theme)=>void;installState:ReturnType<typeof useInstallPwa>}) {
  const [noticePrefs,setNoticePrefs]=useState(()=>readNoticePrefs(session.user.id)),[readIds,setReadIds]=useState(()=>readNoticeIds(session.user.id));
  const [settingsTab,setSettingsTab]=useState<'general'|'accounts'|'data'|'ai'>('general');const [screen,setScreen]=useState<Screen>('overview');const [menuOpen,setMenuOpen]=useState(false);const menuButton=useRef<HTMLButtonElement>(null);const menuRef=useRef<HTMLDivElement>(null);
  const [visited,setVisited]=useState<Screen[]>(['overview']);
  const scrollPositions=useRef<Partial<Record<Screen,number>>>({});
  const gesture=useRef<SwipePoint|null>(null);
  function navigate(id:Screen){
    setMenuOpen(false);
    if(id===screen)return;
    scrollPositions.current[screen]=pageScroller().scrollTop;
    setVisited(previous=>previous.includes(id)?previous:[...previous,id]);
    setScreen(id);
  }
  useLayoutEffect(()=>{
    // The selected panel is now visible, so its scroll height is available.
    pageScroller().scrollTop=scrollPositions.current[screen]??0;
  },[screen]);
  function startSwipe(event:React.TouchEvent<HTMLElement>){
    gesture.current=null;
    if(menuOpen||confirm||manual||correction||event.touches.length!==1||window.innerWidth>760||
      !mainScreens.includes(screen)||document.getSelection()?.toString()||
      event.currentTarget.querySelector('[data-active-view="true"] [role="dialog"]'))return;
    const touch=event.touches[0];
    if(canStartSwipe(event.target,event.currentTarget,touch.clientX,window.innerWidth)){
      gesture.current={x:touch.clientX,y:touch.clientY,at:Date.now()};
    }
  }
  function finishSwipe(event:React.TouchEvent<HTMLElement>){
    const start=gesture.current;gesture.current=null;
    if(!start||event.changedTouches.length!==1||event.touches.length!==0)return;
    const touch=event.changedTouches[0];
    const destination=swipeDestination(screen,start,{x:touch.clientX,y:touch.clientY,at:Date.now()});
    if(destination)navigate(destination);
  }
  useEffect(()=>{if(!menuOpen)return;const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenuOpen(false);menuButton.current?.focus();}};const outside=(e:PointerEvent)=>{if(!menuRef.current?.contains(e.target as Node)&&!menuButton.current?.contains(e.target as Node))setMenuOpen(false)};document.addEventListener('keydown',escape);document.addEventListener('pointerdown',outside);return()=>{document.removeEventListener('keydown',escape);document.removeEventListener('pointerdown',outside)}},[menuOpen]);const [data,setData]=useState<Snapshot>(EMPTY_SNAPSHOT);
  const [error,setError]=useState('');const [loading,setLoading]=useState(true);const [busyId,setBusyId]=useState<string|null>(null);
  const [confirm,setConfirm]=useState<Evidence|null>(null);const [notice,setNotice]=useState('');const [manual,setManual]=useState(false);const [correction,setCorrection]=useState<Evidence|null>(null);
  const loadId=useRef(0); const mounted=useRef(true); const [updated,setUpdated]=useState('');
  const refresh=useCallback(async()=>{const id=++loadId.current;setLoading(true);setError('');try{const result=await loadSnapshot(client);if(mounted.current&&id===loadId.current){setData(result);setUpdated(new Date().toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit'}));}}catch(e){if(mounted.current&&id===loadId.current){setData(EMPTY_SNAPSHOT);setError(e instanceof Error?e.message:'No se pudo conectar a QUANTA.');}}finally{if(mounted.current&&id===loadId.current)setLoading(false);}},[client]);
  useEffect(()=>{mounted.current=true;void refresh();return()=>{mounted.current=false;loadId.current++;};},[refresh]);
  const alerts=useMemo(()=>createNotices(data,noticePrefs),[data,noticePrefs]);const unread=alerts.filter(a=>!readIds.includes(a.id)).length;
  const pending=data.inbox.filter(e=>e.status==='pending'||e.status==='conflict').length;
  const month=monthInSantoDomingo();const currentMonth=data.current.filter(r=>r.occurred_on.slice(0,7)===month);
  const manualCategories=[...new Set([...data.inbox.map(e=>e.suggested_category),...data.current.map(m=>m.category),'Otros','Eventos musicales'].filter((c):c is string=>Boolean(c)))].sort();
  async function saveCorrection(category:string,remember:boolean){if(!correction)return;await correctCategory(client,correction.id,category,remember);if(mounted.current){setCorrection(null);setNotice(remember?'Categoría corregida y regla aprendida.':'Categoría corregida.');await refresh();}}
  async function toggleRule(id:string,enabled:boolean){await setRuleEnabled(client,id,enabled);if(mounted.current){setNotice(enabled?'Regla activada.':'Regla pausada.');await refresh();}}
  async function addManual(p:ManualPayload){await recordManual(client,p);if(mounted.current){setManual(false);setNotice('Movimiento manual registrado sin modificar el saldo informado.');await refresh();}}
  async function updatePlan(kind:'current_accounts'|'current_budgets'|'current_goals',record:Record<string,unknown>,id?:string){await savePlan(client,kind,data.ownerId,record,id);if(mounted.current){setNotice('Plan vigente guardado.');await refresh();}}
  async function review() {if(!confirm||busyId)return;const evidence=confirm;setConfirm(null);setBusyId(evidence.id);setNotice('');try{await confirmBankNotice(client,evidence.id);if(mounted.current){setNotice('Aviso conciliado. No se modificó ningún saldo bancario.');await refresh();}}catch(e){if(mounted.current)setNotice(e instanceof Error?e.message:'No se pudo conciliar.');}finally{if(mounted.current)setBusyId(null);}}
  return <div className="qv2-shell" data-theme={theme}><header className="qv2-top"><span className="qv2-brand"><span className="qv2-logo">Q</span>QUANTA <small>2.0</small></span><div className="qv2-header-actions"><span className="qv2-secure"><ShieldCheck size={15}/> Privado</span><button aria-label="Actualizar datos" title="Actualizar datos" className="qv2-icon" onClick={()=>void refresh()} disabled={loading||busyId!==null}><RefreshCw size={19}/></button><button className="qv2-icon qv2-notification-button" aria-label="Abrir notificaciones" onClick={()=>navigate('notifications')}><Bell size={19}/>{unread>0&&<small>{Math.min(unread,99)}</small>}</button><button ref={menuButton} aria-label={menuOpen?'Cerrar menú':'Abrir menú'} aria-expanded={menuOpen} aria-controls="qv2-menu" className="qv2-icon" onClick={()=>setMenuOpen(v=>!v)}>{menuOpen?<X size={21}/>:<Menu size={21}/>}</button></div>
      {menuOpen&&<div ref={menuRef} id="qv2-menu" className="qv2-menu" aria-label="Menú y ajustes"><div className="qv2-menu-heading"><span>Explorar QUANTA</span><small>{session.user.email??'Cuenta privada'}</small></div>{navigation.filter(n=>!mainScreens.includes(n.id)&&n.id!=='archive').map(({id,label,Icon})=><button key={id} aria-current={screen===id?'page':undefined} onClick={()=>navigate(id)}><Icon size={19}/>{label}<ChevronRight size={15}/></button>)}<div className="qv2-menu-divider"/><button onClick={()=>setTheme(theme==='dark'?'light':'dark')}>{theme==='dark'?<Sun size={19}/>:<Moon size={19}/>}Cambiar a modo {theme==='dark'?'claro':'oscuro'}</button><button onClick={()=>void client.auth.signOut({scope:'local'})}><LogOut size={19}/>Cerrar sesión</button></div>}
    </header>
    <div className="qv2-layout"><nav className="qv2-nav" aria-label="Navegación principal">{navigation.filter(n=>!['settings','notifications','archive'].includes(n.id)).map(({id,label,Icon})=><button key={id} aria-current={screen===id?'page':undefined} onClick={()=>navigate(id)} className={(screen===id?'active ':'')+(!mainScreens.includes(id)?'qv2-desktop-only':'')}><Icon size={20}/><span>{label}</span>{id==='inbox'&&pending>0&&<small>{pending}</small>}</button>)}</nav>
      <main className="qv2-main" onTouchStart={startSwipe} onTouchMove={e=>{const start=gesture.current;if(e.touches.length!==1){gesture.current=null;return;}if(start){const t=e.touches[0];const dx=Math.abs(t.clientX-start.x),dy=Math.abs(t.clientY-start.y);if(dy>20&&dy>dx)gesture.current=null;}}} onTouchEnd={finishSwipe} onTouchCancel={()=>{gesture.current=null;}}><div className="qv2-page-heading"><div><p className="qv2-eyebrow">TU CENTRO FINANCIERO PERSONAL</p><h1>{navigation.find(n=>n.id===screen)?.label}</h1></div><span className="qv2-sync"><Database size={15}/>{loading?'Conectando…':error?'Sin datos':updated?'Actualizado '+updated:'Supabase'}</span></div>
      {notice&&<p role="status" className="qv2-notice">{notice}</p>}
      {error?<section className="qv2-panel"><p role="alert" className="qv2-error">{error}</p><button className="qv2-primary" onClick={()=>void refresh()}>Reintentar</button></section>:loading&&!data.ownerId?<section className="qv2-panel" role="status">Cargando tus datos de forma segura…</section>:visited.map(view=><div key={view} className="qv2-view" data-active-view={view===screen} hidden={view!==screen}><>
        {view==='overview'&&<><section className="qv2-hero"><p className="qv2-eyebrow">ESTADO FINANCIERO ACTUAL</p><h2>Una nueva etapa.</h2><p>{data.currentAccounts.some(a=>!a.archived&&a.balance_minor!==null)?'Consulta los saldos informados en Planes. No se actualizan automáticamente a partir de correos parciales.':'Tu saldo actual está pendiente de conciliación. Los ingresos y egresos del archivo no se tratan como saldo disponible.'}</p><button className="qv2-primary" onClick={()=>navigate('inbox')}>Revisar bandeja <ChevronRight size={18}/></button><button className="qv2-secondary qv2-hero-extra" onClick={()=>setManual(true)}>Registrar manualmente</button></section><div className="qv2-stat-grid"><button className="qv2-stat" onClick={()=>navigate('inbox')}><Bell size={20}/><strong>{pending}</strong><span>Avisos por conciliar</span></button><button className="qv2-stat" onClick={()=>navigate('history')}><Archive size={20}/><strong>{data.history.length}</strong><span>Movimientos históricos</span></button><div className="qv2-stat"><CheckCircle2 size={20}/><strong>{data.current.length}</strong><span>Movimientos actuales confirmados</span></div></div><div className="qv2-flow-actions"><button className="qv2-secondary" onClick={()=>navigate('income')}><TrendingUp size={18}/> Ingresos</button><button className="qv2-secondary" onClick={()=>navigate('expenses')}><TrendingDown size={18}/> Egresos</button></div><Summary rows={currentMonth} title={'Movimientos confirmados · '+month}/><BankOverview data={data} compact/><AccountOverview data={data}/><DashboardExtras data={data} navigate={navigate}/><section className="qv2-panel"><h2>Últimos movimientos conciliados</h2><MovementList rows={data.current.slice(0,10)} empty="Todavía no hay avisos contabilizados. Revisa la bandeja." /></section></>}
        {view==='inbox'&&<Inbox data={data} onConfirm={setConfirm} onCorrect={setCorrection} onToggle={toggleRule} busyId={busyId}/>}
        {view==='notifications'&&<NotificationCenter notices={alerts} settings={noticePrefs} read={readIds} onSave={p=>{setNoticePrefs(p);saveNoticePrefs(session.user.id,p)}} onRead={ids=>{setReadIds(ids);saveNoticeIds(session.user.id,ids)}} navigate={navigate}/>}
        {view==='history'&&<History data={data}/>}
        {(view==='income'||view==='expenses')&&<CurrentMovements key={view} data={data} direction={view}/>}
        {view==='settings'&&<><div className="qv2-settings-tabs" aria-label="Secciones de configuración">{([['general','General'],['accounts','Cuentas'],['data','Datos'],['ai','IA']] as const).map(([id,label])=><button key={id} aria-pressed={settingsTab===id} onClick={()=>setSettingsTab(id)}>{label}</button>)}</div>{settingsTab==='general'&&<><InstallPwa state={installState}/><FinancialPreferences data={data} settings/><section className="qv2-panel"><p className="qv2-eyebrow">PREFERENCIAS</p><h2>Apariencia y conexiones</h2><div className="qv2-row"><div className="qv2-row-info"><strong>Modo de color</strong><span>Se conserva en este dispositivo</span></div><select aria-label="Tema de apariencia" value={themePreference} onChange={e=>setTheme(e.target.value as Theme)}><option value="light">Claro</option><option value="dark">Oscuro</option><option value="system">Sistema</option></select></div><div className="qv2-row"><div className="qv2-row-info"><strong>Supabase</strong><span>Cuenta privada y movimientos conciliados</span></div><ShieldCheck size={19}/></div><div className="qv2-row"><div className="qv2-row-info"><strong>Correo bancario</strong><span>Importación automática; revisar excepciones en Conciliación</span></div><button className="qv2-small" onClick={()=>navigate('inbox')}>Ver</button></div></section></>}{settingsTab==='accounts'&&<><BankOverview data={data}/><ActivePlans data={data} onSave={updatePlan} initialTab="accounts"/></>}{settingsTab==='data'&&<><DataSettings data={data}/><section className="qv2-panel"><h2>Configuraciones anteriores</h2><p className="qv2-note">Consulta las cuentas, metas y presupuestos originales sin activar sus importes antiguos.</p><button className="qv2-secondary" onClick={()=>navigate('archive')}>Ver configuración histórica</button></section></>} {settingsTab==='ai'&&<><UsageMonitor data={data}/><AdvisorSettings configs={data.advisorConfigs} prompts={data.advisorPrompts} serverReady={import.meta.env.VITE_QUANTA_ADVISOR_ENABLED==='true'} onSave={async(provider,model,key,enabled)=>{await saveProvider(client,provider,model,key,enabled);await refresh()}} onDelete={async provider=>{await deleteProviderKey(client,provider);await refresh()}} onList={provider=>fetchProviderModels(client,provider)} onPublish={async(template,body)=>{await publishPrompt(client,template,body);await refresh()}} onActivate={async id=>{await activatePrompt(client,id);await refresh()}}/></>}</>}
        {view==='calendar'&&<CashCalendar data={data} onSave={async(record,id)=>{await saveRecurring(client,data.ownerId,record,id);await refresh();}}/>}
        {view==='advisor'&&<><FinancialPreferences data={data}/><Advisor data={data} runAnalysis={(provider,promptId,period)=>invokeAdvisor(client,{action:'analyze',provider,prompt_id:promptId,period,approved:true,request_id:crypto.randomUUID()})}
        onSave={async(provider,model,key,enabled)=>{await saveProvider(client,provider,model,key,enabled);await refresh();}}
        onDelete={async provider=>{await deleteProviderKey(client,provider);await refresh();}}
        onList={provider=>fetchProviderModels(client,provider)}
        onPublish={async(template,body)=>{await publishPrompt(client,template,body);await refresh();}}
        onActivate={async id=>{await activatePrompt(client,id);await refresh();}}/></>}
        {view==='plans'&&<ActivePlans data={data} onSave={updatePlan}/>}
        {view==='archive'&&<ArchiveView data={data}/>}
      </></div>)}
      <footer className="qv2-footer">QUANTA · Apptividades y MUSA se integrarán mediante conciliación controlada. Los datos financieros permanecen separados.</footer></main></div>
    {correction&&<CategoryModal evidence={correction} onSave={saveCorrection} onCancel={()=>setCorrection(null)}/>}
    {manual&&<ManualMovement onSave={addManual} onCancel={()=>{setManual(false);void refresh();}} categories={manualCategories}/>}
    {confirm&&<div className="qv2-modal-backdrop"><div className="qv2-modal" role="dialog" aria-modal="true" aria-labelledby="qv2-confirm-title"><h2 id="qv2-confirm-title">Confirmar movimiento</h2><p>{confirm.merchant??'Aviso bancario'} · {dateLabel(confirm.occurred_on)}</p><strong>{money(confirm.amount_minor,confirm.currency)}</strong><p>Se registrará una sola vez como movimiento confirmado. No cambiará ningún saldo de cuenta.</p><div className="qv2-modal-actions"><button className="qv2-secondary" onClick={()=>setConfirm(null)} autoFocus>Cancelar</button><button className="qv2-primary" onClick={()=>void review()}>Confirmar</button></div></div></div>}
  </div>;
}
export default function QuantaV2() {
  const installState=useInstallPwa();
  const [config]=useState(()=>{try{return {client:createQuantaClient(),error:''};}catch(e){return{client:null,error:e instanceof Error?e.message:'Configuración inválida'};}});
  const [themePreference,setTheme]=useState<Theme>(readTheme),[systemDark,setSystemDark]=useState(()=>window.matchMedia?.('(prefers-color-scheme: dark)')?.matches??true);const theme=themePreference==='system'?(systemDark?'dark':'light'):themePreference;
  useEffect(()=>{const media=window.matchMedia?.('(prefers-color-scheme: dark)');if(!media)return;const change=(e:MediaQueryListEvent)=>setSystemDark(e.matches);media.addEventListener?.('change',change);return()=>media.removeEventListener?.('change',change)},[]);
  useEffect(()=>{try{localStorage.setItem('quanta-v2-theme',themePreference)}catch{}document.querySelector('meta[name=theme-color]')?.setAttribute('content',theme==='light'?'#f4f8f7':'#0b1722')},[theme,themePreference]);
  const [session,setSession]=useState<Session|null>(null);const [loading,setLoading]=useState(true);
  useEffect(()=>{if(!config.client){setLoading(false);return;}let alive=true;const client=config.client;
    const subscription=client.auth.onAuthStateChange((_event,s)=>{if(alive){setSession(s);setLoading(false);}});
    client.auth.getSession().then(({data,error})=>{if(alive){setSession(error?null:data.session);setLoading(false);}},()=>{if(alive)setLoading(false);});
    return()=>{alive=false;subscription.data.subscription.unsubscribe();};
  },[config.client]);
  if(config.error||!config.client)return <div className="qv2-shell qv2-login"><div className="qv2-login-card"><h1>QUANTA</h1><p role="alert" className="qv2-error">{config.error}</p></div></div>;
  if(loading)return <div className="qv2-shell qv2-login" role="status">Comprobando sesión…</div>;
  return session?<Workspace client={config.client} session={session} key={session.user.id} theme={theme} themePreference={themePreference} setTheme={setTheme} installState={installState}/>:<Login client={config.client} theme={theme}/>;
}
