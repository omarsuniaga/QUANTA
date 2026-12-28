import React from 'react';
import {render,screen,fireEvent,within,waitFor} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import CashCalendar from './CashCalendar';
import {EMPTY_SNAPSHOT,type RecurringCommitment} from './model';
const row:RecurringCommitment={id:'m',owner_id:'fiction',service_key:'manual:m',name:'Prueba manual',direction:'expense',currency:'DOP',amount_minor:5000,frequency:'monthly',day_start:1,day_end:5,latest_due_on:null,next_on:null,next_window_end:null,date_basis:'manual_window',source_type:'manual',observed_months:0,active:true};
it('pauses/restores only manual commitments and does not permit editing detected commitments',async()=>{
 const save=vi.fn().mockResolvedValue(undefined);
 render(<CashCalendar data={{...EMPTY_SNAPSHOT,recurring:[row,{...row,id:'auto',source_type:'bank',name:'Detectado'},{...row,id:'paused',name:'Pausado',active:false}]}} checked={[]} onCheck={vi.fn()} onSave={save}/>);
 expect(screen.getAllByRole('button',{name:'Editar'})).toHaveLength(1);
 fireEvent.click(screen.getByRole('button',{name:'Editar'}));fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:/Pausar compromiso/}));
 await waitFor(()=>expect(save).toHaveBeenCalledWith({active:false},'m'));
 await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
 fireEvent.click(screen.getByText('Pausados (1)'));fireEvent.click(screen.getByRole('button',{name:'Reactivar Pausado'}));await waitFor(()=>expect(save).toHaveBeenCalledWith({active:true},'paused'));
});
