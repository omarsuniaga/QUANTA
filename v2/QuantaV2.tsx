import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Activity, Archive, Lightbulb, CalendarDays, ArrowDownLeft, ArrowUpRight, Bell, CheckCircle2, ChevronRight, CircleAlert, Database, LogOut, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { createQuantaClient, loadSnapshot, confirmBankNotice, savePlan, recordManual, correctCategory, setRuleEnabled, publishPrompt, activatePrompt, invokeAdvisor, saveProvider, deleteProviderKey, fetchProviderModels, saveRecurring, type QuantaClient } from './repository';
import { EMPTY_SNAPSHOT, labelStatus, evidenceExplanation, money, monthInSantoDomingo, monthlyTrend, totalsByCurrency, type Evidence, type Movement, type Snapshot, type AdvisorProvider } from './model';
import ActivePlans from './ActivePlans';
import Advisor from './Advisor';
import CashCalendar from './CashCalendar';
import InvoicePanel from './InvoicePanel';
import {LearningPanel,CategoryModal} from './LearningPanel';
import ManualMovement, {type ManualPayload} from './ManualMovement';
import './quanta.css';

type Screen = 'overview' | 'inbox' | 'history' | 'plans' | 'calendar' | 'advisor' | 'archive';
const navigation = [
  { id: 'overview', label: 'Panorama', Icon: Activity },
  { id: 'inbox', label: 'Conciliación', Icon: Bell },
  { id: 'history', label: 'Historial', Icon: Archive },
  { id: 'plans', label: 'Planes', Icon: Wallet },
  { id: 'calendar', label: 'Calendario', Icon: CalendarDays },
  { id: 'advisor', label: 'Asesor', Icon: Lightbulb },
  { id: 'archive', label: 'Archivo', Icon: Database }
] as const;
function dateLabel(value: string | null) {
  if (!value) return 'Sin fecha';
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return value;
  const date = new Date(day + 'T12:00:00Z');
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'America/Santo_Domingo' }).format(date);
}
function Login({ client }: { client: QuantaClient }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setErr('');
    try {
      const res = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (res.error) throw res.error;
    } catch { setErr('No pudimos iniciar sesión. Verifica tu cuenta de Supabase autorizada.'); }
    finally { setBusy(false); setPassword(''); }
  }
  return <div className="qv2-shell qv2-login"><div className="qv2-login-card"><span className="qv2-brand"><span className="qv2-logo">Q</span> QUANTA <small>2.0</small></span><p className="qv2-eyebrow">FINANZAS PERSONALES</p><h1>Tu dinero, con claridad.</h1><p>Inicia sesión con tu cuenta autorizada. Tus registros se conservan en un espacio privado.</p>
    <form onSubmit={submit}><label>Correo electrónico<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label><label>Contraseña<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {err && <p role="alert" className="qv2-error">{err}</p>}<button className="qv2-primary" disabled={busy}>{busy ? 'Conectando…' : 'Entrar a QUANTA'}</button></form>
    <span className="qv2-secure"><ShieldCheck size={17} /> Acceso personal · Sin registro automático</span></div></div>;
}
function MovementList({ rows, empty }: { rows: Movement[]; empty: string }) {
  if (!rows.length) return <div className="qv2-empty">{empty}</div>;
  return <div className="qv2-list">{rows.map(r => <div className="qv2-row" key={r.id}>
    <div className={'qv2-movement-icon ' + (r.kind === 'income' ? 'incoming' : 'outgoing')}>{r.kind === 'income' ? <ArrowDownLeft size={18}/> : <ArrowUpRight size={18}/>}</div>
    <div className="qv2-row-info"><strong>{r.description || 'Movimiento'}</strong><span>{dateLabel(r.occurred_on)} · {r.category ?? (/^[A-Za-z0-9]{20}$/.test(r.category_id??'')?'Categoría del archivo':r.category_id) ?? 'Sin categoría'}{r.account_reference_unmatched ? ' · Cuenta histórica sin vínculo' : ''}</span></div>
    <strong className={r.kind === 'income' ? 'qv2-positive' : ''}>{r.kind === 'income' ? '+' : '−'}{money(r.amount_minor,r.currency)}</strong>
  </div>)}</div>;
}
function Summary({rows, title}: {rows: Movement[]; title: string}) {
  const totals=totalsByCurrency(rows);
  return <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">FLUJO REGISTRADO</p><h2>{title}</h2></div></div>
    {Object.entries(totals).length ? <div className="qv2-summary-grid">{Object.entries(totals).map(([currency,t]) => <div key={currency} className="qv2-currency"><span>{currency} · {t.count} movimientos</span><div className="qv2-number"><span>Ingresos</span><strong className="qv2-positive">{money(t.income,currency)}</strong></div><div className="qv2-number"><span>Salidas</span><strong>{money(t.outflow,currency)}</strong></div><div className="qv2-number qv2-net"><span>Flujo neto registrado</span><strong>{money(t.income-t.outflow,currency)}</strong></div></div>)}</div> : <div className="qv2-empty">Aún no hay movimientos confirmados en este período.</div>}
    <p className="qv2-note">Es un flujo parcial de operaciones registradas, no un saldo bancario ni una estimación de dinero disponible. No se suman monedas diferentes.</p>
  </section>;
}
function History({ data }: { data: Snapshot }) {
  const currencies=useMemo(()=>[...new Set(data.history.map(r=>r.currency))].sort(),[data.history]);
  const [currency,setCurrency]=useState('DOP'); const selected=currencies.includes(currency) ? currency : currencies[0] ?? 'DOP';
  const trend=useMemo(()=>monthlyTrend(data.history,selected),[data.history,selected]);
  const [search,setSearch]=useState(''); const [limit,setLimit]=useState(35);
  const filtered=data.history.filter(r=>r.currency===selected && (r.description+' '+(r.category_id??'')).toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  return <><section className="qv2-callout"><Archive size={22}/><div><strong>Archivo de Firebase</strong><p>Registros históricos importados. Los saldos de esa época no representan tu situación actual; los meses ausentes no significan que no hubo actividad.</p></div></section>
    <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">TENDENCIAS</p><h2>Ingresos y gastos por mes</h2></div><label className="qv2-inline-label">Moneda<select value={selected} onChange={e=>setCurrency(e.target.value)}>{(currencies.length? currencies:['DOP']).map(c=><option key={c}>{c}</option>)}</select></label></div>
    {trend.length ? <div className="qv2-chart"><ResponsiveContainer width="100%" height={260}><BarChart data={trend} margin={{left:0,right:8,top:8,bottom:0}}><CartesianGrid stroke="#243648" strokeDasharray="4 4" vertical={false}/><XAxis dataKey="month" tick={{fill:'#a9bac7',fontSize:12}}/><YAxis tick={{fill:'#a9bac7',fontSize:11}} width={70}/><Tooltip formatter={(v: number)=>money(Math.round(v*100),selected)} contentStyle={{background:'#122332',border:'1px solid #325064',borderRadius:12}}/><Legend/><Bar dataKey="income" name="Ingresos" fill="#35d3a4" radius={[4,4,0,0]}/><Bar dataKey="expense" name="Gastos" fill="#e3b467" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div>:<div className="qv2-empty">No hay historia para esta moneda.</div>}
    <p className="qv2-note">{data.history.length} movimientos del archivo. Se conservan las fechas y los importes originales.</p></section><Summary rows={data.history.filter(r=>r.currency===selected)} title="Totales históricos"/>
    <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">DETALLE</p><h2>Movimientos históricos</h2></div><input aria-label="Buscar historial" placeholder="Buscar concepto…" value={search} onChange={e=>{setSearch(e.target.value);setLimit(35);}} /></div><MovementList rows={filtered.slice(0,limit)} empty="No hay registros que coincidan." />{filtered.length>limit && <button className="qv2-secondary" onClick={()=>setLimit(x=>x+35)}>Ver más ({filtered.length-limit})</button>}</section></>;
}
function Inbox({data, onConfirm, onCorrect, onToggle, busyId}: {data: Snapshot; onConfirm: (e: Evidence)=>void; onCorrect:(e:Evidence)=>void; onToggle:(id:string,enabled:boolean)=>Promise<void>; busyId: string|null}) {
  const [filter,setFilter]=useState('pending');const [limit,setLimit]=useState(30);
  const visible=data.inbox.filter(e=>filter==='all'||(filter==='pending'?(e.status==='pending'||e.status==='conflict'):e.status===filter));
  function title(e: Evidence) { return e.merchant || e.bank || 'Aviso financiero'; }
  return <><div className="qv2-callout"><CircleAlert size={22}/><div><strong>La bandeja no es un saldo</strong><p>Los avisos claros se registran automáticamente. Solo necesitas revisar las excepciones. Facturas pendientes, rechazos y duplicados no se cuentan como gastos.</p></div></div>
    <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">IMPORTACIÓN AUTOMÁTICA</p><h2>Bandeja financiera</h2></div><select aria-label="Filtrar avisos" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(30);}}><option value="pending">Pendientes y conflictos</option><option value="linked">Conciliados</option><option value="rejected">Rechazados</option><option value="duplicate">Duplicados</option><option value="all">Todos</option></select></div>
    <div className="qv2-list">{visible.slice(0,limit).map(e=><div className="qv2-row qv2-evidence" key={e.id}><div className="qv2-row-info"><strong>{title(e)}</strong><span>{dateLabel(e.occurred_on)} · {e.bank ?? ({provider_invoice:'Factura',provider_receipt:'Recibo',provider_evidence:'Evidencia',bank_notice:'Aviso bancario'} as Record<string,string>)[e.record_kind] ?? 'Evidencia'}</span><small className={'qv2-badge '+e.status}>{labelStatus(e.status)}{(e.effective_category??e.suggested_category) ? ' · '+(e.effective_category??e.suggested_category) : ''}</small>{evidenceExplanation(e.decision_reason??e.review_reason,e.source_status)&&<span>{evidenceExplanation(e.decision_reason??e.review_reason,e.source_status)}</span>}</div><div className="qv2-evidence-right"><strong>{money(e.amount_minor,e.currency)}</strong>{e.can_confirm && <button className="qv2-small" disabled={busyId!==null} onClick={()=>onConfirm(e)}>{busyId===e.id?'Validando…':'Confirmar'}</button>}{e.can_learn&&<button className="qv2-small" onClick={()=>onCorrect(e)}>Categorizar</button>}</div></div>)}</div>{!visible.length&&<div className="qv2-empty">No hay avisos en este filtro.</div>}{visible.length>limit&&<button className="qv2-secondary" onClick={()=>setLimit(x=>x+30)}>Ver más ({visible.length-limit})</button>}</section><InvoicePanel invoices={data.invoices??[]}/><LearningPanel rules={data.rules??[]} onToggle={onToggle}/></>;
}
function ArchiveView({ data }: {data: Snapshot}) {
  return <><section className="qv2-callout"><Archive size={22}/><div><strong>Configuraciones originales conservadas</strong><p>Estas cuentas, metas y presupuestos pertenecen al archivo. No se activan automáticamente en el ciclo financiero actual.</p></div></section>
    <section className="qv2-panel"><h2>Cuentas históricas</h2><div className="qv2-list">{data.accounts.map(a=><div className="qv2-row" key={a.id}><div className="qv2-row-info"><strong>{a.name}</strong><span>{a.institution??a.account_type} · {a.snapshot_at?dateLabel(a.snapshot_at):'Fecha no disponible'}{a.excluded_from_total?' · Excluida del total histórico':''}</span></div><strong>{a.balance_snapshot!==null?money(Math.round(Number(a.balance_snapshot)*100),a.currency):'—'}</strong></div>)}</div></section>
    <section className="qv2-panel"><h2>Presupuestos históricos</h2><div className="qv2-list">{data.budgets.map(b=><div className="qv2-row" key={b.id}><div className="qv2-row-info"><strong>{b.name??b.category_id}</strong><span>{b.period==='monthly'?'Mensual':b.period==='yearly'?'Anual':'Período no especificado'}</span></div><strong>{money(b.amount_minor,b.currency)}</strong></div>)}</div></section>
    <section className="qv2-panel"><h2>Metas de ahorro históricas</h2><div className="qv2-goals">{data.goals.map(g=>{const p=g.target_minor&&g.saved_minor!==null?Math.round(100*g.saved_minor/g.target_minor):0;return <article className="qv2-goal" key={g.id}><strong>{g.name}</strong><p>{money(g.saved_minor,g.currency)} / {money(g.target_minor,g.currency)}</p><progress max={100} value={Math.min(100,Math.max(0,p))}/><span>{p}% · {g.due_date?dateLabel(g.due_date):'Sin fecha límite'}</span></article>})}</div></section></>;
}
function Workspace({client, session}: {client: QuantaClient; session: Session}) {
  const [screen,setScreen]=useState<Screen>('overview');const [data,setData]=useState<Snapshot>(EMPTY_SNAPSHOT);
  const [error,setError]=useState('');const [loading,setLoading]=useState(true);const [busyId,setBusyId]=useState<string|null>(null);
  const [confirm,setConfirm]=useState<Evidence|null>(null);const [notice,setNotice]=useState('');const [manual,setManual]=useState(false);const [correction,setCorrection]=useState<Evidence|null>(null);
  const loadId=useRef(0); const mounted=useRef(true); const [updated,setUpdated]=useState('');
  const refresh=useCallback(async()=>{const id=++loadId.current;setLoading(true);setError('');try{const result=await loadSnapshot(client);if(mounted.current&&id===loadId.current){setData(result);setUpdated(new Date().toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit'}));}}catch(e){if(mounted.current&&id===loadId.current){setData(EMPTY_SNAPSHOT);setError(e instanceof Error?e.message:'No se pudo conectar a QUANTA.');}}finally{if(mounted.current&&id===loadId.current)setLoading(false);}},[client]);
  useEffect(()=>{mounted.current=true;void refresh();return()=>{mounted.current=false;loadId.current++;};},[refresh]);
  const pending=data.inbox.filter(e=>e.status==='pending'||e.status==='conflict').length;
  const month=monthInSantoDomingo();const currentMonth=data.current.filter(r=>r.occurred_on.slice(0,7)===month);
  const manualCategories=[...new Set([...data.inbox.map(e=>e.suggested_category),...data.current.map(m=>m.category),'Otros','Eventos musicales'].filter((c):c is string=>Boolean(c)))].sort();
  async function saveCorrection(category:string,remember:boolean){if(!correction)return;await correctCategory(client,correction.id,category,remember);if(mounted.current){setCorrection(null);setNotice(remember?'Categoría corregida y regla aprendida.':'Categoría corregida.');await refresh();}}
  async function toggleRule(id:string,enabled:boolean){await setRuleEnabled(client,id,enabled);if(mounted.current){setNotice(enabled?'Regla activada.':'Regla pausada.');await refresh();}}
  async function addManual(p:ManualPayload){await recordManual(client,p);if(mounted.current){setManual(false);setNotice('Movimiento manual registrado sin modificar el saldo informado.');await refresh();}}
  async function updatePlan(kind:'current_accounts'|'current_budgets'|'current_goals',record:Record<string,unknown>,id?:string){await savePlan(client,kind,data.ownerId,record,id);if(mounted.current){setNotice('Plan vigente guardado.');await refresh();}}
  async function review() {if(!confirm||busyId)return;const evidence=confirm;setConfirm(null);setBusyId(evidence.id);setNotice('');try{await confirmBankNotice(client,evidence.id);if(mounted.current){setNotice('Aviso conciliado. No se modificó ningún saldo bancario.');await refresh();}}catch(e){if(mounted.current)setNotice(e instanceof Error?e.message:'No se pudo conciliar.');}finally{if(mounted.current)setBusyId(null);}}
  return <div className="qv2-shell"><header className="qv2-top"><span className="qv2-brand"><span className="qv2-logo">Q</span>QUANTA <small>2.0</small></span><div className="qv2-header-actions"><span className="qv2-secure"><ShieldCheck size={15}/> Privado</span><button aria-label="Actualizar datos" title="Actualizar datos" className="qv2-icon" onClick={()=>void refresh()} disabled={loading||busyId!==null}><RefreshCw size={19}/></button><button aria-label="Cerrar sesión" title="Cerrar sesión" className="qv2-icon" onClick={()=>void client.auth.signOut({scope:'local'})}><LogOut size={19}/></button></div></header>
    <div className="qv2-layout"><aside className="qv2-nav" aria-label="Navegación">{navigation.map(({id,label,Icon})=><button key={id} aria-current={screen===id?'page':undefined} onClick={()=>setScreen(id)} className={screen===id?'active':''}><Icon size={20}/><span>{label}</span>{id==='inbox'&&pending>0&&<small>{pending}</small>}</button>)}</aside>
      <main className="qv2-main"><div className="qv2-page-heading"><div><p className="qv2-eyebrow">TU CENTRO FINANCIERO PERSONAL</p><h1>{navigation.find(n=>n.id===screen)?.label}</h1></div><span className="qv2-sync"><Database size={15}/>{loading?'Conectando…':error?'Sin datos':updated?'Actualizado '+updated:'Supabase'}</span></div>
      {notice&&<p role="status" className="qv2-notice">{notice}</p>}
      {error?<section className="qv2-panel"><p role="alert" className="qv2-error">{error}</p><button className="qv2-primary" onClick={()=>void refresh()}>Reintentar</button></section>:loading&&!data.ownerId?<section className="qv2-panel" role="status">Cargando tus datos de forma segura…</section>:<>
        {screen==='overview'&&<><section className="qv2-hero"><p className="qv2-eyebrow">ESTADO FINANCIERO ACTUAL</p><h2>Una nueva etapa.</h2><p>{data.currentAccounts.some(a=>!a.archived&&a.balance_minor!==null)?'Consulta los saldos informados en Planes. No se actualizan automáticamente a partir de correos parciales.':'Tu saldo actual está pendiente de conciliación. Los ingresos y egresos del archivo no se tratan como saldo disponible.'}</p><button className="qv2-primary" onClick={()=>setScreen('inbox')}>Revisar bandeja <ChevronRight size={18}/></button><button className="qv2-secondary qv2-hero-extra" onClick={()=>setManual(true)}>Registrar manualmente</button></section><div className="qv2-stat-grid"><button className="qv2-stat" onClick={()=>setScreen('inbox')}><Bell size={20}/><strong>{pending}</strong><span>Avisos por conciliar</span></button><button className="qv2-stat" onClick={()=>setScreen('history')}><Archive size={20}/><strong>{data.history.length}</strong><span>Movimientos históricos</span></button><div className="qv2-stat"><CheckCircle2 size={20}/><strong>{data.current.length}</strong><span>Movimientos actuales confirmados</span></div></div><Summary rows={currentMonth} title={'Movimientos confirmados · '+month}/><section className="qv2-panel"><h2>Últimos movimientos conciliados</h2><MovementList rows={data.current.slice(0,10)} empty="Todavía no hay avisos contabilizados. Revisa la bandeja." /></section></>}
        {screen==='inbox'&&<Inbox data={data} onConfirm={setConfirm} onCorrect={setCorrection} onToggle={toggleRule} busyId={busyId}/>}
        {screen==='history'&&<History data={data}/>}
        {screen==='calendar'&&<CashCalendar data={data} onSave={async(record,id)=>{await saveRecurring(client,data.ownerId,record,id);await refresh();}}/>}
        {screen==='advisor'&&<Advisor data={data} runAnalysis={(provider,promptId,period)=>invokeAdvisor(client,{action:'analyze',provider,prompt_id:promptId,period,approved:true,request_id:crypto.randomUUID()})}
        onSave={async(provider,model,key,enabled)=>{await saveProvider(client,provider,model,key,enabled);await refresh();}}
        onDelete={async provider=>{await deleteProviderKey(client,provider);await refresh();}}
        onList={provider=>fetchProviderModels(client,provider)}
        onPublish={async(template,body)=>{await publishPrompt(client,template,body);await refresh();}}
        onActivate={async id=>{await activatePrompt(client,id);await refresh();}}/>}
        {screen==='plans'&&<ActivePlans data={data} onSave={updatePlan}/>}
        {screen==='archive'&&<ArchiveView data={data}/>}
      </>}
      <footer className="qv2-footer">QUANTA · Apptividades y MUSA se integrarán mediante conciliación controlada. Los datos financieros permanecen separados.</footer></main></div>
    {correction&&<CategoryModal evidence={correction} onSave={saveCorrection} onCancel={()=>setCorrection(null)}/>}
    {manual&&<ManualMovement onSave={addManual} onCancel={()=>{setManual(false);void refresh();}} categories={manualCategories}/>}
    {confirm&&<div className="qv2-modal-backdrop"><div className="qv2-modal" role="dialog" aria-modal="true" aria-labelledby="qv2-confirm-title"><h2 id="qv2-confirm-title">Confirmar movimiento</h2><p>{confirm.merchant??'Aviso bancario'} · {dateLabel(confirm.occurred_on)}</p><strong>{money(confirm.amount_minor,confirm.currency)}</strong><p>Se registrará una sola vez como movimiento confirmado. No cambiará ningún saldo de cuenta.</p><div className="qv2-modal-actions"><button className="qv2-secondary" onClick={()=>setConfirm(null)} autoFocus>Cancelar</button><button className="qv2-primary" onClick={()=>void review()}>Confirmar</button></div></div></div>}
  </div>;
}
export default function QuantaV2() {
  const [config]=useState(()=>{try{return {client:createQuantaClient(),error:''};}catch(e){return{client:null,error:e instanceof Error?e.message:'Configuración inválida'};}});
  const [session,setSession]=useState<Session|null>(null);const [loading,setLoading]=useState(true);
  useEffect(()=>{if(!config.client){setLoading(false);return;}let alive=true;const client=config.client;
    const subscription=client.auth.onAuthStateChange((_event,s)=>{if(alive){setSession(s);setLoading(false);}});
    client.auth.getSession().then(({data,error})=>{if(alive){setSession(error?null:data.session);setLoading(false);}},()=>{if(alive)setLoading(false);});
    return()=>{alive=false;subscription.data.subscription.unsubscribe();};
  },[config.client]);
  if(config.error||!config.client)return <div className="qv2-shell qv2-login"><div className="qv2-login-card"><h1>QUANTA</h1><p role="alert" className="qv2-error">{config.error}</p></div></div>;
  if(loading)return <div className="qv2-shell qv2-login" role="status">Comprobando sesión…</div>;
  return session?<Workspace client={config.client} session={session} key={session.user.id}/>:<Login client={config.client}/>;
}
