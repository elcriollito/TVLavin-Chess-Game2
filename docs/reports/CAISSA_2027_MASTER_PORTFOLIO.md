# CAISSA 2027 · Cartera de ingeniería

**24 de diciembre de 2026 UTC · cinco proyectos independientes.** Producción web sigue en `0c8ca2d54467e05c870d83e970250db1cbb0a1c7`. La entrega anterior #160 → #161 → #162 → #164 → #166 ya forma parte de esa base. Este registro sustituye el estado del corte anterior y conserva su evidencia histórica. Ninguno de los nuevos candidatos cuenta con autorización para publicarse.

| Proyecto | Resultado verificable | Puerta pendiente |
|---|---|---|
| CAISSA-WEB | Sesiones alojadas reales y 437 pruebas de integración más seis de navegador | Regresiones, manifiesto, OAuth y privacidad |
| CAISSA-DESKTOP | RC1 recuperado y Online+ operativo en loopback | QA humana de Windows, servicio protegido y nueva compilación |
| CAISSA-MARKET | Contrato del ZIP e idempotencia SQL comprobados | Ciclo de pago y recuperación en sandbox |
| CAISSA-BOOK-STUDIO | 6 de 9 tableros reservados exactos | Otra edición, revisión humana y permisos |
| CAISSA-META | Season 018 verificada localmente | Elegibilidad en el Dashboard sin acreditar |

## CAISSA-WEB

[Informe completo](CAISSA-WEB.md) · [PR de seguimiento #167](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167)

- #168 `28fae904d4b49ad8e0c418f0d41be71dad2d0907` superó la prueba de A y B, ambos proveedores con cliente de QA identificado, exportación, cancelación y partida de 263 medias jugadas. Repetir con navegador ordinario, resolver siete fallos comunes a main y conciliar el manifiesto. Conservar #44.
- #149 `824b921e91bd869e01ac53aebe0f13993d766b4f` mantiene Unlink cerrado. Ensayar OAuth desechable y decidir el riesgo de emparejamiento diferido de #148.
- #169 `1356c2ffa7bf91e663f7beef9efa711b1cdde870` precede a #170 `05d8542b1dc0808524c7a78063295ec4dbc07d72`. Pasaron ensayos de retirada, vencimiento y permisos. Se verificó almacenamiento privado con texto efímero. Falta validar el flujo completo con esquema de destino y revisar retención y derechos. Conservar #103.
- #163 Daily `562cfe4b2dd72a320d719939075f6543f99ab6bd` y #165 seguridad `2dc255c1e61c1d84dfa5b6982e3ded5b384abb4f` continúan por separado. Revalidar individualmente sobre la base vigente. Cada entrega requiere aprobación expresa.

## CAISSA-DESKTOP

[Localizar el informe privado](#informes-privados) · `caissa-desktop-suite/docs/CAISSA-DESKTOP.md`

RC1 sin firma, SHA-256 `9fc58b593c1e7774dc2e326dbe91635973d3fd18aa718f73c3b2c0869641ee88`. Arranque, UCI nativo y contenido verificados. La fuente posterior en `9904ec46178ffc7c04be456c5ea7895154a4ca4d` incorpora correcciones locales que no están en el ZIP. Pasaron 291 pruebas JS, 32 Rust y 96 comprobaciones de sintaxis. Sin PR nuevo. El 404 público procede de la ruta ausente. Probar el adaptador ya ensayado en un montaje privado con límites persistentes, producir un candidato diferenciado y solicitar la validación humana de Windows por artefacto antes de distribuir.

## CAISSA-MARKET

[Localizar el informe privado](#informes-privados) · `TVLavin-Chess-Game2-market-production-readiness/docs/CAISSA-MARKET.md`

Base `8f27ebf7ed6b4c7200e782054b7073c52e16cdd3`. El catálogo coincide con RC1. Pasaron 42 pruebas, cuatro dependen del entorno, y el ensayo PostgreSQL se revirtió. Sin PR nuevo. No se acreditó un sandbox Stripe operativo. Preparar staging aislado y verificar pago de prueba, webhook, derecho, activación, descarga y recuperación antes de plantear una aprobación comercial. Venta y entrega cerradas.

## CAISSA-BOOK-STUDIO

[Localizar el informe privado](#informes-privados) · `CAISSA_BOOK_STUDIO/working-copy/chess-pdf-browser/docs/CAISSA-BOOK-STUDIO.md`

Season 002C. Medición privada con SHA-256 `86e3ae1a41b590a6049079fe245734446a8f4a52cbaa04b45faea2b494b08631`. El comparador de patrones pasó de 45 a 78 piezas correctas de 87 respecto al ONNX en las mismas nueve láminas reservadas. Tres tableros aún contienen errores. Sin PR ni distribución. Obtener una segunda anotación y ensayar otra obra autorizada. Mantener la confirmación de FEN y resolver derechos de redistribución antes de considerar una entrega.

## CAISSA-META

[Localizar el informe privado](#informes-privados) · `CAISSA_META_CHESS/docs/CAISSA-META.md`

Base `4b7244daaadd6884c930ee839e3a1fe1b4c61bf7`. La referencia recuperable es Season 018. No se encontró una revisión única atribuible a META-005. Paquete verificado, 58 pruebas unitarias y 23 de navegador superadas con SDK sintético. Sin PR nuevo. Publicación bloqueada hasta acreditar Instant Games en la aplicación del propietario. Validar entonces sesión real, persistencia y acceso privado con autorización separada.

## Informes privados

Los cuatro expedientes externos residen bajo las rutas indicadas en sus espacios de origen. La copia privada del registro enlaza directamente a los cinco Markdown. Los proyectos mantienen su propio historial, artefacto y responsable de liberación. El repositorio web no incorpora sus fuentes, modelos ni binarios.

## Reanudación

Identificar la rama y los cambios sin confirmar, comparar SHA y hash del artefacto con cada informe y repetir las pruebas afectadas. Registrar la siguiente evidencia en el proyecto correspondiente. No trasladar una aprobación de un producto a otro. Toda fusión, migración real, activación comercial o publicación necesita una autorización nueva.
