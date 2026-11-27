# CAISSA Tournament Chronicles — diseño de persistencia y pruebas

## Candidato local

Ejecutar `node scripts/chronicles-local.mjs` desde el worktree y abrir
`http://127.0.0.1:4383/tournaments/history`. El servidor solo escucha en loopback y
marca eventos, podios y cuentas sintéticas. `--empty` permite probar el estado
normal de datos no disponibles. Los fixtures, scripts y pruebas quedan fuera del
artefacto público. El selector personal en `/history?view=tournaments` usa el
mismo documento y contenedor de Game History que `/history`.

El candidato incluye las rutas de lectura y una composición de Postgres por
inyección. La API normal conserva el estado de datos no disponibles hasta
conectar esa composición con la conexión, autenticación y políticas de CAISSA
verificadas. El lector de Postgres restringe la visibilidad por defecto a
eventos públicos. Antes de publicar los eventos Online con visibilidad
`private`, identificar qué clases pueden archivarse y conectar el verificador
de acceso de la ruta real de partidas. Medir la consulta de archivo con datos
representativos antes de certificar su rendimiento.

### Beta Daily jugable en el laboratorio

`scripts/chronicles-daily-beta.mjs` reutiliza el handler y servicio normales de
CAISSA Online con un adaptador PostgreSQL del laboratorio. El proceso verifica
el identificador del clúster, la base y la escucha IPv4 local. Las sesiones A y B
son sintéticas y usan cookies independientes. Las jugadas, el emparejamiento y
la puntuación se ejecutan por el motor y las funciones SQL canónicas.

La beta escucha en `127.0.0.1:4384`. Abrir `/__daily/session/a` en un perfil
y `/__daily/session/b` en otro. En el Hub, ambos pulsan **Join Daily tournament**.
Hay cuatro plazas y dos cuentas auxiliares ya inscritas. A puede pulsar
**Start lab tournament** para adelantar la hora de inicio de la prueba y ejecutar
manualmente el procesador canónico una vez. **Open My Daily games** abre la lista
de partidas de Online. Para abrir la misma partida, A elige **Daily Beta B**
con **White** y B elige **Daily Beta A** con **Black**. La prueba automatizada
crea un torneo independiente.

Para reiniciar el servidor sobre el mismo clúster, definir
`CAISSA_CHRONICLES_LAB_PATH` y `CAISSA_CHRONICLES_PG_DEPS` con las rutas
locales. Si las dependencias Node están fuera del repositorio, definir además
`CAISSA_LOCAL_TEST_DEPS` y usar el cargador de pruebas.

```powershell
node --import ./tests/fixtures/tournament-chronicles/online-test-preload.mjs ./scripts/chronicles-daily-beta.mjs
node --import ./tests/fixtures/tournament-chronicles/online-test-preload.mjs --test tests/browser/chronicles-daily-beta.test.mjs
```

La migración del candidato usa dos tablas privadas. La revisión guarda un
documento JSONB íntegro y el puntero usa una FK compuesta. El escritor recibe la
evidencia desde las tablas canónicas en una transacción serializable. Los
alcances, inscripciones y partidas del diseño lógico son registros dentro del
documento, validados por el ensamblador. Reconsiderar una tabla separada de
correspondencias cuando se certifique la retención y el borrado de cuentas.

### Ensayo local en PostgreSQL

Usar un clúster PostgreSQL descartable y dedicado en `127.0.0.1`, una base nueva
`caissa_chronicles_lab_001` y un operador local capaz de crear los roles de
prueba. El bootstrap crea roles con nombres de Supabase. Usar un clúster
exclusivo para evitar colisiones. Configurar `CAISSA_CHRONICLES_LAB_URL` con
esa conexión y `CAISSA_CHRONICLES_PG_DEPS` con un directorio local que tenga el
driver Node `pg`. Verificar host, puerto, nombre de la base, directorio de
datos e identificador de clúster antes de ejecutar los siguientes comandos.

```powershell
psql -X --dbname $env:CAISSA_CHRONICLES_LAB_URL -f tests/online/chronicles-postgres-setup.sql
$env:CAISSA_CHRONICLES_LAB_EXECUTE = '1'
node tests/online/chronicles-postgres.integration.mjs
```

El ensayo compara puestos Arena y SB Daily con la evidencia canónica. Fuerza
una escritura parcial y verifica mediante `pg_locks` que dos sesiones
independientes compiten por la publicación inicial. Comprueba el puntero antes
y después de una corrección y valida que su repetición recupera la misma revisión.

En PostgreSQL 17.11 para Windows, el instalador carece de `pg_cron`. Para
repetir el ensayo en ese entorno, copiar temporalmente la migración
`20261121042618` y retirar en la copia exclusivamente los dos bloques
`DO` finales que instalan la extensión y registran el job. Pasar la ruta
absoluta de esa copia con `psql -v chronicles_expansion_sql=RUTA`; conservar
el SQL original. El ensayo invoca directamente las funciones canónicas de
procesamiento y cierre.

Para Arena estricto, aplicar las siete migraciones Online posteriores a
`20261122002401` de `bdcaa64e`, de `20261122183216` a `20261123232049`
en orden de nombre. Ejecutar las aserciones de
`tests/online/prime-time-deadline-postgres-assertions.sql` de ese mismo SHA,
luego el fixture Chronicles y el mismo ensayo en modo estricto.

```powershell
psql -X --dbname $env:CAISSA_CHRONICLES_LAB_URL -f tests/online/chronicles-postgres-strict.sql
node tests/online/chronicles-postgres.integration.mjs --strict
```

El fixture termina una partida un microsegundo antes del corte y aborta otra
sin puntuar. La captura conserva ambas marcas UTC a la precisión de
PostgreSQL. El reintento de cierre mantiene el resultado certificado y el
puntero. La prueba de registro automático del cron queda pendiente.

Propuesta para revisión técnica de S003-A. El resultado certificado es una revisión inmutable de la competición. El servidor elige la revisión vigente y resuelve identidad y acceso a partidas al leer. `podium: null` se conserva hasta que el propietario apruebe las reglas de medallas.

## Evidencia de cierre

| Formato | Fuentes y condiciones de captura |
| --- | --- |
| Arena | Torneo `completed`, `completed_at`, versión terminal, evento `tournament.completed` cuando exista, participantes con rangos persistidos y vínculos de partidas conciliados. Con `finish_active_games` se aceptan cierres posteriores a `ends_at`. Con `abort_at_deadline` solo se puntúan partidas terminadas antes de `ends_at`. El aborto por plazo conserva `game_id`, hora efectiva y terminación, con resultado, puntos y `scored_at` nulos. |
| Daily | Torneo terminal, grupos y miembros con rangos, seed, SB y avance persistidos. Cada vínculo debe corresponder al torneo, grupo y ronda, con jugadores del grupo. Validar ambas piernas de cada pareja, el cierre de todas las rondas y que cada ronda posterior contenga exactamente los clasificados de la anterior, una vez por usuario. Usar evidencia persistida de cierre cuando no haya evento dedicado. |

El adaptador debe leer las tablas canónicas antes de llamar al ensamblador y verificar identidad con la regla del directorio y la relación real con la serie. Una discrepancia entre fuente, serie y clasificación retiene la captura. El fixture Daily de dos rondas prueba la continuidad de los clasificados. El validador retiene la certificación si el estado marcado como terminal todavía exige otra ronda según la regla SQL vigente. Un histórico incompleto queda en el informe de discrepancias.

En el baseline `dd47c088`, Arena parte de `20261120033413` y Daily de `20261121042618`. En el `main` auditado (`bdcaa64e`), las definiciones finales de `arena_score_game` y `arena_reconcile` están en `20261123023000`. La versión final de `arena_apply_deadline` está en `20261123040628`, después de `20261123031500`. La proyección de identidad se redefine en `20261122183216` y la creación comunitaria se actualiza en `20261123232049`. `daily_score_and_advance` conserva la definición de `20261121042618`. Fijar y probar la cadena del candidato real al implementar.

## Registros e invariantes

Propuesta de tablas en `caissa_online_private`, con roles de servidor de privilegios limitados. Las claves foráneas internas incluyen torneo y revisión para impedir que una fila apunte a otro snapshot.

| Registro | Claves y datos |
| --- | --- |
| Revisión | PK `(tournament_id, revision)` con revisión positiva. Guarda formato, metadatos de cierre, clasificación, versiones de contrato y fuente, evidencia de fin, fechas UTC, conteos y digest SHA-256 de 32 bytes. Una corrección registra actor interno, motivo, evidencia, fecha y revisión predecesora del mismo torneo. |
| Vigente | PK `tournament_id`, FK `(tournament_id, revision)` hacia la revisión. Índice de archivo en `(completed_at DESC, tournament_id DESC)` si se materializa `completed_at` en el puntero. Actualizarlo junto con la revisión y comprobar su coherencia. |
| Alcance | PK `(tournament_id, revision, scope_key)`. Arena usa un alcance de torneo. Daily incorpora grupo, ronda y fecha de cierre. Unicidad de grupo y de número de grupo por ronda en la revisión. |
| Inscripción y clasificación | Una inscripción por participante en la revisión, con estado de cierre. Por alcance, un puesto por participante y un participante por puesto. Registrar W/D/L, jugadas, puntos enteros en medias unidades, SB en cuartos, seed, avance o `joined_at`. Índice de inscripciones por `(participant_key, tournament_id, revision)` para My Tournaments. |
| Partida | PK `(tournament_id, revision, game_id)`. Referencias privadas a alcance y jugadores, resultado, terminación, hora efectiva y atribuciones. Puntos de Arena se multiplican por dos para convertirlos a medias unidades. Los vínculos Daily ya guardan medias unidades y SB se convierte a cuartos. |

Mantener claves de competición privadas y definir su vínculo con Account Control antes de fijar FKs a usuarios o juegos vivos. Una opción es una clave interna opaca por inscripción y una tabla separada de correspondencias suprimibles. La revisión sigue consultable con alias neutro y sin enlace cuando se retiran permisos o datos. La proyección pública usa una lista explícita de campos y comprueba la política actual de la ruta de partida. My Tournaments deriva el sujeto de sesión, usa caché privada y se añade como vista de `/history` junto a Game History.

## Captura, revisiones y reintentos

1. Abrir una transacción de servidor. Para Arena usar la misma llave de bloqueo de cierre del baseline objetivo, `hashtextextended(tournament_id::text, 701101)` en el `main` revisado, antes de bloquear filas. Verificar el orden de cada vía de cierre con la cadena efectiva. Daily actualmente toma bloqueos de juego, vínculo y grupo. Para Daily, leer en `SERIALIZABLE` con reintento de transacción completa y una vía de escritura de Chronicles que serialice sus capturas por torneo. Probar el cruce con el escritor de cierre y comprobar todas las condiciones terminales en esa misma lectura. Si en implementación se decide compartir un bloqueo con Daily, incorporarlo en todas sus vías de cierre con un único orden de adquisición.
2. Leer versión y estado terminal, conjuntos completos y puntero vigente. Ensamblar y validar en la misma transacción mediante un adaptador de conexión de servidor. Varias llamadas REST consecutivas no proporcionan esta transacción compartida. Evitar llamadas de red auxiliares durante el bloqueo.
3. Comparar el digest canónico con el vigente. La misma evidencia devuelve su revisión original. Excluir hora de captura, revisión y datos dinámicos. El adaptador lee `timestamptz` como texto UTC para conservar microsegundos. El fixture incluye estado de inscripción, hora de contabilización y límite Arena en la evidencia.
4. Ausencia de vigente permite insertar revisión 1, alcances, filas, referencias e índice, y luego su puntero, en un único commit. Evidencia distinta devuelve conflicto salvo que una corrección autorizada incluya predecesor esperado y procedencia. La corrección inserta una nueva revisión y cambia el puntero de forma atómica. Un identificador único de solicitud de corrección hace que un reintento de esa operación recupere su resultado incluso si el puntero avanzó.
5. Ante `40001` o `40P01`, deshacer y reintentar desde una transacción nueva con límite y espera breve. Un conflicto de unicidad en la carrera inicial requiere volver a leer en una transacción nueva y clasificar como repetición o divergencia. Después de una respuesta perdida, la misma solicitud recupera el resultado ya confirmado.

El diseño sigue el acceso por esquema y rol de [Supabase](https://supabase.com/docs/guides/api/securing-your-api) y los requisitos de reintento de [PostgreSQL](https://www.postgresql.org/docs/current/transaction-iso.html). Mantener tablas y funciones internas fuera del Data API y comprobar grants explícitos, RLS y denegación de ejecución para roles de navegador.

## Casos de prueba para la implementación

Usar el harness SQL existente de Arena y expansión Daily en un Postgres descartable, con dos conexiones reales y barreras explícitas para las carreras. Capturar el resultado SQL en el formato de entrada del ensamblador y comparar con `node:test`. Registrar SHA de migraciones, versión de Postgres, SQLSTATE, conteos y digest. Esta matriz está pendiente de ejecución.

| Caso | Escenario | Aserción |
| --- | --- | --- |
| I1 | Capturar dos veces con orden de filas invertido y distinta hora de captura. Repetir tras simular pérdida de respuesta después del commit. | Misma revisión 1, digest y hora de captura original. Un puntero y un conjunto de filas. |
| I2 | Modificar evidencia competitiva y reenviar. Luego enviar la misma corrección autorizada dos veces con su identificador. | Conflicto en la captura ordinaria. Una sola revisión nueva para la corrección. Revisión anterior intacta y corrección auditable. |
| I3 | Forzar un fallo tras escribir las clasificaciones y antes de cambiar el puntero. Repetir para captura inicial y corrección. | Rollback total. Los lectores observan el puntero previo o ausencia de puntero. El reintento correcto publica exactamente una revisión. |
| C1 | Dos transacciones compiten por la primera captura del mismo torneo. Mantener la primera abierta mientras empieza la segunda. | La ganadora publica una revisión. La otra devuelve esa revisión o conflicto, según la evidencia, después de esperar o reintentar. |
| C2 | Dos correcciones comparten el mismo predecesor. Consultar con una tercera sesión antes y después del commit. | Una avanza el puntero. La otra obtiene conflicto de predecesor. Cada lectura ve un snapshot completo. |
| C3 | Entrelazar el último cierre/score con la captura en ambos órdenes, tanto en Arena como en Daily. Repetir reteniendo los bloqueos de cierre. | Resultado pendiente o terminal completo, nunca parcial. Interbloqueo/serialización, si se produce, se recupera con una transacción nueva. Otro torneo puede avanzar independientemente. |
| P1 | Arena clásico con victoria, tablas, empate de clasificación y partida terminada tras el final programado. Arena estricto con timeout antes del plazo y abortos al límite. | Igualdad de puestos persistidos, W/D/L y atribuciones SQL/JS en sus unidades. Un cierre al límite no puntúa. El aborto conserva su referencia sin alterar jugadas. |
| P2 | Daily legal de doble vuelta con colores invertidos, empates y SB decisivo. Reenviar el último evento de juego. Ejecutar un segundo fixture con dos rondas si el avance efectivo lo permite. | Comparar puntos ×2 y SB ×4, W/D/L, rangos, seed, avance y pertenencia por ronda. Dos IDs válidos entre rivales cuentan por separado. El reenvío no agrega aporte ni genera otra ronda. |
| P3 | Duplicado idéntico en el transporte JS, luego ID contradictorio, ronda incorrecta o vínculo ausente. | Evidencia idéntica conserva el digest. Inconsistencias retienen la certificación. La BD también impide dos enlaces para el mismo ID mediante su restricción efectiva. |
| P4 | Ocultar partida, retirar permiso de identidad y consultar historial desde dos cuentas. Cambiar las reglas disponibles después de certificar. | La proyección retira nombres y enlaces según permisos. Cada cuenta ve sus participaciones. Digest, revisión y orden histórico permanecen. `podium` sigue siendo `null`. |

Para el backfill, recorrer `(completed_at, tournament_id)` en orden estable y presentar primero un informe sin escrituras con candidatos válidos, incompletos, contradictorios y divergencias de revisiones existentes.
