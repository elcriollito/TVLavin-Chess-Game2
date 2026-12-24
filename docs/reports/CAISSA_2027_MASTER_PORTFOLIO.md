# CAISSA 2027 · Certificación de la cartera

**24 de diciembre de 2026 UTC · cinco proyectos independientes.** Producción web sigue en `0c8ca2d54467e05c870d83e970250db1cbb0a1c7`. La entrega anterior #160 → #161 → #162 → #164 → #166 ya forma parte de esa base. Este registro sustituye el estado del corte anterior y conserva su evidencia histórica. Ninguno de los nuevos candidatos cuenta con autorización para publicarse.

| Proyecto | Resultado verificable | Puerta pendiente |
|---|---|---|
| CAISSA-WEB | 438 pruebas integradas y 39 de navegador, seis omisiones | Consolidar #168 con #173, OAuth y esquema de Scanner |
| CAISSA-DESKTOP | Nuevo Portable y arranque nativo comprobados | QA visual y gateway privado |
| CAISSA-MARKET | Contrato del ZIP e idempotencia SQL comprobados | Ciclo de pago y recuperación en sandbox |
| CAISSA-BOOK-STUDIO | En otra edición, ONNX acertó 3/10 tableros y el comparador 0/10 | Revisión humana y permisos |
| CAISSA-META | Season 018 verificada localmente | Elegibilidad en el Dashboard sin acreditar |

## CAISSA-WEB

[Informe completo](CAISSA-WEB.md) · [PR de seguimiento #167](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167)

- #171 `1d01b0170f9feb10b404ad9343f922b57d50b4f0` reconcilia el manifiesto. #172 `7cd2012880020a175d650304dec6e9a9fd372730` corrige los siete fallos de cabecera y CSP. Revisar en ese orden.
- #168 `28fae904d4b49ad8e0c418f0d41be71dad2d0907` pasó Chrome normal y la partida larga. Retener su entrega individual por débito repetido. #173 `82efd3d90810ec9f84ee8715a54074676969040a` corrigió la repetición en las pruebas locales y en Preview con dos cuentas reales de QA. Consolidar las dos ramas, validar el esquema y repetir los controles de la revisión conjunta. Conservar #44.
- #149 `824b921e91bd869e01ac53aebe0f13993d766b4f` mantiene Unlink cerrado. Ensayar OAuth desechable y decidir el riesgo de emparejamiento diferido de #148.
- #169 `1356c2ffa7bf91e663f7beef9efa711b1cdde870` precede a #170 `05d8542b1dc0808524c7a78063295ec4dbc07d72`. Pasaron ensayos de retirada, vencimiento y permisos. Se verificó almacenamiento privado con texto efímero. El destino alojado contiene variantes antiguas y no admite aplicar el lote directamente. Alinear el esquema en un nuevo ensayo, validar el flujo completo y revisar retención y derechos. Conservar #103.
- #163 Daily `562cfe4b2dd72a320d719939075f6543f99ab6bd` y #165 seguridad `2dc255c1e61c1d84dfa5b6982e3ded5b384abb4f` continúan por separado. Revalidar individualmente sobre la base vigente. Cada entrega requiere aprobación expresa.

## CAISSA-DESKTOP

[Localizar el informe privado](#informes-privados) · `caissa-desktop-suite/docs/CAISSA-DESKTOP.md`

Portable interno sin firma recompilado a partir de `9904ec46178ffc7c04be456c5ea7895154a4ca4d` con cambios locales identificados por huella. ZIP SHA-256 `ca5e63a5c331f8345925b72a45aff194540ac7d0cfb6ca6d0c74e8101c0791cc`. Pasaron 291 pruebas JS, 32 Rust, 96 módulos, nueve archivos extraídos y UCI. WebView2 inició su renderizador y GPU. Falló el controlador gráfico externo de la sesión. Completar la prueba humana y mantener Online+ aislado. Se conserva el RC1 original del contrato comercial. Sin nuevo PR.

## CAISSA-MARKET

[Localizar el informe privado](#informes-privados) · `TVLavin-Chess-Game2-market-production-readiness/docs/CAISSA-MARKET.md`

Base `8f27ebf7ed6b4c7200e782054b7073c52e16cdd3`. El catálogo coincide solo con el RC1 original. Queda preparado el procedimiento de sandbox y verificación privada de entrega. Pasaron 42 pruebas, cuatro dependen del entorno, y el ensayo PostgreSQL se revirtió. Sin PR nuevo. No se acreditó un sandbox Stripe operativo. Preparar staging aislado y verificar pago de prueba, webhook, derecho, activación, descarga y recuperación antes de plantear una aprobación comercial. Venta y entrega cerradas.

## CAISSA-BOOK-STUDIO

[Localizar el informe privado](#informes-privados) · `CAISSA_BOOK_STUDIO/working-copy/chess-pdf-browser/docs/CAISSA-BOOK-STUDIO.md`

Season 002C. Segunda cohorte documentada en `blue-book-002c.json`, SHA-256 `f892736fe1828ecc5f09ccc5cb47b9951a82caa83e2a781336a5d30c899339dc`. ONNX logró 74/81 piezas, tres tableros de diez y cuatro errores sin marcar. El comparador marcó las 640 casillas y obtuvo 24/81 piezas. Conservar la revisión humana de cada FEN y medir otra anotación. No publicar pesos sin derechos. Sin PR.

## CAISSA-META

[Localizar el informe privado](#informes-privados) · `CAISSA_META_CHESS/docs/CAISSA-META.md`

Base `4b7244daaadd6884c930ee839e3a1fe1b4c61bf7`. La referencia recuperable es Season 018. No se encontró una revisión única atribuible a META-005. Paquete verificado, 58 pruebas unitarias y 23 de navegador superadas con SDK sintético. Sin PR nuevo. Publicación bloqueada hasta comprobar ID, rol, habilitación de Instant Games y acceso a Web Hosting y pruebas privadas en el Dashboard del propietario. Validar entonces sesión real, persistencia y acceso privado con autorización separada.

## Informes privados

Los cuatro expedientes externos residen bajo las rutas indicadas en sus espacios de origen. La copia privada del registro enlaza directamente a los cinco Markdown. Los proyectos mantienen su propio historial, artefacto y responsable de liberación. El repositorio web no incorpora sus fuentes, modelos ni binarios.

## Reanudación

Identificar la rama y los cambios sin confirmar, comparar SHA y hash del artefacto con cada informe y repetir las pruebas afectadas. Registrar la siguiente evidencia en el proyecto correspondiente. No trasladar una aprobación de un producto a otro. Toda fusión, migración real, activación comercial o publicación necesita una autorización nueva.
