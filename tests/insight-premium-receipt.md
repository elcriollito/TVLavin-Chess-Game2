# Insights · recibos Premium

Instalar solo con autorización tras 20261224020000 y Account Control. Ensayar en copia aislada con el propietario efectivo del RPC. La migración requiere que coincidan el cuerpo de la función anterior, el rol y la barrera. Cancelar ante cualquier divergencia. Excluir el esquema privado de las API. Conservar la exportación contable de credit_events sin asientos ficticios.

Antes del corte, detener la admisión de consumo de Insights y drenar cada versión que escriba. Los intentos Premium anteriores carecen de recibo. No reenviar automáticamente operaciones de origen incierto. Resolverlas con el titular antes de permitir otro cobro. Después del corte, hacer una prueba sintética por plan y verificar consumo, reintento, saldo e identidad. No promover con peticiones antiguas activas.

Los dos UUID identifican la operación dentro de la cuenta hasta que esta se retire. Revisar su tratamiento como metadatos operativos con privacidad y exportaciones antes de publicar. Sin acceso de clientes ni permisos directos para service_role. La transición de Account Control al identificador retirado y el borrado físico eliminan el registro no financiero. No caducarlo mientras un reintento siga siendo válido.

En PostgreSQL desechable con las migraciones aplicadas, ejecutar con psql -X -v ON_ERROR_STOP=1 ambos guiones insight-credit-operations-postgres.sql e insight-premium-receipt.sql. Usan transacciones con rollback. El segundo reproduce la retirada del identificador. No ejecuta la eliminación completa de una cuenta.

Si falla la instalación, deshacer la transacción. Tras el primer recibo aceptado, volver al cliente compatible manteniendo la función y los recibos. Si hay dudas de compatibilidad, mantener cerrado el consumo y corregir hacia delante. Restaurar únicamente en aislamiento y conciliar los recibos y eventos posteriores antes de admitir cobros.
