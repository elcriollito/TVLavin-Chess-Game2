# CAISSA-WEB · Estado de ingeniería y condiciones de entrega

**24 de diciembre de 2026 UTC. Se mantiene la versión publicada.** La comprobación de los dominios raíz y www identificó [Producción](https://vercel.com/elcriollitos-projects/tv-lavin-chess-game2/2y5JgeiXwSdDAGxZYsz9c7tWTK2B) en `0c8ca2d54467e05c870d83e970250db1cbb0a1c7`. Ya contenía #160, #161, #162, #164 y #166. Los ensayos siguientes no alteraron esa base, su configuración ni cuentas reales.

## Revisiones y candidatos

El informe distingue los resultados de Codex de una aprobación humana de entrega. Las revisiones independientes finales no comunicaron hallazgos importantes en los commits de la tabla. Cualquier nueva base o modificación requiere repetirlos.

| PR | SHA revisado | Evidencia | Decisión |
|---|---|---|---|
| [#168](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168) | `28fae904d4b49ad8e0c418f0d41be71dad2d0907` | [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168#issuecomment-8020927032), [seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168#issuecomment-8020972571) y [CI](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51511825163) | Aceptación alojada lograda con limitaciones. Conservar #44. |
| [#149](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | `824b921e91bd869e01ac53aebe0f13993d766b4f` | [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149#issuecomment-8020715941) | #148 activo. Unlink bloqueado. |
| [#169](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/169) | `1356c2ffa7bf91e663f7beef9efa711b1cdde870` | [Migraciones](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/169#issuecomment-8021454861) | Requisito previo de #170. |
| [#170](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/170) | `05d8542b1dc0808524c7a78063295ec4dbc07d72` | [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/170#issuecomment-8021511335) y [CI](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51514730970) | Entrada, almacenamiento de imágenes y entrenamiento cerrados. Conservar #103. |
| [#163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `562cfe4b2dd72a320d719939075f6543f99ab6bd` | [Código](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163#issuecomment-8020909876) | Daily separado. |
| [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) | `2dc255c1e61c1d84dfa5b6982e3ded5b384abb4f` | [Seguridad](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165#issuecomment-8020699610) | Seguridad separada. |

## #168 · Insights

- Se corrigió la selección del lector aislado. El 403 se relacionó con la configuración de origen de la Preview. El 503 expuso una comprobación de clave heredada y después una credencial no registrada en el proyecto desechable. Se acotaron emisor de prueba, proyecto y credencial al entorno de QA. Se verificó el contenido de 1 822 rutas del commit para evitar omisiones de rutas dinámicas en el envío desde Windows. Las tablas de Insights y el registro de créditos usados aquí pertenecen al entorno aislado.
- Con Clerk y Supabase reales de prueba, A importó diez partidas de Lichess, guardó y exportó un informe de 80 medias jugadas, reinició y repitió con diez de Chess.com y un informe de 43. Ambos guardados devolvieron 201. Un resultado tardío de Lichess tras reiniciar no recuperó la selección. Las dos descargas JSON indicaron `stockfish-19-lite`, versión `1.2.0`, estado completo. El navegador sin interfaz recibió inicialmente 403 de Chess.com. El recorrido completo funcionó identificando explícitamente al cliente de QA según la [guía de la API](https://support.chess.com/en/articles/9650547-published-data-api). Falta repetirlo en un navegador de usuario con su identidad predeterminada.
- Se completó una partida de 263 medias jugadas con el muestreo del producto. Un PGN inválido conservó el saldo. Doble clic produjo un solo POST de consumo. Se rechazó el análisis simultáneo, cancelar produjo AbortError y tras terminar no quedó ningún Worker activo. Los dos PGN locales distintos de las pruebas redujeron el saldo de A de 5 a 3 y de 3 a 1, con exactamente dos eventos. Las importaciones de proveedores no produjeron débitos. Esto comprueba los recorridos ensayados. No acredita liquidación comercial ni deduplicación universal.
- A pudo recuperar un informe persistido. Después de salir se recibió 401. B obtuvo 200 con lista vacía, 404 al pedir el detalle de A y saldo 5 sin débitos. B cerró sesión. Se usaron identidades sintéticas y partidas públicas de solo lectura.
- Pasaron 74 pruebas Node y seis de `tests/browser/insights-stockfish19.spec.js`, a 390 y 1366 px en Chromium, Firefox y WebKit. Play y Analyze conservan su selección del motor. La identidad del cliente no constituye una certificación criptográfica del servidor.

### Los 13 fallos de navegador

La primera tanda tuvo 20 pases, 6 omisiones condicionales y 13 fallos. Al repetir el mismo alcance en main, en la revisión anterior de #168 y en el SHA de la tabla se obtuvieron 26 pases, 6 omisiones y 7 fallos en cada una.

| Casos | Evidencia y actuación |
|---|---|
| 6 de Play Hub | El selector estricto de Mobile 2.0 encuentra dos cabeceras en 390 y 430 px en los tres motores. Determinar cuál debe estar presente y visible. Conservar la aserción de unicidad. |
| 1 de Analyze | Chromium identifica Stockfish 18 Lite WASM y valida el motor. La consola falla por tres botones con atributos de evento bloqueados por CSP. Trasladar los manejadores a código permitido y repetir sin relajar CSP. |
| 6 de Playchess | Los tiempos de espera de navegación con iframe externo dejaron de reproducirse. La evidencia apunta a inestabilidad de carga. No determina una caída del proveedor. Repetir con trazas de navegación. |

No se aisló una regresión exclusiva de #168 en esos casos. Permanecen abiertos los fallos reproducibles.

## #149 · Recuperación Lichess

Pasaron 51 pruebas locales y ensayos en bases PostgreSQL desechables con política de acceso, compatibilidad de la migración previa, concurrencia y reversión. El panel mantiene Unlink desactivado. Falta un intercambio OAuth real con una identidad Lichess desechable autorizada. Verificar identidad y permisos al regresar, interrumpir antes y después de la revocación, recuperar por operación versionada y preservar el vínculo si el resultado es incierto.

La [especificación del proveedor](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/board/api-board-seek.yaml) distingue la búsqueda en directo que termina al desconectar de la de correspondencia con días por turno, que devuelve un identificador y puede seguir pendiente. No hay garantía comprobada de enumerar y cancelar todas las búsquedas. Puede aparecer una partida tras la última comprobación. Mantener el bloqueo hasta resolver o aceptar expresamente este riesgo después de la prueba.

## #169 → #170 · Scanner

En PostgreSQL 17 desechable con Account Control se aplicaron, en orden, las cuatro migraciones del 24 de diciembre de 010000 a 010300. Ejecutar `tests/scanner-governance-postgres-rehearsal.sql` tras la primera y `tests/scanner-privacy-consent-v1-postgres-rehearsal.sql` tras la cuarta. Ambos ensayos revirtieron datos de prueba. Los cambios de exportación necesitan el esquema compatible antes de servir tráfico. Ninguna migración de Scanner se aplicó a Producción.

- Las revisiones motivaron correcciones de cuotas durante revocación, reintentos y escrituras inciertas, barrera y recuento de borrado de cuenta, exportación acotada y permisos de resultados y de foto. Se cubrieron fallos con y sin foto y con identificador de escaneo nulo. Reproducido el defecto de dos avisos con el mismo escaneo y distinto identificador. La nueva prueba falló antes del cambio. Ahora el conflicto revierte el segundo aviso, el reintento idéntico es idempotente y la retirada excluye el primero.
- Pasaron 34 pruebas de cuenta y 313 de Scanner y exportación. Bajo carga simultánea una prueba tardó 1 078,9 ms para 10 000 análisis, por encima de 1 000 ms. Al repetir la suite por separado pasó sin cambiar el límite. Conservar la observación de rendimiento.
- En almacenamiento privado alojado y aislado se creó un contenedor efímero restringido a texto. Escritura y lectura de servicio 200, lecturas anónimas y escritura pública 400, contenido intacto, borrado 200, relectura 400 y retirada del contenedor 200. Esto verifica las operaciones del almacenamiento. El recorrido completo de Scanner con sesión, archivo y eliminación sigue pendiente. Se usaron datos sintéticos, sin imágenes de usuarios ni entrenamiento.

| Control | Criterio previo a activación |
|---|---|
| Finalidad y derechos | Separar corrección, foto y acreditación de derechos. Cualquier entrenamiento requiere otra decisión expresa. |
| Concesión y revisión | Verificar titular, huella, propósito y vencimiento. Revalidar permisos antes de firmar una lectura. Aislar las concesiones expiradas o sin vínculo. |
| Retirada y borrado | Impedir acceso de revisión, mantener evidencia, conciliar objetos huérfanos y revisar los compartidos antes de borrar. Mantener cuota ante escritura incierta. |
| Cuenta y conservación | Ensayar exportación y barrera de borrado en el esquema de destino. Acordar plazos, atención de solicitudes y responsable legal antes de habilitar entrada. |

Seguir el [procedimiento de retirada](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/1356c2ffa7bf91e663f7beef9efa711b1cdde870/docs/scanner-privacy-consent/SCANNER_CONSENT_WITHDRAWAL_RUNBOOK.md) en la rama de #169. Revisar contra #103 cada control e historial de migración antes de considerar su cierre. Los textos legales continúan como borradores.

## Dos entregas independientes

**Daily #163.** Pasaron 244 pruebas y ensayos con PostgreSQL aislado en modalidades con y sin puntuación. Se ejercitaron concurrencia, reversión, reintento de resultados y reconstrucción de una ronda ausente por finalización y por jugada. La selección Daily sobrevive a consultas de fondo y admite cambio explícito a Live. Revalidar sobre la base nueva en su propio ensayo antes de una migración alojada.

**Seguridad #165.** Pasaron 39 pruebas dirigidas. Verificar por separado cuotas persistentes, límites entre instancias, aislamiento del procesamiento y conservación de registros históricos. No entró en la integración de las otras ramas.

## Integración, control y reversión

La integración local de la base publicada con #168, #149, #169 y #170 terminó en el árbol Git `c42b7c1e4fd3023bb859bc82fecd18ba4ccc532d`. No se publicó esa rama. Pasaron 437 pruebas con `node --test "tests/scanner*.test.js" "tests/account-export-stream.test.js" "tests/insight*.test.js" "tests/lichess-connect/*.test.js"` y las seis de Stockfish 19 en navegador. No sumar estos recuentos a los de cada PR porque se solapan.

Se calcularon SHA-256 de los blobs de Git cubiertos por el manifiesto. En main 1 122 archivos solo coinciden al convertir finales de línea a CRLF y otros 15 difieren. En #168 son 1 115 y los mismos 15. En la integración son 1 096 y 14, todos preexistentes. Revisar origen, contenido y bytes de distribución antes de regenerar el manifiesto. La comparación de finales de línea es diagnóstica. La política exacta sigue vigente.

Los contextos principales de Preview y Account Control resultaron correctos en los seis candidatos. Los resultados de los flujos de GitHub se consultan en cada PR. El de Scanner en #170 debe finalizar satisfactoriamente en ese mismo SHA. La única excepción de empaquetado se volvió a identificar en los registros de cada cabeza del proyecto secundario caissa-chess. La función `api/scanner/beta/recognize` ocupa 334,47 MB frente al límite de 250 MB. Permanece en rojo. No se extiende esta excepción a ningún otro fallo.

1. Repetir verificaciones sobre cada SHA y nueva base. #168 y #149 se deciden por separado. Para Scanner, revisar primero #169 y sus prerrequisitos, después rebasar o reorientar #170 y repetir las pruebas. #163 y #165 necesitan planes de integración independientes. No hay aprobación de entrega.
2. Tras una autorización futura, comprobar dominios, acceso anónimo y autenticado, aislamiento A/B, reinicio y exportación, saldo, motores de Play y Analyze, menús móviles y sitemap. Verificar Unlink, fotos y entrenamiento cerrados, lectura del historial, exportación de cuenta y retención de las retiradas.
3. Ante una filtración, cobro repetido, fallo de motor o pérdida de consentimiento, detener el flujo afectado. Restaurar la versión verificada compatible y el manifiesto. Mantener desactivadas la entrada y la revisión de Scanner. Preservar informes, libro de créditos, retiradas, vínculos y operaciones inciertas. Revertir primero el consumidor del esquema. Cualquier reparación SQL requiere migración hacia delante aprobada y ensayo en copia desechable.
