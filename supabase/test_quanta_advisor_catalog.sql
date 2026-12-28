-- Synthetic fixture; do not execute in production.
begin;
insert into quanta.owners(id,legacy_user_id,auth_user_id) values('11111111-1111-4111-8111-111111111111','synthetic-advisor','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into quanta.advisor_prompt_versions(owner_id,id,template_key,version,title,body,origin)
values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','savings',1,'Ahorro de prueba',repeat('Compara estrategias con evidencia exacta. ',5),'system');
insert into quanta.advisor_prompt_active(owner_id,template_key,version_id) values('11111111-1111-4111-8111-111111111111','savings','22222222-2222-4222-8222-222222222222');
insert into quanta_secret.advisor_credentials(owner_id,auth_user_id,provider)
values('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','groq');
set local role service_role;
update public.quanta_server_advisor_credentials set model='synthetic-model',configured=true,enabled=true,ciphertext='synthetic-ciphertext-only',nonce='synthetic-nonce',key_version=1 where owner_id='11111111-1111-4111-8111-111111111111' and provider='groq';
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $test$
declare new_version uuid; x jsonb;
begin
 if (select count(*) from public.quanta_advisor_config where provider='groq' and configured and enabled)<>1 then raise exception 'Configuration status missing';end if;
 begin perform ciphertext from public.quanta_server_advisor_credentials;raise exception 'Ciphertext visible to browser';exception when insufficient_privilege then null;end;
 begin perform ciphertext from quanta_secret.advisor_credentials;raise exception 'Ciphertext visible through underlying table';exception when insufficient_privilege then null;end;
 new_version:=public.quanta_publish_prompt('savings',repeat('Nuevo texto de ahorro con pruebas y cifras verificadas. ',4));
 if (select count(*) from public.quanta_advisor_prompts where template_key='savings')<>2 or (select version from public.quanta_advisor_prompts where active and template_key='savings')<>2 then raise exception 'Versioning failed';end if;
 perform public.quanta_activate_prompt('22222222-2222-4222-8222-222222222222');
 if (select version from public.quanta_advisor_prompts where active and template_key='savings')<>1 then raise exception 'Rollback failed';end if;
 x:=public.quanta_reserve_advisor_run('33333333-3333-4333-8333-333333333333','groq','22222222-2222-4222-8222-222222222222','2026-12');
 if x->>'version'<>'1' then raise exception 'Wrong active prompt';end if;
 begin perform public.quanta_reserve_advisor_run('33333333-3333-4333-8333-333333333333','groq','22222222-2222-4222-8222-222222222222','2026-12');raise exception 'Duplicate run allowed';exception when raise_exception then if sqlerrm='Duplicate run allowed' then raise;end if;end;
 perform public.quanta_finish_advisor_run('33333333-3333-4333-8333-333333333333','completed');
 perform public.quanta_reserve_advisor_run('44444444-4444-4444-8444-444444444444','groq','22222222-2222-4222-8222-222222222222','2026-12');
 perform public.quanta_reserve_advisor_run('55555555-5555-4555-8555-555555555555','groq','22222222-2222-4222-8222-222222222222','2026-12');
 begin perform public.quanta_reserve_advisor_run('66666666-6666-4666-8666-666666666666','groq','22222222-2222-4222-8222-222222222222','2026-12');raise exception 'Daily limit exceeded';exception when raise_exception then if sqlerrm='Daily limit exceeded' then raise;end if;end;
end $test$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $other$ begin
 if exists(select 1 from public.quanta_advisor_config) or exists(select 1 from public.quanta_advisor_prompts) then raise exception 'Other account can read advisor config';end if;
 begin perform public.quanta_activate_prompt('22222222-2222-4222-8222-222222222222');raise exception 'Foreign holder activated prompt';exception when insufficient_privilege then null;end;
end $other$;
reset role;
set local role service_role;
update public.quanta_server_advisor_credentials set configured=false,enabled=false,ciphertext=null,nonce=null,key_version=null where owner_id='11111111-1111-4111-8111-111111111111' and provider='groq';
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $removed$ begin if exists(select 1 from public.quanta_advisor_config where configured or enabled) then raise exception 'Deleted credential still configured';end if;end $removed$;
rollback;
