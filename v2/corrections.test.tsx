// @vitest-environment jsdom
import React from 'react';
import {describe,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {afterEach} from 'vitest';
import {totalsByCurrency,validMovementDate,similarBankMovements,budgetUsed,EMPTY_SNAPSHOT,type Movement,type CurrentBudget} from './model';
import {weeklyFlows} from './cash-calendar';
import {categorySpend} from './advisor';
import {bankBreakdown} from './period-summary';
import {financialContext} from '../supabase/functions/_shared/financial-context';
import MovementCorrections from './MovementCorrections';
import NoticeResolver from './NoticeResolver';
import ManualMovement from './ManualMovement';
afterEach(cleanup);
const base:Movement={id:'manual-fixture',occurred_on:'2026-12-10',kind:'expense',amount_minor:150000,currency:'DOP',description:'Tienda ficticia',category:'Otros',source:'manual',revision:2,status:'confirmed'};
const mov=(id:string,kind:string,amount:number,extra:Partial<Movement>={}):Movement=>({...base,id,kind,amount_minor:amount,...extra});
describe('Regresiones de corrección y conciliación',()=>{
 it('subtracts refunds from outflow in totals, budgets, categories, weekly and bank summaries and ignores transfers and voids',()=>{
  const rows=[mov('expense','expense',150000,{bank:'Popular'}),mov('refund','refund',9900,{bank:'Popular'}),mov('transfer','transfer',300000),mov('income','income',200000),mov('void','expense',111111,{status:'void'})];
  expect(totalsByCurrency(rows).DOP).toEqual({income:200000,outflow:140100,count:3});
  const budget:CurrentBudget={id:'b',owner_id:'owner',name:'Otros',category:'Otros',currency:'DOP',limit_minor:200000,period:'monthly',archived:false};
  expect(budgetUsed(budget,rows,'2026-12')).toBe(140100);
  expect(weeklyFlows(rows,'2026-12')[0].outflow).toBe(140100);
  expect(categorySpend({...EMPTY_SNAPSHOT,current:rows},'2026-12')[0].amountMinor).toBe(140100);
  expect(bankBreakdown(rows,'2026-12').find(x=>x.bank==='Popular')?.expense).toBe(140100);
  // Server receives only confirmed rows.
  const context=financialContext(rows.filter(x=>x.status==='confirmed'),[budget],[],[],'2026-12','2026-12-28');
  expect(context.facts[0].current.outflow).toBe(140100);
  expect(context.facts[0].current.income).toBe(200000);
  expect(context.budgets[0].used_minor).toBe(140100);
 });
 it('accepts civil dates correctly and warns only related bank movements',()=>{
  expect(validMovementDate('2062-12-11','2026-12-28')).toBe(false);
  expect(validMovementDate('1999-12-31','2026-12-28')).toBe(false);
  expect(validMovementDate('2026-02-30','2026-12-28')).toBe(false);
  expect(validMovementDate('2024-02-29','2026-12-28')).toBe(true);
  const rows=[mov('a','expense',150000,{source:'gmail',occurred_on:'2026-12-12'}),mov('b','expense',150000,{source:'gmail',occurred_on:'2026-12-13'}),mov('c','expense',150000,{source:'gmail',currency:'USD'}),base];
  expect(similarBankMovements(rows,'expense','2026-12-10',150000,'DOP').map(x=>x.id)).toEqual(['a']);
 });
 it('requires a manual edit motive and passes the original optimistic revision',async()=>{
  const save=vi.fn().mockResolvedValue(undefined);
  render(<MovementCorrections movement={base} revisions={[]} action="edit" onSave={save} onCancel={()=>{}}/>);
  fireEvent.change(screen.getByLabelText('Importe'),{target:{value:'1,600.00'}});
  fireEvent.change(screen.getByLabelText('Motivo'),{target:{value:'Ajuste ficticio'}});
  fireEvent.click(screen.getByRole('button',{name:'Editar'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith('edit',{p_id:base.id,p_revision:2,p_reason:'Ajuste ficticio',p_kind:'expense',p_date:'2026-12-10',p_amount_minor:160000,p_currency:'DOP',p_description:base.description,p_category:'Otros'}));
 });
 it('requires explicit confirmation before manual duplicate registration',async()=>{
  const save=vi.fn().mockResolvedValue(undefined),date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santo_Domingo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  render(<ManualMovement categories={[]} existing={[{...base,source:'gmail',occurred_on:date}]} onSave={save} onCancel={()=>{}}/>);
  fireEvent.change(screen.getByLabelText('Concepto'),{target:{value:'Otra tienda'}});
  fireEvent.change(screen.getByLabelText('Importe'),{target:{value:'1500'}});
  expect(screen.getByText(/Posible coincidencia bancaria/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Guardar'}));expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Confirmo que es un movimiento distinto'));
  fireEvent.click(screen.getByRole('button',{name:'Guardar'}));await waitFor(()=>expect(save).toHaveBeenCalledOnce());
 });
 it('shows both entries and requires a reason to resolve a manual match',async()=>{
  const save=vi.fn().mockResolvedValue(undefined);
  render(<NoticeResolver evidence={{id:'ev',record_kind:'bank_notice',status:'conflict',occurred_on:'2026-12-10',merchant:'Aviso ficticio',bank:'Popular',kind:'expense',amount_minor:150000,currency:'DOP',review_reason:null,suggested_category:null,can_confirm:false,can_resolve:true}} movements={[base]} onSave={save} onCancel={()=>{}}/>);
  fireEvent.change(screen.getByLabelText('Decisión'),{target:{value:'match_manual'}});
  expect(screen.getByRole('option',{name:/Tienda ficticia/})).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Comparar con movimiento'),{target:{value:base.id}});
  fireEvent.change(screen.getByLabelText('Motivo'),{target:{value:'Mismo pago ficticio'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar decisión'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith({p_evidence_id:'ev',p_action:'match_manual',p_movement_id:base.id,p_reason:'Mismo pago ficticio'}));
 });
 it('keeps voided and restored movements tied to their existing revision',async()=>{
  const save=vi.fn().mockResolvedValue(undefined);
  const {unmount}=render(<MovementCorrections movement={{...base,source:'gmail'}} revisions={[]} action="void" onSave={save} onCancel={()=>{}}/>);
  fireEvent.change(screen.getByLabelText('Motivo'),{target:{value:'Cargo duplicado ficticio'}});
  fireEvent.click(screen.getByRole('button',{name:'Anular'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith('void',{p_id:base.id,p_revision:2,p_reason:'Cargo duplicado ficticio'}));
  unmount();
  render(<MovementCorrections movement={{...base,source:'gmail',status:'void',revision:3}} revisions={[]} action="restore" onSave={save} onCancel={()=>{}}/>);
  fireEvent.change(screen.getByLabelText('Motivo'),{target:{value:'Revisión ficticia confirmada'}});
  fireEvent.click(screen.getByRole('button',{name:'Restaurar'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith('restore',{p_id:base.id,p_revision:3,p_reason:'Revisión ficticia confirmada'}));
 });
 it('shows a same-day pending notice before allowing a second posting',async()=>{
  const save=vi.fn().mockResolvedValue(undefined);
  const e={id:'ev',record_kind:'bank_notice',status:'conflict',source_status:'approved',occurred_on:'2026-12-10',merchant:'Aviso ficticio',bank:'Popular',kind:'expense',amount_minor:150000,currency:'DOP',review_reason:null,suggested_category:null,can_confirm:false,can_resolve:true};
  render(<NoticeResolver evidence={e} notices={[{...e,id:'ev2',merchant:'Otra compra'}]} movements={[]} onSave={save} onCancel={()=>{}}/>);
  expect(screen.getByText(/Otra compra/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Decisión'),{target:{value:'expense'}});
  fireEvent.change(screen.getByLabelText('Motivo'),{target:{value:'Son compras distintas'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar decisión'}));expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(/He comparado las coincidencias/));
  fireEvent.click(screen.getByRole('button',{name:'Guardar decisión'}));
  await waitFor(()=>expect(save).toHaveBeenCalledOnce());
 });

});
