# QUANTA 2.0 · transición controlada
## Objetivo

QUANTA pasa a ser el centro financiero personal de Omar, en una base lógica apartada de Apptividades y MUSA dentro del mismo proyecto Supabase. Firebase Hosting permanece como alojamiento; Firestore y la versión anterior se preservan.

## Modelo y límites

- El esquema privado `quanta` contiene el modelo relacional, fuentes, movimientos, evidencia, presupuestos, ahorro y cuentas.
- Los movimientos procedentes de Firebase se identifican por `source='firebase'` y **solo** forman el historial. Las cuentas, presupuestos y metas originales se muestran como fotografías históricas; nunca se suman a los saldos actuales.
- La bandeja `source_records` conserva los datos mínimos procedentes de Gmail. Los avisos candidatos no se contabilizan hasta conciliarse; una factura no equivale a un pago. No se mezclan monedas ni se inventan saldos.
- Solo los cargos/ingresos con evidencia bancaria aprobada y sin conflicto ni comisión adicional se pueden confirmar directamente en la primera versión. Se conservan transferencias, retiradas, facturas, duplicados, rechazos y situaciones dudosas para revisión. Los retiros manuales se contabilizan como flujo de salida; no registrar otra vez gastos en ese efectivo.
- El registro manual y la confirmación son idempotentes. No actualizan un saldo bancario informado. Las cuentas actuales solo muestran saldos con su fecha de corte; presupuesto mensual/anual y metas actuales se crean aparte.
- La automatización diaria alimenta exclusivamente la bandeja, no modifica el libro mayor.
- Las integraciones de Apptividades y MUSA siguen pendientes: conciliación de cobro efectivo frente a ingresos previstos, proveedores y eventos.

## Seguridad

La base de QUANTA permanece fuera de los esquemas expuestos de PostgREST. Las nuevas vistas `public.quanta_*` son prefijadas, con `security_invoker=true`, y usan políticas RLS verificadas por el propietario autenticado. No se cambia ninguna tabla anterior de `public` ni la lista de esquemas expuestos. Las funciones de confirmación y registro son invocadoras, no elevan privilegios. No tienen ejecución anónima. La cuenta vinculada de Supabase se configura por la administración después de confirmar identidad; no se incrustan IDs de usuarios, contraseñas ni datos financieros en Git.

La versión v2 elimina el script externo de Tailwind de su HTML y usa CSS local. No almacena registros financieros en localStorage ni en el service worker. Usa almacenamiento de sesión separado y cierra solo su sesión local, sin cerrar Apptividades o MUSA. El acceso a una cuenta Supabase que no está enlazada a QUANTA queda denegado.

## SQL y despliegue

1. `supabase/quanta_private_foundation.sql`: estructura inicial privada.
2. `supabase/quanta_v2_api.sql`: fachadas de consultas/conciliación con RLS.
3. `supabase/quanta_v2_plans.sql`: configuración financiera vigente y registro manual.
4. En un PostgreSQL 17 aislado, crear roles `anon`, `authenticated`, `service_role`, función stub `auth.uid()` y probar `supabase/test_quanta_v2.sql`. Las pruebas son sintéticas y hacen rollback. Nunca ejecutar la prueba en producción.
5. Validar los conteos y centavos del respaldo original, contrastar referencias a cuentas y conservar la fuente completa sin credenciales.
6. Configurar localmente las siguientes variables públicas; no usar clave secreta, JWT de servicio o secreto de administrador.

```dotenv
VITE_QUANTA_BACKEND=supabase
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<clave-publicable>
```

```sh
npm ci
npm run build
npm run preview
npx vitest run v2/model.test.ts v2/QuantaV2.test.tsx
```

La compilación sin modo explícito conserva el modo Firebase anterior. El modo Supabase falla cerrado si no hay configuración correcta; no recurre al backend anterior.

**No publicar el reemplazo de producción todavía.** Primero probar con la cuenta real de Omar, desde un teléfono, incluyendo consulta del archivo, alta/edición de una cuenta de prueba, transferencia conceptual de un aviso al libro mayor sin duplicarlo, importación diaria, presupuesto y meta. Usar una prueba controlada o datos ficticios; no añadir transacciones reales solo para verificar. Registrar identidad, informe de pruebas, y aprobación del nuevo diseño. Se puede usar un canal de vista previa de Firebase Hosting después de autenticar al propietario sin cambiar el sitio principal. Al publicar el reemplazo usar únicamente el objetivo Hosting del proyecto original, nunca Firestore rules ni otros servicios. Mantener rollback al release de Hosting previo y preservar el respaldo/Firestore.

## Cobertura y pendientes

El primer respaldo disponible desde la aplicación contenía 104 movimientos, tres cuentas, once presupuestos y cuatro metas; se migraron a la parte histórica, con importe y payload conservados. Ocho vínculos de cuenta no se pudieron resolver sin inventar cuentas. La exportación de aplicación no acredita cobertura de todas las colecciones de Firestore (categorías personalizadas, suscripciones, notificaciones, auditoría, otras preferencias y recurrencias); se conservan los originales para recuperación posterior. Los IDs de categorías faltantes se presentan como categorías del archivo, sin inventar etiquetas.

Pendiente antes de retirar la versión anterior: confirmar inicio de sesión real, validar restauración y cobertura de funciones (recurrentes, retos/rachas de ahorro, asesor IA y notificaciones), completar clasificación de transferencias y efectivo, vincular categorías y cuentas activas, integrar cobros de Apptividades/MUSA y comprobar comportamiento en dispositivo. No se promete que la bandeja tenga cobertura bancaria total ni que la suma de correos sea el saldo actual.
