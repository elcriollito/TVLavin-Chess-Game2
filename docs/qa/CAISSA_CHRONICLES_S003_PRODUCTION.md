# Chronicles S003 · Activación y reversión de producción

Este procedimiento queda para revisión. El trabajo de la PR no ejecuta estos pasos en producción ni cambia `main`. El destino público es el proyecto Vercel `tv-lavin-chess-game2` (`prj_SU3FQKbxjztMccLO5TYBSpU6XvDf`), con Clerk Live en `clerk.caissa-chess.org` y Supabase `jczauvkfkweuvdpurpem`.

## Migraciones e impacto

1. [Almacenamiento de revisiones](../../supabase/migrations/20261126023746_caissa_tournament_chronicles_s003.sql) crea `chronicles_revision`, `chronicles_current`, sus índices, RLS y sus permisos. Empieza vacío.
2. [Adaptador de producción](../../supabase/migrations/20261130105920_caissa_chronicles_s003_production.sql) crea el rol `caissa_chronicles_s003_production` con `NOLOGIN`, las tablas privadas de control y pendientes, un índice parcial, políticas por rol y el trigger de cierre. Requiere un bloqueo de transacción DDL para añadir el trigger sobre `public.caissa_online_tournaments`. No modifica filas de torneos o partidas ni instala extensiones. El trigger se activa únicamente si se configura un corte y el torneo se creó y cerró desde ese corte. El backfill permanece fuera del procedimiento.
3. La adjudicación sigue usando el job `caissa-tournament-scheduler-s001` cada minuto. Cambiar su comando para que invoque el wrapper de Chronicles reutiliza el mismo job. El wrapper llama primero al scheduler canónico. El envío HTTP usa una subtransacción y, si falla, conserva la adjudicación y la cola para el siguiente ciclo. El entorno de producción ya tiene `pg_cron` y Vault. Falta activar `pg_net` para el envío asíncrono. [Cron de Supabase](https://supabase.com/docs/guides/cron) · [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net)

## Permisos efectivos para certificar

- El rol de servidor tiene `NOINHERIT`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION` y `NOBYPASSRLS`. No recibe membresías. Antes de activar el login, verifica esos atributos y las membresías directas en `pg_roles` y `pg_auth_members`.
- La migración enumera las columnas de evidencia. `public.users` solo admite leer `id` y `clerk_id` para participantes y organizadores del alcance. El rol puede insertar la revisión inicial y el puntero para un torneo en cola y actualizar el estado de publicación de la cola. No puede alterar revisiones, resultados, partidas, permisos o usuarios. Comprueba las restricciones con `SET ROLE` y `has_column_privilege`, incluidas denegaciones reales de lectura de `users.email` y actualización de las partidas. `anon` y `authenticated` no reciben acceso directo a revisiones o cola.
- Archive solo muestra torneos con `visibility='public'` y sin una exclusión explícita del directorio. Daily Hub y el enlace directo permiten además el acceso privado de su propietario o un participante vigente. My Tournaments usa únicamente la identidad interna derivada del sujeto verificado de Clerk y su propio resultado. Los nombres o partidas que no tengan permiso de proyección se mantienen ocultos. El estado de visitante y el rechazo de enlaces privados se prueban aparte.

## Orden de activación propuesto

1. Confirma el nuevo SHA exacto, las comprobaciones de la PR y la Preview protegida del proyecto público. Registra el deployment activo de `www.caissa-chess.org` como destino de reversión. La referencia comprobada al preparar este plan es dpl_8Hkq15EwZiNDXK5DY87da85nVA9D. Vuelve a comprobarla antes de ejecutar la reversión.
2. Con autorización de producción, toma el estado de migraciones y de permisos, aplica solo las dos migraciones de arriba y verifica que la tabla de control queda vacía. Verifica el rol y RLS antes de habilitar su login. Provisiona una contraseña nueva solo para este rol y una conexión TLS de sesión a la base de producción. Usa variables sensibles de servidor con alcance Production. Vercel puede entregarlas al proceso de build. El código del build no debe leerlas, imprimirlas ni publicarlas, y las Previews deben quedar fuera de su alcance.
3. Genera un token aleatorio de 32 bytes como mínimo, en base64url. Almacena el mismo valor en Vault con el nombre `caissa_chronicles_s003_scheduler_token` y en la variable de servidor `CAISSA_CHRONICLES_SCHEDULER_TOKEN` con alcance Production. Configura también `CAISSA_CHRONICLES_DATABASE_URL` y, si la cadena TLS lo requiere, `CAISSA_CHRONICLES_DATABASE_CA`. Verifica `VERCEL_ENV=production`, `VERCEL_PROJECT_ID=prj_SU3FQKbxjztMccLO5TYBSpU6XvDf`, `SUPABASE_URL` del proyecto de producción y las claves existentes de Clerk Live. Usa `CAISSA_CHRONICLES_PRODUCTION=1` en el despliegue público aprobado.
4. Certifica el despliegue antes de cambiar el job. Verifica acceso público y privado con identidades Live autorizadas y confirma que el endpoint del worker exige el token. A continuación, habilita `pg_net` si sigue ausente y aplica el cambio del job y el corte en la misma transacción.

```sql
create extension if not exists pg_net with schema extensions;

begin;
do $$
declare
  target_job bigint;
begin
  select jobid into strict target_job from cron.job
  where jobname = 'caissa-tournament-scheduler-s001'
    and active and schedule = '* * * * *'
    and username = current_user and database = current_database()
    and command = 'select public.caissa_online_tournament_scheduler_tick(pg_catalog.clock_timestamp());';

  if not exists (
    select 1 from vault.secrets where name = 'caissa_chronicles_s003_scheduler_token'
  ) then
    raise exception 'Chronicles scheduler secret is missing';
  end if;

  insert into caissa_online_private.chronicles_release_control (enabled_from)
    values (clock_timestamp());

  perform cron.alter_job(target_job,
    command => 'select caissa_online_private.chronicles_tick_and_dispatch();');
end;
$$;
commit;
```

5. Comprueba el job siguiente y la primera certificación de un torneo nuevo. Comprueba la revisión única, Archive, detalle, Daily Hub, My Tournaments y la ruta de juego de Daily. El job de adjudicación sigue siendo único. Deja `podium` en `null`.

## Reversión

Primero retira el corte y restituye el comando anterior en el mismo job. Conserva la cola y las revisiones para diagnóstico. Bajo autorización del operador, vuelve a enrutar el dominio al deployment anotado en el paso 1 mediante rollback del proyecto Vercel autoritativo. Verifica el deployment que sirve el dominio, Daily Games y el próximo ciclo del scheduler. Si se desactiva el adaptador, retira su token de servidor y su login de PostgreSQL. No hay que borrar tablas ni deshacer puntuaciones. [Rollback de Vercel](https://vercel.com/docs/deployments/rollback-a-deployment)

```sql
begin;
do $$
declare
  target_job bigint;
begin
  select jobid into strict target_job from cron.job
  where jobname = 'caissa-tournament-scheduler-s001'
    and active and schedule = '* * * * *'
    and username = current_user and database = current_database()
    and command = 'select caissa_online_private.chronicles_tick_and_dispatch();';

  delete from caissa_online_private.chronicles_release_control;
  perform cron.alter_job(target_job,
    command => 'select public.caissa_online_tournament_scheduler_tick(pg_catalog.clock_timestamp());');
end;
$$;
commit;
```

## Comprobación aislada

Con un clúster descartable de loopback y una base nueva `caissa_chronicles_lab_prod_*`, prepara las migraciones de Online, el almacenamiento de Chronicles y el adaptador. Usa solo datos sintéticos. Ejecuta `tests/online/chronicles-production.integration.mjs` con `CAISSA_CHRONICLES_LAB_EXECUTE=1` y la URL local en `CAISSA_CHRONICLES_LAB_URL`. En Windows se llama a la función canónica real y se simula el transporte de Vault a `pg_net`; la ejecución automática en un backend hospedado requiere otra comprobación después de activar el job. La prueba usa JWT firmados con una clave efímera para verificar el contrato de Clerk, sin usar cuentas Live.
