// Deploy only after explicit approval, master-key setup and verification of the free plan.
// All provider calls are user-initiated and use a credential encrypted at rest.
import {validModel,validProvider,encryptProviderKey,decryptProviderKey,listProviderModels,queryProvider,type Provider} from '../_shared/advisor-security.ts';
import {financialContext} from '../_shared/financial-context.ts';
declare const Deno:{env:{get(n:string):string|undefined};serve(handler:(r:Request)=>Promise<Response>):void};
const get=(k:string)=>Deno.env.get(k)??'';
const allowed=()=>new Set(['https://quanta-b5c5d.web.app','https://quanta-b5c5d.firebaseapp.com',...get('QUANTA_ADVISOR_ALLOWED_ORIGINS').split(',').map(x=>x.trim()).filter(Boolean)]);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f-]{36}$/i.test(s);
Deno.serve(async req=>{
 const origin=req.headers.get('origin');const cors:Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
 if(origin&&allowed().has(origin)){cors['Access-Control-Allow-Origin']=origin;cors['Access-Control-Allow-Headers']='authorization, apikey, content-type, x-client-info, x-region';cors['Access-Control-Allow-Methods']='POST, OPTIONS';}
 const json=(obj:unknown,status=200)=>new Response(JSON.stringify(obj),{status,headers:cors});
 if(origin&&!allowed().has(origin))return json({error:'Origen no autorizado.'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return json({error:'Método no permitido.'},405);
 let attemptedId:string|null=null;let userRest:((path:string,method?:string,payload?:unknown)=>Promise<any>)|null=null;
 try{
  if(get('QUANTA_ADVISOR_ENABLED')!=='true')return json({error:'Servicio de IA desactivado. El asesor local sigue disponible.'},503);
  const base=get('SUPABASE_URL').replace(/\/$/,'');const anon=get('SUPABASE_ANON_KEY');const service=get('SUPABASE_SERVICE_ROLE_KEY');const master=get('QUANTA_ADVISOR_MASTER_KEY');
  if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||!anon||!service||!master)return json({error:'Configuración segura incompleta.'},503);
  const auth=req.headers.get('authorization');if(!auth?.startsWith('Bearer '))return json({error:'Inicia sesión.'},401);
  const rest=(key:string,authorization:string)=>(path:string,method='GET',payload?:unknown)=>fetch(base+path,{method,headers:{apikey:key,Authorization:authorization,'Content-Type':'application/json',Prefer:'return=representation'},body:payload===undefined?undefined:JSON.stringify(payload),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)}).then(async r=>{if(!r.ok)throw new Error('No se autorizó la operación de QUANTA.');const raw=await r.text();return raw?JSON.parse(raw):null;});
  userRest=rest(anon,auth);const user=await userRest('/auth/v1/user');if(!uuid(user?.id))return json({error:'Sesión inválida.'},401);
  const profile=await userRest('/rest/v1/quanta_profile?select=owner_id');if(!Array.isArray(profile)||profile.length!==1||!uuid(profile[0].owner_id))return json({error:'Acceso QUANTA no autorizado.'},403);
  const owner=profile[0].owner_id, userId=user.id;const text=await req.text();if(text.length>10000)return json({error:'Solicitud demasiado grande.'},413);
  const b=JSON.parse(text);if(!validProvider(b.provider))return json({error:'Proveedor no permitido.'},400);
  const provider:Provider=b.provider, serviceRest=rest(service,'Bearer '+service);
  const filter='?owner_id=eq.'+owner+'&auth_user_id=eq.'+userId+'&provider=eq.'+provider;
  const secretPath='/rest/v1/quanta_server_advisor_credentials'+filter;
  const configs=await serviceRest(secretPath+'&select=provider,model,configured,enabled,ciphertext,nonce,key_version');if(!Array.isArray(configs)||configs.length!==1)return json({error:'Proveedor no configurado para esta cuenta.'},404);
  const cfg=configs[0];
  if(b.action==='save-config'){
   if(!validModel(b.model)||typeof b.enabled!=='boolean')return json({error:'Modelo o estado inválido.'},400);
   let next:any={model:b.model,enabled:false,updated_at:new Date().toISOString()};
   if(typeof b.key==='string'&&b.key.trim()){const encrypted=await encryptProviderKey(b.key,master,owner,userId,provider);next={...next,...encrypted,configured:true};}
   const configured=next.configured??cfg.configured;
   if(b.enabled&&!configured)return json({error:'Primero guarda una clave.'},400);
   next.enabled=b.enabled&&configured;
   const result=await serviceRest(secretPath+'&select=provider,model,configured,enabled,updated_at','PATCH',next);
   if(!Array.isArray(result)||result.length!==1)throw new Error('Configuración no guardada.');
   return json({config:result[0]});
  }
  if(b.action==='delete-key'){
   const result=await serviceRest(secretPath+'&select=provider,model,configured,enabled,updated_at','PATCH',{ciphertext:null,nonce:null,key_version:null,configured:false,enabled:false,updated_at:new Date().toISOString()});
   if(!Array.isArray(result)||result.length!==1)throw new Error('Clave no eliminada.');
   return json({config:result[0]});
  }
  if(!cfg.configured||!cfg.ciphertext||!cfg.nonce)return json({error:'Primero guarda una clave de ese proveedor.'},400);
  if(b.action==='list-models'){
   const key=await decryptProviderKey(cfg.ciphertext,cfg.nonce,cfg.key_version,master,owner,userId,provider);
   const models=await listProviderModels(provider,key,AbortSignal.timeout(15000));return json({models});
  }
  if(b.action!=='analyze'||b.approved!==true||!cfg.enabled||!validModel(cfg.model)||!uuid(b.request_id)||!uuid(b.prompt_id)||typeof b.period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.period))return json({error:'Análisis no autorizado o configuración incompleta.'},400);
  // Financial facts are re-read under the caller's RLS. No client-submitted financial data.
  async function page(name:string,columns:string){
   const out:any[]=[];for(let off=0;off<50000;off+=500){
    const v=await userRest!('/rest/v1/'+name+'?select='+columns+'&order=id&limit=500&offset='+off);
    if(!Array.isArray(v))throw new Error('Datos no disponibles.');out.push(...v);if(v.length<500)return out;
   }throw new Error('Demasiados registros para un único análisis.');
  }
  const [rows,budgets,goals,invoices,commitments]=await Promise.all([
    page('quanta_current_movements','id,occurred_on,kind,amount_minor,currency,category'),
    page('quanta_current_budgets','id,currency,period,category,limit_minor,archived'),
    page('quanta_current_goals','id,currency,target_minor,saved_minor,archived'),
    page('quanta_invoice_obligations','id,payment_status'),page('quanta_recurring_schedule','id,name,direction,currency,amount_minor,next_on,next_window_end,date_basis,active')
  ]);
  const dateParts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Santo_Domingo'}).formatToParts(new Date());
  const asOf=['year','month','day'].map(x=>dateParts.find(y=>y.type===x)?.value).join('-');
  const summary=financialContext(rows,budgets,goals,invoices,b.period,asOf,commitments);
  if(!summary.facts.some(f=>f.current.movement_count>0))return json({error:'No hay datos confirmados en ese período.'},400);
  const key=await decryptProviderKey(cfg.ciphertext,cfg.nonce,cfg.key_version,master,owner,userId,provider);
  const run=await userRest('/rest/v1/rpc/quanta_reserve_advisor_run','POST',{p_id:b.request_id,p_provider:provider,p_prompt:b.prompt_id,p_period:b.period});
  attemptedId=b.request_id;
  const answer=await queryProvider(provider,cfg.model,key,run.body,summary,AbortSignal.timeout(25000));
  await userRest('/rest/v1/rpc/quanta_finish_advisor_run','POST',{p_id:attemptedId,p_status:'completed'});
  attemptedId=null;
  return json({answer,provider,model:cfg.model,prompt_version:run.version});
 }catch(e){
  if(attemptedId&&userRest)try{await userRest('/rest/v1/rpc/quanta_finish_advisor_run','POST',{p_id:attemptedId,p_status:'failed'});}catch{ /* Never retry provider call. */ }
  // Do not echo provider response bodies, headers, credentials or server details.
  const message=e instanceof Error?e.message:'No se completó la operación.';
  const safe=/^(El proveedor rechazó|No se pudo obtener el catálogo|MiniMax:|No fue posible abrir|No se autorizó|Configuración segura|No se recibió|Período inválido|No hay datos|Demasiados registros|La clave|Clave no válida|Modelo o plantilla|Modelo Gemini)/.test(message)?message:'No se completó la operación. Verifica configuración, versión activa y cuota; no se reintentó.';
  return json({error:safe},400);
 }
});
