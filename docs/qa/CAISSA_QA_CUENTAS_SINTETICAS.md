# CAISSA · Entrega de cuentas sintéticas para pruebas humanas

Cuando crees, reutilices o asignes una cuenta sintética para una prueba humana, avisa al propietario en el chat. Una vez listo el escenario, entrega en un solo mensaje el enlace, las cuentas exactas, el dispositivo de cada jugador, el método de acceso y la acción que falta. Actualiza la ficha si cambia una cuenta, el enlace o el emparejamiento.

## Qué debe saber quien va a probar

- **Qué verificaste.** Indica cuáles cuentas creaste o reutilizaste, cuáles inscribiste y qué comprobaste con cada una. Identifica quién completa los pasos pendientes.
- **Dónde entrar.** Da el enlace directo. Si hay protección del entorno y acceso a la app, identifica ambas pantallas. Una cuenta de Vercel autorizada puede abrir la Preview en ambos dispositivos. Cada jugador usa su propia cuenta dentro de CAISSA.
- **Qué escribir.** Da en el chat el correo sintético completo para cada dispositivo y explica qué campo elegir y qué método de verificación se usa. Si existe un código fijo público de pruebas, remite a la documentación oficial e indica si llegará un mensaje. Para una contraseña o un código real, indica el canal autorizado donde debe obtenerlo. Mantén contraseñas, códigos reales, cookies y tokens fuera del chat y del repositorio.
- **Cómo reconocer el escenario.** Identifica el torneo y el recurso asignado. En ajedrez, incluye rival, color, turno esperado y, si hay dos emparejamientos de ida y vuelta, cuál corresponde abrir. Separa los pasos ya comprobados de la acción humana pendiente.
- **Qué comprobar si falla.** Ante «cuenta desconocida» o «No Daily games», comprueba el entorno, la cuenta QA y su inscripción o asignación. Mantén las cuentas personales fuera del ensayo. Registra cualquier problema de otra Season en su seguimiento.

## Ficha para el chat

> Preparé **[escenario]** en **[entorno]**. Reutilicé o creé las cuentas indicadas. Ya verifiqué **[acceso, inscripción y recurso comprobados]**.
>
> Abre **[enlace directo]**. Si aparece la protección del entorno, usa **[cuenta autorizada de esa pantalla]**.
>
> | Dispositivo y rol | Cuenta exacta en CAISSA | Método de acceso | Qué debe aparecer |
> |---|---|---|---|
> | [Dispositivo A] | [correo QA completo] | [método y destino de verificación] | [recurso y estado] |
> | [Dispositivo B] | [correo QA completo] | [método y destino de verificación] | [recurso y estado] |
>
> **Acción pendiente** · [un paso concreto]. **Resultado esperado** · [señal visible].

## Ejemplo · Daily S003

Para el recorrido de PC y tablet, ambas cuentas ya estaban inscritas y compartían un tablero. A abría la partida como blancas y B como negras. La ficha distinguía el acceso de Vercel de la verificación por correo de Clerk Development. El usuario comprobó jugadas, reapertura y cambio de turno entre ambos dispositivos. Para otro ensayo, entrega los datos vigentes de su propia Preview. [Correos de prueba de Clerk](https://clerk.com/docs/guides/development/testing/test-emails-and-phones)
