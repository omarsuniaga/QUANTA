import React,{useState} from 'react';
import Dialog from './Dialog';
import {money,parseMinor,todayInSantoDomingo,validMovementDate,validMinor,similarBankMovements,type Movement,type TransactionRevision} from './model';
import type {CorrectionPayload,EditMovementPayload} from './repository';

function historyAmount(values:Record<string,unknown>){try{return money(validMinor(values.amount_minor),typeof values.currency==='string'?values.currency:null)}catch{return '—';}}
function historyCategory(values:Record<string,unknown>){return typeof values.category==='string'&&values.category.trim()?values.category:'Por clasificar';}

export function MovementHistory({rows}:{rows:TransactionRevision[]}){
 return <details className="qv2-filter-details"><summary>Revisiones ({rows.length})</summary>
 {rows.length===0?<p className="qv2-note">Sin correcciones registradas.</p>:rows.slice().sort((a,b)=>b.revision-a.revision).map(r=><div className="qv2-panel" key={r.id}>
 <strong>#{r.revision} · {r.action==='edit'?'Edición':r.action==='void'?'Anulación':'Restauración'}</strong>
 <p>{r.created_at.slice(0,10)} · {r.reason}</p>
 <p>Antes: {historyAmount(r.before_values)} · {String(r.before_values.occurred_on??'')} · {String(r.before_values.description??'')} · {String(r.before_values.kind??'')} · {String(r.before_values.status??'')} · {historyCategory(r.before_values)}</p>
 <p>Después: {historyAmount(r.after_values)} · {String(r.after_values.occurred_on??'')} · {String(r.after_values.description??'')} · {String(r.after_values.kind??'')} · {String(r.after_values.status??'')} · {historyCategory(r.after_values)}</p>
 </div>)}</details>;
}
export default function MovementCorrections({movement,revisions,action,existing=[],onSave,onCancel}:{movement:Movement;existing?:Movement[];revisions:TransactionRevision[];action:'edit'|'void'|'restore';onSave:(action:'edit'|'void'|'restore',payload:CorrectionPayload|EditMovementPayload)=>Promise<void>;onCancel:()=>void}){
 const [kind,setKind]=useState(movement.kind),[date,setDate]=useState(movement.occurred_on),[amount,setAmount]=useState((movement.amount_minor/100).toFixed(2)),[currency,setCurrency]=useState(movement.currency),[description,setDescription]=useState(movement.description),[category,setCategory]=useState(movement.category??''),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [acceptedMatchKey,setAcceptedMatchKey]=useState<string|null>(null);
 let matches:Movement[]=[];
 if(movement.source==='manual'&&action!=='void'){
  try{matches=similarBankMovements(existing.filter(m=>m.id!==movement.id),kind,date,action==='restore'?validMinor(movement.amount_minor):parseMinor(amount),currency);}catch{}
 }
 // Acceptance applies to this proposed correction and the exact candidates reviewed.
 const matchKey=JSON.stringify([kind,date,amount,currency,matches.map(m=>[m.id,m.occurred_on,m.amount_minor,m.currency,m.kind]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);
 const accepted=acceptedMatchKey===matchKey;
 const label=action==='edit'?'Editar':action==='void'?'Anular':'Restaurar';
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy)return;
  try{if(reason.trim().length<3||reason.trim().length>200)throw new Error('Indica un motivo de 3 a 200 caracteres.');
   if(movement.revision===undefined||!['manual','gmail'].includes(movement.source??'')||(action==='edit'&&movement.source!=='manual'))throw new Error('No se permite esta corrección.');
   const base={p_id:movement.id,p_revision:movement.revision,p_reason:reason.trim()};
   let payload:CorrectionPayload|EditMovementPayload=base;
   if(action==='edit'){
    const minor=parseMinor(amount);
    if(minor<=0||!validMovementDate(date)||!description.trim())throw new Error('Revisa importe, concepto y fecha (desde el 01/01/2000 hasta hoy).');
    payload={...base,p_kind:kind,p_date:date,p_amount_minor:minor,p_currency:currency,p_description:description.trim(),p_category:category.trim()||null};
   }
   if(matches.length&&!accepted)throw new Error('Revisa la posible coincidencia y confirma si corresponde registrar otro movimiento.');
   setBusy(true);setError('');await onSave(action,payload);
  }catch(e){setError(e instanceof Error?e.message:'No se pudo corregir.');}finally{setBusy(false);}
 }
 return <Dialog title={label+' movimiento'} onClose={onCancel} busy={busy}><p>{movement.description} · {money(movement.amount_minor,movement.currency)} · {movement.occurred_on}</p>
 <p className="qv2-note">{action==='void'?'Se excluye de los totales. La evidencia permanece vinculada.':action==='restore'?'Volverá a contar en los totales.':'Quedará una revisión con valores anteriores y nuevos.'} No cambia saldos informados.</p>
 <form className="qv2-form" onSubmit={submit}>
 {action==='edit'&&<><label>Tipo<select value={kind} onChange={e=>setKind(e.target.value)}><option value="income">Ingreso</option><option value="expense">Gasto</option><option value="withdrawal">Retiro</option><option value="refund">Reembolso</option><option value="transfer">Transferencia propia</option></select></label><label>Fecha<input type="date" min="2000-01-01" max={todayInSantoDomingo()} required value={date} onChange={e=>setDate(e.target.value)}/></label><label>Moneda<select value={currency} onChange={e=>setCurrency(e.target.value)}><option>DOP</option><option>USD</option></select></label><label>Importe<input inputMode="decimal" required value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Concepto<input maxLength={160} required value={description} onChange={e=>setDescription(e.target.value)}/></label><label>Categoría<input maxLength={100} value={category} onChange={e=>setCategory(e.target.value)}/></label></>}
 {matches.length>0&&<div role="status"><p>Posible coincidencia bancaria (mismo tipo, moneda e importe, hasta dos días de diferencia):</p><ul>{matches.map(m=><li key={m.id}>{m.description} · {m.occurred_on} · {money(m.amount_minor,m.currency)}</li>)}</ul><label className="qv2-checkbox"><input type="checkbox" checked={accepted} onChange={e=>setAcceptedMatchKey(e.target.checked?matchKey:null)}/> Confirmo que es un movimiento distinto</label></div>}
 <label>Motivo<input autoFocus required minLength={3} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></label>
 {error&&<p role="alert" className="qv2-error">{error}</p>}
 <div className="qv2-modal-actions"><button className="qv2-secondary" type="button" disabled={busy} onClick={onCancel}>Cancelar</button><button className="qv2-primary" disabled={busy}>{busy?'Guardando…':label}</button></div></form>
 <MovementHistory rows={revisions}/>
 </Dialog>;
}
