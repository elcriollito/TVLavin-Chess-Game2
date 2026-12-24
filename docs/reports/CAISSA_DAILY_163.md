# CAISSA 2027 · Candidatos de Online y Daily

**24 de diciembre de 2026 · Candidatos listos para decisión del propietario**

La primera decisión corresponde a [#175](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/175), que solo publica código. Esperar a que su versión esté en servicio para decidir sobre [#163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163). El código Daily necesita la migración validada antes de entrar en servicio. Ambas PR continúan en borrador. No se fusionó a main ni se modificaron Producción, sus datos, el cron, los dominios o las capacidades de Lichess y Scanner.

## Identidad y alcance

| Referencia | Commit | Árbol Git |
|---|---|---|
| main con Home SEO #183 | `0dccf5b6c447dbf0968ee0fc37b98a51cc5294f5` | `5e52f625c8cac5ffcc735fc344b51bff7a0b4570` |
| #175 | `7813a404fef10b59ba143a9a459129ec636ffb9b` | `f5c8f3b1d33239209aec6ffc747655eb9ab8ff18` |
| #163 | `cec9f5a470ebb83bd56b2f68cb8017328f9347fb` | `b1249c303a51088546e988eb2ea10e9c24fe19e8` |

Se conservaron `253ab445` y `a1277219` como antecesores. #163 integra #175 por su SHA completo. El [delta exclusivo de Daily](https://github.com/elcriollito/TVLavin-Chess-Game2/compare/7813a404fef10b59ba143a9a459129ec636ffb9b...cec9f5a470ebb83bd56b2f68cb8017328f9347fb) tiene 15 archivos, incluido el manifiesto. El único conflicto fue el manifiesto generado. El CSS combinó automáticamente el escritorio y las cuatro líneas de ordenación de las ofertas en móvil.

La verificación independiente partió de #175 en otro índice Git, aplicó el delta completo de Daily desde #183 sin el manifiesto y volvió a calcular los cuatro hashes públicos afectados. Produjo el mismo árbol completo `b1249c30`. Se preservaron Stockfish 19, Insights, seguridad #165, Home SEO, las rutas, la navegación, los paquetes, el sitemap y Scanner de la base publicada. Se regeneraron documentos de Play para que el cliente use las versiones de caché actuales.

## Por qué fallaba Play

El parámetro `simplified=1` no crea una ruta compatible con el antiguo Analyzer embebido. El documento dedicado omite su DOM desde `be952ff6`. El smoke exigía una URL sin handoff y un botón que pertenecía al overlay retirado. Los contratos de PostGame, la frontera de Coach, el manual de recuperación y el código de navegación coinciden en abrir realmente `/analyze?handoff=<token>`. El acceso directo sin partida conserva su URL sin token.

El nuevo smoke exige un documento diferente en el mismo origen, un identificador de sesión opaco, una única navegación y el mate exacto en V2. Verifica identificador del registro, PGN, FEN inicial y final, ply, resultado, terminación, tablero único, terminación del worker anterior y un propietario del motor. Comprueba que el registro no viaja por la URL ni se entrega a una pestaña sin esa sesión. El navegador de pruebas observa las peticiones externas. Esto no acredita todos los entornos ni sustituye el control de acceso.

**Emisión y retorno.** El token se emite una vez por acción. El consumidor utiliza `resolve`, no destruye el registro al leerlo y permite volver en la misma pestaña durante 30 minutos. Si el navegador restaura el documento desde BFCache, se exige el PostGame original. Si crea un documento nuevo, Play debe quedar inactivo y conservar el registro en sesión. Adelante recupera el mismo mate. No se garantiza que una recarga fría muestre automáticamente el panel del resultado. No se añadió persistencia ni se cambió el contrato.

Mentor se comprueba antes de abandonar Play mediante la acción nativa, oculta en la presentación mínima. Se exige que vuelva al mismo resultado. Otro caso preserva Bots, Coach, promoción, tema claro, un tablero, un worker, tres regiones vivas, ausencia de Players y de infraestructura humana, el límite de 2 px y cero infracciones Axe. Se corrigió el contraste del título y del botón Rendirse en tema claro. Se acotaron los estilos del encabezado al documento de Play.

**Controles históricos.** La primera ejecución amplia de Play dio 857/879. Las diferencias incluían el manifiesto desactualizado, comparaciones de temporada 10 con el árbol actual, un tag local ausente y pruebas anteriores a los cambios publicados. Se recuperó la etiqueta anotada original `season-10.0.0` en el clon de trabajo, sin publicarla. Para repetir los controles se necesita el historial completo y ese objeto local `b21c8be1b32f1edae5a0fae01e43377f30b76aab`. El commit de pruebas `7813a404` fija los límites de cada auditoría histórica y comprueba las dependencias y archivos actuales contra #183. El inventario de Engine 18 sigue intacto. Las fuentes publicadas que cambiaron se fijan por tamaño y hash, con la versión de caché explícita de index.html. Se identifican las imágenes locales permitidas, las tres migraciones iniciales de feedback, la propiedad actual de la presentación del tablero y el campo público de proxy de Clerk. Se restauró la dependencia de metadatos en la prueba de aislamiento FICS. No se añadió ningún salto ni se amplió una tolerancia. Estas actualizaciones de pruebas se pueden revisar por separado de los cambios de producto.

## Matriz de aceptación

| Prueba | #175 | #163 |
|---|---:|---:|
| Node Online | 242/242 | 246/246 |
| Node Play | 879/879 | 879/879 |
| Node Home, navegación y redirecciones | 85/85 | 85/85 |
| Node Insights | 82/82 | 82/82 |
| Node Account Control | 52/52 | 52/52 |
| Node paquete público | 22/22 | 22/22 |
| Seguridad residual, privacidad FICS y ruta Lichess | 18/18 | 18/18 |
| Online, torneos recurrentes y expansión | 165/165 | 168/168 |
| Arena, acceso y creación comunitaria | 51/51 | 51/51 |
| Acciones, teclado y accesibilidad complementaria | 9/9 | 9/9 |
| PostGame, navegación canónica y contención de V2 | 66/66 | 66/66 |
| Bots, Coach, Insights, metadatos y sincronización | 108/108 | 108/108 |
| Navegación fría con CDP, solo Chromium | 1/1 | 1/1 |
| Regresión adicional de torneos y rutas con servidor general | En #163 | 87/87 |
| Archivo de torneos Chronicles en Chromium y WebKit móvil | En #163 | 2/2 |
| Diagnóstico del motor en Bots | En #163 | 3/3 |

La matriz incluye casos repetidos bajo configuraciones distintas. Se ejecutaron Chromium, Firefox y WebKit salvo las dos excepciones de plataforma señaladas en la tabla. La suma de los siete grupos de Node fue de 1.380 en #175 y 1.384 en #163, incluida la seguridad. #175 no contiene la prueba que solo es válida para la nueva selección Daily. En #163 se ejecutó ese caso en los tres motores. Se mantuvieron las pruebas originales del encabezado, el tablero, las dos dimensiones de desbordamiento, los controles de acceso y la separación del pie. Se verificaron Join, apertura de la partida, redimensionamiento, teclado con flechas, Entrar y Escape, y ausencia de solicitudes para ver partidas cuando la configuración lo impide. La prueba móvil mantuvo visible la acción al desplazarse.

Ambos candidatos superaron lint Online, auditoría exacta de 1.822 rutas y sitemap de 51 URL canónicas únicas. El manifiesto publicado en #183 tenía diez huellas anteriores a los cambios de Home. El generador corrigió esas entradas y preservó el contenido de Home. La versión de Preview sin Lichess publica las 50 URL previstas.

Los resultados corresponden a ejecuciones automatizadas locales. Las pruebas de interfaz usan identidades y partidas sintéticas. Play usa un motor determinista para comprobar el ciclo de vida. Insights ejecuta Stockfish 19 real. El zoom se simula mediante ventanas CSS equivalentes del 25 al 125 %. Los controles manuales en dispositivos físicos, un OAuth real y las escrituras de Producción no se realizaron.

**Ejecuciones y repeticiones.** En #175, WebKit midió 50 ms en una ejecución compartida frente a un requisito estricto inferior a 50 ms. La repetición íntegra y aislada de los 165 casos pasó sin modificar el límite. En la verificación cruzada, Firefox agotó el tiempo en cuatro aperturas o cierres y observó dos solicitudes en una prueba que exigía una. Las suites afectadas se repitieron con un trabajador y pasaron 20/20 sin cambiar la prueba. Se incluyen también los registros de los intentos iniciales. La primera prueba auxiliar de teclado intentaba cambiar pestañas con Tab. También venció un cierre de contexto de Firefox en ese ensayo auxiliar. Al verificar la navegación real con flechas y repetir los nueve casos, todos pasaron. Los controles previos de interfaz en #175 usan los mismos archivos que el SHA final, cuyo último commit solo actualiza pruebas de Node.

En #163, la prueba de 87 casos obtuvo 85 aciertos en paralelo. Firefox agotó el tiempo de apertura y de cierre de contexto. Se repitieron sus 29 casos con un trabajador y pasaron los 29. La ejecución combinada de Play registró 173/174. El caso de Bots de Firefox contó dos solicitudes en vez de una. La suite original de Bots en Firefox pasó 11/11 al ejecutarla por separado. Un diagnóstico adicional en los tres motores esperó a la siguiente evaluación y observó una única búsqueda `opponent-move` tras e4 y una `live-evaluation` tras la respuesta, ambas en el mismo worker. La prueba original cuenta peticiones de ambos tipos y es sensible al instante de lectura. El diagnóstico reprodujo esa secuencia, sin demostrar el contenido de las dos peticiones del intento fallido. La tabla describe cobertura consolidada después de repetir, no una pasada paralela sin incidencias.

La captura de escritorio tomada inmediatamente después de Join puede mostrar la confirmación sobre parte del reloj inferior durante 4,2 s. El mensaje es transitorio. En #163 se comprobó su desaparición y que el reloj permanece visible al concluir la transición.

## PostgreSQL 17 y pg_cron

Se ensayó el SHA de #163 en un clúster desechable 17.12 con pg_cron 1.6 y conexión local. En esta vuelta no fue necesario consultar Producción. El inventario previo de solo lectura identificó PostgreSQL 17.6.1.063 y pg_cron 1.6.4. Las pruebas usan un esquema de usuarios reducido, control de cuentas y datos sintéticos. Las diferencias de versión y el estado actual del catálogo exigen repetir el preflight en la ventana autorizada.

| Medición local | Referencia anterior | Nueva muestra |
|---|---:|---:|
| Segundo torneo con la primera transacción aún abierta | 67 ms | 33 ms |
| p95 en 32 cierres, ocho simultáneos por lote | 139 ms | 52 ms |
| Cien vencimientos y un cierre manual con rating | 718 ms | 169 ms |
| RPC manual en ese lote | 688 ms | 147 ms |

El máximo de los 32 cierres fue de 61 ms. El lote de 101 partidas sumó 202 puntos. Los tres lotes de muestreo complementario dieron 101 resultados y 202 puntos cada uno. Se observaron límites inferiores de espera de 158, 129 y 186 ms y RPC manuales de 195, 163 y 229 ms. Las cifras describen ejecuciones locales y no implican una mejora garantizada de rendimiento.

- Cuatro combinaciones de cierre manual y programador, con y sin rating. Cada una produjo un grupo sucesor, dos partidas y ocho plazas puntuadas. La transacción de otro torneo pudo terminar de forma independiente. Los reintentos se reconciliaron incluso después de perder una respuesta. Se comprobó la prioridad del vencimiento ante un abandono tardío.
- El programador conservó su propia exclusión. La prueba de cron esperó un cierre concurrente y creó una sola sucesora. Dos ciclos adicionales verificaron el vencimiento de una partida, la conservación de la que seguía en plazo y la ausencia de un segundo resultado. Tres ejecuciones de cron correctas, cinco entradas completadas del registro del programador y cero interbloqueos.
- El bloqueo por torneo precede a la actualización de rating. Una retención de cuenta no se elude. Los reintentos acotados afectan al motivo exacto de bloqueo de escritura. Se verificaron permisos efectivos, denegaciones, reinicio del servidor, repetición de eventos, compensación y reaplicación. Las instantáneas de 13 relaciones coincidieron en cada comparación. El punto de control con carga incluía 236 partidas y 23 torneos. Las cuatro definiciones anteriores y sus ACL se recuperaron. La reaplicación reprodujo las cinco definiciones posteriores con sus propietarios y permisos.
- Un torneo activo atravesó la compensación y la reaplicación. Al final, 490 partidas puntuadas generaron 980 participaciones en rating. El monitor no encontró eventos ni emparejamientos repetidos, rondas sin avance, anomalías de puntos, rating pendiente ni retrasos de dos ciclos. El laboratorio quedó detenido.

### Archivos de cambio

- [Avance individual](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/cec9f5a470ebb83bd56b2f68cb8017328f9347fb/supabase/migrations/20261223235900_caissa_daily_round_serialization.sql) con SHA-256 `f8aee205965e7c9145bb9b0fdc3fe2b1514a65f8575119640c7dcd0723483dce`.
- [Compensación separada](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/cec9f5a470ebb83bd56b2f68cb8017328f9347fb/supabase/rollback/20261224090741_caissa_daily_compensate.sql) con SHA-256 `9b9bb754ad10327355da69f40bef8435cb7c65fdf8cd403de283ce06572f28b4`.

## Previews, revisiones y destino de recuperación

| PR | Preview oficial protegida | Revisión de código | Revisión de seguridad |
|---|---|---|---|
| #175 | [READY · 7813a404](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/6n8kMsaojamDCtVRjRkvDzHNTZto) | [Sin hallazgos mayores](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/175#issuecomment-8047495288) | [Sin hallazgos](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/175#issuecomment-8047551743) |
| #163 | [READY · cec9f5a4](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/4xu59UafMEewUCe17idpL5mzg1UY) | [Sin hallazgos mayores](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8047729914) | [Sin hallazgos](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8047781825) |

Las revisiones de GitHub fueron independientes y automatizadas. Los dos SHA obtuvieron éxito en Account Control. La única comprobación externa roja en ambos es el proyecto secundario `caissa-chess`. Sus registros identifican exactamente `api/scanner/beta/recognize`, 334,47 MB frente al máximo descomprimido de 250 MB. No se alteró su configuración. GitHub informa que ambos borradores son fusionables sin conflicto con la base verificada. Esto no garantiza que la rama conserve ese estado al cambiar main.

La respuesta sin sesión a /online fue 302. Con acceso protegido coincidieron los bytes de Online, sus estilos, la hoja de Play, el cliente Online y el sitemap dinámico. Para /analyze se verificó el resultado del generador de metadatos sobre index.html. Para Home se comprobó el HTML separando únicamente la barra oficial de Preview con el identificador del despliegue. Los registros conservan la comparación inicial de HTML sin transformar y la verificación de las dos respuestas generadas.

El despliegue estable observado es [dpl_HzZbaxEyMMS3mNaP2espHJ1dWP6a](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/HzZbaxEyMMS3mNaP2espHJ1dWP6a), de main #183, en `www.caissa-chess.org` y `caissa-chess.org`. Es la referencia previa a #175. Antes de Daily debe capturarse la versión de #175 que realmente sirva tráfico.

## Procedimiento de publicación y recuperación

### Condiciones de entrada

1. Obtener la autorización específica de #175. Revisar `main`, el árbol de la PR, el estado de Account Control y los dos dominios en el proyecto `tv-lavin-chess-game2` (`prj_SU3FQKbxjztMccLO5TYBSpU6XvDf`, equipo `team_K1d4QZ7MJIvt49wtRXPbCHQC`). Capturar la versión que sirve tráfico antes de fusionar, porque Git puede iniciar la publicación automáticamente. Comprobar las cuatro entradas de Play y Analyzer, Online, acceso, teclado, encabezado, pie, motor y traspaso. Ante regresión de #175, volver al despliegue anterior verificado con la autorización correspondiente. Esta fase no requiere SQL.
2. Actualizar las referencias después de publicar #175. Verificar que su árbol llegó íntegro a la rama principal y comparar el delta exclusivo de Daily. Si cambia el SHA de #163, repetir controles y ambas revisiones sobre el SHA resultante. Si se fusionó por squash o hubo cambios adicionales, reconciliar los cambios y regenerar el manifiesto desde el árbol efectivo. Evitar reintroducir una versión anterior de Home, de seguridad o de Stockfish. Solicitar la autorización de migración y despliegue Daily solo entonces.
3. Antes de abrir la ventana, confirmar base, proyecto y ambiente, responsable de recuperación y versión de aplicación compatible ya publicada. Comprobar respaldo completo reciente, disponibilidad de PITR, hora UTC de corte y restauración de ensayo en un entorno aislado. Validar que se pueden recuperar esquema, propietarios, permisos, datos y auditoría. Guardar los identificadores en el registro privado del cambio. No se obtuvo un respaldo de Producción durante esta tarea.
4. Ejecutar con credenciales autorizadas de solo lectura `psql -X -v ON_ERROR_STOP=1 -f 01_inventario_lectura.sql` y `control_antes.sql` en la conexión verificada. Guardar los resultados en privado. Comparar versiones, funciones completas, propietarios, permisos, barrera de cuenta, dependencias, restricciones, índices, RLS y planificador. Exigir coincidencia de las siete definiciones previas y ausencia de la auxiliar, de la versión pendiente y de cualquier disparador global de la propuesta descartada. La instantánea anterior contenía 65 versiones y terminaba en `20261224020000`, posterior a la marca del archivo de avance. Confirmar que esa situación sigue siendo válida y aplicar únicamente el archivo identificado. No usar un envío masivo ni reescribir el historial.
5. Tomar una referencia de los recuentos de partidas, participación, rating, eventos, grupos y torneos activos. Usar `02_monitor_agregado.sql` para medir duplicados, esperas, interbloqueos, rondas y retrasos antes y después. El script usa una ventana móvil de 15 minutos y lecturas acotadas a 10 s. Si una comprobación expira o no se puede completar, detener el avance. Coordinar la suspensión temporal de escritores Daily y el drenaje de RPC y ejecuciones en curso dentro de la ventana autorizada. Preservar la programación del cron.

### Avance y aceptación

6. Verificar el SHA-256 de los dos archivos. Usar el rol de migraciones autorizado para reemplazar las funciones y gestionar sus ACL. La aplicación conserva el rol de servicio existente. Ejecutar con parada al primer error exclusivamente `psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261223235900_caissa_daily_round_serialization.sql`. El archivo abre su propia transacción, valida el catálogo y establece un límite de espera DDL de 5 s. Registrar la versión y la suma en el mecanismo de migraciones autorizado al confirmar el resultado. Si se pierde la respuesta del cliente, inspeccionar primero el catálogo y el historial.
7. Ejecutar `control_despues.sql` y comparar la salida con el inventario. Deben verificarse ocho definiciones en total, cuatro reemplazos y una única auxiliar nueva, `caissa_online_private.daily_reconcile_round(uuid,smallint)`. Exigir SECURITY INVOKER, search_path vacío, propietarios correctos, EXECUTE para service_role y denegación a PUBLIC, anon y authenticated. Comprobar que siguen vigentes las barreras de cuenta y permisos de rating. El monitor no debe indicar escrituras retrospectivas.
8. Comprobar una sola tarea activa `caissa-tournament-scheduler-s001`, cada minuto, con el comando canónico `select public.caissa_online_tournament_scheduler_tick(pg_catalog.clock_timestamp());`. Observar al menos dos ciclos completos correctos en pg_cron y en el ledger. Registrar horas, duración y errores. Verificar que recupera los vencimientos diferidos sin duplicar resultados. Controlar esperas advisory, bloqueadores, RPC, p95, códigos 55P03, 57014, 55000 y 40P01. Los 250 ms limitan la adquisición del bloqueo de un torneo por el planificador, no la duración total del proceso. Las mediciones de laboratorio no son objetivos garantizados para Producción.
9. Solo con base aceptada y autorización vigente, publicar el cliente Daily. Comprobar SHA efectivo, dominios, cachés, manifiesto, sitemap y rutas `/online`, `/online/tournaments`, `/play/games`, `/play/bots`, `/play/coach` y `/analyze`. Verificar la selección Daily durante el sondeo Live, Join en móvil y Spectate según la configuración. No activar Lichess ni Scanner. Reservar las pruebas con escrituras para cuentas y torneos sintéticos autorizados. Verificar una ronda sucesora, doble reintento, dos participaciones por partida puntuada y ninguna actualización de rating para partidas casuales.

### Criterios de parada y compensación

10. Detener ante diferencias de catálogo o ACL, duplicados, pérdida de partidas o de ronda, interbloqueos, vencimientos sin recuperar tras dos ciclos, bloqueos persistentes o fallos de aplicación. Proteger el estado y drenar de nuevo las escrituras. Antes de la confirmación de la transacción, revertirla y verificar el estado previo. Tras la confirmación, restaurar primero la aplicación compatible de #175 si ya se publicó el cliente Daily. Volver a comprobar `control_despues.sql`, ACL, propietarios y dependencias.
11. Con autorización de reversión, aplicar como nueva migración individual `psql -X -v ON_ERROR_STOP=1 -f supabase/rollback/20261224090741_caissa_daily_compensate.sql`. Esta compensación permanece fuera de la cadena normal. Restaura cuatro definiciones con CREATE OR REPLACE, mantiene ACL y retira exclusivamente la auxiliar con RESTRICT. Registrar el evento sin borrar el historial de avance. Si hay discrepancias o dependencias nuevas, detenerse sin forzar la eliminación.
12. Repetir `control_antes.sql`, inventario, recuentos, monitor y aceptación de dos ciclos. Verificar resultados, puntos, ratings, jugadores, rondas, torneos activos y auditoría. Evitar repetir movimientos, recalcular ratings o restaurar datos históricos indiscriminadamente. Con la compensación vuelve el riesgo de cierres simultáneos de la versión anterior. Mantener esos cierres serializados y supervisados hasta contar con una corrección aprobada. Una restauración desde respaldo exige otra decisión de recuperación con conciliación de las escrituras posteriores al corte.
