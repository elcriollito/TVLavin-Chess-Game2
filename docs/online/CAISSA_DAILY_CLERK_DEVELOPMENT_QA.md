# CAISSA Daily con Clerk Development

Usar una instancia Development aprobada para este ensayo y dos cuentas de prueba autorizadas, A y B. El torneo y sus partidas deben ser sintéticos y exclusivos de este ensayo. Para comprobar la política de acceso con una sesión válida, A puede intentar consultar o mover en la partida entre las cuentas auxiliares del torneo.

## Entorno local

- Arrancar el servidor normal de CAISSA con `CAISSA_SERVER_HOST=127.0.0.1` y `PORT=4385`, usando un backend de desarrollo local con las migraciones de Online, Daily y Chronicles. Comprobar que `SUPABASE_URL` apunta al PostgREST local y que la credencial de servicio pertenece a ese backend.
- Cargar la clave publicable `pk_test_` y la clave de servidor `sk_test_` de la misma instancia Development por un canal local fuera de Git. Configurar `CAISSA_CLERK_AUTHORIZED_PARTIES` y `CAISSA_BROWSER_ORIGINS` con `http://127.0.0.1:4385`. Usar ese mismo origen para el retorno de Clerk.
- En ese proceso, habilitar el rollout de pruebas de Online con `CAISSA_ONLINE_ROLLOUT=preview`, `CAISSA_ONLINE_TOURNAMENTS=1` y `CAISSA_ONLINE_DAILY=1`. Verificar que `/api/online?action=config` publica `capabilities.dailyTournaments=true`.
- Preparar las inscripciones y el emparejamiento de A y B con sus sujetos Clerk auténticos. Completar el mínimo con cuentas auxiliares del laboratorio siguiendo las reglas efectivas del torneo. La sesión del proveedor debe pasar por `js/caissa-auth.js` y la validación de `api/_lib/auth.js`. Los enlaces `/__daily/session/*` corresponden al proceso simulado del puerto 4384.

## Recorrido y criterios

1. En dos perfiles de navegador independientes, abrir `http://127.0.0.1:4385/signin?redirect_url=%2Fonline%3Fgames%3Ddaily` e iniciar sesión como A y B, respectivamente. Confirmar que cada uno ve el mismo emparejamiento con su color, y que la respuesta autenticada vincula el participante con su sujeto Clerk. Registrar los estados HTTP y los resultados sin almacenar tokens, cookies ni contraseñas.
2. Abrir la fila desde **Games → Daily Games**. En esta versión, el tablero activo se abre mediante `daily.sync` al seleccionar la fila. Jugar un movimiento legal por color. Recargar ambos perfiles y comprobar posición, turno y plazo en el tablero y en la respuesta del servidor.
3. En un perfil anónimo, abrir directamente `http://127.0.0.1:4385/online?games=daily`. El panel debe pedir inicio de sesión y carecer de filas personales. `GET /api/online?action=state` y `POST /api/online` con `daily.sync` deben devolver `401 AUTH_REQUIRED`.
4. En el perfil A, abrir directamente `/online?games=daily` y confirmar que la partida entre las dos cuentas auxiliares queda fuera de la lista personal. Enviar `daily.sync` con los identificadores sintéticos conocidos de torneo y partida auxiliar. El servidor puede mostrar la información de torneo permitida y debe devolver `state.daily.game: null` para el emparejamiento ajeno. Enviar `game.move` con una jugada legal y la versión vigente de esa partida. Debe responder `403` con `data.reasonCode: NOT_A_PARTICIPANT` y la partida debe permanecer en la misma versión.
5. Cerrar sesión mediante el control normal de Clerk. Volver a Daily Games y comprobar que desaparecen la identidad, el tablero personal y sus filas. Repetir la consulta de estado sin sesión y comprobar `401 AUTH_REQUIRED`.

Para las llamadas directas se puede usar el cliente de Online desde la consola del perfil correcto. El cliente añade el token en memoria a cada petición autenticada.

```js
const { createOnlineApi } = await import('/js/online/online-api.js');
const api = createOnlineApi();
await api.command('daily.sync', { tournamentId, gameId });
await api.command('game.move', { from, to, expectedVersion }, { gameId });
```

En el perfil anónimo, usar `fetch` directo para comprobar la respuesta del servidor. El cliente Online normalmente detiene la petición en el navegador cuando no obtiene token.
