import {describe,expect,it} from 'vitest';
import {weeklyFlows,nextWindow,commitmentsForMonth} from './cash-calendar';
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
