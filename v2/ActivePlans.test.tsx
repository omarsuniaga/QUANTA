import React from 'react';
import {render,screen,fireEvent,waitFor,within,cleanup} from '@testing-library/react';
import {describe,it,expect,vi,afterEach} from 'vitest';
import {EMPTY_SNAPSHOT} from './model';
import ActivePlans from './ActivePlans';
afterEach(cleanup);
const base={owner_id:'fiction',currency:'DOP',archived:false};
const data={...EMPTY_SNAPSHOT,currentAccounts:[{...base,id:'acc',name:'Cuenta prueba',balance_minor:null,as_of:null},{...base,id:'arch-acc',name:'Cuenta archivada',balance_minor:null,as_of:null,archived:true}],currentBudgets:[{...base,id:'bud',name:'Presupuesto prueba',limit_minor:20000,period:'monthly' as const,category:null},{...base,id:'arch-bud',name:'Presupuesto archivado',limit_minor:20000,period:'monthly' as const,category:null,archived:true}],currentGoals:[{...base,id:'goal',name:'Meta prueba',target_minor:20000,saved_minor:0,target_date:null},{...base,id:'arch-goal',name:'Meta archivada',target_minor:20000,saved_minor:0,target_date:null,archived:true}]};
describe('Archivar y restaurar planes',()=>{
 it.each([['accounts','current_accounts','acc','arch-acc','Cuenta archivada','Editar'],['budgets','current_budgets','bud','arch-bud','Presupuesto archivado','Editar'],['goals','current_goals','goal','arch-goal','Meta archivada','Actualizar avance']] as const)('archives and restores %s without deleting',async(section,kind,id,archivedId,archivedName,button)=>{
  const save=vi.fn().mockResolvedValue(undefined);render(<ActivePlans data={data} section={section} onSave={save}/>);
  fireEvent.click(screen.getByRole('button',{name:button}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:/Archivar/}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(kind,{archived:true},id));
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByText('Archivados (1)'));fireEvent.click(screen.getByRole('button',{name:'Restaurar '+archivedName}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(kind,{archived:false},archivedId));
 });
});
