# Insights · transición a recibos Premium

Los clientes antiguos usan identificadores v4. Después del corte solo se admite la repetición de un pago demostrado para el mismo titular. Una operación antigua sin comprobante se detiene sin débito. El cliente nuevo genera UUIDv8 aleatorios únicamente al iniciar una importación nueva. En la misma sesión reutiliza el identificador de la importación pendiente. La protección no identifica el mismo PGN al iniciar deliberadamente otra operación o recargar la página.

## Ensayo

Usar una base vacía y desechable en PostgreSQL 17, con variables PGHOST=127.0.0.1, PGPORT de laboratorio, PGDATABASE=caissa_receipt_lab y un propietario de pruebas con permisos para instalar las migraciones. Nunca ejecutar contra un servicio alojado.

```sh
psql -X -v ON_ERROR_STOP=1 -v caissa_test_insight_receipts=1 -f tests/account-control-postgres.sql
node --experimental-test-module-mocks --test tests/insight-receipt-concurrency.mjs
node --test tests/insight-route-initialization.test.js
```

El ensayo ejecuta primero el contrato anterior. Luego verifica los recibos, la barrera, la eliminación completa de una cuenta y la concurrencia del manejador con PostgreSQL. En la última prueba se simulan autenticación, límite de frecuencia, registro y transporte de Supabase.

## Intervención pendiente de autorización

1. Revisar privacidad, exportación y custodia. Los dos identificadores se conservan como metadatos operativos mientras se acepten reintentos. La retirada de la identidad y la eliminación física borran los recibos Premium. Mantener el esquema privado fuera de las API.
2. Detener admisión y drenar todas las versiones con capacidad de escritura. Verificar respaldo y propietario, permisos y cuerpo de la función de #174. Las solicitudes en curso antes de la migración no quedan protegidas por el código nuevo.
3. Aplicar la migración de recibos tras #174 y Account Control bajo el propietario autorizado. Mantener el consumo detenido si falla la transacción o la verificación de permisos.
4. Desplegar el cliente y el manejador juntos. Validar con identidades sintéticas el cambio de plan, rechazo de v4 sin recibo, repetición de v4 con pago y saldo tras reintentos. La ruta v3 requiere el RPC nuevo. Un servidor antiguo rechaza la característica nueva. Una pestaña antigua puede mostrar un error genérico. No convertir manualmente el identificador ni repetir una operación incierta como nueva.
5. Ante una regresión, cerrar la admisión y preservar el libro y los recibos. Restaurar el código compatible en aislamiento y conciliar los movimientos antes de reabrir. Volver al RPC anterior permitiría nuevos cobros sin comprobante.
