# Controles de seguridad S004 y ensayo aislado

Rama de revisión independiente sobre #165. Ninguna credencial, configuración alojada, ruta o cuenta real forma parte del ensayo. Las consultas privadas y los límites locales continúan separados de las compuertas opcionales de proveedor.

## Reproducir sin red externa

Con un árbol LF, dependencias fijadas, navegadores de Playwright instalados, PostgreSQL 17 en PATH, Python 3 y sin variables privadas, ejecutar desde la raíz.

```text
node --test tests/security-s004.test.js tests/admission-s004.test.js tests/security-residual-controls.test.js gateway/fics-cloudflare-worker/test/admission.test.js
node --test tests/browser/chronicles-local.test.mjs
node node_modules/@playwright/test/cli.js test tests/browser/chronicles-identity.spec.js tests/browser/library-identity.spec.js tests/browser/library-sync-bounds.spec.js --workers=1
python -B scripts/rehearse-shared-admission.py
node scripts/build-public-release.mjs --check
```

El ensayo usa un clúster temporal de loopback con credenciales aleatorias. Verifica su ruta antes de iniciar la prueba. No admite URL ni base de terceros. El servidor local de Playwright necesita un puerto exclusivo. Para evitar reutilizar un servidor existente, indicar PLAYWRIGHT_BASE_URL con la URL de una instancia de pruebas local propia. Los códigos y nombres del ensayo carecen de información de cuentas reales.

## Admisión opcional de API

1. El conjunto de scripts de **supabase/rehearsals** se reserva para una base aislada compatible. No se agregó una migración automática. Aprobar independientemente un plan de capacidad antes de plantear su traslado a otra infraestructura. Verificar RLS forzada, revocaciones, propietarios, exposición de esquema y rol de ejecución.
2. El primer archivo es `caissa_shared_admission_s004.sql`. El administrador del laboratorio debe configurar en el esquema privado una fila de política por grupo `scanner`, `library` y `lichess`, con límites de concurrencia y admisiones por minuto. Definir una clave aleatoria independiente de 32 bytes en base64url sin relleno. El marcador de política es HMAC-SHA-256 hexadecimal minúsculo del texto UTF-8 `caissa-admission-key:v1` con el texto UTF-8 de esa clave. No registrar claves ni identificadores de sujetos. El secreto debe ser idéntico entre procesos del mismo entorno y diferente entre entornos.
3. Solo en laboratorio activar `CAISSA_SHARED_ADMISSION_MODE=enforced` y `CAISSA_SHARED_ADMISSION_KEY` juntos. Sin ambas variables se mantienen los controles locales. Si falta una sola o si una política, clave o conexión es inválida, la segunda compuerta devuelve 503. Los límites de minuto responden 429. La capacidad ocupada produce 503. Resolver/reconciliar la cobertura de instancias antes de autorizar un cambio de modo.
4. Cada concesión pertenece a un grupo y un UUID interno. El contador conserva las concesiones liberadas durante la ventana. La caducidad de cinco minutos evita reservas permanentes tras errores de transporte. Depuración por actividad del grupo. Usar solo si la duración real y la cancelación de trabajos son inferiores a cinco minutos. Las inferencias que superan su tiempo HTTP conservan el cupo local hasta terminar el trabajo nativo. Falta verificar en el proveedor los tiempos de terminación, la liberación al congelar instancias, la autoridad de direcciones del proxy y la latencia bajo carga. Se necesita drenaje previo al cambiar el secreto de admisión, manteniendo las políticas y dejando expirar las concesiones anteriores.
5. Para la cuota persistente de Library, ejecutar por separado `caissa_library_quota_s004.sql` solo en el laboratorio compatible. Requiere los parámetros de sesión del operador `caissa.rehearsal_library_rows` y `caissa.rehearsal_library_bytes`. El recuento inicial toma un bloqueo al escribir mientras suma filas y bytes lógicos de JSON UTF-8. El límite cubre conjuntamente posiciones y colecciones del mismo titular. Las reducciones siguen permitidas si ya se supera el presupuesto. Excluir cambios de DDL, truncados, cargas con triggers anulados o cambios de propietario hasta reconciliar el libro de uso. Tratar el estado privado como parte de los datos que se restauran con la misma instantánea. Verificar sumas cruzadas al restaurar. Los bytes lógicos son distintos del espacio facturado.
6. Ante un fallo, retirar escritores incompatibles, conservar controles y registros y volver al binario que entiende el modo vigente. En caso de error de cuota no avanzar la marca de sincronización. No abrir la admisión mediante un retorno automático a límites locales ni eliminar filas de uso para forzar una recuperación. Solicitar revisión independiente antes de cualquier ventana real.

## FICS y Library

El Worker FICS tiene un coordinador opcional por entorno que usa una única vinculación interna `FICS_COORDINATOR` de clase `FicsAdmission`. Los parámetros complementarios son `FICS_ADMISSION_MODE=enforced`, `FICS_ADMISSION_KEY` independiente, `FICS_MAX_GLOBAL`, `FICS_MAX_PER_SOURCE` y la duración de sesión existente. La clase no tiene ruta pública y se probó con almacenamiento transaccional sintético. No se creó espacio de nombres, despliegue, ruta ni configuración del proveedor. La entrada de IP debe ser fijada por el borde. Las reservas caducan al superar la duración de sesión más un minuto y se depuran en la siguiente operación. Planificar una política de conservación para los registros inactivos antes de autorizar. El texto TCP, los mensajes de error externos y los motivos de cierre no deben aparecer en los registros. El host heredado sigue sujeto a revisión operativa, sin cambios de infraestructura ni destrucción de registros.

La coalescencia de Lichess solo abarca solicitudes simultáneas de partidas públicas idénticas. No persiste respuestas ni afecta al tablero OAuth.

## Revisión de Library tras la integración de identidad

La interfaz usa `window.CaissaSync`. El motor valida la sesión de `window.CAISSA_AUTH` con el usuario activo de Clerk. El inicio de sesión, el indicador y los ajustes históricos no activan la red. No hay control nuevo de alta ni envío automático. La activación explícita del motor en el laboratorio dura una sesión. Antes de ofrecer esta función al público se requiere validar la procedencia de los datos, conectar los editores a la misma partición y resolver la paginación de descargas completas. La API admite hasta 500 posiciones y 200 colecciones y exige recuentos exactos para ambas consultas. Devuelve un error sin filas ni marca si faltan datos o se excede el límite. El cliente rechaza respuestas sin confirmación explícita de integridad. La sincronización de colecciones sigue fuera de alcance.

La base local `caissa_library` permanece intacta. El motor no lee ni adopta sus filas, borrados, preferencias, identificador de dispositivo o cursores. Los datos históricos siguen visibles en el perfil local compartido. No reasignarlos ni borrarlos. La base de sincronización `caissa_library_sync_v1_` usa un sufijo derivado de la aplicación y del titular. Es una separación lógica dentro del mismo origen. No protege contra un script con control del origen ni contra acceso al perfil del dispositivo.

El cambio de cuenta, cambio de sesión del mismo titular, cierre de sesión o salida de página cancela solicitudes y transacciones activas. La descarga y su marca informativa se confirman juntos. Las confirmaciones de envío vuelven a comprobar el contenido de la fila. Una transacción que ya llegó a la fase irreversible de confirmación puede terminar dentro de la partición anterior. No se comunica éxito a otra sesión ni se revierte una escritura ya aceptada por el servidor.

El ensayo en tres motores carga `js/caissa-auth.js`, el motor, la interfaz y la implementación de IndexedDB reales. Se sustituyen Clerk y la red con pruebas sintéticas. Cambiar sesión tras el evento de éxito de una escritura de IndexedDB, antes de confirmar la transacción, verifica la reversión tanto de posiciones como del cursor. La rama incluye una exclusión de despliegue Git solo para `recovery/security-s004`.

## Lecturas concurrentes

La API toma `serverTime` antes de la primera lectura de Library y conserva el filtro inclusivo `since` para clientes anteriores. Los escritores asignan `synced_at` antes de confirmar la transacción, de modo que los relojes de procesos distintos no garantizan el orden de confirmación. El motor aislado vuelve a leer el conjunto limitado en cada descarga. `lastSyncTime` solo alimenta el indicador. La lectura de las dos tablas no es una instantánea transaccional conjunta. Una confirmación tardía puede verse en la siguiente descarga. Las ediciones y los borrados locales pendientes se comprueban dentro de la misma transacción de IndexedDB que guarda las posiciones y la marca. No se reactiva ninguna sincronización automática.

Antes de una apertura pública, ensayar capacidad, revisar paginación y definir una secuencia de revisiones duradera para resolver conflictos de orden, empates de reloj y bajas remotas. El recuento exacto y la relectura acotada tienen un coste de procesamiento que no se midió en alojamiento. No se creó una función de base de datos ni se aplicó SQL.

## Reconciliación pendiente en el cliente de laboratorio

El motor de posiciones rechaza el lote completo si una fila local sincronizada no figura en la respuesta íntegra, si hay claves ambiguas, contenido distinto con fecha remota igual, anterior o sin orden demostrable, o si se detectan ediciones y borrados pendientes durante la descarga. Mantiene la última marca válida y devuelve `Library reconciliation required`. Si dos lecturas tienen el mismo contenido admitido se conserva la fecha más reciente observada. La comprobación transaccional incluye las posiciones y las colas locales. Los envíos ya confirmados antes de leer el servidor pueden haber producido cambios legítimos y no se deshacen.

La API general admite colecciones. Este cliente no las representa. Rechaza colecciones remotas y posiciones que las referencian sin materializar una descarga parcial. Las colecciones locales, sus referencias y bajas incompatibles se detectan antes de intentar un envío. Una posición local y una orden de borrado con la misma clave tampoco pueden enviarse juntas. Las pruebas cubren cada condición con datos sintéticos.

El rechazo preserva el estado y no resuelve el conflicto. Para una apertura pública faltan revisiones ordenadas en el servidor, protección frente a sobrescrituras por edición concurrente, bajas explícitas identificadas por versión, paginación estable y un contrato para colecciones. Se comparan los campos admitidos por el cliente. Este ensayo no certifica conservación bidireccional de todos los campos de la base ni garantiza el orden real de escrituras a partir de relojes independientes. Ninguna función se activa automáticamente.
