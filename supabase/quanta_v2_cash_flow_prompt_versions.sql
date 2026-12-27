-- Preserve the previous templates; activate a cash-flow-aware successor.
begin;
with previous as(
 select p.owner_id,p.template_key,p.title,p.body,p.version
 from quanta.advisor_prompt_versions p join quanta.advisor_prompt_active a on a.owner_id=p.owner_id and a.version_id=p.id
 where p.template_key in ('overview','budget','savings','trends')
), new_versions as(
 insert into quanta.advisor_prompt_versions(owner_id,template_key,version,title,body,origin)
 select p.owner_id,p.template_key,(select max(v.version)+1 from quanta.advisor_prompt_versions v where v.owner_id=p.owner_id and v.template_key=p.template_key),p.title,
 p.body || E'\nCALENDARIO: compara ingresos y salidas confirmados por bloques 01–07, 08–14, 15–21 y 22–fin de mes, separados por moneda. Identifica posibles concentraciones de compromisos próximos e ingresos esperados, usando ventanas, bases de fecha e importes conocidos. Una previsión no es dinero cobrado ni pagado, y un importe nulo no es cero. Explica qué datos faltan para afirmar un déficit de caja; no presupongas saldos actuales. Si se considera mover un pago a la quincena, describe el efecto como escenario sujeto al vencimiento, liquidez real y acuerdo con el proveedor. No cambies ni ordenes pagos.',
 'system' from previous p returning owner_id,template_key,id
)
update quanta.advisor_prompt_active a set version_id=n.id,changed_at=now() from new_versions n where a.owner_id=n.owner_id and a.template_key=n.template_key;
commit;
