import React from 'react';

export default function SnapshotStatus({error, unavailable, loading, hasData, sessionError=false, signingOut=false, onRetry, onReenter}:{
  error:string; unavailable:string[]; loading:boolean; hasData:boolean; sessionError?:boolean; signingOut?:boolean; onRetry:()=>void; onReenter?:()=>void
}) {
  if (!hasData || (!error && unavailable.length===0)) return null;
  const message=error
    ? error + ' Mostramos los últimos datos cargados; pueden estar desactualizados.'
    : 'No se pudo cargar: ' + unavailable.join(', ') + '. Lo demás está disponible, pero esas secciones pueden aparecer vacías o desactualizadas.';
  return <section className="qv2-panel">
    <p role="alert" className="qv2-error">{message}</p>
    <button className="qv2-secondary" disabled={loading||signingOut} onClick={onRetry}>{loading?'Reintentando…':'Reintentar'}</button>
    {sessionError&&onReenter&&<button className="qv2-secondary" disabled={signingOut} onClick={onReenter}>{signingOut?'Cerrando sesión…':'Volver a entrar'}</button>}
  </section>;
}
