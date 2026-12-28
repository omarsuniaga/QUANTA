import {createClient} from '@supabase/supabase-js';
import {describe,it,expect,vi} from 'vitest';
import {AccessDeniedError,SessionRenewalError} from './model';
import {loadSnapshot} from './repository';

const origin='https://quantaauditfixture.supabase.co';
const user={id:'24da5afb-f1c7-43c5-ba39-aebf7c7ddb8a',aud:'authenticated',role:'authenticated',email:'fixture@example.test',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
function fixture(initialExpiry:number){
  let refreshFails=true,refreshCount=0,expiry=initialExpiry;
  const authSession=()=>({
    access_token:btoa(JSON.stringify({alg:'HS256',typ:'JWT'}))+'.'+btoa(JSON.stringify({sub:user.id,role:'authenticated',aud:'authenticated',exp:expiry}))+'.synthetic',
    token_type:'bearer',refresh_token:'synthetic-refresh',expires_in:expiry-Math.floor(Date.now()/1000),expires_at:expiry,user
  });
  let jwt=authSession().access_token;
  const fetcher=vi.fn(async (input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
    if(url.origin!==origin)throw new Error('Unexpected external request');
    if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password')return json(authSession());
    if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='refresh_token'){
      refreshCount++;
      if(refreshFails)return json({message:'Synthetic temporary outage'},503);
      expiry=Math.floor(Date.now()/1000)+3600;jwt=authSession().access_token;return json(authSession());
    }
    if(url.pathname.startsWith('/rest/v1/')){
      const auth=new Headers(init?.headers).get('Authorization');
      if(auth!=='Bearer '+jwt||Date.now()/1000>=expiry)return json({code:'PGRST303',message:'JWT expired'},401);
      if(url.pathname.endsWith('/quanta_profile'))return json({owner_id:'synthetic-owner'});
      if(url.pathname.endsWith('/quanta_current_movements'))return json([{id:'synthetic-income',occurred_on:'2026-12-27',kind:'income',amount_minor:9900,currency:'DOP',description:'Ficticio'}]);
      return json([]);
    }
    throw new Error('Unexpected synthetic endpoint '+url.pathname);
  });
  return {fetcher,refreshCount:()=>refreshCount,recover:()=>{refreshFails=false;}};
}
describe('Supabase JS real SDK with synthetic transport',()=>{
 it('expires a 95-second session, rejects renewal with 503, keeps failure distinct from revoked access, and recovers',async()=>{
   vi.useFakeTimers();
   try {
     const start=new Date('2026-12-28T12:00:00Z');vi.setSystemTime(start);
     const server=fixture(Math.floor(start.getTime()/1000)+95);
     const client=createClient(origin,'sb_publishable_synthetic_only',{global:{fetch:server.fetcher as typeof fetch},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
     const signed=await client.auth.signInWithPassword({email:user.email,password:'synthetic'});
     expect(signed.error).toBeNull();
     const original=await loadSnapshot(client);
     expect(original.current[0].amount_minor).toBe(9900);
     vi.setSystemTime(new Date(start.getTime()+100000));
     const failed=loadSnapshot(client,original).catch(e=>e);
     await vi.advanceTimersByTimeAsync(35000);
     const error=await failed;
     expect(server.refreshCount()).toBeGreaterThan(0);
     expect(error).toBeInstanceOf(SessionRenewalError);
     expect(error).not.toBeInstanceOf(AccessDeniedError);
     server.recover();
     // The SDK caches the last failed refresh for one cooldown interval.
     await vi.advanceTimersByTimeAsync(60000);
     const restored=await loadSnapshot(client,original);
     expect(restored.current).toEqual(original.current);
     expect(restored.ownerId).toBe(original.ownerId);
   } finally {vi.useRealTimers();}
 },15000);
});
