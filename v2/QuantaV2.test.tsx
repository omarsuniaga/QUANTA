import React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import QuantaV2 from './QuantaV2';
import userEvent from '@testing-library/user-event';
import { AccessDeniedError, SessionRenewalError, EMPTY_SNAPSHOT, money, monthInSantoDomingo, todayInSantoDomingo } from './model';
const mocks=vi.hoisted(()=>({
  getSession:vi.fn(), signInWithPassword:vi.fn(), signOut:vi.fn(),
  onAuthStateChange:vi.fn(), load:vi.fn(), confirm:vi.fn(), save:vi.fn(), manual:vi.fn(),learn:vi.fn(),toggle:vi.fn()
}));
vi.mock('./repository',()=>({
  createQuantaClient:()=>({auth:{getSession:mocks.getSession,signInWithPassword:mocks.signInWithPassword,signOut:mocks.signOut,onAuthStateChange:mocks.onAuthStateChange}}),
  loadSnapshot:mocks.load,confirmBankNotice:mocks.confirm,savePlan:mocks.save,recordManual:mocks.manual,correctCategory:mocks.learn,setRuleEnabled:mocks.toggle
}));
const session={user:{id:'synthetic-user'},access_token:'synthetic'};
const fixture={...EMPTY_SNAPSHOT,ownerId:'synthetic-owner',history:[{id:'old',occurred_on:'2026-01-01',kind:'expense',amount_minor:12345,currency:'DOP',description:'Histórico ficticio'}],inbox:[{id:'e1',record_kind:'bank_notice',status:'pending',occurred_on:'2026-12-27',merchant:'Comercio de prueba',bank:'Banco',kind:'expense',amount_minor:3399,currency:'DOP',review_reason:'candidate',suggested_category:'Other',can_confirm:true}],current:[]};
describe('QUANTA v2 authenticated interface',()=>{
  beforeEach(()=>{vi.clearAllMocks();localStorage.removeItem('quanta-v2-theme');mocks.onAuthStateChange.mockReturnValue({data:{subscription:{unsubscribe:vi.fn()}}});mocks.getSession.mockResolvedValue({data:{session},error:null});mocks.load.mockResolvedValue(fixture);mocks.confirm.mockResolvedValue('tx');mocks.save.mockResolvedValue('plan');mocks.manual.mockResolvedValue('tx-manual');mocks.learn.mockResolvedValue(undefined);mocks.toggle.mockResolvedValue(undefined);});
  it('does not request financial data before login',async()=>{mocks.getSession.mockResolvedValue({data:{session:null},error:null});render(<QuantaV2/>);expect(await screen.findByLabelText('Correo electrónico')).toBeInTheDocument();expect(mocks.load).not.toHaveBeenCalled();});
  it('lets the user reveal or conceal a password and explicitly remember the session',async()=>{localStorage.clear();mocks.getSession.mockResolvedValue({data:{session:null},error:null});mocks.signInWithPassword.mockResolvedValue({error:null});render(<QuantaV2/>);fireEvent.change(await screen.findByLabelText('Correo electrónico'),{target:{value:'synthetic@example.test'}});fireEvent.change(screen.getByLabelText('Contraseña'),{target:{value:'synthetic-password'}});fireEvent.click(screen.getByRole('button',{name:'Mostrar contraseña'}));expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type','text');fireEvent.click(screen.getByRole('button',{name:'Ocultar contraseña'}));expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type','password');fireEvent.click(screen.getByLabelText('Mantener sesión y recordar mi correo en este dispositivo'));fireEvent.click(screen.getByRole('button',{name:'Entrar a QUANTA'}));await waitFor(()=>expect(mocks.signInWithPassword).toHaveBeenCalledWith({email:'synthetic@example.test',password:'synthetic-password'}));expect(localStorage.getItem('quanta-v2-email')).toBe('synthetic@example.test');expect(JSON.stringify(localStorage)).not.toContain('synthetic-password');});
  it('shows historical records independently from current flow',async()=>{render(<QuantaV2/>);expect(await screen.findByText('Tu dinero de un vistazo')).toBeInTheDocument();expect(screen.getByText('Aún no hay movimientos confirmados en este período.')).toBeInTheDocument();fireEvent.click(within(screen.getByLabelText('Navegación principal')).getByRole('button',{name:'Historial'}));fireEvent.change(screen.getByLabelText('Mes de la línea de tiempo'),{target:{value:'2026-01'}});expect(await screen.findByText('Archivo de Firebase · este mes')).toBeVisible();expect(screen.getByText('Histórico ficticio')).toBeVisible();});
  it('requires an explicit confirmation before posting an eligible bank notice',async()=>{render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(screen.getByRole('button',{name:/Por revisar/}));fireEvent.click(await screen.findByRole('button',{name:'Confirmar'}));expect(mocks.confirm).not.toHaveBeenCalled();expect(screen.getByRole('dialog')).toBeInTheDocument();fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Confirmar'}));await waitFor(()=>expect(mocks.confirm).toHaveBeenCalledWith(expect.anything(),'e1'));expect(await screen.findByText('Aviso conciliado. No se modificó ningún saldo bancario.')).toBeInTheDocument();});
  it('creates a current budget independently of historical budgets',async()=>{render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(within(screen.getByLabelText('Navegación principal')).getByRole('button',{name:'Presupuesto'}));fireEvent.click(await screen.findByRole('button',{name:'Nuevo presupuesto'}));const modal=screen.getByRole('dialog');fireEvent.change(within(modal).getByLabelText('Nombre'),{target:{value:'Hogar'}});fireEvent.change(within(modal).getByLabelText('Límite'),{target:{value:'200.50'}});fireEvent.click(within(modal).getByRole('button',{name:'Guardar'}));await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith(expect.anything(),'current_budgets','synthetic-owner',{name:'Hogar',currency:'DOP',limit_minor:20050,period:'monthly',category:null},undefined));});
  it('records manual amounts in exact minor units with an idempotency key',async()=>{render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(screen.getByRole('button',{name:'Registrar manualmente'}));const modal=screen.getByRole('dialog');fireEvent.change(within(modal).getByLabelText('Concepto'),{target:{value:'Prueba manual'}});fireEvent.change(within(modal).getByLabelText('Importe'),{target:{value:'23.45'}});fireEvent.click(within(modal).getByRole('button',{name:'Guardar'}));await waitFor(()=>expect(mocks.manual).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({p_key:expect.any(String),p_kind:'expense',p_amount_minor:2345,p_description:'Prueba manual'})));});
  it('learns only after explicit category correction on linked evidence',async()=>{mocks.load.mockResolvedValue({...fixture,inbox:[{...fixture.inbox[0],status:'linked',can_confirm:false,can_learn:true,effective_category:'Otro'}]});render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(screen.getByRole('button',{name:/Por revisar/}));fireEvent.change(screen.getByLabelText('Filtrar avisos'),{target:{value:'linked'}});fireEvent.click(await screen.findByRole('button',{name:'Categorizar'}));const modal=screen.getByRole('dialog');expect(mocks.learn).not.toHaveBeenCalled();fireEvent.change(within(modal).getByLabelText('Categoría'),{target:{value:'Electricidad'}});fireEvent.click(within(modal).getByRole('button',{name:'Guardar categoría'}));await waitFor(()=>expect(mocks.learn).toHaveBeenCalledWith(expect.anything(),'e1','Electricidad',true));});
  it('allows an enabled learned rule to be paused',async()=>{mocks.load.mockResolvedValue({...fixture,rules:[{id:'r1',merchant_key:'cepm test',bank:'popular',currency:'DOP',kind:'expense',category:'Electricidad',enabled:true,updated_at:'2026-12-27'}]});render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(screen.getByRole('button',{name:/Por revisar/}));fireEvent.click(await screen.findByRole('button',{name:'Pausar'}));await waitFor(()=>expect(mocks.toggle).toHaveBeenCalledWith(expect.anything(),'r1',false));});
  it('keeps advanced links in the menu and persists appearance',async()=>{render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(screen.getByRole('button',{name:'Abrir menú'}));const menu=screen.getByLabelText('Menú y ajustes');expect(within(menu).getByRole('button',{name:'Historial'})).toBeInTheDocument();expect(within(menu).queryByRole('button',{name:'Configuración histórica'})).not.toBeInTheDocument();fireEvent.click(within(menu).getByRole('button',{name:'Cambiar a modo claro'}));expect(document.querySelector('.qv2-shell')).toHaveAttribute('data-theme','light');expect(localStorage.getItem('quanta-v2-theme')).toBe('light');fireEvent.click(within(menu).getByRole('button',{name:'Configuración'}));expect(await screen.findByText('Apariencia y conexiones')).toBeInTheDocument();expect(screen.queryByLabelText('Menú y ajustes')).not.toBeInTheDocument();});
  it('keeps historic goals separate from current dashboard progress and shows upcoming commitments',async()=>{mocks.load.mockResolvedValue({...fixture,currentGoals:[{id:'goal',name:'Meta vigente',currency:'DOP',saved_minor:25000,target_minor:100000,archived:false}],goals:[{id:'oldGoal',name:'Meta antigua',currency:'DOP',saved_minor:100000,target_minor:100000}],recurring:[{id:'r1',name:'Renta prevista',direction:'expense',active:true,currency:'DOP',amount_minor:null,next_on:'2099-01-27',next_window_end:'2099-01-29',day_start:27,day_end:29,frequency:'monthly',source_type:'manual'}]});render(<QuantaV2/>);expect(await screen.findByText('Meta vigente')).toBeInTheDocument();expect(screen.getByLabelText('Progreso de Meta vigente')).toHaveAttribute('value','25');expect(screen.queryByText('Meta antigua')).not.toBeInTheDocument();expect(screen.getByText('Renta prevista')).toBeInTheDocument();});
  it('filters confirmed income and expenses independently',async()=>{mocks.load.mockResolvedValue({...fixture,current:[{id:'in',occurred_on:'2026-12-27',kind:'income',currency:'DOP',amount_minor:10000,description:'Ingreso ficticio'},{id:'out',occurred_on:'2026-12-27',kind:'expense',currency:'DOP',amount_minor:1000,description:'Egreso ficticio'}]});render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');fireEvent.click(within(screen.getByLabelText('Navegación principal')).getByRole('button',{name:'Ingresos'}));fireEvent.change(screen.getByLabelText('Período'),{target:{value:'2026-12'}});const visible=within(document.querySelector('[data-active-view=true]') as HTMLElement);expect(visible.getByText('Ingreso ficticio')).toBeInTheDocument();expect(visible.queryByText('Egreso ficticio')).not.toBeInTheDocument();});
  it('restores each view scroll position and its filters when navigating by tabs and swipes',async()=>{
    const previousWidth=window.innerWidth;
    Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
    try{
      render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
      const scroll=document.scrollingElement??document.documentElement;
      const main=screen.getByRole('main');
      const active=()=>document.querySelector('[data-active-view=true]') as HTMLElement;
      const tab=(name:string)=>within(screen.getByLabelText('Navegación principal')).getByRole('button',{name:new RegExp('^'+name)});
      const swipe=(x1:number,x2:number,y2=130)=>{
        fireEvent.touchStart(active(),{touches:[{clientX:x1,clientY:130}]});
        fireEvent.touchEnd(active(),{touches:[],changedTouches:[{clientX:x2,clientY:y2}]});
      };
      scroll.scrollTop=620;
      swipe(290,90);
      expect(tab('Ingresos')).toHaveAttribute('aria-current','page');
      expect(scroll.scrollTop).toBe(0);
      fireEvent.change(within(active()).getByLabelText('Buscar movimiento'),{target:{value:'prueba'}});
      scroll.scrollTop=340;
      swipe(280,70,380);
      expect(tab('Ingresos')).toHaveAttribute('aria-current','page');
      swipe(90,290);
      expect(tab('Inicio')).toHaveAttribute('aria-current','page');
      expect(scroll.scrollTop).toBe(620);
      fireEvent.click(tab('Ingresos'));
      expect(scroll.scrollTop).toBe(340);
      expect(within(active()).getByLabelText('Buscar movimiento')).toHaveValue('prueba');
      fireEvent.click(tab('Ingresos'));
      expect(scroll.scrollTop).toBe(340);
      expect(main.querySelectorAll('.qv2-view:not([hidden])')).toHaveLength(1);
    }finally{Object.defineProperty(window,'innerWidth',{configurable:true,value:previousWidth});}
  });
  it('shows current spending by bank on the dashboard, excludes archived and unidentified amounts',async()=>{
    const month=monthInSantoDomingo();
    const date=month+'-01';
    const tx={occurred_on:date,kind:'expense',currency:'DOP',description:'Sintético'};
    mocks.load.mockResolvedValue({...fixture,current:[{...tx,id:'p',bank:'Popular',amount_minor:12000},{...tx,id:'b',bank:'Banreservas',amount_minor:3500},{...tx,id:'u',amount_minor:9000},{...tx,id:'w',bank:'Popular',kind:'withdrawal',amount_minor:5000}],history:[{...tx,id:'h',bank:'Popular',amount_minor:70000}]});
    render(<QuantaV2/>);
    const title=await screen.findByRole('heading',{name:'Mis gastos por banco'});
    const panel=within(title.closest('section')!);
    const popular=within(panel.getByRole('heading',{name:'Popular'}).closest('article')!);
    expect(popular.getByText(money(12000,'DOP'))).toBeInTheDocument();
    expect(popular.getByText(money(5000,'DOP'))).toBeInTheDocument();
    expect(panel.getByText(money(3500,'DOP'))).toBeInTheDocument();
    expect(panel.queryByText(money(70000,'DOP'))).not.toBeInTheDocument();
    expect(panel.getByText(/1 movimientos sin banco verificado/)).toBeInTheDocument();
  });
  it('opens goals and accounts directly and starts a manual income with the correct type',async()=>{
    render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
    const active=()=>within(document.querySelector('[data-active-view=true]') as HTMLElement);
    fireEvent.click(active().getByRole('button',{name:'Metas'}));
    expect(active().getByRole('button',{name:'Metas'})).toHaveAttribute('aria-pressed','true');
    expect(active().getByRole('button',{name:'Nueva meta'})).toBeVisible();
    const nav=within(screen.getByLabelText('Navegación principal'));
    fireEvent.click(nav.getByRole('button',{name:'Inicio'}));
    fireEvent.click(active().getByRole('button',{name:'Configurar cuentas'}));
    expect(active().getByRole('button',{name:'Nueva cuenta'})).toBeVisible();
    fireEvent.click(nav.getByRole('button',{name:'Ingresos'}));
    fireEvent.click(active().getByRole('button',{name:'Nuevo ingreso'}));
    expect(within(screen.getByRole('dialog')).getByLabelText('Tipo')).toHaveValue('income');
  });
  it('fails closed if authenticated account has no authorized owner',async()=>{mocks.load.mockRejectedValue(new Error('Esta cuenta no tiene acceso autorizado a QUANTA.'));render(<QuantaV2/>);expect(await screen.findByRole('alert')).toHaveTextContent('no tiene acceso autorizado');expect(screen.queryByText('Histórico ficticio')).not.toBeInTheDocument();});

  it('preserves movements on a partial failure, distinguishes missing goals, and disables exports',async()=>{
    const current=[{id:'partial',occurred_on:monthInSantoDomingo()+'-01',kind:'income',currency:'DOP',amount_minor:123456,description:'Ingreso conservado'}];
    mocks.load.mockResolvedValue({...fixture,current,unavailable:['plantillas del Coach','metas']});
    render(<QuantaV2/>);
    expect(await screen.findByText('Ingreso conservado')).toBeVisible();
    expect(screen.getByText(/No se pudo cargar: plantillas del Coach, metas/)).toBeVisible();
    expect(screen.getByText('Metas no disponibles en esta carga.')).toBeVisible();
    expect(screen.queryByText('Define cuánto quieres ahorrar y sigue tu progreso.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Abrir menú'}));
    fireEvent.click(within(screen.getByLabelText('Menú y ajustes')).getByRole('button',{name:'Configuración'}));
    fireEvent.click(screen.getByRole('button',{name:'Datos'}));
    expect(screen.getByText(/No se puede exportar ahora/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'JSON'})).not.toBeInTheDocument();
  });
  it('retains last successful data on network failure but clears it on revoked access',async()=>{
    const current=[{id:'old-income',occurred_on:monthInSantoDomingo()+'-01',kind:'income',currency:'DOP',amount_minor:123456,description:'Importe privado ficticio'}];
    mocks.load.mockResolvedValue({...fixture,current});
    render(<QuantaV2/>);
    expect(await screen.findByText('Importe privado ficticio')).toBeVisible();
    mocks.load.mockRejectedValueOnce(new Error('Sin conexión'));
    fireEvent.click(screen.getByRole('button',{name:'Actualizar datos'}));
    expect(await screen.findByText(/Mostramos los últimos datos cargados/)).toBeVisible();
    expect(screen.getByText('Importe privado ficticio')).toBeVisible();
    expect(screen.getByText(/Sin conexión · datos de/)).toBeVisible();
    mocks.load.mockRejectedValueOnce(new AccessDeniedError('Esta cuenta no tiene acceso autorizado a QUANTA.'));
    fireEvent.click(screen.getByRole('button',{name:'Reintentar'}));
    expect(await screen.findByText(/no tiene acceso autorizado/)).toBeVisible();
    expect(screen.queryByText('Importe privado ficticio')).not.toBeInTheDocument();
    expect(screen.queryByText(money(123456,'DOP'))).not.toBeInTheDocument();
  });
  it('shows overdue commitments on expenses, lets them be checked without booking payment, and forecasts future months',async()=>{
    localStorage.removeItem('quanta-checked-commitments:synthetic-user');
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
    const today=todayInSantoDomingo(),month=today.slice(0,7);
    const recurring=[{id:'overdue',owner_id:'synthetic-owner',service_key:'manual:overdue',name:'Compromiso ficticio',direction:'expense',currency:'DOP',amount_minor:10000,frequency:'monthly',day_start:1,day_end:1,latest_due_on:null,next_on:null,next_window_end:null,date_basis:'manual_window',source_type:'manual',observed_months:0,active:true}];
    mocks.load.mockResolvedValue({...fixture,recurring});
    render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
    fireEvent.click(within(screen.getByLabelText('Navegación principal')).getByRole('button',{name:'Gastos'}));
    const active=()=>within(document.querySelector('[data-active-view=true]') as HTMLElement);
    expect(active().getByText('Pago por comprobar')).toBeVisible();
    expect(active().getByText('Sin previsiones')).toBeVisible();
    fireEvent.click(active().getByRole('button',{name:'Ya lo comprobé: Compromiso ficticio'}));
    expect(active().queryByText('Pago por comprobar')).not.toBeInTheDocument();
    expect(mocks.manual).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('quanta-checked-commitments:synthetic-user')!)).toEqual(['overdue:'+month+'-01']);
    fireEvent.click(active().getByRole('button',{name:'Mes siguiente'}));
    expect(active().getByText('Compromiso ficticio')).toBeVisible();
    expect(active().queryByText('Pago por comprobar')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('shows carried month-end checks on Inicio, Ingresos and Calendario in January without booking them',async()=>{
    vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));
    try {
      localStorage.removeItem('quanta-checked-commitments:synthetic-user');
      const recurring=[{id:'month-end-income',owner_id:'synthetic-owner',service_key:'manual:month-end',name:'Ingreso de fin de mes',direction:'income',currency:'DOP',amount_minor:50000,frequency:'monthly',day_start:30,day_end:31,latest_due_on:null,next_on:null,next_window_end:null,date_basis:'manual_window',source_type:'manual',observed_months:0,active:true}];
      mocks.load.mockResolvedValue({...fixture,recurring});
      render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
      const active=()=>within(document.querySelector('[data-active-view=true]') as HTMLElement);
      expect(active().getByText('Cobro por comprobar')).toBeVisible();
      expect(active().getByText('Previsto 2026-12-30 a 2026-12-31')).toBeVisible();
      fireEvent.click(within(screen.getByLabelText('Navegación principal')).getByRole('button',{name:'Ingresos'}));
      expect(active().getByText('Cobro por comprobar')).toBeVisible();
      fireEvent.click(active().getByRole('button',{name:'Calendario'}));
      expect(active().getByText('Cobro por comprobar')).toBeVisible();
      fireEvent.click(active().getByRole('button',{name:'Ya lo comprobé: Ingreso de fin de mes'}));
      expect(active().queryByText('Cobro por comprobar')).not.toBeInTheDocument();
      expect(mocks.manual).not.toHaveBeenCalled();
    }finally{vi.useRealTimers();}
  });
  it('preserves a transient session failure and presents an explicit way to sign in again',async()=>{
    const current=[{id:'session-income',occurred_on:monthInSantoDomingo()+'-01',kind:'income',currency:'DOP',amount_minor:345678,description:'Ingreso durante renovación'}];
    mocks.load.mockResolvedValue({...fixture,current});mocks.signOut.mockResolvedValue({error:null});
    render(<QuantaV2/>);expect(await screen.findByText('Ingreso durante renovación')).toBeVisible();
    mocks.load.mockRejectedValueOnce(new SessionRenewalError('No se pudo renovar tu sesión. Reintenta o vuelve a entrar.'));
    fireEvent.click(screen.getByRole('button',{name:'Actualizar datos'}));
    expect(await screen.findByText(/No se pudo renovar tu sesión/)).toBeVisible();
    expect(screen.getByText('Ingreso durante renovación')).toBeVisible();
    expect(screen.getByText(/Sesión por renovar · datos de/)).toBeVisible();
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Volver a entrar'}));
    await waitFor(()=>expect(mocks.signOut).toHaveBeenCalledWith({scope:'local'}));
  });
  it.each([true,false])('shows immediate sign-out progress and prevents repeated requests (existing data: %s)',async hasData=>{
    let complete!:(result:{error:Error|null})=>void;
    mocks.signOut.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve}));
    const fail=new SessionRenewalError('No se pudo renovar tu sesión. Reintenta o vuelve a entrar.');
    if(!hasData)mocks.load.mockRejectedValueOnce(fail);
    render(<QuantaV2/>);
    if(hasData){
      await screen.findByText('Tu dinero de un vistazo');
      mocks.load.mockRejectedValueOnce(fail);
      fireEvent.click(screen.getByRole('button',{name:'Actualizar datos'}));
    }
    const button=await screen.findByRole('button',{name:'Volver a entrar'});
    fireEvent.click(button);
    const pending=screen.getByRole('button',{name:'Cerrando sesión…'});
    expect(pending).toBeDisabled();
    expect(screen.getByRole('button',{name:'Reintentar'})).toBeDisabled();
    fireEvent.click(pending);
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    await act(async()=>complete({error:new Error('offline')}));
    expect(screen.getByRole('button',{name:'Volver a entrar'})).toBeEnabled();
    expect(screen.getByText('No se pudo cerrar la sesión. Reintenta cuando haya conexión.')).toBeVisible();
  });
  it('does not unlock export or remove the stale warning during a delayed retry',async()=>{
    render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
    fireEvent.click(screen.getByRole('button',{name:'Abrir menú'}));
    fireEvent.click(within(screen.getByLabelText('Menú y ajustes')).getByRole('button',{name:'Configuración'}));
    fireEvent.click(screen.getByRole('button',{name:'Datos'}));
    expect(screen.getByRole('button',{name:'JSON'})).toBeVisible();
    mocks.load.mockRejectedValueOnce(new Error('Red inestable'));
    fireEvent.click(screen.getByRole('button',{name:'Actualizar datos'}));
    expect(await screen.findByText(/Red inestable.*Mostramos los últimos datos cargados/)).toBeVisible();
    expect(screen.getByText(/No se puede exportar ahora/)).toBeVisible();
    let resolve!: (value:unknown)=>void;
    mocks.load.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    fireEvent.click(screen.getByRole('button',{name:'Reintentar'}));
    expect(screen.getByRole('button',{name:'Reintentando…'})).toBeDisabled();
    expect(screen.getByText(/Mostramos los últimos datos cargados/)).toBeVisible();
    expect(screen.getByText(/No se puede exportar ahora/)).toBeVisible();
    for(const name of ['JSON','CSV','PDF'])expect(screen.queryByRole('button',{name})).not.toBeInTheDocument();
    await act(async()=>resolve(fixture));
    expect(await screen.findByRole('button',{name:'JSON'})).toBeVisible();
    expect(screen.queryByText(/Mostramos los últimos datos cargados/)).not.toBeInTheDocument();
  },15000);
  it('distinguishes unavailable invoices, rules, notifications and prompts from genuine empty sections',async()=>{
    mocks.load.mockResolvedValue({...fixture,inbox:[],unavailable:['facturas','reglas aprendidas','plantillas del Coach','configuración del Coach','metas']});
    render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
    fireEvent.click(screen.getByRole('button',{name:/Por revisar/}));
    expect(screen.getByText(/Facturas no disponibles en esta carga/)).toBeVisible();
    expect(screen.getByText(/Reglas aprendidas no disponibles en esta carga/)).toBeVisible();
    expect(screen.queryByText('Todavía no hay facturas detectadas.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Aún no hay reglas creadas por ti/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:/Abrir notificaciones/}));
    expect(screen.getByText(/Las alertas pueden estar incompletas/)).toBeVisible();
    expect(screen.queryByText('No hay alertas en esta vista.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Abrir menú'}));
    fireEvent.click(within(screen.getByLabelText('Menú y ajustes')).getByRole('button',{name:'Configuración'}));
    fireEvent.click(screen.getByRole('button',{name:'IA'}));
    expect(screen.getByText(/Plantillas del Coach no disponibles en esta carga/)).toBeVisible();
    expect(screen.getByText(/Configuración del Coach no disponible en esta carga/)).toBeVisible();
    expect(screen.queryByText('No hay plantilla disponible.')).not.toBeInTheDocument();
  });
  it('moves focus to the active heading when a confirmed notice disables and removes its opener',async()=>{
    const user=userEvent.setup();
    render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
    await user.click(screen.getByRole('button',{name:/Por revisar/}));
    const opener=await screen.findByRole('button',{name:'Confirmar'});
    await user.click(opener);
    let resolve!: (value:string)=>void;mocks.confirm.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Confirmar'}));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toBeDisabled();
    expect(screen.getByRole('heading',{name:'Conciliación',level:1})).toHaveFocus();
    mocks.load.mockResolvedValue({...fixture,inbox:[]});
    await act(async()=>resolve('confirmed-tx'));
    expect(screen.getByRole('heading',{name:'Conciliación',level:1})).toHaveFocus();
  });
  it('moves focus to the view heading after archiving removes the Edit button',async()=>{
    const user=userEvent.setup();
    const account={owner_id:'synthetic-owner',id:'account',name:'Cuenta ficticia para archivar',currency:'DOP',balance_minor:null,as_of:null,archived:false};
    mocks.load.mockResolvedValue({...fixture,currentAccounts:[account]});
    render(<QuantaV2/>);await screen.findByText('Tu dinero de un vistazo');
    await user.click(within(screen.getByRole('heading',{name:'Mis cuentas'}).closest('section')!).getByRole('button',{name:'Gestionar'}));
    const opener=screen.getByRole('button',{name:'Editar'});await user.click(opener);
    mocks.save.mockImplementationOnce(async()=>{mocks.load.mockResolvedValue({...fixture,currentAccounts:[{...account,archived:true}]});return 'account';});
    await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:/Archivar/}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).not.toBeInTheDocument();
    expect(screen.getByRole('heading',{name:'Presupuesto',level:1})).toHaveFocus();
  });
});
