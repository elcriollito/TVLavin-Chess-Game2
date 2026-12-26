# Account Control y Scanner en un destino aislado

## Decisión de confianza

La referencia de staging ya configurada contiene identidades y carece del contrato de consentimiento y revisión requerido. Se conserva para su cometido anterior. El laboratorio sintético se reconoce mediante un perfil cerrado de infraestructura. La configuración solo selecciona el perfil. La lista de identidades está en el código server-side y cambiarla exige una nueva revisión.

| Campo | Contrato de la Preview aislada |
|---|---|
| Entorno | `CAISSA_ACCOUNT_CONTROL_MODE=isolated_preview` junto con `VERCEL_ENV=preview` y `VERCEL_TARGET_ENV=preview`. Se exige el ID exacto del proyecto de laboratorio. |
| Origen | Una sola URL del despliegue, construida desde `VERCEL_URL` del sistema después de comprobar proyecto y formato del host. CORS, Origin y el `azp` firmado de Clerk deben coincidir. Un GET del mismo origen sin Origin exige el host exacto y `Sec-Fetch-Site: same-origin`, además de la validación de `azp`. Los POST siempre requieren Origin. Se rechazan listas adicionales. |
| Base | URL HTTPS canónica y exacta de un único proyecto Supabase, sin puerto, rutas ni subdominios extra. Si se declara otra variable de URL debe coincidir. Se exige clave moderna de servidor. |
| Identidad | Instancia de desarrollo Clerk específica, emisor fijo, clave pública de esta instancia, clave de prueba del servidor y autoridad `legacy_development`. No se admite un JWT key alternativo. |
| Sesión y propiedad | Verificador compartido de Clerk, sesión activa del sujeto, propiedad `enforced`, límites de frecuencia y primer factor de hasta cinco minutos en acciones sensibles. El cuerpo de la solicitud no selecciona la cuenta. |

El despliegue de producción sigue vinculado a su referencia y autoridad. Un entorno Vercel de producción rechaza perfiles de prueba y un entorno Preview rechaza el perfil de producción. El programa debe fallar cerrado con una URL ambigua, un destino distinto, una sesión revocada o un token emitido para otro origen. No se transfieren credenciales entre entornos. Al retirar el laboratorio se debe quitar su perfil de confianza en una revisión posterior.

Las variables de sistema y los alias del proyecto deben validarse contra [Vercel](https://vercel.com/docs/environment-variables/system-environment-variables). La comprobación de partes autorizadas usa el [verificador de Clerk](https://clerk.com/docs/reference/backend/verify-token). La protección SSO de la Preview añade una barrera independiente. No sustituye las comprobaciones de cuenta.

## Datos de Scanner

Se requiere [la migración de aislamiento](SCANNER_EVIDENCE_ISOLATION.md). La API envía el titular resuelto por el servidor, usa los puntos de entrada con identificadores por titular, no calcula una huella global ni expone coincidencias. La cuota de bytes se comunica con el mismo error para límite personal y de proyecto. El control de cuotas efectivo sigue en PostgreSQL. No se promete tiempo constante en un sistema de red ni se exponen recuentos de otras cuentas.

La prueba alojada debe usar el árbol de entrega y el manifiesto exactos, sin sobrescribir la referencia de staging, modificar el origen durante la ejecución ni editar la configuración de compilación. Confirmar acceso únicamente de datos sintéticos, 409 sin token al preparar una eliminación retenida, imposibilidad de abrir un caso retirado y expiración observada de enlaces. Las compuertas de revisión y entrenamiento permanecen cerradas. El ensayo no autoriza recolección real ni cambios en producción.
