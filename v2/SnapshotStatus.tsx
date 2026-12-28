import React from 'react';

export default function SnapshotStatus({error, unavailable, loading, hasData, onRetry}:{
  error:string; unavailable:string[]; loading:boolean; hasData:boolean; onRetry:()=>void
}) {
  if (!hasData || (!error && unavailable.length===0)) return null;
  const message=error
    ? error + ' Mostramos los últimos datos cargados; pueden estar desactualizados.'
    : 'No se pudo cargar: ' + unavailable.join(', ') + '. Lo demás está disponible, pero esas secciones pueden aparecer vacías o desactualizadas.';
  return <section className="qv2-panel">
    <p role="alert" className="qv2-error">{message}</p>
    <button className="qv2-secondary" disabled={loading} onClick={onRetry}>Reintentar</button>
  </section>;
}
