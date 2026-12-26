# CAISSA Daily · Certificado de entrega independiente de la PR #163

**25 de diciembre de 2026 UTC · READY FOR OWNER RELEASE APPROVAL**

[PR #163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) en borrador, abierta y sin fusionar. [Comparación con la base publicada](https://github.com/elcriollito/TVLavin-Chess-Game2/compare/ca156d071304417875d04fdc561a25ec0571df17...0149ff0f414679868f28609bd698df3ce6823c1b) · [Certificación anterior preservada](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/3b117818fe2222d069b16de0942c6e6cd787aaa2/docs/reports/CAISSA_DAILY_163.md).

| Referencia | Identidad verificada |
|---|---|
| Producción y `main` | [`ca156d071304417875d04fdc561a25ec0571df17`](https://github.com/elcriollito/TVLavin-Chess-Game2/commit/ca156d071304417875d04fdc561a25ec0571df17) · #188, sobre #175 |
| Árbol de Producción | `7245bc5104d8fba96a0cb50b0bb2d35957c5df73` |
| Recuperación del proyecto principal | `dpl_2kaSRByGRB9m24Xw7oCkggtAHpix` · ambos dominios en READY |
| Candidato | [`0149ff0f414679868f28609bd698df3ce6823c1b`](https://github.com/elcriollito/TVLavin-Chess-Game2/commit/0149ff0f414679868f28609bd698df3ce6823c1b) |
| Árbol del candidato | `0a37d6f5c08731801db110b21f215ab84bef1a06` |
| Preview protegida | [`dpl_8nqW6Z4e4KBte81fMBEZs87tusi5`](https://tv-lavin-chess-game2-8valnyvk4-elcriollitos-projects.vercel.app/online) · READY, proyecto `tv-lavin-chess-game2` |
| SHA-256 del manifiesto | `62d07e6254fa0fa8830c439d29a956dbd21a52cb50fc745ba37221753d0723d4` |

## A. Ingeniería Daily

La rama conserva `cec9f5a470ebb83bd56b2f68cb8017328f9347fb`. Se incorporó primero `69ee4b0c` con #175. Mientras se ejecutaban las pruebas se publicó [#188](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/188), que se incorporó también. Ninguna rama publicada se reescribió. Una reconstrucción independiente por índice Git reprodujo todo el árbol y el manifiesto. De los 26 archivos de #188, 25 permanecen idénticos. El manifiesto conserva todas las rutas y actualiza siete huellas.

**Alcance de los 24 archivos del delta.** Catorce son el cambio Daily original sin contar el manifiesto. Cuatro afectan al cliente o al servidor, dos son archivos SQL y ocho son pruebas o preparación de laboratorio. Otros nueve corresponden a seguridad y controles de publicación. El último es el manifiesto compartido.

- Los cierres toman un bloqueo de transacción por torneo. El reenvío del mismo evento verifica al participante y puede reconciliar la ronda pendiente. Un evento desaparecido no convierte la reconciliación en una nueva rendición. El planificador difiere el torneo ocupado y continúa con los demás.
- Solo una colisión de cuenta confirmada con `55000 / CAISSA_ACCOUNT_WRITE_BLOCKED` admite hasta tres reintentos tras 15, 45 y 120 ms. Se conserva el evento original. La prueba con dos escrituras sobre la misma cuenta necesitó dos intentos. Se mantuvo la restricción de la cuenta bloqueada y se procesó el vencimiento independiente.
- El sondeo Live respeta la selección Daily. El retorno explícito y una nueva partida Live cambian el tablero cuando corresponde. Las ofertas y Join quedan visibles sobre el tablero inactivo en móvil. Se mantienen la partida activa, las restricciones de Spectate y la navegación publicada.
- Los controles de seguridad actualizan `semver` de 7.8.5 a 7.8.6 y tres dependencias transitivas de Cheerio. El adaptador de desarrollo en `postinstall` comprueba ruta y huella de `domutils` antes de reexportar `isTag` de `domhandler` en la copia instalada. Una instalación que omita los scripts no instala esa compatibilidad. La instalación estándar `npm ci` comprobó los selectores. El adaptador queda fuera del paquete público. Play conserva las comprobaciones de dependencias directas y ahora valida los dos archivos de bloqueo exactos, además del resto del grafo de ejecución frente a #188.
- El nuevo artículo de #188 faltaba en el inventario de rutas generado. Se regeneraron sus archivos JSON y Markdown, con 106 registros. El control de Chess TV exige el nuevo encabezado FICS único y la marca publicada. Tres casos negativos rechazan el texto obsoleto, la marca ausente y un título duplicado. La referencia del motor fija los 418.587 bytes exactos de `index.html` de Producción. No se cambió el HTML publicado, el sitemap, la navegación, la CSP ni las rutas públicas.

### PostgreSQL 17.12 y pg_cron 1.6 desechables

| Prueba | Resultado observado |
|---|---|
| Dos cierres finales y cuatro combinaciones con o sin rating y planificador | Un grupo sucesor, dos partidas y cuatro puntos por combinación. Ningún rating casual. |
| Dos torneos puntuados independientes | 25 ms para el segundo, mientras la primera transacción seguía abierta. Referencia histórica de 33 ms. |
| 32 RPC de cierre, cuatro lotes de ocho | p50 de 14 ms, p95 de 52 ms y máximo de 60 ms por rango más próximo. Referencia de p95 de 52 ms. |
| 100 partidas vencidas y una manual | 178 ms en total, 170 ms la manual. 101 resultados y 202 puntos. Referencia de 169 ms. |
| Esperas bajo carga adicional | 27 adquisiciones registradas por encima de 5 ms. Mediana de 14,185 ms, p95 de 261,589 ms y máxima de 279,651 ms. Son esperas concedidas, distintas de la duración total de las RPC y de los fallos provocados. |
| Contención inducida | 55P03 tras 81 ms y 57014 tras 5.007 ms con límites de ensayo de 80 ms y 5 s. El planificador difirió el torneo ocupado en 254 ms con presupuesto de 250 ms para adquirir su bloqueo. |
| Cron real local | Solapamiento de 46 ms y un único sucesor. Los ciclos de las 04:17 y 04:18 UTC cerraron una vencida, respetaron la vigente y mantuvieron los valores en el segundo ciclo. |
| Integridad | 490 partidas puntuadas y 980 participaciones en la serie comparable. Tras la interrupción adicional, 496 y 992. Cero eventos de resultado duplicados, puntuaciones anómalas, emparejamientos repetidos, rondas sin avanzar, ratings pendientes o interbloqueos. |

La [revisión independiente de código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#discussion_r5052448166) detectó que 100 vencimientos antiguos de un torneo bloqueado agotaban el límite de selección. Se reprodujo el error en la versión previa con cero resultados donde se esperaba uno. La selección reanuda el recorrido por fecha e identificador, excluye al torneo ocupado antes de aplicar el límite y deja de esperar por otros bloqueos tras el primer aplazamiento. Acota las consultas a un máximo de un pase inicial más el límite del lote. Los intentos rechazados por las barreras de cuenta siguen consumiendo una plaza. Otro ensayo, revertido en el laboratorio, bloqueó dos torneos a la vez con vencimientos empatados. Los dos independientes avanzaron, se recuperaron ocho cierres diferidos y hubo 12 eventos únicos.

En la prueba adicional `--busy-batch` avanzó el torneo independiente con límites de 100 y 1. Se recuperaron los 100 vencimientos retenidos y el último ciclo quedó vacío. El total ampliado fue de 599 partidas puntuadas y 1.198 participaciones. Estos cortes se solapan y no se suman.

Se verificaron ambos órdenes del cierre manual y el vencimiento, respuesta perdida y repetición, rondas heredadas sin sucesor y desconexión. En otra prueba se terminó el proceso local dentro de una transacción que ya veía al sucesor. Tras reiniciar PostgreSQL seguían confirmados tres cierres. La repetición del cuarto y dos reenvíos dejaron una sola final de dos partidas. Ambos cierres finales terminaron con seis eventos y seis puntuaciones.

El reinicio, la compensación y la reaplicación conservaron las huellas de las 14 relaciones iniciales, las 16 rutinas previas y las 17 posteriores. Un segundo ensayo de compensación sobre el conjunto ampliado conservó 18 de 18 relaciones, incluidos historial, partidas, rating, usuarios, restricciones, eventos, registro del planificador y una fila de auditoría sintética. Con los navegadores y el muestreo de bloqueos en marcha, las tres llamadas manuales de estrés tardaron 290, 293 y 314 ms. Al repetir el mismo escenario de 100 más 1 sin esos procesos, los tres lotes tardaron 179, 156 y 154 ms, con llamadas manuales de 162, 149 y 137 ms. La variación es compatible con carga concurrente e instrumentación, sin atribuirla a una sola causa. No se relajó el límite de ninguna prueba. El corte adicional alcanzó 902 partidas puntuadas, 1.804 participaciones y siete ejecuciones cron correctas sin duplicados ni interbloqueos. Son mediciones de laboratorio, sin garantía de latencia en Producción.

## B. Compatibilidad con Producción

Se consultó exclusivamente en lectura `CAISSA-PRODUCTION-DO-NOT-DELETE`, PostgreSQL 17.6 y pg_cron 1.6.4. La comprobación de las 04:17:20 UTC registró cero torneos activos, cero Daily activos y cero partidas Daily activas. Son recuentos puntuales. Coincidieron las 65 versiones de la API y del catálogo. La última fue `20261224020000 insight_credit_operations`. Daily sigue pendiente. Se comprobaron 18 definiciones completas en memoria por sus huellas, 11 relaciones con RLS, ocho inventarios de restricciones y disparadores, y 11 funciones auxiliares y disparadores relacionados.

| Rutina previa | MD5 de `pg_get_functiondef` exigido y observado |
|---|---|
| `caissa_online_private.apply_rating` | `531b9e1ec45917b3aa7faca22f8320f6` |
| `caissa_online_private.daily_create_round` | `fc90d6eaa6783eaaf49e82822a5fa125` |
| `caissa_online_private.daily_process` | `4f0e2ec76fd661ffd7d80fc64d6b0240` |
| `caissa_online_private.daily_score_and_advance` | `41e5db2f1159b84352a097a45859a17e` |
| `public.caissa_account_assert_writable` | `72c6d0f1be4d588b9933def5218171bf` |
| `public.caissa_account_write_barrier` | `93fade16ce12f0f6a647adb2ac0a8c2e` |
| `public.caissa_online_daily_commit_move` | `0c3462349fc9599f7689eb0c3cd36521` |
| `public.caissa_online_daily_finish_game` | `7d1c581f7e7c3f302c811cf975cf958c` |
| `public.caissa_online_tournament_scheduler_tick` | `ceac703bb9e58cbf79f582491011abe9` |

Las siete funciones Daily protegidas pertenecen a `postgres` y usan `SECURITY INVOKER` con ruta de búsqueda vacía. Solo `postgres` y `service_role` reciben EXECUTE. Se conserva `lock_timeout=2s` de `commit_move`. Las dos funciones de cuenta son `SECURITY DEFINER` con EXECUTE de propietario. La barrera sobre partidas sigue habilitada junto a los disparadores de identidad, difusión y contrato de torneo. El auxiliar de reconciliación está ausente. Una única tarea canónica activa corre cada minuto con propietario `postgres`. El catálogo no mostró dependencias directas función a función en la consulta acotada. El análisis de cuerpos identificó llamadas en procesamiento Daily, movimiento, cierre y planificador.

Las 16 definiciones y permisos del laboratorio previo coincidieron con Producción. La primera instalación local había usado LF en lugar de siete CRLF en la función heredada `timeout_result`. Se reprodujo el formato exacto desde el SQL original del repositorio solo en la base desechable. La huella resultó `1036acd0fee37ee5c5391795eb982447`. Las guardas de entrada siguen intactas. Se actualizó la huella posterior de `daily_process` en la compensación a `e9ea0c67b8b7ed45cd78ab7740275e6e` tras verificar en PostgreSQL la corrección del planificador.

| Archivo separado | SHA-256 |
|---|---|
| [Avance](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/0149ff0f414679868f28609bd698df3ce6823c1b/supabase/migrations/20261223235900_caissa_daily_round_serialization.sql) | `19ae188f20f266c78d717932a8c1c5acde727606ce00043f26394ad803180612` |
| [Compensación](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/0149ff0f414679868f28609bd698df3ce6823c1b/supabase/rollback/20261224090741_caissa_daily_compensate.sql) | `19f5a7cbf15cfc259dcd7b73da1c14a96937f6e8523c3017a824b0c9e03ddaf1` |

## C. Calidad, seguridad y despliegue de prueba

| Conjunto del SHA final | Resultado |
|---|---:|
| Node Online, incluidas las pruebas de Arena y Daily | 246/246 |
| Node Play | 880/880 |
| Home, navegación e inventario | 85/85 |
| SEO, temporadas 008 y 009, Chess TV y rutas | 32/32 |
| Seguridad, FICS y permisos residuales | 18/18 |
| Insights y créditos | 82/82 |
| Account Control | 52/52 |
| Paquete público, incluidos controles negativos | 23/23 |
| **Total Node** | **1.418/1.418** |
| Online y torneos adaptables en tres motores | 168/168 |
| Arena, miembros, creación y denegación de acceso | 51/51 |
| Join, retorno, teclado, redimensionado y accesibilidad | 9/9 |
| Play, Analyzer, Bots, Coach, Insights, navegación y accesibilidad | 195/195 |
| Account Control en los tres motores | 18/18 |
| Arranque en frío y comprobación adicional del Worker en Chromium | 2/2 |
| **Total navegador** | **443/443** |

Los recuentos corresponden a ejecuciones de los grupos especificados. No se suman las repeticiones de diagnóstico. Chromium, Firefox y WebKit comprobaron el tablero de escritorio y móvil, el alta, el inicio de partida, la selección Daily ante actualizaciones Live, la clasificación, el avance, el resultado y el regreso desde Analyzer V2. Se comprobó Stockfish 19 real y la separación de la propiedad del motor. Los servicios de usuario de las pruebas de interfaz utilizaron datos sintéticos. No se realizaron operaciones con cuentas públicas reales.

**Incidencias transparentes.** En corridas previas hubo vencimientos de tiempo en Firefox y un contador de dos solicitudes en Bots. Se repitieron las pruebas con un proceso por motor, sin ampliar tolerancias. La instrumentación distinguió una búsqueda de jugada y una evaluación en el siguiente medio movimiento con un solo Worker. La corrección del inventario y de los controles de Chess TV resolvió los fallos de Home, empaquetado y huella de Play tras #188. Una referencia antigua del ensayo auxiliar intentó usar la compensación anterior en el laboratorio. PostgreSQL la rechazó por la huella obsoleta. Se comprobó que no hubo cambio, se corrigió la referencia local y se ejecutó el par de la versión final, incluidos los reenvíos de clientes en una ronda activa.

**Comparación fuera del recuento de aceptación.** Para comprobar el cambio de Cheerio se ejecutaron además 306 casos de archivos que lo importan. Pasaron 288 y fallaron los mismos 18 en la base publicada y en el candidato. Se compararon nombres y ubicaciones, sin omitir casos. Abarcan expectativas históricas de navegación, textos e idiomas, SEO, Yahoo Classic, PGN y Polyglot. Esta comparación se hizo en `4cc6da57`, cuyo único cambio posterior fue SQL y la prueba de integración PostgreSQL. El listado completo está en el anexo privado. Estas pruebas siguen fallando en la base y quedan fuera de los 1.418 casos. Se conservaron sus aserciones.

La auditoría inicial de dependencias notificó ocho entradas altas y dos moderadas. Tras la actualización, `npm run security:dependencies` informó cero vulnerabilidades conocidas. Se conservaron las políticas de integridad de la cadena de suministro. Se verificaron los controles sintácticos de Online, Insights y Account Control. [Aviso de domutils](https://github.com/advisories/GHSA-42h4-gpjh-8xhf) y [aviso de parse5](https://github.com/advisories/GHSA-wp8c-jm64-5g84).

[Revisión de código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8055695467) y [revisión de seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8055765317) independientes de Codex en GitHub sobre `0149ff0f41`. La primera no señaló problemas importantes y la segunda no comunicó hallazgos de seguridad. Son revisiones automatizadas. La autorización del propietario sigue pendiente.

Se verificaron los 1.826 archivos del manifiesto, las 23 rutas obligatorias y los 24 contratos de Chess TV. En la Preview principal, el acceso anónimo a Online devolvió 302. Las 18 respuestas autorizadas devolvieron 200 y coincidieron con los bytes esperados, teniendo en cuenta únicamente los metadatos de ruta, la marca de compilación y la barra de Vercel verificada. Los documentos HTML tuvieron un solo canonical. El sitemap público conserva 55 direcciones únicas. La Preview presenta 54 por la exclusión configurada de `/lichess`.

[Integridad del sitemap](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51722987828/job/159893853420) y [verificación de Scanner](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51722987879/job/159893960787) en GitHub, [Preview principal](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/8nqW6Z4e4KBte81fMBEZs87tusi5), [Account Control](https://vercel.com/elcriollitos-projects/account-control-release-readiness/2vUyTFFW9Wt9RcXWy8FjGQHsj5Ad) y comentarios de Preview aprobados. El único control remoto fallido fue el proyecto secundario [caissa-chess](https://vercel.com/elcriollitos-projects/caissa-chess/CKCJBRbYvzXFfVEtp7DnW8Wwqhqx). Se confirmó en el registro del propio despliegue el mismo exceso de `api/scanner/beta/recognize`, de 334,47 MB frente a 250 MB. No se alteraron límites ni funciones.

## D. Certificado para la ventana de cambio

El propietario debe autorizar la ventana y su plan de recuperación. Esta certificación no inicia ninguna de las operaciones siguientes en Producción.

1. **Identidad y recuperación.** Verificar que `main` y los dos dominios siguen en `ca156d071304417875d04fdc561a25ec0571df17`. Reservar [el despliegue de #188 con #175](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/2kaSRByGRB9m24Xw7oCkggtAHpix) y comprobar permisos para volver a servirlo. Exigir el SHA revisado de #163 y el mismo árbol, incluido el manifiesto. Si hay otro cambio, detener, reconciliar y volver a certificar. Evitar cualquier fusión o promoción automática antes del paso 9.
2. **Respaldo.** Identificar el último respaldo completo, registrar su hora UTC y confirmar que satisface la pérdida máxima de datos autorizada. Comprobar su restauración en un destino aislado, validar datos, esquema, propietarios, permisos y auditoría. No asumir recuperación a un instante arbitrario. El inventario consultado mostró siete copias, la última completada el 24 de diciembre a las 08:57:03 UTC, y PITR deshabilitado. No se probó restaurar Producción. Sin prueba de recuperabilidad vigente, detener. [Guía de respaldos de Supabase](https://supabase.com/docs/guides/platform/backups).
3. **Catálogo.** Confirmar proyecto, conexión, región, rol y versión. Ejecutar con parada al primer fallo y acceso de lectura `01_inventario_lectura.sql`, `preflight.sql` y `control_antes.sql`. Guardar en privado los resultados. Cotejar historial, cuerpos, autorizaciones, barreras, disparadores, dependencias, RLS, índices y tarea programada. Exigir las siete huellas anteriores, la ausencia del auxiliar y que la versión Daily siga pendiente. La versión `20261223235900` es anterior a `20261224020000`, ya registrada. Acordar el registro individual del avance con el operador. Si la herramienta no permite registrarlo sin reordenar el historial, detener. Evitar envíos masivos o reparación manual de versiones.
4. **Drenaje.** Establecer temporalmente un bloqueo de admisión de escrituras Daily en la entrada del servicio, incluidas las de clientes antiguos, sincronizaciones con efectos y escritores internos. Mantener disponibles las lecturas seguras. Conservar los identificadores de evento de los reintentos. Tras un ciclo correcto y antes del siguiente, verificar que terminaron las RPC, transacciones, tareas y bloqueos afectados. No cambiar horarios ni disparar la tarea a mano. Tomar recuentos de torneos, partidas, grupos, eventos, puntos y ratings. Guardar la línea de base de `02_monitor_agregado.sql`. Si falta tiempo entre ciclos, queda un escritor o no existe un drenaje comprobable, detener y reprogramar.
5. **Avance individual.** Volver a verificar sumas, conexión y guardas. Con autorización y rol de migración, ejecutar una sola vez `psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261223235900_caissa_daily_round_serialization.sql`. El archivo gestiona su transacción con `lock_timeout = 5s`. Registrar confirmación, versión y suma en el mecanismo autorizado. Si se pierde la respuesta, inspeccionar catálogo e historial antes de decidir cualquier repetición.
6. **Comprobación inmediata.** Ejecutar `control_despues.sql`. Verificar ocho definiciones, incluidos cuatro reemplazos y el nuevo `caissa_online_private.daily_reconcile_round(uuid,smallint)`. Comprobar propietario, `SECURITY INVOKER`, ruta de búsqueda vacía, ajustes adicionales, `EXECUTE` de servicio y ausencia de acceso público, anónimo y autenticado. Volver a comprobar los controles de cuenta, rating, disparadores e integridad de los recuentos. Mantener cerrado el tráfico de escritura ordinario.
7. **Dos ciclos controlados.** Verificar una sola tarea activa `caissa-tournament-scheduler-s001`, por minuto, con `select public.caissa_online_tournament_scheduler_tick(pg_catalog.clock_timestamp());`. Observar dos ejecuciones naturales completas en [pg_cron](https://supabase.com/docs/guides/cron) y en el registro del planificador. Con datos sintéticos expresamente autorizados, registrar identificadores internos, duración, vencimientos y puntuaciones antes y después. El primer ciclo debe cerrar una partida vencida una sola vez, mantener intacta otra dentro de plazo y dejar un único resultado. El segundo debe conservar esos valores y recuperar cualquier trabajo diferido pendiente. Dos ciclos vacíos no acreditan la puntuación. Ante error, duplicado o retraso sin recuperar, detener.
8. **Aceptación de torneos.** Autorizar solo pruebas sintéticas acotadas y supervisadas por el operador, antes de abrir el tráfico. Repetir cierres concurrentes, pérdida de respuesta y reenvío del mismo evento, tanto con rating como sin él. Verificar dos participaciones por partida puntuada y ninguna modificación de rating para partidas casuales. Una sola ronda sucesora por torneo cuando corresponda, emparejamientos únicos y clasificación idéntica para dos observadores. Si no hay un entorno operativo seguro para estas pruebas, detener.
9. **Publicación conjunta.** Solo tras aceptar la base y bajo autorización vigente, publicar juntos servidor y cliente del árbol certificado en el proyecto principal. Comprobar ambas direcciones públicas, SHA efectivo, caché, huellas del manifiesto y estado del despliegue. Reabrir progresivamente las escrituras. Mantener restricciones de Spectate, Lichess y Scanner.
10. **Pruebas y observación.** Verificar Online y torneos, Join móvil, nueva partida, selección Daily frente a Live, clasificación y final. Confirmar navegación, Play, Bots, Coach, regreso desde Analyzer, Insights y créditos, teclado, un tablero y un único propietario del motor. Comprobar sitemap, canonical e indexación. Ejecutar el monitor agregado antes y después de la apertura y durante al menos dos ciclos adicionales. Correlacionar p95, esperas, bloqueadores, errores HTTP y códigos 55P03, 57014, 55000 y 40P01. El monitor de incidencias recientes usa una ventana de 15 minutos. Guardar la evidencia durante la ventana.

### Parada y recuperación

- Detener ante diferencias de identidad, respaldo, catálogo, permisos, historial, ejecución, pruebas o integridad. También ante interbloqueos, esperas persistentes, duplicación, pérdida de ronda, rating indebido, regresión de #175 o error nuevo de compilación. Conservar evidencias y volver a drenar. Si la transacción está sin confirmar, revertirla y volver a ejecutar los controles previos. Si su estado es incierto, comprobarlo antes de actuar.
- Si ya se publicó la aplicación y se requiere compensar, regresar primero al despliegue compatible de #188 con #175 y verificarlo. Confirmar las huellas posteriores, propietario y ausencia de nuevas dependencias. Con autorización específica, aplicar por separado `psql -X -v ON_ERROR_STOP=1 -f supabase/rollback/20261224090741_caissa_daily_compensate.sql`. Registrar la compensación como operación nueva. El archivo se mantiene fuera del directorio de avance. Restaura cuatro definiciones y retira la auxiliar con `RESTRICT`. Nunca forzar su eliminación.
- Repetir inventario, control previo, monitor, recuentos y dos ciclos. No borrar versiones, repetir jugadas ni recalcular puntuaciones. La reversión devuelve el riesgo anterior de cierres concurrentes. Mantener esos cierres serializados bajo supervisión. Restaurar datos desde una copia requeriría otra decisión y conciliar escrituras posteriores al corte.

## E. Decisión del propietario

La decisión pendiente es autorizar o aplazar una ventana independiente de Daily. El estado se refiere al candidato y la preparación de la ventana. La recuperabilidad del respaldo, el drenaje, la migración, los dos ciclos con datos controlados y las comprobaciones posteriores deberán verificarse bajo esa autorización. No se fusionó #163, no se publicó en Producción ni se modificaron juegos, cuentas, puntuaciones, cron o datos históricos reales. #149, #169, #170 y #103 siguen separadas. Lichess Unlink y almacenamiento y entrenamiento de Scanner siguen sin habilitarse.

**READY FOR OWNER RELEASE APPROVAL**
