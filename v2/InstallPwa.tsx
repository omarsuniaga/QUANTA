import React,{useEffect,useState} from 'react';
import {Download,CheckCircle2} from 'lucide-react';
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:'accepted'|'dismissed'}>};
export function useInstallPwa(){
 const [event,setEvent]=useState<InstallEvent|null>(null),[installed,setInstalled]=useState(()=>window.matchMedia?.('(display-mode: standalone)')?.matches||Boolean((navigator as Navigator & {standalone?:boolean}).standalone)),[help,setHelp]=useState(false);
 useEffect(()=>{const ready=(e:Event)=>{e.preventDefault();setEvent(e as InstallEvent)};const complete=()=>{setInstalled(true);setEvent(null);setHelp(false)};window.addEventListener('beforeinstallprompt',ready);window.addEventListener('appinstalled',complete);return()=>{window.removeEventListener('beforeinstallprompt',ready);window.removeEventListener('appinstalled',complete)}},[]);
 async function install(){if(!event){setHelp(true);return}try{await event.prompt();const choice=await event.userChoice;if(choice.outcome==='accepted')setInstalled(true)}catch{setHelp(true)}finally{setEvent(null)}}
 return {installed,help,install};
}
export default function InstallPwa({state}:{state:ReturnType<typeof useInstallPwa>}){
 const {installed,help,install}=state;
 return <section className="qv2-panel"><div className="qv2-section-header"><div><p className="qv2-eyebrow">APLICACIÓN INSTALABLE</p><h2>QUANTA en tu teléfono</h2></div>{installed?<span className="qv2-secure"><CheckCircle2 size={18}/> Instalada</span>:<button className="qv2-primary" onClick={()=>void install()}><Download size={18}/> Instalar</button>}</div><p className="qv2-note">La app abre como aplicación independiente. Los datos financieros requieren conexión segura; no se guardan en la caché sin conexión.</p>{help&&<p role="status" className="qv2-notice">Abre QUANTA en Chrome o Safari y elige «Instalar aplicación» o «Añadir a pantalla de inicio» desde el menú del navegador. Instala preferentemente desde la URL definitiva, no desde una vista previa temporal.</p>}</section>
}
