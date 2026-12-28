import {describe,it,expect} from 'vitest';
import {loadSnapshot,type QuantaClient} from './repository';
import {AccessDeniedError,EMPTY_SNAPSHOT} from './model';

const movement={id:'synthetic',occurred_on:'2026-12-01',amount_minor:'12345',kind:'income',currency:'DOP',description:'Ficticio'};
type Response={data:unknown;error:unknown;status?:number};
function client(overrides:Record<string,Response>={},owner='owner-a'){
  return {from(name:string){
    const response=overrides[name]??{data:name==='quanta_profile'?{owner_id:owner}:name==='quanta_current_movements'?[movement]:[],error:null};
    const chain={select:()=>chain,order:()=>chain,range:()=>Promise.resolve(response),maybeSingle:()=>Promise.resolve(response),limit:()=>Promise.resolve(response),then:(resolve:(response:Response)=>unknown)=>Promise.resolve(response).then(resolve)};
    return chain;
  }} as unknown as QuantaClient;
}
describe('Carga segura y resiliente de QUANTA',()=>{
  it('keeps essential movements and last successful optional sections for the same owner',async()=>{
    const prev={...EMPTY_SNAPSHOT,ownerId:'owner-a',advisorPrompts:[{id:'old'}] as never};
    const snapshot=await loadSnapshot(client({quanta_advisor_prompts:{data:null,error:{code:'network'}}}),prev);
    expect(snapshot.current[0].amount_minor).toBe(12345);
    expect(snapshot.advisorPrompts).toEqual(prev.advisorPrompts);
    expect(snapshot.unavailable).toContain('plantillas del Coach');
  });
  it('starts unavailable optional sections empty, never borrowing another owner’s records',async()=>{
    const prev={...EMPTY_SNAPSHOT,ownerId:'other',currentGoals:[{id:'private'}] as never};
    const snapshot=await loadSnapshot(client({quanta_current_goals:{data:null,error:{code:'network'}}}),prev);
    expect(snapshot.currentGoals).toEqual([]);
    expect(snapshot.unavailable).toContain('metas');
  });
  it('reports a failed usage monitor as unavailable and preserves last values',async()=>{
    const prev={...EMPTY_SNAPSHOT,ownerId:'owner-a',advisorUsage:[{id:'last'}] as never};
    const snapshot=await loadSnapshot(client({quanta_advisor_usage:{data:null,error:{code:'network'}}}),prev);
    expect(snapshot.advisorUsage).toEqual(prev.advisorUsage);
    expect(snapshot.unavailable).toContain('uso del Coach');
  });
  it('distinguishes authorization from ordinary connection failures',async()=>{
    await expect(loadSnapshot(client({quanta_profile:{data:null,error:null}}))).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(loadSnapshot(client({quanta_profile:{data:null,error:{code:'42501'},status:403}}))).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(loadSnapshot(client({quanta_profile:{data:null,error:{code:'network'}}}))).rejects.not.toBeInstanceOf(AccessDeniedError);
    await expect(loadSnapshot(client({quanta_current_movements:{data:null,error:{code:'network'}}}))).rejects.toThrow();
    await expect(loadSnapshot(client({quanta_current_movements:{data:null,error:{code:'network'}}},'new-owner'),{...EMPTY_SNAPSHOT,ownerId:'old-owner'})).rejects.toBeInstanceOf(AccessDeniedError);
  });
});
