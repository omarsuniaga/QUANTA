# QUANTA 2.0 · cierre C, D y E

28/12/2026. Base: `feature/quanta-supabase-v2`, merge commit `69f8ee6828c21f12fc7758a00ef0ab30ee350310`. Los PR #3, #4 y #5 ya están integrados en ese orden con merge commits, no squash. El PR #2 hacia main queda aparte. Este PR no se integra hasta la auditoría de Claude; no se publica ni ejecuta SQL de producción.

## Cambios y pruebas de regresión

- **C — Factura vinculada a pago anulado.** `supabase/quanta_v2_corrections.sql`: la conciliación considera una factura enlazada a un único movimiento anulado, además de pendientes. Solo mueve el enlace de esa factura al reemplazo confirmado si es único tanto para factura como para movimiento. Comparte el bloqueo por propietario de la conciliación y correcciones. No cambia el enlace de ningún aviso bancario ni crea movimientos. La restauración del anulado no roba una factura ya conciliada. `supabase/test_quanta_corrections.sql` prueba el nuevo pago antes y después de anular el anterior, dos candidatos o ninguno, dos facturas compitiendo por un mismo candidato, reintento, restauración y conservación de los diez avisos bancarios. En la migración anterior con la prueba nueva: **falla** `C relink expected two unique replacements, got {"invoices_linked": 1}`.
- **D — Edición/restauración manual.** `v2/MovementCorrections.tsx` reutiliza `similarBankMovements` y la casilla de confirmación de registro manual; excluye la propia fila, considera solo movimientos bancarios confirmados del mismo tipo, moneda, importe y fecha ±2 días. La aceptación se liga a la propuesta y candidatos exactos, y se vuelve a exigir si cambian. `v2/QuantaV2.tsx` pasa movimientos vigentes. Dos regresiones en `v2/corrections.test.tsx` verifican edición y restauración, autoexclusión, nuevo candidato, bloqueo sin confirmación y guardado tras confirmarla.
- **E — Candidatos incompatibles.** `v2/NoticeResolver.tsx` filtra por tipo conocido del aviso (normaliza cash_withdrawal a withdrawal) y comisión según la validación existente; excluye candidatos incompatibles y presenta «El tipo no coincide. Si ya lo anotaste, rechaza el aviso». No relaja el servidor ni altera el rechazo. Tres regresiones parametrizadas en el mismo archivo comprueban transfer/gasto, income/reembolso y cash_withdrawal, y que el candidato compatible sigue enviándose al RPC.

Las cinco pruebas nuevas de D/E **fallan** en la base sin los cambios y pasan con ellos. C demuestra rojo y verde con el runner existente.

## Validación de SQL aislado

PostgreSQL 17.12, clúster efímero de loopback con nonce, sin datos/credenciales reales:

```sh
QUANTA_TEST_PG_NATIVE=/ruta/pg17/native \
QUANTA_TEST_PG_MODULE=/ruta/modulo/pg \
bash scripts/quanta-phase2-sql-check.sh
```

Resultado: diez migraciones anteriores aplicadas; cinco suites originales pasan antes y después de fase 2 y tras rollback; suite extendida pasa al aplicar y reaplicar; revisión, objetivo, decisión y anulación persistidos sobreviven al rollback/reapply; restauración posterior avanza revisión a 2. Sin cambios en permisos reales ni programación Gmail. La migración de fase 2 aún no se ejecutó en producción, por eso C queda dentro del mismo archivo y utiliza la reversión existente.

## Límites

- F (carrera de captura manual durante llegada simultánea de un aviso) y G (fecha visual de historial UTC) permanecen documentados y fuera de alcance por instrucción de Omar. La confirmación D es una advertencia de interfaz y no prohíbe duplicados voluntarios. E no cambia la política del servidor.
- No se pudo repetir Chromium/axe en este entorno: el script original falla por `ERR_MODULE_NOT_FOUND: playwright-core`; el wrapper de Chromium tampoco encuentra `/usr/lib/chromium/chromium`. No instalé dependencias. Las 78 pantallas de Claude y sus 31 comprobaciones adicionales corresponden a la base auditada, no a este nuevo commit. Pendiente repetirlas sobre el nuevo SHA y probar los diálogos D/E en claro/oscuro con teclado y a 320/390/1366 px.
- Reversión de este PR antes de activar: revertir únicamente el commit. Para futura activación, respaldo y autorización aparte; la reversión de fase 2 fue ensayada con datos ficticios. Nunca publicar o ejecutar SQL en producción desde este PR.

## Pruebas de interfaz y compilación ejecutadas

- `vitest run v2/corrections.test.tsx -t 'requires comparison|omits incompatible' --reporter=dot --testTimeout=15000`: cinco nuevas fallan en la base; cinco pasan después.
- `vitest run v2/ --reporter=dot --testTimeout=15000`: **112/112** en 15 archivos, incluidas las 107 pruebas de la base combinada.
- `tsc --noEmit --pretty false`: 187 diagnósticos heredados; cero en v2 y contexto compartido.
- Vite/PWA compilado con URL y clave ficticias, asesor externo desactivado: correcto, 34 entradas precache, 1770.53 KiB.
- `git diff --check`: limpio.
