import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
const env=(import.meta as ImportMeta & {env:Record<string,string|undefined>}).env;
const backend=env.VITE_QUANTA_BACKEND ?? 'firebase';
const Root=backend==='supabase'?React.lazy(()=>import('./v2/QuantaV2')):backend==='firebase'?React.lazy(()=>import('./LegacyRoot')):null;
const element=document.getElementById('root');
if(!element) throw new Error('Root element missing');
ReactDOM.createRoot(element).render(
  <React.StrictMode><Suspense fallback={<p role="status">Cargando QUANTA…</p>}>{Root?<Root/>:<p role="alert">Configuración de QUANTA inválida.</p>}</Suspense></React.StrictMode>
);
