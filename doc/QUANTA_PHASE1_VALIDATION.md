# QUANTA 2.0 · Fase 1 — interfaz confiable

Base de trabajo: `feature/quanta-supabase-v2`, commit `d882bb9da6b43053c03cb8e5794147b1b26ab85d`.
Especificación de Claude del 28/12/2026. Se utilizó su borrador como punto de partida y se completaron/corrigieron los criterios y sus pruebas.

## Alcance y aceptación

- **1.1 Carga parcial:** `repository.ts`, `use-quanta-snapshot.ts`, `SnapshotStatus.tsx`, `DataSettings.tsx`. Perfil y movimientos son esenciales. Las secciones secundarias conservan los últimos valores del mismo propietario, o quedan vacías con aviso explícito. Los fallos de actualización no eliminan cifras autorizadas; pérdida de acceso o cambio de propietario con fallo esencial limpia los datos. Las exportaciones quedan bloqueadas si la carga es incompleta o falló la actualización. No se persisten movimientos en el dispositivo.
- **1.2 Importes:** `model.ts` y `advisor.ts`. Importe decimal con separador de miles estadounidense y decimal coma sencillo, rechazo de formatos ambiguos y de cifras fuera del rango exacto. Se cambió deliberadamente el antiguo caso `parseMinor('1,000.00')` a 100000 centavos. Las tasas no aceptan separador de miles.
- **1.3 Compromisos:** `cash-calendar.ts`, `checked-commitments.ts`, `PendingCommitments.tsx`, `CashCalendar.tsx`, `FinanceCards.tsx`, `notifications.ts`. Ventanas manuales del mes actual y futuros, vencidas por comprobar (no se cuentan en previsiones); marca local por ID/fecha, sin crear pago/cobro. Aviso para ingresos y gastos por comprobar, evita doble alerta de factura del mismo proveedor. Ingresos/Gastos y Calendario admiten hasta 12 meses futuros; no se extiende Inicio, bancos o Historial. No se inventan meses pasados.
- **1.4 Archivar/restaurar:** `ActivePlans.tsx` conserva registros y permite `archived=true/false`; Calendario pausa/reactiva únicamente compromisos manuales por `active`. Archivados excluidos de totales, notificaciones y Coach. No hay eliminaciones ni migraciones.
- **1.5 Accesibilidad:** `Dialog.tsx` común a los cinco formularios, título accesible, foco contenido con Tab y Shift+Tab, Escape no cierra durante guardado, devuelve foco. Contraste del porcentaje de meta en claro corregido; controles visibles botones/selectores de al menos 44 px. Se corrigieron etiquetas visibles de notificaciones y comprobación.
- **1.6 Fuera de alcance:** horario silencioso y máximo diario permanecen como antes, así como push, corrección de movimientos, contabilidad de reembolsos/transferencias, SQL de fase 2 y automatización Gmail.

## Pruebas

- `npx vitest run v2/ --reporter=dot`: 76/76 (13 archivos), incluidas las 46 de la base con la modificación aprobada del formato de importe; las nuevas simulan datos, proveedor y repository.
- `tsc --noEmit --pretty false`: 187 diagnósticos preexistentes de código legado, cero en v2. No se declara verde todo el repositorio; la fase no modifica dependencias ni código viejo.
- Build Vite y PWA con configuración **ficticia**, nunca desplegable en producción.
- Chromium / Playwright / axe-core: 320, 390 y 1366 px, modos claro/oscuro. Inicio, Ingresos, Gastos, Presupuesto, Metas, Cuentas, Conciliación, Calendario, Historial, Coach, Configuración, Notificaciones y diálogo de ingreso (78 verificaciones, 0 fallos). Comprueba desbordamiento del documento, altura visible de botones/selectores, errores JS, reglas automáticas WCAG 2/2.1 A/AA y retorno de foco. Los datos y el inicio de sesión son simulados en el transporte HTTP; se abortan todas las peticiones externas, salvo las simuladas en memoria para el host ficticio. No es una certificación integral WCAG ni una prueba en teléfono físico.
- SQL: no ejecutado ni modificado en fase 1. Tampoco se accedió a producción, no se alteró la rutina de correo.

### Reproducir navegador (herramientas desechables, no dependencias del proyecto)

```sh
npm ci
VITE_QUANTA_BACKEND=supabase VITE_SUPABASE_URL=https://quantaphase1fixture.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_synthetic_only VITE_QUANTA_ADVISOR_ENABLED=false npm run build
mkdir -p /tmp/quanta-ui-tools
cp scripts/quanta-phase1-browser-check.mjs /tmp/quanta-ui-tools/check.mjs
npm --prefix /tmp/quanta-ui-tools --cache /tmp/quanta-ui-tools/cache install --no-audit --no-fund playwright-core@1.66.1 axe-core@4.14.1 @sparticuz/chromium@158.0.1
# Desde la raíz del proyecto, ejecutar ambos en la misma red local:
python3 -m http.server 4180 --bind 127.0.0.1 --directory dist &
server=$!
node /tmp/quanta-ui-tools/check.mjs > /tmp/quanta-ui-tools/report.json
result=$?
kill "$server"
exit "$result"
```

La compilación es exclusivamente de prueba. No publicar el build ficticio.

## Riesgos, límites y reversión

- El manejo por dispositivo de «Ya lo comprobé» no prueba que haya pago y no sincroniza a otros dispositivos. Si se borra almacenamiento local reaparece, correctamente.
- Una carga degradada puede mostrar el último dato válido; el aviso señala que está desactualizado. El reintento es manual. La copia financiera permanece bloqueada cuando los datos están incompletos.
- La confirmación real de permisos y guardado sobre una cuenta de usuario requiere un entorno aislado autorizado o prueba operativa posterior; no se verificó contra producción en esta fase. La corrección auditada del calendario y el motor contable de fase 2 no se adelantan.
- Sin SQL ni cambios de datos, la vuelta atrás es revertir el PR una vez integrado. No fusionar, publicar ni ejecutar SQL; Omar decide después de la auditoría independiente de Claude.

## Revisión tras auditoría independiente de Claude (28/12/2026)

Commit revisado por Claude: `1ae803601c9ca3418b6f0601133a68b806274a66`. Este cambio es su sucesor en la misma rama `jarvis/quanta-fase-1-interfaz-confiable` y PR #3. Corrige los seis hallazgos solicitados sin incorporar fase 2.

| Hallazgo | Corrección | Regresión añadida |
| --- | --- | --- |
| 1 (alta) Ventanas al fin del mes | `pendingCommitments` conserva todas las ventanas terminadas del mes en curso y las de meses anteriores cuyo fin se encuentre en los últimos 15 días inclusive. Usa fechas civiles (RD); identifica cada ocurrencia por id/fecha. Inicio, Ingresos, Gastos, Calendario y notificaciones consultan pendientes recientes; las previsiones quedan separadas. No se inventan recurrencias pasadas fuera de esa excepción. | 30–31 en cambio de año, 28–31 y 30–31 en febrero, detectada 28/12–03/01, límite 15/16 días, comprobación local sin contabilizar, integración Inicio/Ingresos/Calendario. |
| 2 (alta) Renovación fallida | `SessionRenewalError` distingue JWT inválido/vencido de acceso revocado. Perfil exitoso vacío o permiso denegado reconocido (42501/403 PostgREST) **con sesión vigente** implica revocación. 401/403 genéricos sin código reconocido se tratan como conexión (un portal wifi puede devolverlos). Se retienen datos autorizados y se ofrece reintentar o volver a entrar mediante cierre local explícito. | Mock de perfil/movimientos con PGRST301/302/303, 42501 con sesión vigente/vencida/ausente/fallida, 401/403 sin código, perfil vacío. Nuevo `repository-session-sdk.test.ts`: SDK Supabase real, token 95 s, reloj simulado avanza 100 s, refresh 503, PostgREST 401, recupera tras el cooldown del SDK. Prueba de UI: conserva datos y ofrece volver a entrar. |
| 3 (media, bloqueante) Exportación en reintento | `stale` independiente del texto de error. El aviso y el bloqueo se mantienen durante un reintento; también se bloquea exportación durante carga normal y cuando hay secciones incompletas. Solo una carga completa y correcta desbloquea. | Promesa pendiente: después de error, Reintentar permanece inhabilitado, texto visible y no existen JSON/CSV/PDF hasta resolver satisfactoriamente. |
| 4 (media) Factura futura silencia un vencido | Suprime un aviso de compromiso solo si una factura abierta del mismo proveedor y moneda compatible vence dentro de su ventana o ±10 días **y su alerta propia se emite**. Facturas futuras distantes o sin alerta no ocultan pagos vencidos. | Claro 1–5/12 con factura 20/01; fin de diciembre con factura cercana fuera de anticipación y después con alerta activa. Se ajustó intencionalmente el caso antiguo de deduplicación para representar misma ventana, no solo proveedor. |
| 5 (media) Caídas aparecen vacías | Facturas, reglas aprendidas y plantillas muestran estado no disponible, no ausencia. Notificaciones advierte la cobertura incompleta cuando faltan sus secciones fuente. Ajustes/Coach distinguen configuración desconocida de proveedor sin clave y bloquean guardado de versiones incompletas. | Recorrido simulado Conciliación → Notificaciones → Configuración IA con secciones no disponibles, mensajes correctos y ausencia de estados vacíos falsos. |
| 6 (media) Foco perdido | `Dialog` devuelve foco al abridor si sigue presente, habilitado y visible; en caso contrario al encabezado de la vista activa (`tabIndex=-1`). | Recorrido teclado: confirmar deja el abridor deshabilitado y luego lo elimina; archivar retira el botón Editar. El encabezado mantiene foco en ambos. |

**Resultado de este ajuste:** 96/96 pruebas v2 en 14 archivos (20 nuevas respecto a las 76 de la entrega inicial); el SDK real usa exclusivamente transporte ficticio, no petición externa. TypeScript: 187 diagnósticos heredados, ninguno en v2. Build Vite/PWA con claves sintéticas correcto. `git diff --check` sin espacios sobrantes, incluida la observación de Claude sobre la línea 17.

**Navegador y límites:** Claude reprodujo 78/78 verificaciones de Chromium/axe en el commit anterior. En este entorno la instalación de herramientas de navegador adicionales no estaba permitida (regla «sin dependencias nuevas»), y el Chromium preinstalado no contiene su ejecutable. No se vuelve a afirmar un resultado WCAG del nuevo commit sin medirlo. Se mantuvo el script original para Claude; las nuevas pruebas DOM y SDK cubren los defectos de interacción y autenticación. Pendiente repetir navegador 320/390/1366 claro/oscuro y lector/teléfono físico durante la auditoría. Claude verificó asimismo la operación archivado y RLS en PostgreSQL 16 aislado en su revisión anterior; en este ajuste no se ejecutó SQL.

**Pendientes no bloqueantes:** 7 (formulario interno al cambiar de propietario), 9 (deshacer marca local), 10 (textos de archivado y pegar importe con símbolo), 11 (mejorar el script de navegador con reloj RD, recorridos de error y listas desplegadas; espacio sobrante corregido). El 8 (duplicación de una ventana ya terminada en «Próximos compromisos») se corrigió al filtrar estas ventanas durante el arreglo 1. Sigue pendiente la limitación del SQL de recurrencias detectadas: si la rutina elimina su fecha, el frontend no puede inferir el fin histórico; se documenta para fase 2. No se alteró SQL ni la rutina.

**Reversión:** revertir únicamente este commit para regresar al estado auditado anterior, o el PR completo si no se integra. Sin cambios de datos, permisos, coste, base, despliegue ni dependencias. Auditoría independiente de Claude y autorización explícita de Omar antes de integrar/publicar.

## Revisión 2 · observaciones A y B (PR separado)

Base de trabajo: commit auditado `96a8d78`. Claude confirmó 78/78 comprobaciones Chromium/axe en esa base; no se extrapola ese resultado a este cambio.

- A: `Dialog` devuelve el foco al botón o al encabezado estable con `preventScroll: true`. La prueba comprueba las dos rutas y el foco real de DOM, incluyendo un botón eliminado. No cambia la navegación ni el scroll explícito por vista.
- B: «Volver a entrar» muestra «Cerrando sesión…» inmediatamente y se deshabilita durante la operación, tanto con datos previos como sin ellos. Una guarda síncrona evita solicitudes duplicadas; si falla, muestra el error y vuelve a habilitar el botón. También se bloquea el reintento de carga mientras se cierra la sesión.
- Sin SQL, cambios de permisos, dependencias, llamadas a servicios reales ni publicación. Reversión: revertir exclusivamente el commit de este PR; no cambia datos.
- Pendientes: comprobar desplazamiento real en Safari/iPhone y ejecutar Chromium/axe en el nuevo SHA. Los hallazgos bajos 7, 9, 10 y 11 quedan fuera.

Evidencia reproducible: las tres pruebas nuevas (A y B con/sin datos previos) fallan en `96a8d78` sin los ajustes y pasan con ellos. `vitest run v2/ --reporter=dot --testTimeout=15000`: 99/99, 14 archivos (primer intento con límite de 5 s: 98/99 por timeout en prueba preexistente de secciones no disponibles). TypeScript: 187 diagnósticos del legado, ninguno en v2. Compilación Vite/PWA con clave y URL ficticias: correcta, 34 entradas precache. `git diff --check`: limpio.
