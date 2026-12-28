import {describe,it,expect,vi} from 'vitest';
import {categorySpend,savingScenario,convertDopToUsdMinor,monthsToGoal,advisorSummary} from './advisor';
import {EMPTY_SNAPSHOT,type Snapshot} from './model';
import {encryptProviderKey,decryptProviderKey,listProviderModels,queryProvider} from '../supabase/functions/_shared/advisor-security';
import {financialContext} from '../supabase/functions/_shared/financial-context';
const data:Snapshot={...EMPTY_SNAPSHOT,current:[{id:'private-id',occurred_on:'2026-12-10',kind:'expense',amount_minor:2000000,currency:'DOP',description:'Private merchant',category:'Comidas y ocio'},{id:'second-private-id',occurred_on:'2026-12-11',kind:'expense',amount_minor:10000,currency:'USD',description:'private email@example.test',category:'personal email@example.test'},{id:'old',occurred_on:'2026-11-11',kind:'expense',amount_minor:99999,currency:'DOP',description:'old'}],currentGoals:[{id:'sensitive-goal-id',owner_id:'secret-owner',name:'private goal title',currency:'USD',target_minor:100000,saved_minor:10000,target_date:null,archived:false}]};
describe('advisor exact and privacy-scoped',()=>{
 it('computes per-currency spending and exact reduction',()=>{const x=categorySpend(data,'2026-12');expect(x).toHaveLength(2);expect(x.find(r=>r.currency==='DOP')?.amountMinor).toBe(2000000);expect(savingScenario(2000000,25)).toBe(500000);expect(convertDopToUsdMinor(500000,'65.00')).toBe(7692);expect(monthsToGoal(100000,10000,7692)).toBe(12);});
 it('does not infer rates or invalid savings',()=>{expect(()=>convertDopToUsdMinor(2000,'0')).toThrow();expect(monthsToGoal(1000,500,0)).toBeNull();});
 it('shares generic aggregates, not names, IDs, merchants or emails',()=>{const s=JSON.stringify(advisorSummary(data,'2026-12'));for(const secret of ['private-id','secret-owner','Private merchant','email@example','private goal title','sensitive-goal-id'])expect(s).not.toContain(secret);expect(s).toContain('Categoría personalizada');expect(s).toContain('Meta 1');});
 it('uses a single explicit provider request with bounded output and no secret in body',async()=>{const fake=vi.fn().mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:'Observación'}}]})});vi.stubGlobal('fetch',fake);try{expect(await queryProvider('groq','test-model','synthetic-key','Template de prueba',advisorSummary(data,'2026-12'))).toBe('Observación');expect(fake).toHaveBeenCalledTimes(1);const [url,init]=fake.mock.calls[0];expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');expect(init.headers.Authorization).toBe('Bearer synthetic-key');expect(init.body).not.toContain('synthetic-key');expect(JSON.parse(init.body).max_completion_tokens).toBe(650);}finally{vi.unstubAllGlobals();}});
 it('does not retry or change provider on quota error',async()=>{const fake=vi.fn().mockResolvedValue({ok:false,status:429});vi.stubGlobal('fetch',fake);try{await expect(queryProvider('gemini','test-model','synthetic-key','Template de prueba',advisorSummary(data,'2026-12'))).rejects.toThrow('429');expect(fake).toHaveBeenCalledTimes(1);}finally{vi.unstubAllGlobals();}});
 it('encrypts keys at rest and binds to one owner and provider',async()=>{
  const master=btoa(String.fromCharCode(...new Uint8Array(32).fill(19)));
  const x=await encryptProviderKey('synthetic-key',master,'owner','user','groq');
  expect(x.ciphertext).not.toContain('synthetic-key');
  expect(await decryptProviderKey(x.ciphertext,x.nonce,x.key_version,master,'owner','user','groq')).toBe('synthetic-key');
  await expect(decryptProviderKey(x.ciphertext,x.nonce,x.key_version,master,'owner','user','minimax')).rejects.toThrow();
  await expect(decryptProviderKey(x.ciphertext,x.nonce,x.key_version,master,'other','user','groq')).rejects.toThrow();
  const y=await encryptProviderKey('synthetic-key',master,'owner','user','groq');expect(y.nonce).not.toBe(x.nonce);
 });
 it('discovers current xAI language models and Gemini content models without generation',async()=>{
  const fake=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({models:[{id:'grok-test',aliases:['grok-current']}]})}).mockResolvedValueOnce({ok:true,json:async()=>({models:[{name:'models/gemini-test',supportedGenerationMethods:['generateContent']},{name:'models/embedding-test',supportedGenerationMethods:['embedContent']}]})});
  vi.stubGlobal('fetch',fake);
  try{expect(await listProviderModels('xai','synthetic-key')).toEqual(['grok-current','grok-test']);expect(await listProviderModels('gemini','test-key')).toEqual(['gemini-test']);expect(fake.mock.calls[0][0]).toBe('https://api.x.ai/v1/language-models');expect(fake.mock.calls[0][1].method).toBeUndefined();await expect(listProviderModels('minimax','test-key')).rejects.toThrow('manualmente');expect(fake).toHaveBeenCalledTimes(2);}finally{vi.unstubAllGlobals();}
 });
 it('provides exact 80/20, 50/30/20, 70/20/10 and comparable month without names',()=>{
  const context=financialContext([{occurred_on:'2026-12-04',kind:'income',amount_minor:100001,currency:'DOP'},{occurred_on:'2026-12-09',kind:'expense',amount_minor:20000,currency:'DOP',category:'Comidas y ocio'},{occurred_on:'2026-11-05',kind:'expense',amount_minor:10000,currency:'DOP',category:'Comidas y ocio'},{occurred_on:'2026-11-30',kind:'expense',amount_minor:90000,currency:'DOP',category:'Privado'}],[],[],[],'2026-12','2026-12-20');
  const d=context.facts[0];expect(d.change_outflow_percent).toBe(100);expect(d.previous_comparable.outflow).toBe(10000);expect(d.illustrative_plan_targets_from_reported_income[0]).toMatchObject({plan:'80/20',saving_minor:20000,general_spending_minor:80001});expect(context.period_partial).toBe(true);expect(d.weekly_confirmed[0].confirmed.income).toBe(100001);expect(d.weekly_confirmed[1].confirmed.outflow).toBe(20000);
 });
});
it('rejects ambiguous thousands separators in exchange rates',()=>{
 expect(()=>convertDopToUsdMinor(595000,'59,500')).toThrow();
 expect(convertDopToUsdMinor(595000,'59,50')).toBe(10000);
});
