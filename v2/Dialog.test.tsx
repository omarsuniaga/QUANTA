import React,{useState} from 'react';
import {render,screen,fireEvent,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe,it,expect} from 'vitest';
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
 it('does not close on Escape while saving',async()=>{
  const user=userEvent.setup();render(<Example busy/>);await user.click(screen.getByRole('button',{name:'Abrir'}));
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});expect(screen.getByRole('dialog')).toBeVisible();
 });
});
