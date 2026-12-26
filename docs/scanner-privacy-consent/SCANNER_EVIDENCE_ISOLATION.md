# Separación de evidencias de Scanner

## Contrato de datos

El paso aditivo `20261226055000` sigue a las versiones `20261224010000`, `20261224010100`, `20261224010200` y `20261224010300`. Se comprueban el marcador anterior y los cuerpos de las funciones que sustentan la separación. La comparación de definiciones sirve para detectar diferencias de versión. No autoriza la aplicación del cambio en otro proyecto.

La comparación global por huella desaparece del escritor. El campo obligatorio de la tabla histórica recibe un valor aleatorio por inserción. El servidor valida reintentos por propietario, identificadores, datos inmutables, hash de la solicitud y permisos vigentes. La respuesta de duplicado indica exclusivamente un reintento propio. Las marcas históricas permanecen selladas en la tabla original. Las vistas operativas no emiten esas marcas, vínculos de comparación ni notas de otros casos. Las decisiones nuevas que intentan enlazar duplicados se rechazan antes de resolver el destino.

Los UUID propuestos por los clientes se traducen en el servidor a identificadores UUIDv8 por titular y tipo. Dos personas que proporcionen los mismos UUID y bytes generan recursos independientes. El identificador de carga emitido por el servidor debe pertenecer al titular y corresponder a su escaneo y resultado. La función conserva claves antiguas únicamente para el titular existente, incluidas las retiradas que deben permanecer bloqueadas. Los identificadores no otorgan autorización. La API debe obtener siempre el UUID interno a partir de la identidad verificada.

Las RPC de escritura para el servicio son `submit_scanner_public_contribution_v2` y `reserve_scanner_public_image_upload_v05`. Las versiones anteriores son auxiliares sin permiso directo para el servicio. La consulta de un escaneo usa `read_scanner_owned_snapshot`. Las funciones privilegiadas mantienen la búsqueda de objetos en esquemas explícitos. El rol del navegador no puede ejecutarlas.

## Cuenta, auditoría y retirada

El resumen y la descarga de cuenta muestran solo casos del titular. La actividad de un operador sobre casos ajenos permanece en la auditoría privada y sigue bloqueando una eliminación automática cuando corresponda. Una solicitud de acceso del operador a su propio historial requiere un proceso privado y supervisado. El portal de cuenta no comparte identificadores de eventos ni notas que permitan correlacionar titulares.

La retirada se serializa con la revisión. Cada consulta exige los consentimientos correspondientes y el servidor vuelve a verificar el permiso después de firmar. Un enlace ya emitido puede seguir funcionando hasta su vencimiento. Ni los reintentos, ni una actualización de estado, ni una nueva certificación reactivan un consentimiento retirado. Las retenciones y los originales compartidos requieren conciliación y autorización independientes.

## Ensayo y publicación

En PostgreSQL 17 aislado, ejecutar la prueba de regresión `tests/scanner-privacy-consent-v1-postgres-rehearsal.sql` y `tests/scanner-isolation-postgres.sql` tras la quinta migración. Ambas revierten sus datos de prueba. Verificar por separado las ACL, las descargas reales y el bloqueo concurrente.

Antes de cualquier publicación, obtener autorización y un respaldo restaurable de la base y de los objetos. Drenar las rutas antiguas y cerrar escrituras y revisiones en todas las versiones accesibles. Mantener cerrada la recolección y preparar las dos ramas juntas. El esquema revoca RPC anteriores. No dejar tráfico entre la migración y el cambio de cliente. Si una transacción falla, revertir esa transacción. Después del commit mantener las barreras, conservar el historial y corregir hacia delante. No exponer binarios anteriores capaces de consultar o comparar registros retirados.
