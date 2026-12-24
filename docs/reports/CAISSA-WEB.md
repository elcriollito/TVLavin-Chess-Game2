# CAISSA-WEB · Certificación por revisión

**24 de diciembre de 2026 UTC. Retención de entrega.** Base pública comprobada `0c8ca2d54467e05c870d83e970250db1cbb0a1c7`. No se fusionó, promovió ni configuró Producción. No se activó la fusión automática. Los PR de ingeniería permanecen en borrador.

| Revisión | SHA exacto | Dictamen |
|---|---|---|
| [#171](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/171) | `1d01b0170f9feb10b404ad9343f922b57d50b4f0` | Manifiesto comprobado. [Revisión](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/171#issuecomment-8022086708). |
| [#172](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/172) | `7cd2012880020a175d650304dec6e9a9fd372730` | Correcciones de navegación sobre #171. [Revisión](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/172#issuecomment-8022086419). |
| [#168](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168) | `28fae904d4b49ad8e0c418f0d41be71dad2d0907` | **No aprobar de forma independiente.** [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168#issuecomment-8020927032) y [seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168#issuecomment-8020972571) previos. Nuevo defecto de cobro reproducido. |
| [#173](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/173) | `82efd3d90810ec9f84ee8715a54074676969040a` | Corrección apilada en #168. [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/173#issuecomment-8022228353). Requiere entrega conjunta con prerrequisito SQL. |
| [#149](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | `824b921e91bd869e01ac53aebe0f13993d766b4f` | [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149#issuecomment-8020715941). OAuth real pendiente. |
| [#169](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/169) | `1356c2ffa7bf91e663f7beef9efa711b1cdde870` | [Migraciones](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/169#issuecomment-8021454861). Requiere base compatible. |
| [#170](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/170) | `05d8542b1dc0808524c7a78063295ec4dbc07d72` | [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/170#issuecomment-8021511335) y [CI](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51514730970). Depende de #169. |
| #163 Daily | `562cfe4b2dd72a320d719939075f6543f99ab6bd` | Separado. 244 pruebas del corte previo. |
| #165 seguridad | `2dc255c1e61c1d84dfa5b6982e3ded5b384abb4f` | Separado. 39 pruebas del corte previo. |

## Insights · resultado de la aceptación

En Chrome 159.0.8154.113 instalado, con ventana y agente predeterminado, se ejecutaron sesiones reales de prueba Clerk y Supabase en Previews protegidas. No hubo respuestas de éxito simuladas. El recorrido de proveedores y la prueba larga se ejecutaron primero por separado en #168 y después en #173, también de forma conjunta.

- A importó diez partidas de Lichess, generó un informe, descargó su JSON, reinició, importó diez de Chess.com y exportó el segundo JSON. Se confirmó Stockfish 19 Lite, proveedor `stockfish-19-lite`, versión de análisis 1.2.0 y guardados 201. Ambas APIs respondieron 200. Los juegos de referencia de los informes tenían 80 y 43 medias jugadas.
- El PGN de 263 medias jugadas terminó con el muestreo del producto. Se rechazó la generación simultánea, cancelar produjo AbortError, se exportó el informe y no quedó ningún Worker tras cada ejecución. Cerrar la sesión dejó la API en 401. B recibió lista vacía y conservó sus cinco créditos antes de salir.
- La primera ejecución combinada de #173 aplicó por error la longitud mínima de la partida larga al informe de Lichess y luego falló la selección del siguiente proveedor. Se conserva el fallo de la prueba. Se repitió el recorrido de proveedores original y después una ejecución combinada completa con longitud exacta para la partida local y diez partidas por proveedor. Ambas pasaron. En una comprobación adicional A recuperó su informe. La respuesta tardía de una importación no restauró datos tras el reinicio. B recibió 404 al pedir el detalle de A.

### Débitos, duplicados y reintentos

Con Clerk de prueba, controlador real, PostgREST y PostgreSQL local se enviaron dos operaciones por cuatro solicitudes. Dos solicitudes simultáneas compartían el primer identificador, seguidas de un reintento y una operación nueva. En #168 el saldo pasó de 10 a 2, con cuatro eventos. En #173 pasó de 10 a 6, con dos eventos. La segunda cuenta quedó en 10. El ensayo SQL separado verificó privilegios, reutilización por otro titular y reintento con saldo cero. Se revirtieron sus datos.

En la Preview nueva se instaló exclusivamente en la base de QA la migración aditiva equivalente a `20261224020000_insight_credit_operations.sql`. El RPC quedó cerrado a anónimos y clientes autenticados, accesible al servicio. Solo se dotó de saldo sintético a A para los ensayos. Dos operaciones aceptadas dieron dos identificadores y dos débitos. Dos repeticiones simultáneas de la misma operación devolvieron 200, indicador de repetición y consumo cero, incluso con saldo insuficiente para otra importación. Sin eventos de B. Pasaron 94 pruebas de Insights y autenticación.

La garantía cubre el mismo identificador mientras exista el registro. Un nuevo espacio o sesión puede generar una nueva operación para el mismo texto. No se certifican liquidaciones comerciales. Al introducir la nueva API, los clientes previos sin identificador deben actualizarse. Antes de una entrega, revisar conservación del registro, compatibilidad de cliente y despliegue coordinado de migración, servidor y cliente. No publicar #168 en solitario.

## Navegación y paquete

El manifiesto de main tenía 1 122 discrepancias atribuibles a CRLF y 15 discrepancias adicionales. #171 utiliza los bytes de Git en una copia LF y el generador existente. Las 1 822 rutas y la lista de inclusión no cambiaron. Pasaron 32 pruebas del paquete, 23 rutas obligatorias y 24 contratos Chess TV. Se conserva el control estricto por ruta y SHA-256.

Seis fallos correspondían a una cabecera duplicada en Play a 390 y 430 px en los tres motores de navegador. El séptimo procedía de tres manejadores inline de ayuda rechazados por CSP en Analyze. #172 conserva la unicidad y la CSP, enlaza las acciones desde navegación y respeta los cinco destinos ya publicados, incluido Lichess. Pasaron 33 casos con seis omisiones condicionales del proyecto, 54 adicionales de navegación y 11 unitarios. Los seis tiempos de espera previos de Playchess no reaparecieron. No se cambió la selección de motor de Play ni de Analyze.

## Lichess #149 · retener la activación

Pasaron 51 pruebas, incluida la concurrencia real en PostgreSQL. Los tres ensayos de compatibilidad, desvinculación y política terminaron con ROLLBACK. Las pruebas locales cubren identidad incompatible, partidas activas, desafíos entrantes y salientes, credencial ya revocada, reintentos con y sin punto de recuperación, nueva concesión e historial. No se dispone de dos identidades externas desechables de Lichess autorizadas para la aceptación completa. La prueba de importación pública de Insights no acredita OAuth.

La [especificación de Board](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/board/api-board-seek.yaml) distingue entre búsqueda por conexión y correspondencia persistente. Existe una [ruta DELETE](https://github.com/lichess-org/lila/blob/master/conf/routes) para /api/board/seek. El [controlador](https://github.com/lichess-org/lila/blob/master/app/controllers/Setup.scala) la dirige a la [cancelación por conexión](https://github.com/lichess-org/lila/blob/master/modules/lobby/src/main/BoardApiHookStream.scala). El listado del [lobby](https://github.com/lichess-org/lila/blob/master/app/controllers/Lobby.scala) usa una [consulta filtrada y limitada](https://github.com/lichess-org/lila/blob/master/modules/lobby/src/main/SeekApi.scala). Esto no prueba que todas las ofertas de correspondencia pendientes se enumeren o cancelen. Sigue existiendo riesgo de emparejamiento posterior. Conservar #148 y `unlinkSafetyVerified = false`. Repetir OAuth con interrupción a ambos lados de la revocación, reconexión y conflicto de dos cuentas antes de una decisión de activación.

## Scanner #169 → #170 · condición de esquema

Se ensayaron en PostgreSQL 17 desechable con Account Control las cuatro migraciones 20261224010000, 010100, 010200 y 010300, en orden. Pasaron los dos guiones transaccionales de gobernanza y privacidad con reversión, además de 313 pruebas de Scanner y exportación. La cobertura comprende permisos, vencimiento, cuotas, retirada, exportación, bloqueo del borrado, reintento válido y rechazo de un aviso sin vínculo de retirada independiente.

El cotejo de catálogos con el destino alojado desechable muestra variantes previas de octubre. Ya existen las concesiones, permisos de entrenamiento y consentimientos. Allí scan_id continúa siendo obligatorio en consentimientos, faltan inserted_at en escaneos, dos marcas de ciclo de almacenamiento, la vista protegida de retirada y funciones de Account Control y exportación. **No ejecutar el lote como si fuera una base vacía.** La consulta de preflight devolvió HOLD_DIVERGENT_SCHEMA allí y POSTCONDITIONS_PRESENT_DO_NOT_REPLAY en el ensayo local migrado. La primera versión del diagnóstico trataba erróneamente el disparador como RPC de servicio. Se corrigió comprobando su instalación efectiva y la ausencia de ejecución pública. No se modificó el esquema de Scanner alojado.

El ensayo independiente de almacenamiento privado con texto sintético comprobó creación, escritura y lectura de servicio 200, denegación de dos lecturas públicas y de escritura 400, relectura intacta, borrado 200, ausencia posterior 400 y eliminación del contenedor 200. No se activaron fotos, ingesta ni entrenamiento. Falta un destino con esquema reconciliado para probar conjuntamente la aplicación y el almacenamiento.

La medición previa de 1 078,9 ms bajo concurrencia superó el umbral de 1 000 ms para 10 000 análisis estructurales. Ocho repeticiones aisladas de la prueba completa registraron 159,0 a 220,1 ms, incluyendo el coste del arnés. Se clasifica como variación de rendimiento asociada a carga, sin causalidad demostrada. El límite sigue intacto.

## Integración y orden seguro

Se reconstruyó sobre main una integración local con #171, #172, #168, #173, #149, #169 y #170. Los conflictos de manifiesto se resolvieron regenerando las huellas de los archivos integrados. Árbol `beae6aed64b2ed1a56bd139c7d60cafd756d1182`, commit local `9c26d41f7e8a1383c06f4d1a579c7559fdc61a00`. Pasaron 438 pruebas Node, 39 de navegador con seis omisiones condicionales y el control exacto de 1 827 archivos, 23 rutas y 24 contratos. Los recuentos se solapan con las pruebas individuales. Esta integración no se envió a main ni equivale al despliegue de una versión conjunta.

Las Previews del proyecto web principal y Account Control y los flujos de GitHub emitidos para las revisiones finales pasaron. El proyecto secundario caissa-chess sigue en rojo por la misma función Scanner de 334,47 MB frente a 250 MB. Ningún otro fallo recibe esta excepción. La resolución de conflictos debe repetirse tras cada cambio de base.

1. Revisar #171 y después #172. Preparar #168 y #173 como unidad de entrega sobre la base resultante. Resolver el manifiesto y certificar de nuevo el SHA final antes de solicitar autorización. Una fusión intermedia en main podría publicar la versión sin la corrección.
2. #149 mantiene ruta independiente y Unlink deshabilitado. #169 precede a #170 y necesita compatibilidad SQL antes del consumidor de exportación. Después de cada rebase, verificar CI, Preview, permisos y reversión. #163 y #165 conservan sus propios criterios.
3. En #44 se encontraron cuatro archivos diferentes y una prueba sin equivalente en la misma ruta, con casos de FEN personalizado, filtros y liberación del motor. En #103 se identificaron 14 archivos idénticos, 21 distintos y 11 ausentes, incluidos tres registros SQL históricos. Conservar ambos borradores hasta completar la comparación funcional y documental.
4. Tras autorización futura, comprobar ambos dominios, usuarios A/B, recuperación de informes, saldo, repetición de solicitudes, motores, navegación a 390 y 430 px, sitemap y desactivación de funciones restringidas. Ante fallo detener el flujo, restaurar el despliegue compatible y su manifiesto, conservar recibos e historial y retirar primero los consumidores del esquema. Mantener cerrada la revisión de Scanner ante cualquier duda sobre retiradas. Las compensaciones de base requieren ensayo y autorización propios.
