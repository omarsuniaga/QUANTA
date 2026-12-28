import {chromium as pw} from 'playwright-core';
import chromium from '@sparticuz/chromium';
import fs from 'node:fs/promises';
const base='http://127.0.0.1:4180'; // Only the local, synthetic build is allowed.
const today=new Date().toISOString().slice(0,10),month=today.slice(0,7);
const user={id:'23da5afb-f1c7-43c5-ba39-aebf7c7ddb8a',aud:'authenticated',role:'authenticated',email:'fiction@example.test',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const jwt=[{alg:'HS256',typ:'JWT'},{sub:user.id,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600}].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')+'.synthetic';
const owner='synthetic-owner',tag={owner_id:owner,currency:'DOP',archived:false};
const fixtures={
 quanta_profile:{owner_id:owner},
 quanta_current_movements:[{id:'income',occurred_on:month+'-01',kind:'income',amount_minor:15000000,currency:'DOP',description:'Ingreso ficticio',category:'Prueba',source:'manual'},{id:'expense',occurred_on:month+'-02',kind:'expense',amount_minor:120000,currency:'DOP',description:'Gasto ficticio',category:'Alimentación',bank:'Popular',source:'gmail'}],
 quanta_current_accounts:[{...tag,id:'acc',name:'Cuenta sintética',balance_minor:900000,as_of:today},{...tag,id:'acc-arch',name:'Cuenta archivada',balance_minor:5000,as_of:today,archived:true}],
 quanta_current_budgets:[{...tag,id:'budget',name:'Mercado ficticio',limit_minor:650000,category:'Alimentación',period:'monthly'}],
 quanta_current_goals:[{...tag,id:'goal',name:'Meta ficticia',target_minor:15000000,saved_minor:4500000,target_date:null}],
 quanta_recurring_schedule:[{...tag,id:'rent',service_key:'manual:rent',name:'Renta ficticia',direction:'expense',amount_minor:1900000,frequency:'monthly',day_start:1,day_end:5,latest_due_on:null,next_on:null,next_window_end:null,date_basis:'manual_window',source_type:'manual',observed_months:0,active:true}],
 quanta_bank_inbox:[{id:'notice',record_kind:'bank_notice',status:'pending',occurred_on:today,merchant:'Prueba compra',bank:'Popular',kind:'expense',amount_minor:1234,currency:'DOP',can_confirm:true,source_status:'approved',review_reason:'candidate',suggested_category:'Prueba'}]
};
let browser;
try { browser=await pw.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:true}); }catch(e){console.log('fallback',String(e).slice(0,300));browser=await pw.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage'],headless:true})}
const axe=await fs.readFile(new URL('./node_modules/axe-core/axe.min.js',import.meta.url),'utf8');
const reports=[];
for(const width of [320,390,1366]){
 for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:width===1366?900:844},serviceWorkers:'block'});
  await context.addInitScript(t=>localStorage.setItem('quanta-v2-theme',t),theme);
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin===base)return route.continue();
   if(url.origin!=='https://quantaphase1fixture.supabase.co')return route.abort();
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','content-type':'application/json'};
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(url.pathname==='/auth/v1/token')return route.fulfill({status:200,headers,json:{access_token:jwt,refresh_token:'synthetic-refresh',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user}});
   if(url.pathname==='/auth/v1/user')return route.fulfill({status:200,headers,json:user});
   if(url.pathname.startsWith('/rest/v1/'))return route.fulfill({status:200,headers,json:fixtures[url.pathname.split('/').at(-1)]??[]});
   return route.fulfill({status:404,headers,json:{message:'fixture only'}});
  });
  const page=await context.newPage();const errs=[];page.on('pageerror',e=>errs.push(e.message));
  await page.goto(base);await page.getByLabel('Correo electrónico').fill('fiction@example.test');await page.getByLabel('Contraseña',{exact:true}).fill('synthetic-password');await page.getByRole('button',{name:'Entrar a QUANTA'}).click();
  await page.getByText('Tu dinero de un vistazo').waitFor({timeout:15000});await page.evaluate(axe);
  const nav=page.getByRole('navigation',{name:'Navegación principal'});
  for(const view of ['Inicio','Ingresos','Gastos','Presupuesto','Metas','Cuentas','Conciliación','Calendario','Historial','Coach financiero','Configuración','Notificaciones']){
   if(view==='Metas'||view==='Cuentas')await page.locator('[data-active-view=true]').getByRole('button',{name:view,exact:true}).click();
   else if(view!=='Inicio'){
    const destination=nav.getByRole('button',{name:view,exact:true});
    if(await destination.isVisible())await destination.click();
    else {await page.getByRole('button',{name:'Abrir menú'}).click();await page.getByLabel('Menú y ajustes').getByRole('button',{name:view,exact:true}).click();}
   }
   await page.waitForTimeout(100);
   const result=await page.evaluate(async()=>{
    const rr=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}});
    const visible=[...document.querySelectorAll('.qv2-shell button,.qv2-shell select')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(el).visibility!=='hidden'});
    return {overflow:document.documentElement.scrollWidth>innerWidth,short:visible.filter(el=>el.getBoundingClientRect().height<43.5).map(e=>[e.textContent?.trim().slice(0,45)||e.getAttribute('aria-label'),Math.round(e.getBoundingClientRect().height)]),violations:rr.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))};
   });reports.push({width,theme,view,...result,errs:[...errs]});
  }
  await nav.getByRole('button',{name:'Ingresos',exact:true}).click();await page.getByRole('button',{name:'Nuevo ingreso'}).click();const dialog=page.getByRole('dialog');await dialog.waitFor();
  const dialogAxe=await page.evaluate(async()=>{const rr=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}});return {overflow:document.documentElement.scrollWidth>innerWidth,violations:rr.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))}});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});const focus=await page.evaluate(()=>document.activeElement?.textContent?.trim());
  reports.push({width,theme,view:'Dialog',...dialogAxe,focus,errs:[...errs]});
  await context.close();
 }
}
console.log(JSON.stringify(reports,null,2));await browser.close();
if(reports.some(r=>r.overflow||r.short?.length||r.violations.length||r.errs.length||(r.view==='Dialog'&&r.focus!=='Nuevo ingreso')))process.exitCode=1;
