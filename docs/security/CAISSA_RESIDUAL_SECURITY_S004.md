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

El cliente cancela sincronizaciones activas al cambiar la sesión. El almacenamiento local histórico de Library sigue compartiendo el perfil del navegador. No reasignar ni borrar datos de IndexedDB para resolver cuentas sin procedencia. Una migración de perfiles locales necesita reconciliación y autorización separadas. La coalescencia de Lichess solo abarca solicitudes simultáneas de partidas públicas idénticas. No persiste respuestas ni afecta al tablero OAuth.
