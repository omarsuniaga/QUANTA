import React,{useState} from 'react';
import {render,screen,fireEvent,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe,it,expect,vi} from 'vitest';
import Dialog from './Dialog';
function Example({busy=false}:{busy?:boolean}){
 const [open,setOpen]=useState(false);
 return <><button onClick={()=>setOpen(true)}>Abrir</button>{open&&<Dialog title="Prueba" busy={busy} onClose={()=>setOpen(false)}><input aria-label="Dato" autoFocus/><button>Final</button></Dialog>}</>;
}
describe('Dialog accesible',()=>{
 it('traps focus, closes with Escape and returns focus',async()=>{
  const user=userEvent.setup();render(<Example/>);
  const opener=screen.getByRole('button',{name:'Abrir'});await user.click(opener);
  const dialog=screen.getByRole('dialog',{name:'Prueba'});
  expect(within(dialog).getByLabelText('Dato')).toHaveFocus();
  await user.tab({shift:true});expect(within(dialog).getByRole('button',{name:'Final'})).toHaveFocus();
  await user.tab();expect(within(dialog).getByLabelText('Dato')).toHaveFocus();
  await user.keyboard('{Escape}');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(opener).toHaveFocus();
 });
 it('restores focus without scrolling both to the opener and to the heading fallback',()=>{
  function Page(){
   const [open,setOpen]=useState(false),[removed,setRemoved]=useState(false);
   return <><h1 tabIndex={-1} data-quanta-view-heading>Vista</h1>{!removed&&<button onClick={()=>setOpen(true)}>Editar</button>}{open&&<Dialog title="Editar" onClose={()=>setOpen(false)}><button onClick={()=>{setRemoved(true);setOpen(false)}}>Archivar</button></Dialog>}</>;
  }
  render(<Page/>);
  const opener=screen.getByRole('button',{name:'Editar'}),heading=screen.getByRole('heading',{name:'Vista'});
  const openerFocus=vi.spyOn(opener,'focus'),headingFocus=vi.spyOn(heading,'focus');
  opener.focus();fireEvent.click(opener);
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
  expect(openerFocus).toHaveBeenLastCalledWith({preventScroll:true});expect(opener).toHaveFocus();
  fireEvent.click(opener);fireEvent.click(screen.getByRole('button',{name:'Archivar'}));
  expect(headingFocus).toHaveBeenLastCalledWith({preventScroll:true});expect(heading).toHaveFocus();
 });
 it('does not close on Escape while saving',async()=>{
  const user=userEvent.setup();render(<Example busy/>);await user.click(screen.getByRole('button',{name:'Abrir'}));
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});expect(screen.getByRole('dialog')).toBeVisible();
 });
});
