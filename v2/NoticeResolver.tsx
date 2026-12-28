import React,{useState} from 'react';
import Dialog from './Dialog';
import {money,type Evidence,type Movement} from './model';
import type {NoticeResolution} from './repository';

const actions=[['expense','Registrar como gasto'],['income','Registrar como ingreso'],['withdrawal','Registrar como retiro'],['refund','Registrar como reembolso'],['transfer','Registrar como transferencia propia'],['match_manual','Vincular a movimiento manual'],['match_bank','Marcar duplicado de movimiento bancario'],['reject','Rechazar aviso']] as const;
export default function NoticeResolver({evidence,movements,notices=[],onSave,onCancel}:{evidence:Evidence;movements:Movement[];notices?:Evidence[];onSave:(payload:NoticeResolution)=>Promise<void>;onCancel:()=>void}){
 const [action,setAction]=useState(evidence.status==='rejected'?'undo_reject':''),[movementId,setMovementId]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const match=action==='match_manual'||action==='match_bank';
 const amount=evidence.amount_minor===null?null:evidence.amount_minor+(evidence.extra_fee_minor??0);
 const similar=movements.filter(m=>m.currency===evidence.currency&&m.amount_minor===amount&&Math.abs(Date.parse(m.occurred_on)-Date.parse(evidence.occurred_on??''))<=2*86400000);
 const eligible=similar.filter(m=>action==='match_manual'?m.source==='manual'&&!m.bank&&m.status!=='void':m.source==='gmail'||(m.source==='manual'&&!!m.bank));
 // Mirror the RPC's bank type normalization; unknown types are not silently reclassified.
 const noticeKind=evidence.kind==='cash_withdrawal'?'withdrawal':evidence.kind;
 const knownKind=noticeKind&&['income','expense','withdrawal','refund','transfer'].includes(noticeKind)?noticeKind:null;
 const candidates=eligible.filter(m=>(!knownKind||m.kind===knownKind)&&(!(evidence.extra_fee_minor??0)||m.kind==='withdrawal'));
 const typeMismatch=eligible.some(m=>!candidates.includes(m));
 const similarNotices=notices.filter(n=>n.id!==evidence.id&&n.record_kind==='bank_notice'&&n.source_status==='approved'&&n.currency===evidence.currency&&n.occurred_on===evidence.occurred_on&&n.amount_minor!==null&&n.amount_minor+(n.extra_fee_minor??0)===amount);
 const distinct=!match&&!['reject','undo_reject'].includes(action)&&(similar.length>0||similarNotices.length>0);
 const [compared,setCompared]=useState(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy)return;
  if(!action||reason.trim().length<3||reason.trim().length>200||(match&&!candidates.some(m=>m.id===movementId))||(distinct&&!compared)){setError('Selecciona la decisión y, si corresponde, el movimiento. Indica un motivo de 3 a 200 caracteres.');return;}
  setBusy(true);setError('');try{await onSave({p_evidence_id:evidence.id,p_action:action,p_movement_id:match?movementId:null,p_reason:reason.trim()});}catch(e){setError(e instanceof Error?e.message:'No se resolvió el aviso.');}finally{setBusy(false);}
 }
 return <Dialog title="Resolver aviso" onClose={onCancel} busy={busy}>
 <p>{evidence.merchant??'Aviso bancario'} · {evidence.bank??'Banco sin identificar'} · {evidence.occurred_on??'Sin fecha'} · {money(evidence.amount_minor,evidence.currency)}</p>
 {evidence.extra_fee_minor? <p>Comisión incluida al registrar un retiro: {money(evidence.extra_fee_minor,evidence.currency)}. Total {money(amount,evidence.currency)}.</p>:null}
 {(similar.length>0||similarNotices.length>0)&&<section aria-label="Posibles coincidencias"><h3>Compara antes de resolver</h3><ul>{similar.map(m=><li key={m.id}>{m.description} · {m.occurred_on} · {m.kind} · {money(m.amount_minor,m.currency)}{m.status==='void'?' (anulado)':''}</li>)}{similarNotices.map(n=><li key={n.id}>{n.merchant??'Aviso'} · {n.bank??''} · {n.occurred_on} · {money(n.amount_minor,n.currency)} · {n.status}</li>)}</ul></section>}
 <form onSubmit={submit} className="qv2-form"><label>Decisión<select autoFocus required value={action} onChange={e=>{setAction(e.target.value);setMovementId('');setCompared(false)}}>{evidence.status==='rejected'?<option value="undo_reject">Deshacer rechazo</option>:<><option value="">Selecciona una decisión</option>{actions.map(([value,label])=><option key={value} value={value}>{label}</option>)}</>}</select></label>
 {match&&<label>Comparar con movimiento<select required value={movementId} onChange={e=>setMovementId(e.target.value)}><option value="">Selecciona el movimiento</option>{candidates.map(m=><option key={m.id} value={m.id}>{m.occurred_on} · {m.description} · {money(m.amount_minor,m.currency)} · {m.kind}</option>)}</select></label>}
 {match&&typeMismatch&&<p className="qv2-note">El tipo no coincide. Si ya lo anotaste, rechaza el aviso.</p>}
 {match&&movementId&&<p className="qv2-note">Comprueba ambas operaciones. No se sumará otro gasto ni ingreso.</p>}
 {distinct&&action&&<label className="qv2-checkbox"><input type="checkbox" checked={compared} onChange={e=>setCompared(e.target.checked)}/> He comparado las coincidencias y confirmo que es una operación distinta.</label>}{action==='transfer'&&<p className="qv2-note">Solo transferencias entre tus propias cuentas. Si enviaste dinero a otra persona, regístralo como gasto.</p>}
 {action==='refund'&&<p className="qv2-note">Se resta de los egresos, no es ingreso.</p>}
 <label>Motivo<input required minLength={3} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></label>
 {error&&<p role="alert" className="qv2-error">{error}</p>}
 <div className="qv2-modal-actions"><button type="button" className="qv2-secondary" disabled={busy} onClick={onCancel}>Cancelar</button><button className="qv2-primary" disabled={busy}>{busy?'Resolviendo…':'Guardar decisión'}</button></div></form></Dialog>;
}
