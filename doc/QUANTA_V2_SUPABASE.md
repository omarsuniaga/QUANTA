# QUANTA 2.0 · transición controlada
## Objetivo

QUANTA pasa a ser el centro financiero personal de Omar, en una base lógica apartada de Apptividades y MUSA dentro del mismo proyecto Supabase. Firebase Hosting permanece como alojamiento; Firestore y la versión anterior se preservan.

## Modelo y límites

- El esquema privado `quanta` contiene el modelo relacional, fuentes, movimientos, evidencia, presupuestos, ahorro y cuentas.
- Los movimientos procedentes de Firebase se identifican por `source='firebase'` y **solo** forman el historial. Las cuentas, presupuestos y metas originales se muestran como fotografías históricas; nunca se suman a los saldos actuales.
- La bandeja `source_records` conserva los datos mínimos procedentes de Gmail. Los avisos claros son conciliados automáticamente por el procedimiento privado; los casos dudosos requieren revisión; una factura no equivale a un pago. No se mezclan monedas ni se inventan saldos.
- Los cargos e ingresos aprobados, claros y sin conflicto se pueden confirmar; los retiros claros se registran incluyendo una comisión explícita, sin atribuir un saldo bancario. Se conservan transferencias, retiradas, facturas, duplicados, rechazos y situaciones dudosas para revisión. Los retiros manuales se contabilizan como flujo de salida; no registrar otra vez gastos en ese efectivo.
- El registro manual y la confirmación son idempotentes. No actualizan un saldo bancario informado. Las cuentas actuales solo muestran saldos con su fecha de corte; presupuesto mensual/anual y metas actuales se crean aparte.
- La automatización diaria alimenta la bandeja y llama al conciliador privado validado, que contabiliza solo evidencia bancaria clara. No modifica saldos informados ni el historial.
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

## Conciliación automática y aprendizaje (ampliación)

La rutina de Gmail guarda cada evidencia por ID y luego ejecuta la función privada `quanta.auto_reconcile_bank_notices` para confirmar avisos aprobados, de fecha/importe/moneda válidos y sin conflicto. La misma referencia o coincidencia de fecha, importe, comercio, banco, moneda y cuenta enmascarada se analiza antes de cualquier contabilización. Una factura no se transforma en gasto, y un recibo que coincide con un aviso bancario ya contabilizado se vincula como evidencia adicional. Los retiros de efectivo son salidas; las comisiones explícitas de retiro se conservan. No se asume saldo actual. Los avisos dudosos permanecen en la vista Conciliación.

La rutina es idempotente; una segunda ejecución sobre el mismo lote debe contabilizar cero movimientos adicionales. Las categorías aprendidas aparecen en un panel de reglas que permite pausar o reactivar cada regla. La categoría se corrige sobre un movimiento bancario conciliado, preservando el aviso original. Si el usuario activa «Recordar», se registra una regla exacta por comercio normalizado, banco, moneda y tipo de movimiento, junto con la evidencia que originó la corrección. Una anotación sobre el movimiento nunca cambia importe, fecha, moneda ni identidad. Aprender una categoría **no autoriza** a aceptar un duplicado, una operación rechazada ni una transferencia ambigua. No se crean reglas sin confirmación explícita del usuario.

Migración incremental: `supabase/quanta_v2_reconciliation.sql`. Pruebas aisladas: `supabase/test_quanta_reconciliation.sql`. El procedimiento privado se ejecuta únicamente desde la automatización autorizada a través de la conexión administrativa, no desde la web; ni usuarios autenticados generales ni visitantes anónimos tienen ejecución.

## Facturas y asesor financiero

`quanta_v2_invoices.sql` presenta cada obligación detectada con período, fecha de recepción, vencimiento explícito (si se conoce) y estado del pago. Solo concilia automáticamente coincidencias únicas en ambos sentidos (proveedor conocido, moneda, monto exacto y fecha posterior a factura); el vínculo es evidencia de la transacción bancaria, no un gasto nuevo. Los avisos sin evidencia exacta se muestran como «pago no comprobado», no como deuda certificada. Recordatorios se conservan como evidencia, no nuevas facturas cuando la referencia permite reconocer la obligación.

El Asesor local trabaja sin tokens: sumas exactas por moneda/categoría y período, simulador de reducción de gasto, conversión DOP/USD mediante una tasa introducida y verificada por el usuario, y comparación con metas vigentes. El flujo registrado puede ser parcial; no es un saldo.
La integración opcional de Groq, Gemini, Grok (xAI) y MiniMax usa una petición manual a la función de servidor quanta-advisor; el modelo y la configuración son editables, y la clave se cifra AES-256-GCM antes de guardarse en un esquema privado de Supabase. No se devuelve ni se guarda en Git, localStorage, logs o bundle. Solo se envía un resumen agregado sin nombres ni movimientos individuales, con autorización explícita de envío y cuota; sin reintentos automáticos ni herramientas que puedan ejecutar acciones. No se ha probado una clave real ni contratado un servicio. APIs documentadas: https://console.groq.com/docs/api-reference, https://ai.google.dev/api/generate-content, https://docs.x.ai/developers/rest-api-reference/inference/responses. La función de servidor está preparada en código, no desplegada; sin clave maestra y autorización de uso queda deshabilitada. Los cálculos sin IA siguen disponibles.
Apptividades y MUSA: diseño futuro de conciliación de ingresos previstos, cobros comprobados, proveedores y metas, sin unir los esquemas ni reconocer los eventos pendientes como dinero disponible.

### Contrato de integración económica futura

- MUSA gestiona oportunidades, conversaciones y negociación. Una oportunidad no constituye un ingreso ni una cuenta por cobrar todavía.
- Apptividades crea/actualiza un evento confirmado y su monto pactado. Ese compromiso genera una cuenta por cobrar prevista en QUANTA, con identificador de evento/proveedor, moneda, monto, fecha y estado; desvincularlo si el evento se cancela, sin eliminar la historia.
- QUANTA detecta un abono bancario o recibo válido y concilia el cobro contra esa obligación. Admitir pagos parciales, anticipos, comisiones y varios cobros de un mismo contrato. Un cobro solo se reconoce una vez y no se vuelve a sumar al monto pactado.
- El presupuesto distingue dinero previsto, cuentas por cobrar, cobrados y efectivo disponible con fecha de corte. Los análisis cruzan esos niveles explícitamente, nunca agregan una oportunidad a un saldo actual.
- Los avisos de abono pueden ser transferencias propias en lugar de ingresos comerciales; no asociarlos a eventos ni clasificar proveedores si no hay evidencia suficiente. La asociación explícitamente confirmada puede enseñar una regla, sin saltarse controles de integridad.
- Antes de habilitar los cruces reales, revisar identificadores estables, alcance de lectura y privacidad, y probar con datos sintéticos. No escribir en las tablas de MUSA ni Apptividades desde QUANTA sin autorización específica.

### Catálogo versionado y proveedores

La migración `quanta_v2_advisor_catalog.sql` crea cuatro plantillas editables en Supabase (panorama, presupuesto, ahorro y tendencias), versiones inmutables y puntero activo con opción de recuperar una versión anterior. El código de servidor conserva instrucciones de seguridad no editables. Los cálculos de base cero, 80/20, 50/30/20 y 70/20/10 usan ingresos confirmados por moneda con centavos exactos; no indican viabilidad cuando faltan ingresos, gastos esenciales o deudas. La comparación de tendencias utiliza los mismos días en meses parciales.

Las claves de proveedores se guardan cifradas por propietario y proveedor en `quanta_secret.advisor_credentials`, separado del esquema financiero. La vista de cliente muestra solo estado, modelo y habilitación; no ciphertext ni nonce. La función `quanta-advisor` verifica el JWT del usuario y su propiedad QUANTA; usa la clave administrativa únicamente para las operaciones de credenciales acotadas a ese usuario, no para consultar datos financieros. Cada credencial se cifra AES-GCM con clave maestra de 32 bytes en un secreto del servidor `QUANTA_ADVISOR_MASTER_KEY` (base64, nunca en repositorio, ni DB, ni navegador). El AAD liga a propietario, usuario y proveedor. Cambiar modelo no altera la clave; sustituir o eliminar afecta exclusivamente a un proveedor.

Se debe habilitar la función de manera explícita con `QUANTA_ADVISOR_ENABLED=true`, secreto maestro, orígenes permitidos, prueba de cuenta real y revisión del plan/cuota. El cliente se activa con `VITE_QUANTA_ADVISOR_ENABLED=true` solo después. Consulta de modelos bajo petición del usuario: Groq /openai/v1/models, xAI /v1/language-models (https://api.x.ai/docs/), Gemini /v1beta/models (solo generateContent), y MiniMax identificador manual según https://platform.minimax.io/docs/guides/text-generation. No se asume que todos sean gratuitos o admitidos por esa cuenta. Cada inferencia exige consentimiento de envío y cuota, cuenta con tres intentos máximos diarios por propietario y salida limitada a 650 tokens. La consulta de modelos no ejecuta inferencia. Ningún proveedor local se integra en QUANTA por decisión de Omar.

### Calendario de caja y recurrencia

Las migraciones `quanta_v2_cash_calendar.sql` y `quanta_v2_cash_calendar_paid_fix.sql` separan las fechas de vencimiento extraídas de una factura de las estimaciones por una secuencia mensual de débitos. Solo se conservan metadatos de vencimiento/fecha de emisión y plazo, nunca el PDF ni datos médicos de beneficiarios. Se detectan ingresos de un pagador recurrente con evidencia de más de un mes (primera/segunda quincena), dejando sin fecha un patrón incierto. Los compromisos manuales pueden indicar un intervalo de días y monto desconocido. Las series de vivienda, servicios o salarios previstos **no** son movimientos contabilizados y no autorizan pagos.

La pantalla Calendario muestra ingresos y egresos confirmados por bloques 1–7, 8–14, 15–21 y 22–fin de mes en cada moneda, y compromisos futuros por separado. No suma pagos anteriores con previsiones; una fecha esperada no garantiza cobro. Comparar una modificación de fecha de alquiler con los ingresos efectivos exige conocer saldos, vencimientos y el acuerdo correspondiente. `quanta_v2_cash_flow_prompt_versions.sql` añade versiones que incorporan esta distinción al análisis de IA, sin borrar las anteriores.

## Revisión de experiencia móvil (27/12/2026)
- Cuatro destinos principales en una sola fila inferior móvil; navegación completa en escritorio y menú superior para ingresos, egresos, histórico, archivo, asesor y configuración.
- Apariencia clara/oscura persistida en el dispositivo; progreso de metas vigentes, presupuestos, facturas sin pago comprobado y próximas entradas/salidas previstas, sin sumar histórico, previsiones o facturas duplicadas al efectivo.
- Pantallas de ingresos y egresos confirmados, filtros por período, moneda y concepto. Nuevos ingresos recurrentes y vivienda requieren evidencia o importe indicado; no se inventan.
- Sesión no persistente entre aperturas por defecto; opción explícita para conservar sesión Supabase y recordar correo en dispositivo personal, sin guardar contraseñas. Cierre elimina tokens locales del navegador. Registro público no habilitado; invitaciones y aislamiento futuro por usuario, sin cambiar Supabase Auth global.
- PWA con un solo manifiesto/registro, icono oficial QUANTA v2, instalación desde Configuración, caché de archivos estáticos y consultas Supabase solo por red. Sin sincronización financiera offline ni caché de movimientos/credenciales. Probar instalación real desde URL definitiva.
- Preferencia de publicación: dirección corta quanta.web.app si disponible en Firebase Spark, sin comprar dominio, sin Netlify y sin producción hasta validar. Respuesta 404 pública no prueba que un nombre esté libre; verificar con autorización del administrador.
- Iconos por clase financiera (salud, luz, entretenimiento, comida, supermercado, alquiler, telefonía, tecnología, transporte, educación, ingresos, eventos, transferencias, efectivo, seguros). Soportan categorías antiguas y etiquetas actuales; no alteran clasificación, importes ni registros históricos.
- Firebase AI Logic se mantiene como opción futura, no activada: Spark admite Gemini Developer API según cuotas; cualquier consulta financiera externa deberá cumplir las condiciones de privacidad del proveedor, y el nivel gratuito de Gemini no admite datos confidenciales.

### Referencia visual del QUANTA original (nueve capturas de Omar)
- Resúmenes de ingresos, gastos, presupuesto y saldos con contraste semántico, cifras prominentes, selector de mes y filtros por categoría/moneda/antigüedad. Presupuestos mensuales agregados sin mezclar monedas ni calcular restante cuando hay solapamiento.
- Ingresos y servicios recurrentes se muestran como previsiones separadas de los movimientos confirmados, no como ingresos cobrados ni gastos ejecutados. Importes y saldos de las capturas se conservan como referencia visual, no se activan ni modifican en la base.
- Historial actual y archivo Firebase con selector explícito. Ajustes con General, Cuentas, Datos e IA; exportaciones locales JSON financiero, CSV (celdas protegidas de fórmulas) y PDF resumido. No se habilita restauración destructiva sin validación/conciliación previa.
- Nombre funcional Coach financiero, con cálculo local siempre disponible y modelo externo todavía no habilitado.
- Actividad por banco: vista de lectura añade banco únicamente si el aviso aprobado y vinculado identifica inequívocamente Popular o Banreservas; se verificaron 130 transacciones únicas (77 y 53), aislamiento de otra cuenta y sin lectura anónima. Retiros de efectivo se muestran aparte, no se asigna banco/cuenta concreta por suposición. La clasificación de efectivo manual y su compensación contable con los retiros queda pendiente; no modificar los movimientos anteriores.
- Preferencias de tema claro, oscuro o del sistema; moneda de presentación DOP/USD sin conversión automática; estrategias de ahorro 80/20, 50/30/20, 70/20/10 y base cero. Monitor de API por proveedor, día y estado, sin afirmar costos/tokens no medidos. Traducción completa inglés/español queda pendiente.
- Centro de notificaciones con todas/sin leer, permisos explícitos del navegador, reglas sobre facturas/recurrencias, presupuesto, metas y conciliación, resumen semanal y sugerencias; anticipación, horario silencioso y máximo diario persistidos localmente. Todavía no se programa envío en segundo plano ni se presentan saldos insuficientes sin evidencia completa.
- Push real: Firebase Cloud Messaging (Spark, sin costo) puede llegar en Android y PWA de inicio de iOS 16.4+. Requiere integrar un único service worker, suscripción por identidad autorizada, registro/rotación/revocación de token, servidor de envío autenticado con credenciales seguras, deduplicación, horario silencioso y máximo diario, contenido genérico sin importes en pantalla bloqueada, pruebas con aplicación cerrada. No activar Blaze, ni crear claves sin gestión segura, no enviar notificaciones de prueba reales antes de autorizar. Implementación de entrega en segundo plano pendiente. Fuente oficial: https://firebase.google.com/docs/cloud-messaging/web/get-started y https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/.

### Comentarios de uso del 28/12/2026
- Deslizamiento horizontal entre las cuatro pestañas móviles en el orden de navegación, sin circular de extremo a extremo, sin interferir con controles, gestos verticales ni bordes del sistema. Cada vista visitada conserva filtros y posición vertical durante la sesión; no guarda información financiera en el almacenamiento local.
- Historial como línea de tiempo mensual única: períodos registrados seleccionables, origen Firebase explícito y separado de movimientos actuales si hay solapamiento. Las antiguas configuraciones se conservan en Configuración > Datos, no como otra aplicación ni como valores actuales.
- Gastos por Popular y Banreservas visibles desde Panorama, separados por moneda y período, con retiros de efectivo aparte y sin atribuir banco desconocido ni titular por inferencia. No incorporar gastos de terceros sin evidencia compartida y atribución explícita.

### Rediseño UI/UX tras prueba de Omar (28/12/2026)
- Navegación primaria: Inicio, Ingresos, Gastos y Presupuesto, en ese orden también para deslizar. Conciliación, Calendario, Metas, Historial, Coach y Ajustes accesibles desde Inicio o menú.
- Inicio prioriza flujo neto del mes y entradas/salidas de una moneda seleccionada; las monedas no se combinan. Metas con porcentaje, ahorrado/objetivo/faltante; gastos por banco sincronizados con mes elegido; saldos informados identificados y fechados.
- Presupuesto incluye subpestañas Presupuestos, Metas y Cuentas, con acceso contextual desde Inicio; formularios de alta/edición vigentes conservados. Ingresos/Gastos permiten registrar directamente con tipo inicial correcto; filtros plegables.
- Sistema visual grafito/verde, con tokens de contraste para modo claro y oscuro, jerarquía tipográfica, superficies coherentes, botones táctiles, formularios móviles de hoja inferior. Sin cambios SQL, credenciales ni datos financieros.
- Validación de esta revisión: 46 pruebas v2 aprobadas y compilación PWA correcta. Chromium local con datos exclusivamente ficticios a 360×800, 390×844 y 1366×900: inicio claro/oscuro, gastos, formulario, presupuestos y metas sin desbordamiento horizontal ni errores de ejecución; restauración de scroll real a 300 px. Prueba en el dispositivo físico pendiente.
