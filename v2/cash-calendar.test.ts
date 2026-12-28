import {describe,expect,it} from 'vitest';
import {weeklyFlows,nextWindow,commitmentsForMonth,pendingCommitments} from './cash-calendar';
import type {Movement,RecurringCommitment} from './model';
const movement=(id:string,kind:string,amt:number,cur:string,date:string):Movement=>({id,kind,amount_minor:amt,currency:cur,occurred_on:date,description:'ficticio'});
describe('Calendario de caja',()=>{
 it('aggregates confirmed inflows and outflows by currency and week, not historical or expected',()=>{
  const rows=[movement('a','expense',12345,'DOP','2026-12-08'),movement('b','income',20000,'DOP','2026-12-15'),movement('c','expense',3000,'USD','2026-12-28'),movement('d','transfer',500,'DOP','2026-12-15'),movement('old','expense',999,'DOP','2026-11-08')];
  const x=weeklyFlows(rows,'2026-12');expect(x).toEqual([{period:'08–14',currency:'DOP',income:0,outflow:12345,count:1},{period:'15–21',currency:'DOP',income:20000,outflow:0,count:1},{period:'22–fin',currency:'USD',income:0,outflow:3000,count:1}]);
 });
 it('clamps end-of-month dates and preserves manual windows',()=>{
  const c:RecurringCommitment={owner_id:'x',id:'x',service_key:'manual:x',name:'synthetic',direction:'expense',currency:'DOP',amount_minor:null,frequency:'monthly',day_start:27,day_end:29,latest_due_on:null,next_on:null,next_window_end:null,date_basis:'manual_window',source_type:'manual',observed_months:0,active:true};
  expect(nextWindow(c,'2026-12-27')).toEqual(['2026-12-27','2026-12-29']);
  expect(nextWindow(c,'2026-12-30')).toEqual(['2027-01-27','2027-01-29']);
  expect(nextWindow({...c,day_start:30,day_end:31},'2027-02-05')).toEqual(['2027-02-28','2027-02-28']);
 });
});
describe('Compromisos por comprobar',()=>{
 const r:RecurringCommitment={id:'rent',owner_id:'synthetic',service_key:'manual:rent',name:'Renta ficticia',direction:'expense',currency:'DOP',amount_minor:10000,frequency:'monthly',day_start:1,day_end:5,latest_due_on:null,next_on:'2027-01-01',next_window_end:'2027-01-05',date_basis:'manual_window',source_type:'manual',observed_months:0,active:true};
 it('retains the ended current-month window and never creates a past commitment',()=>{
  const december=commitmentsForMonth([r],'2026-12',[],'2026-12-28');
  expect(december).toMatchObject([{state:'to_check',start:'2026-12-01',end:'2026-12-05'}]);
  expect(commitmentsForMonth([r],'2026-11',[],'2026-12-28')).toEqual([]);
  expect(commitmentsForMonth([r],'2027-01',[december[0].key],'2026-12-28')).toMatchObject([{state:'expected',start:'2027-01-01',end:'2027-01-05'}]);
  expect(commitmentsForMonth([r],'2026-12',[december[0].key],'2026-12-28')).toEqual([]);
 });
 it('clamps february and omits inactive schedules',()=>{
  expect(commitmentsForMonth([{...r,day_start:30,day_end:31}],'2027-02',[],'2026-12-28')).toMatchObject([{start:'2027-02-28',end:'2027-02-28',state:'expected'}]);
  expect(commitmentsForMonth([{...r,active:false}],'2026-12',[],'2026-12-28')).toEqual([]);
 });
});

describe('Regresión: ventanas al cambio de mes',()=>{
 const base:RecurringCommitment={id:'month-end',owner_id:'fiction',service_key:'manual:month-end',name:'Ingreso ficticio',direction:'income',currency:'DOP',amount_minor:10000,frequency:'monthly',day_start:30,day_end:31,latest_due_on:null,next_on:null,next_window_end:null,date_basis:'manual_window',source_type:'manual',observed_months:0,active:true};
 it('includes a December 30–31 window across the year boundary for exactly 15 days',()=>{
  const expected=pendingCommitments([base],[],'2027-01-01');
  expect(expected).toMatchObject([{start:'2026-12-30',end:'2026-12-31',state:'to_check',key:'month-end:2026-12-30'}]);
  expect(pendingCommitments([base],[],'2027-01-15')).toHaveLength(1);
  expect(pendingCommitments([base],[],'2027-01-16')).toHaveLength(0);
  expect(pendingCommitments([base],[expected[0].key],'2027-01-01')).toEqual([]);
  expect(commitmentsForMonth([base],'2027-01',[],'2027-01-01')).toMatchObject([{start:'2027-01-30',end:'2027-01-31',state:'expected'}]);
 });
 it('clamps 28–31 and 30–31 in February then keeps their ended windows in March',()=>{
  for(const day_start of [28,30]){
   const r={...base,day_start};
   expect(pendingCommitments([r],[],'2027-02-28')).toEqual([]);
   expect(pendingCommitments([r],[],'2027-03-01')).toMatchObject([{start:'2027-02-28',end:'2027-02-28',state:'to_check'}]);
  }
 });
 it('keeps detected windows crossing months based on the end date, not start',()=>{
  const r={...base,source_type:'bank' as const,next_on:'2026-12-28',next_window_end:'2027-01-03'};
  expect(pendingCommitments([r],[],'2027-01-03')).toEqual([]);
  expect(pendingCommitments([r],[],'2027-01-05')).toMatchObject([{start:'2026-12-28',end:'2027-01-03',state:'to_check'}]);
  expect(pendingCommitments([{...r,active:false}],[],'2027-01-05')).toEqual([]);
 });
 it('keeps all ended windows in the current month and only recent ones from the previous month',()=>{
  const r={...base,day_start:1,day_end:5};
  expect(pendingCommitments([r],[],'2026-12-31')).toHaveLength(1);
  expect(pendingCommitments([r],[],'2027-01-01')).toHaveLength(0);
  const recent={...base,day_start:20,day_end:20};
  expect(pendingCommitments([recent],[],'2027-01-01')).toHaveLength(1);
  expect(pendingCommitments([recent],[],'2027-01-05')).toHaveLength(0);
 });
});

it('preserves an explicit overdue invoice and separate forecast without duplicate pending keys',()=>{
 const r:RecurringCommitment={id:'invoice',owner_id:'fiction',service_key:'invoice:test',name:'Ficticio',direction:'expense',currency:'DOP',amount_minor:10000,frequency:'monthly',day_start:31,day_end:31,latest_due_on:'2026-12-31',source_type:'invoice',date_basis:'estimated_from_invoice_history',observed_months:2,active:true,next_on:'2027-01-31',next_window_end:'2027-01-31',pending_window_start:'2026-12-31',pending_window_end:'2026-12-31'};
 expect(pendingCommitments([r],[],'2027-01-15')).toMatchObject([{key:'invoice:2026-12-31',state:'to_check'}]);
 expect(pendingCommitments([r],[],'2027-01-16')).toEqual([]);
 expect(commitmentsForMonth([r],'2027-01',[],'2027-01-15')).toMatchObject([{start:'2027-01-31',state:'expected'}]);
 expect(pendingCommitments([{...r,next_on:'2026-12-31',next_window_end:'2026-12-31'}],[],'2027-01-15')).toHaveLength(1);
});
