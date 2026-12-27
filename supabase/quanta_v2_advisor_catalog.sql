-- Versioned prompts, encrypted API credential storage and hard usage caps.
-- No provider secret or master encryption key is created by this migration.
begin;
create table quanta.advisor_prompt_versions(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 id uuid not null default gen_random_uuid(),
 template_key text not null check(template_key in ('overview','budget','savings','trends')),
 version integer not null check(version>0),
 title text not null check(length(title) between 1 and 100),
 body text not null check(length(btrim(body)) between 120 and 6000),
 origin text not null check(origin in ('system','user')),
 created_at timestamptz not null default now(),
 primary key(owner_id,id),
 unique(owner_id,template_key,version),
 unique(owner_id,template_key,id)
);
create table quanta.advisor_prompt_active(
 owner_id uuid not null,
 template_key text not null,
 version_id uuid not null,
 changed_at timestamptz not null default now(),
 primary key(owner_id,template_key),
 foreign key(owner_id,template_key,version_id) references quanta.advisor_prompt_versions(owner_id,template_key,id) on delete restrict
);
create index advisor_active_version_idx on quanta.advisor_prompt_active(owner_id,template_key,version_id);
create table quanta.advisor_runs(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 id uuid not null,
 provider text not null check(provider in ('groq','gemini','xai','minimax')),
 prompt_version_id uuid not null,
 period text not null check(period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 status text not null default 'reserved' check(status in ('reserved','completed','failed')),
 created_at timestamptz not null default now(),
 primary key(owner_id,id),
 foreign key(owner_id,prompt_version_id) references quanta.advisor_prompt_versions(owner_id,id) on delete restrict
);
create index advisor_runs_quota_idx on quanta.advisor_runs(owner_id,created_at);
create index advisor_runs_prompt_idx on quanta.advisor_runs(owner_id,prompt_version_id);
do $pol$
declare n text;
begin
 foreach n in array array['advisor_prompt_versions','advisor_prompt_active','advisor_runs'] loop
 execute format('alter table quanta.%I enable row level security',n);
 execute format('alter table quanta.%I force row level security',n);
 execute format('revoke all on quanta.%I from public,anon,authenticated,service_role',n);
 execute format('grant select,insert on quanta.%I to authenticated',n);
 execute format('create policy advisor_self_read on quanta.%I for select to authenticated using(exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n);
 execute format('create policy advisor_self_add on quanta.%I for insert to authenticated with check(exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n);
 if n<>'advisor_prompt_versions' then
 execute format('create policy advisor_self_update on quanta.%I for update to authenticated using(exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid()))) with check(exists(select 1 from quanta.owners o where o.id=%I.owner_id and o.auth_user_id=(select auth.uid())))',n,n,n);
 end if;
 end loop;
end $pol$;
grant update(version_id,changed_at) on quanta.advisor_prompt_active to authenticated;
grant update(status) on quanta.advisor_runs to authenticated;
create view public.quanta_advisor_prompts with(security_invoker=true) as
select p.id,p.template_key,p.version,p.title,p.body,p.origin,p.created_at,(a.version_id=p.id) as active
from quanta.advisor_prompt_versions p join quanta.advisor_prompt_active a on a.owner_id=p.owner_id and a.template_key=p.template_key;
revoke all on public.quanta_advisor_prompts from public,anon,authenticated,service_role;
grant select on public.quanta_advisor_prompts to authenticated;
-- Templates are content only; immutable hard financial/privacy guards live in the server.
insert into quanta.advisor_prompt_versions(owner_id,template_key,version,title,body,origin)
select o.id,x.k,1,x.title,x.body,'system' from quanta.owners o cross join(values
('overview','Panorama financiero',$p$Analiza el período y la cobertura de los datos. Identifica hasta tres hallazgos prioritarios: magnitud del gasto por categorías, diferencia frente a presupuestos y avance de metas. Compara con el período anterior comparable solo si hay datos; expresa cambios absolutos y porcentuales con moneda, base y fechas. Separa ingresos percibidos, salidas registradas, facturas sin pago comprobado e ingresos esperados (si faltan, dilo). Explica qué evidencia sustenta cada hallazgo. Propón hasta tres acciones concretas, reversibles y priorizadas por impacto y viabilidad. Para cada acción: categoría, ahorro hipotético cuantificado, plazo o condición, efecto sobre una meta vigente y qué información falta. No recortes gastos esenciales sin conocer su necesidad. Termina con una pregunta útil solo si aclara una decisión importante.$p$),
('budget','Optimización de presupuesto',$p$Evalúa por separado cada moneda. Compara gastos confirmados del período con límites mensuales y anuales; señala sobrepasos y categorías que concentran mayor proporción del gasto. No confundas una factura pendiente con un débito o una transferencia interna con gasto. Usa el período comparable y reconoce meses parciales. Diferencia obligaciones esenciales de gastos discrecionales solo cuando los datos lo permiten; si no, pide confirmación. Presenta hasta tres ajustes priorizados al presupuesto, con límite propuesto como borrador, cálculo de ahorro o reducción, razones, riesgos y efecto sobre metas. No incrementes automáticamente ningún presupuesto ni sugieras incumplir obligaciones. Señala los datos y coberturas faltantes.$p$),
('savings','Estrategias y metas de ahorro',$p$Compara el plan 80/20 (80% para gastos, 20% para ahorro); 50/30/20 (necesidades, deseos, ahorro/deuda); 70/20/10 (gastos, ahorro, reserva/deuda) y presupuesto de base cero (asignar cada ingreso confirmado a una finalidad). Explica brevemente qué exige cada plan, cuándo no conviene, cómo proteger obligaciones y evitar contar ingresos no cobrados. Utiliza las asignaciones exactas ya calculadas por moneda; no conviertas monedas sin tasa fechada y proporcionada. Selecciona el plan más viable, o indica que faltan ingresos, saldos actuales, deudas o gastos esenciales para recomendar uno con confianza. Usa las metas activas y su monto restante; propone hasta tres escenarios de reducción de gastos discrecionales, con importes y plazos condicionales ya calculados. No prometas rentabilidades ni ejecutes transferencias. Prioriza un fondo de emergencia antes de sugerir compromisos de ahorro que puedan dejar al usuario sin liquidez.$p$),
('trends','Tendencias y patrones',$p$Compara el mes seleccionado con el anterior usando los mismos días si el período actual está incompleto. Mantén cada moneda separada. Presenta hasta tres cambios relevantes por monto absoluto y porcentaje solo cuando el denominador previo sea positivo. Si no hay datos comparables, identifica la brecha en vez de afirmar que el gasto cayó o creció. Destaca patrones recurrentes o cambios de categoría que pueden ser relevantes; no infieras causalidad, no confundas avisos duplicados y no extrapoles un mes parcial sin decirlo. Evalúa el impacto de cambios hipotéticos en presupuestos y metas activas. Cierra con hasta tres acciones específicas y su base numérica, y con las limitaciones del período.$p$)
) x(k,title,body);
insert into quanta.advisor_prompt_active(owner_id,template_key,version_id)
select owner_id,template_key,id from quanta.advisor_prompt_versions where version=1;

create function public.quanta_publish_prompt(p_template text,p_body text)
returns uuid language plpgsql security invoker set search_path='' as $publish$
declare o uuid; n int; title_value text; v uuid;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if p_template not in ('overview','budget','savings','trends') or length(btrim(coalesce(p_body,''))) not between 120 and 6000 then raise exception 'Invalid template';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':prompt:'||p_template,0));
 select coalesce(max(version),0)+1,max(title) into n,title_value from quanta.advisor_prompt_versions where owner_id=o and template_key=p_template;
 if title_value is null then raise exception 'Unrecognized template';end if;
 insert into quanta.advisor_prompt_versions(owner_id,template_key,version,title,body,origin)
 values(o,p_template,n,title_value,btrim(p_body),'user') returning id into v;
 update quanta.advisor_prompt_active set version_id=v,changed_at=now() where owner_id=o and template_key=p_template;
 return v;
end $publish$;
create function public.quanta_activate_prompt(p_version_id uuid)
returns void language plpgsql security invoker set search_path='' as $activate$
declare o uuid; k text;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 select template_key into k from quanta.advisor_prompt_versions where owner_id=o and id=p_version_id;
 if k is null then raise exception 'Version not found' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':prompt:'||k,0));
 update quanta.advisor_prompt_active set version_id=p_version_id,changed_at=now() where owner_id=o and template_key=k;
end $activate$;
revoke execute on function public.quanta_publish_prompt(text,text),public.quanta_activate_prompt(uuid) from public,anon,authenticated,service_role;
grant execute on function public.quanta_publish_prompt(text,text),public.quanta_activate_prompt(uuid) to authenticated;

-- A distinct private schema stores only encrypted credential material. Browser
-- roles can read configuration metadata (not ciphertext or nonce); the trusted
-- Edge Function uses its service-role credential ONLY for this secret view.
create schema quanta_secret;
revoke all on schema quanta_secret from public,anon,authenticated,service_role;
grant usage on schema quanta_secret to authenticated,service_role;
create table quanta_secret.advisor_credentials(
 owner_id uuid not null references quanta.owners(id) on delete restrict,
 auth_user_id uuid not null,
 provider text not null check(provider in ('groq','gemini','xai','minimax')),
 model text check(model is null or model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
 configured boolean not null default false,
 enabled boolean not null default false,
 ciphertext text,
 nonce text,
 key_version integer,
 updated_at timestamptz not null default now(),
 primary key(owner_id,provider),
 check((configured and ciphertext is not null and nonce is not null and key_version=1) or (not configured and ciphertext is null and nonce is null and key_version is null)),
 check(not enabled or (configured and model is not null))
);
alter table quanta_secret.advisor_credentials enable row level security;
alter table quanta_secret.advisor_credentials force row level security;
revoke all on quanta_secret.advisor_credentials from public,anon,authenticated,service_role;
grant select(owner_id,auth_user_id,provider,model,configured,enabled,updated_at) on quanta_secret.advisor_credentials to authenticated;
grant select,insert,update on quanta_secret.advisor_credentials to service_role;
create policy advisor_config_self on quanta_secret.advisor_credentials for select to authenticated using(auth_user_id=(select auth.uid()));
create view public.quanta_advisor_config with(security_invoker=true) as
select provider,model,configured,enabled,updated_at from quanta_secret.advisor_credentials;
create view public.quanta_server_advisor_credentials with(security_invoker=true) as
select owner_id,auth_user_id,provider,model,configured,enabled,ciphertext,nonce,key_version,updated_at from quanta_secret.advisor_credentials;
revoke all on public.quanta_advisor_config,public.quanta_server_advisor_credentials from public,anon,authenticated,service_role;
grant select on public.quanta_advisor_config to authenticated;
grant select,insert,update on public.quanta_server_advisor_credentials to service_role;
alter default privileges in schema quanta_secret revoke all on tables from public,anon,authenticated,service_role;
alter default privileges in schema quanta_secret revoke execute on functions from public,anon,authenticated,service_role;
insert into quanta_secret.advisor_credentials(owner_id,auth_user_id,provider)
select o.id,o.auth_user_id,p from quanta.owners o cross join unnest(array['groq','gemini','xai','minimax']) as p where o.auth_user_id is not null;

create function public.quanta_reserve_advisor_run(p_id uuid,p_provider text,p_prompt uuid,p_period text)
returns jsonb language plpgsql security invoker set search_path='' as $reserve$
declare o uuid; p record; n int;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if p_id is null or p_period is null or p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_provider not in ('groq','gemini','xai','minimax') then raise exception 'Invalid analysis request';end if;
 if not exists(select 1 from public.quanta_advisor_config c where c.provider=p_provider and c.configured and c.enabled) then raise exception 'Provider is not configured';end if;
 select v.id,v.version,v.template_key,v.body into p from quanta.advisor_prompt_versions v join quanta.advisor_prompt_active a on a.owner_id=v.owner_id and a.version_id=v.id where v.owner_id=o and v.id=p_prompt;
 if not found then raise exception 'Prompt version no longer active';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||':daily-advisor',0));
 if exists(select 1 from quanta.advisor_runs where owner_id=o and id=p_id) then raise exception 'Request already attempted';end if;
 select count(*) into n from quanta.advisor_runs where owner_id=o and (created_at at time zone 'America/Santo_Domingo')::date=(now() at time zone 'America/Santo_Domingo')::date;
 if n>=3 then raise exception 'Daily limit of three attempts reached';end if;
 insert into quanta.advisor_runs(owner_id,id,provider,prompt_version_id,period) values(o,p_id,p_provider,p_prompt,p_period);
 return jsonb_build_object('version',p.version,'template',p.template_key,'body',p.body,'max_output_tokens',650);
end $reserve$;
create function public.quanta_finish_advisor_run(p_id uuid,p_status text)
returns void language plpgsql security invoker set search_path='' as $finish$
declare o uuid;
begin
 select id into o from quanta.owners where auth_user_id=(select auth.uid());
 if o is null then raise exception 'QUANTA access denied' using errcode='42501';end if;
 if p_status not in ('completed','failed') then raise exception 'Invalid status';end if;
 update quanta.advisor_runs set status=p_status where owner_id=o and id=p_id and status='reserved';
end $finish$;
revoke execute on function public.quanta_reserve_advisor_run(uuid,text,uuid,text),public.quanta_finish_advisor_run(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.quanta_reserve_advisor_run(uuid,text,uuid,text),public.quanta_finish_advisor_run(uuid,text) to authenticated;
commit;
