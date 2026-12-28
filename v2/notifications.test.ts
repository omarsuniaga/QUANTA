import {describe,it,expect} from 'vitest';
import {createNotices,DEFAULT_NOTICES,inQuietHours} from './notifications';
import {EMPTY_SNAPSHOT,type Snapshot} from './model';
import {bankBreakdown} from './period-summary';
const data={...EMPTY_SNAPSHOT, current:[{id:'x',occurred_on:'2026-12-27',kind:'expense',amount_minor:300,currency:'DOP',description:'test',bank:'Popular'},{id:'w',occurred_on:'2026-12-27',kind:'withdrawal',amount_minor:500,currency:'DOP',description:'test',bank:'Popular'},{id:'u',occurred_on:'2026-12-27',kind:'expense',amount_minor:40,currency:'USD',description:'test',bank:null}],invoices:[{id:'i',provider:'Claro',due_on:'2026-12-29',amount_minor:400,currency:'DOP',payment_status:'payment_unverified'}],recurring:[{id:'r',name:'Claro',direction:'expense',active:true,source_type:'bank',next_on:'2026-12-29',amount_minor:400,currency:'DOP'}]} as Snapshot;
describe('notification and bank safety',()=>{
 it('does not double-alert the same invoice and recurring service',()=>{const n=createNotices(data,DEFAULT_NOTICES,new Date('2026-12-27T14:00:00Z'));expect(n.filter(x=>x.kind==='payment')).toHaveLength(1);expect(createNotices(data,{...DEFAULT_NOTICES,enabled:false},new Date())).toEqual([])});
 it('handles quiet hours over midnight',()=>{expect(inQuietHours('23:00','22:00','08:00')).toBe(true);expect(inQuietHours('07:00','22:00','08:00')).toBe(true);expect(inQuietHours('12:00','22:00','08:00')).toBe(false)});
 it('counts withdrawals separately and leaves unverified bank unlabeled',()=>{const rows=bankBreakdown(data.current,'2026-12');expect(rows.find(r=>r.bank==='Popular')).toMatchObject({expense:300,withdrawal:500,count:2});expect(rows.find(r=>r.bank==='Sin banco verificado')).toMatchObject({currency:'USD',expense:40})});
});
it('shows overdue manual commitments once and never duplicates an invoice for the same provider',()=>{
 const overdue={id:'rent',name:'Alquiler prueba',direction:'expense',source_type:'manual',active:true,day_start:1,day_end:5,amount_minor:1000,currency:'DOP'} as Snapshot['recurring'][number];
 const now=new Date('2026-12-28T10:00:00Z');
 const sample:Snapshot={...EMPTY_SNAPSHOT,recurring:[overdue,{...overdue,id:'income',direction:'income',name:'Sueldo prueba'},{...overdue,id:'claro',name:'Claro'}],invoices:data.invoices.map(b=>({...b,due_on:'2026-12-05'}))};
 const notices=createNotices(sample,DEFAULT_NOTICES,now);
 expect(notices.filter(n=>n.id.startsWith('check:'))).toHaveLength(2);
 expect(notices.some(n=>n.title==='Cobro por comprobar')).toBe(true);
 expect(createNotices(sample,DEFAULT_NOTICES,now,['rent:2026-12-01']).some(n=>n.id.startsWith('check:rent'))).toBe(false);
});

it('does not suppress a missed December commitment with a distant January invoice',()=>{
 const recurring=[{id:'claro',name:'Claro',direction:'expense',source_type:'manual',active:true,day_start:1,day_end:5,amount_minor:1000,currency:'DOP'}] as Snapshot['recurring'];
 const sample:Snapshot={...EMPTY_SNAPSHOT,recurring,invoices:data.invoices.map(b=>({...b,due_on:'2027-01-20'}))};
 const now=new Date('2026-12-28T10:00:00Z');
 expect(createNotices(sample,DEFAULT_NOTICES,now).filter(n=>n.kind==='payment')).toMatchObject([{id:'check:claro:2026-12-01'}]);
});
it('keeps a cross-month overdue check and only suppresses if a nearby invoice actually alerts',()=>{
 const recurring=[{id:'claro',name:'Claro',direction:'expense',source_type:'manual',active:true,day_start:30,day_end:31,amount_minor:1000,currency:'DOP'}] as Snapshot['recurring'];
 const now=new Date('2027-01-01T10:00:00Z');
 const invoices=data.invoices.map(b=>({...b,due_on:'2027-01-08'}));
 const sample:Snapshot={...EMPTY_SNAPSHOT,recurring,invoices};
 expect(createNotices(sample,DEFAULT_NOTICES,now).some(n=>n.id==='check:claro:2026-12-30')).toBe(true);
 const near={...sample,invoices:invoices.map(b=>({...b,due_on:'2027-01-03'}))};
 expect(createNotices(near,DEFAULT_NOTICES,now).filter(n=>n.kind==='payment')).toMatchObject([{id:'bill:i:2027-01-03'}]);
});
