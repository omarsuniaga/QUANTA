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
