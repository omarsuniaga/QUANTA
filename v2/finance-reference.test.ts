import {advisorSummary} from "./advisor";
import {createNotices,DEFAULT_NOTICES} from "./notifications";
import {describe,it,expect} from 'vitest';
import {budgetsForMonth,accountTotals,shiftMonth} from './period-summary';
import {financialBackup,movementsCsv} from './data-export';
import {EMPTY_SNAPSHOT,type Snapshot,type CurrentBudget} from './model';
const base={id:'b',owner_id:'o',currency:'DOP',name:'Comida',limit_minor:10000,period:'monthly',archived:false,category:'Comida'} as CurrentBudget;
const data={...EMPTY_SNAPSHOT,current:[{id:'tx',description:'=malicious()',category:'Comida',currency:'DOP',kind:'expense',occurred_on:'2026-12-27',amount_minor:2500}],history:[{id:'his',description:'Antiguo',currency:'USD',kind:'income',occurred_on:'2025-01-01',amount_minor:123}],currentAccounts:[{id:'a',owner_id:'o',name:'Cuenta',currency:'DOP',balance_minor:10000,as_of:'2026-12-01',archived:false}],advisorConfigs:[{provider:'groq',configured:true,model:'x',enabled:true}]} as Snapshot;
describe('reference financial UI calculations',()=>{
 it('avoids double counting overlapping budgets, separates annual budgets',()=>{const overlap=budgetsForMonth([base,{...base,id:'b2',category:null},{...base,id:'annual',period:'yearly'}],data.current,'2026-12')[0];expect(overlap).toMatchObject({overlap:true,total:20000,used:2500,count:2});const specific=budgetsForMonth([base],data.current,'2026-12')[0];expect(specific).toMatchObject({overlap:false,total:10000,used:2500})});
 it('keeps date and incomplete balances distinct',()=>{expect(accountTotals(data)[0]).toMatchObject({total:10000,reported:1,dates:['2026-12-01']});expect(shiftMonth('2026-12',1)).toBe('2027-01')});
 it('separates historical and current exports, excludes IA configuration, shields CSV cells',()=>{const backup=financialBackup(data);expect(backup.financial).not.toHaveProperty('advisorConfigs');expect(backup.financial.current).toHaveLength(1);expect(backup.financial.history).toHaveLength(1);const csv=movementsCsv(data);expect(csv).toContain('histórico Firebase');expect(csv).toContain('actual confirmado');expect(csv).toContain("'=malicious()")});
});
it('excludes archived accounts, budgets and goals from live calculations and notices',()=>{
 const budget={...base,id:'archived-budget',limit_minor:1,archived:true};
 const archivedAccount={...data.currentAccounts[0],id:'archived-account',balance_minor:9000000,archived:true};
 const archivedGoal={id:'archived-goal',owner_id:'o',name:'Meta archivada',currency:'DOP',target_minor:1,saved_minor:1,target_date:null,archived:true};
 const snapshot={...data,currentBudgets:[base,budget],currentAccounts:[...data.currentAccounts,archivedAccount],currentGoals:[archivedGoal]};
 expect(accountTotals(snapshot)[0].total).toBe(10000);
 expect(budgetsForMonth(snapshot.currentBudgets,snapshot.current,'2026-12')[0].total).toBe(10000);
 expect(advisorSummary(snapshot,'2026-12').budgets).toHaveLength(1);
 expect(advisorSummary(snapshot,'2026-12').goals).toHaveLength(0);
 expect(createNotices(snapshot,DEFAULT_NOTICES,new Date('2026-12-28T10:00:00Z')).some(n=>n.id.includes('archived-'))).toBe(false);
});
