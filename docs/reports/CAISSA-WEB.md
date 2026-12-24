# CAISSA Web · Certificado de recuperación tras Stockfish 19

**24 de diciembre de 2026 UTC.** [#174](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/174) se publicó en [`1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f`](https://github.com/elcriollito/TVLavin-Chess-Game2/commit/1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f). [Vercel principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/FMAdWBt3r7DGysHjjkRUsQeBMKDa) en READY. La versión anterior incluía [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) en `832c3ff568f38116150e686ea24672c3233ee9f4`. El [registro del propietario](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167#issuecomment-8026158820) confirma la migración de créditos anterior a la entrega. Se comprobaron cinco cierres SUPERSEDED con ramas conservadas. Por orden de inventario son #44, #168, #171, #172 y **[#173, cobros idempotentes, quinto cierre](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/173#issuecomment-8026143307)**. La base verificada ahora es [Home SEO #183](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/183) en `0dccf5b6c447dbf0968ee0fc37b98a51cc5294f5`, con ambos dominios en el proyecto principal.

| Candidato | SHA verificado | Dictamen |
|---|---|---|
| [#149 · Lichess HFX-003](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | `68f6bd45e13946dda824b4a7bace057a3dc3ab30` | **BLOCKED — EXTERNAL**. Sin aceptación OAuth real. |
| [#163 · Daily](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `cec9f5a470ebb83bd56b2f68cb8017328f9347fb` | 168/168 y árbol reconstruido por separado. Revalidar tras publicar #175. Migración antes del cliente y compensación fuera de la cadena normal. |
| [#175 · Online](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/175) | `7813a404fef10b59ba143a9a459129ec636ffb9b` | 165/165. Play y Analyzer V2 validados en tres motores. Primera decisión del propietario, solo código. |

Daily y Online cuentan con revisiones de código y seguridad sin hallazgos comunicados para estos SHA. La única excepción de infraestructura corresponde a caissa-chess y Scanner (334,47 MB frente a 250 MB). Los restantes proyectos mantienen sus registros históricos.

## Lichess · Conservar la asociación exclusiva

[Preview principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/7gjr74UJ87Kz2koFcGAtDgq9Zafi) · [Account Control](https://vercel.com/elcriollitos-projects/account-control-release-readiness/rSCWytjoZBkweMkbbUgyJr8tqVXN) · [Sitemap artifact integrity](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51545509391/job/159304549091) · [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149#issuecomment-8026602101) · [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149#issuecomment-8026643720)

- 113 pruebas Node, 65 de navegador, cuatro omisiones por plataforma y tres ensayos SQL con rollback. Auditoría de 1.824 rutas. Preview protegida confirmó OAuth configurado, estado sin sesión 401 y Unlink deshabilitado 404.
- En laboratorio se verificaron propietario Clerk, sesión activa, reverificación reciente, origen, permisos separados `board:play` y `challenge:read`, partidas, retos en ambos sentidos, reconexión e historial. B no pudo reclamar, cancelar ni finalizar la asociación de A.
- Tres interrupciones reales del proceso conservaron la reserva en PostgreSQL 17. La pérdida de respuesta antes y después de revocar se simuló. El reintento tras 120 s rechazó comprobaciones de más de 30 s. Se ensayaron en orden las migraciones 20261201015626, 20261204010458 y 20261204020813.
- **OAuth real pendiente.** Hay dos cuentas de prueba Clerk en el entorno aislado. Faltan cuentas Lichess desechables autorizadas para verificar intercambio, desconexión, revocación interrumpida, reconexión y conflicto A/B en Preview.

**Riesgo de [#148](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/148).** Una [búsqueda de correspondencia](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/board/api-board-seek.yaml) puede emparejarse después de la última comprobación. La [ruta DELETE](https://raw.githubusercontent.com/lichess-org/lila/master/conf/routes) llama al [controlador](https://raw.githubusercontent.com/lichess-org/lila/master/app/controllers/Setup.scala) de [cancelación del flujo](https://raw.githubusercontent.com/lichess-org/lila/master/modules/lobby/src/main/BoardApiHookStream.scala). La [consulta de sala](https://raw.githubusercontent.com/lichess-org/lila/master/modules/lobby/src/main/SeekApi.scala) filtra y limita resultados. No se pudo demostrar la enumeración completa y cancelación de todas las búsquedas pendientes del propietario.

**Parada y reversión.** Ante identidad dudosa, actividad pendiente, comprobación vencida o revocación incierta, conservar la reserva y Unlink deshabilitado. Restaurar el cliente compatible, preservar el historial y exigir autorización nueva para credenciales dudosas.

## Seguridad · Evidencia histórica de #165 ya publicada

[Preview principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/FowK8z8XTiDdsfSS1kznyXwegc2f) · [Account Control](https://vercel.com/elcriollitos-projects/account-control-release-readiness/2Fptj8BrdmgAGNRk2Q3A3TjYSLSv) · [Scanner verification](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51546983731/job/159309583689) · [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165#issuecomment-8026825979) · [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165#issuecomment-8026889384)

Pasaron 97 pruebas de seguridad, 241 de FICS y 111 de navegador. Las suites se solapan. Auditoría de 1.822 rutas. Scanner verification pasó en el SHA final.

- Una conexión WebSocket–TCP local reprodujo el registro del motivo de cierre. Tras corregirlo, ni comando ni respuesta ni motivo aparecieron en los registros. SmallChess en Preview devolvió 410 para GET y HEAD conocidos y 404 para un archivo desconocido. No se encontraron clientes activos del proxy.
- El servidor intermediario de Lichess cancela lecturas bloqueadas, rechazadas o superiores a 5 MiB con plazo de 8 s. Scanner comparte capacidad por instancia y conserva la plaza de inferencia hasta terminar, incluso tras un timeout HTTP.
- Library limita el JSON a 1 MiB, cada lista a 200 elementos y cada objeto a 64 KiB. IndexedDB real y transporte de prueba verificaron lotes, reintentos y conservación de ediciones. JS idéntico en Preview. Pull sin sesión 401 y GET sobre push 405.

**Parada y reversión.** Detener ante texto sensible, pérdida de cambios, uso del proxy o fallo de límites. Revertir solo el componente afectado sin reabrir el proxy ni registrar datos sensibles. Mantener aislado el puente heredado. Quedan fuera las cuotas persistentes, coordinación global, aislamiento de procesos y retención.

## Daily · Migración antes del cliente

[Certificado Daily y plan de reversión](CAISSA_DAILY_163.md) · Se verificó que Play abre otro documento y que el registro se conserva en la sesión. Pasaron 66 casos de PostGame y Analyzer, 108 transversales y la prueba de navegación fría. Daily obtuvo 246/246 en Node Online, 879/879 en Play, 18/18 de seguridad, 168/168 de interfaz, 87/87 de regresión, 51/51 de Arena y 9/9 de acciones y teclado. PostgreSQL 17.12 con pg_cron registró 33 ms para otro torneo independiente, p95 de 52 ms en 32 cierres y 169 ms para cien vencimientos y un cierre manual. Reinicio, compensación y reaplicación preservaron 13 relaciones. Sin interbloqueos ni resultados duplicados. Los tiempos son mediciones de laboratorio.

La migración `20261223235900_caissa_daily_round_serialization.sql` se aplica individualmente tras autorización. Compensación separada `20261224090741_caissa_daily_compensate.sql`. [Ensayo anterior a la sincronización](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/3cae0c2745d2cf6ef7021eb3e89f15dc070b14f7/docs/reports/CAISSA-WEB.md).

## Scanner y seguimiento

Quedan siete PR abiertas en el [registro maestro](CAISSA_2027_MASTER_PORTFOLIO.md). Mantener #169 → #170. #169 tiene conflicto con main. #103 conserva diferencias y registros SQL históricos. #167 es documental. La [comprobación de solo lectura](SCANNER_COMPROBAR_ESQUEMA.sql) devolvió **HOLD_DIVERGENT_SCHEMA** en Supabase desechable.

No repetir el lote sobre concesiones, consentimientos y permisos de entrenamiento ya existentes. Preparar una base compatible con Account Control y feedback v01 o reconciliar explícitamente los objetos heredados. Faltan `caissa_account_control_summary`, `caissa_account_storage_reference_count`, `caissa_account_scanner_public_evidence_count` y `scanner_public_scans.inserted_at`. Solo en otra base validada, ensayar en orden 20261224010000 → 20261224010100 → 20261224010200 → 20261224010300. Comprobar que `scan_id` admite NULL, existen `storage_write_started_at` y `storage_deleted_at`, el disparador `scanner_mark_storage_attempt` está activo y la vista `scanner_reviewable_feedback` y las funciones `withdraw_scanner_consent` y `export_caissa_scanner_public_data_page` tienen permisos restringidos. Detener ante divergencias o acceso público. Mantener cerradas la recepción de fotos, revisión, entrenamiento y eliminación automática.

## Decisiones del propietario

1. Facilitar o autorizar dos identidades Lichess desechables para la prueba humana. Recomiendo mantener Unlink cerrado hasta obtener una garantía verificable sobre búsquedas pendientes y completar la aceptación.
2. Autorizar primero #175 sin SQL. Comprobar el despliegue y reconciliar #163 con la nueva base antes de aprobar por separado la migración y la publicación Daily.
3. Antes de reutilizar el puente FICS heredado, decidir el tratamiento de registros históricos y la posible rotación de credenciales.
