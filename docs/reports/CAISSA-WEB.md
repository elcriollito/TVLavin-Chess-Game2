# CAISSA Web · Certificado de recuperación tras Stockfish 19

**24 de diciembre de 2026 UTC.** [#174](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/174) sigue publicada en [`1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f`](https://github.com/elcriollito/TVLavin-Chess-Game2/commit/1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f). [Vercel principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/FMAdWBt3r7DGysHjjkRUsQeBMKDa) en READY. El [registro del propietario](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167#issuecomment-8026158820) confirma la migración de créditos anterior a la entrega. Se comprobaron cinco cierres SUPERSEDED con ramas conservadas. Por orden de inventario son #44, #168, #171, #172 y **[#173, cobros idempotentes, quinto cierre](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/173#issuecomment-8026143307)**.

| Candidato independiente | SHA verificado | Dictamen |
|---|---|---|
| [#149 · Lichess HFX-003](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | `68f6bd45e13946dda824b4a7bace057a3dc3ab30` | **BLOCKED — EXTERNAL**. Sin aceptación OAuth real. |
| [#165 · Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) | `f308d40cb1a4feaca2bab8f209212231a1ff561c` | **Lista para aprobación del código**. Operaciones excluidas. |
| [#163 · Daily](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `a3293379ea82d23f53c5cfd9d984479cd6dc21fc` | **Con reservas**. Migración ensayada y cuatro fallos de escritorio previos. |

Las revisiones independientes de código y seguridad terminaron sin hallazgos comunicados en los tres SHA. Las ramas conservan su historial e incorporan #174. Preview principal y Account Control están listas para los tres SHA. Solo se mantiene la excepción del proyecto secundario `caissa-chess` por `api/scanner/beta/recognize` (334,47 MB frente a 250 MB). **Parar** ante otro fallo o cambio de SHA, base o causa. Repetir controles y revisión. No se modificó Producción.

## Lichess · Conservar la asociación exclusiva

[Preview principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/7gjr74UJ87Kz2koFcGAtDgq9Zafi) · [Account Control](https://vercel.com/elcriollitos-projects/account-control-release-readiness/rSCWytjoZBkweMkbbUgyJr8tqVXN) · [Sitemap artifact integrity](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51545509391/job/159304549091) · [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149#issuecomment-8026602101) · [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149#issuecomment-8026643720)

- 113 pruebas Node, 65 de navegador, cuatro omisiones por plataforma y tres ensayos SQL con rollback. Auditoría de 1.824 rutas. Preview protegida confirmó OAuth configurado, estado sin sesión 401 y Unlink deshabilitado 404.
- En laboratorio se verificaron propietario Clerk, sesión activa, reverificación reciente, origen, permisos separados `board:play` y `challenge:read`, partidas, retos en ambos sentidos, reconexión e historial. B no pudo reclamar, cancelar ni finalizar la asociación de A.
- Tres interrupciones reales del proceso conservaron la reserva en PostgreSQL 17. La pérdida de respuesta antes y después de revocar se simuló. El reintento tras 120 s rechazó comprobaciones de más de 30 s. Se ensayaron en orden las migraciones 20261201015626, 20261204010458 y 20261204020813.
- **OAuth real pendiente.** Hay dos cuentas de prueba Clerk en el entorno aislado. Faltan cuentas Lichess desechables autorizadas para verificar intercambio, desconexión, revocación interrumpida, reconexión y conflicto A/B en Preview.

**Riesgo de [#148](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/148).** Una [búsqueda de correspondencia](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/board/api-board-seek.yaml) puede emparejarse después de la última comprobación. La [ruta DELETE](https://raw.githubusercontent.com/lichess-org/lila/master/conf/routes) llama al [controlador](https://raw.githubusercontent.com/lichess-org/lila/master/app/controllers/Setup.scala) de [cancelación del flujo](https://raw.githubusercontent.com/lichess-org/lila/master/modules/lobby/src/main/BoardApiHookStream.scala). La [consulta de sala](https://raw.githubusercontent.com/lichess-org/lila/master/modules/lobby/src/main/SeekApi.scala) filtra y limita resultados. No se pudo demostrar la enumeración completa y cancelación de todas las búsquedas pendientes del propietario.

**Parada y reversión.** Ante identidad dudosa, actividad pendiente, comprobación vencida o revocación incierta, conservar la reserva y Unlink deshabilitado. Restaurar el cliente compatible, preservar el historial y exigir autorización nueva para credenciales dudosas.

## Seguridad · Entrega independiente de las correcciones

[Preview principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/FowK8z8XTiDdsfSS1kznyXwegc2f) · [Account Control](https://vercel.com/elcriollitos-projects/account-control-release-readiness/2Fptj8BrdmgAGNRk2Q3A3TjYSLSv) · [Scanner verification](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51546983731/job/159309583689) · [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165#issuecomment-8026825979) · [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165#issuecomment-8026889384)

Pasaron 97 pruebas de seguridad, 241 de FICS y 111 de navegador. Las suites se solapan. Auditoría de 1.822 rutas. Scanner verification pasó en el SHA final.

- Una conexión WebSocket–TCP local reprodujo el registro del motivo de cierre. Tras corregirlo, ni comando ni respuesta ni motivo aparecieron en los registros. SmallChess en Preview devolvió 410 para GET y HEAD conocidos y 404 para un archivo desconocido. No se encontraron clientes activos del proxy.
- El servidor intermediario de Lichess cancela lecturas bloqueadas, rechazadas o superiores a 5 MiB con plazo de 8 s. Scanner comparte capacidad por instancia y conserva la plaza de inferencia hasta terminar, incluso tras un timeout HTTP.
- Library limita el JSON a 1 MiB, cada lista a 200 elementos y cada objeto a 64 KiB. IndexedDB real y transporte de prueba verificaron lotes, reintentos y conservación de ediciones. JS idéntico en Preview. Pull sin sesión 401 y GET sobre push 405.

**Parada y reversión.** Detener ante texto sensible, pérdida de cambios, uso del proxy o fallo de límites. Revertir solo el componente afectado sin reabrir el proxy ni registrar datos sensibles. Mantener aislado el puente heredado. Quedan fuera las cuotas persistentes, coordinación global, aislamiento de procesos y retención.

## Daily · Migración antes del cliente

[Preview principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/BrgMdgC2aF4yceeSfdAzCWTiUMnv) · [Account Control](https://vercel.com/elcriollitos-projects/account-control-release-readiness/5PvXU6HS15jwurf4pmzgU2QFPQ6a) · [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8026682621) · [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8026773876)

- 244 pruebas Node y auditoría de 1.822 rutas. JS y CSS idénticos en Preview. Pasaron los 72 casos de torneos y la selección ampliada de 87 con cobertura compartida. Daily se mantuvo hasta el retorno explícito a Live. «Join» ya queda visible a 390 px.
- En las pruebas de Online que incluyen la interfaz nativa pasaron **156 de 168**. Se reprodujeron los otros doce fallos en main. Son cuatro casos en tres navegadores. La cabecera desplaza el tablero, dos vistas desbordan 4 px y el bloque de acceso se solapa con el pie. Las aserciones se conservaron.
- PostgreSQL 17.12 y pg_cron 1.6. Dos ciclos reales puntuaron un solo vencimiento y respetaron la partida vigente. Con y sin puntuación, los cierres simultáneos y el cruce con el programador dieron un grupo sucesor, dos partidas, ocho participaciones y cuatro puntos. Los reintentos por jugada y por cierre repararon la ronda faltante. Vencimiento y rendición sobre la misma partida dejaron un resultado en ambos órdenes.
- El bloqueo de actualización del rating serializa torneos distintos. Retener artificialmente una transacción agotó los 5 s del ensayo. Al confirmarla, el lote controlado terminó.

**Orden y parada.** Tras aprobación, verificar esquema y guardar las tres funciones y sus permisos. Aplicar `20261223235900_caissa_daily_round_serialization.sql` antes del cliente. Verificar dos ciclos, rating, sucesor y tablero. Parar ante espera persistente, duplicado, pérdida de ronda o regresión nueva.

**Reversión ensayada.** Restaurar el cliente, coordinar pausa de escrituras y compensar en una transacción. Retirar el disparador, restaurar las tres funciones y retirar las dos auxiliares sin cascada. Se verificaron rollback, compensación tras confirmar y reaplicación con iguales permisos y resultados.

## Scanner y seguimiento

Quedan siete PR abiertas en el [registro maestro](CAISSA_2027_MASTER_PORTFOLIO.md). Mantener #169 → #170. #169 tiene conflicto con main. #103 conserva diferencias y registros SQL históricos. #167 es documental. La [comprobación de solo lectura](SCANNER_COMPROBAR_ESQUEMA.sql) devolvió **HOLD_DIVERGENT_SCHEMA** en Supabase desechable.

No repetir el lote sobre concesiones, consentimientos y permisos de entrenamiento ya existentes. Preparar una base compatible con Account Control y feedback v01 o reconciliar explícitamente los objetos heredados. Faltan `caissa_account_control_summary`, `caissa_account_storage_reference_count`, `caissa_account_scanner_public_evidence_count` y `scanner_public_scans.inserted_at`. Solo en otra base validada, ensayar en orden 20261224010000 → 20261224010100 → 20261224010200 → 20261224010300. Comprobar que `scan_id` admite NULL, existen `storage_write_started_at` y `storage_deleted_at`, el disparador `scanner_mark_storage_attempt` está activo y la vista `scanner_reviewable_feedback` y las funciones `withdraw_scanner_consent` y `export_caissa_scanner_public_data_page` tienen permisos restringidos. Detener ante divergencias o acceso público. Mantener cerradas la recepción de fotos, revisión, entrenamiento y eliminación automática.

## Decisiones del propietario

1. Facilitar o autorizar dos identidades Lichess desechables para la prueba humana. Recomiendo mantener Unlink cerrado hasta obtener una garantía verificable sobre búsquedas pendientes y completar la aceptación.
2. Decidir por separado la liberación de código de #165 y la migración y entrega de #163, considerando las reservas de escritorio. Cualquier aprobación posterior exige revalidar la base resultante.
3. Antes de reutilizar el puente FICS heredado, decidir el tratamiento de registros históricos y la posible rotación de credenciales.
