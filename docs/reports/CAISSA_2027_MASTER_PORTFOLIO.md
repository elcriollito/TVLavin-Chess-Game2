# CAISSA 2027 · Certificación de la cartera

**24 de diciembre de 2026 UTC · cinco proyectos independientes.** [Insights Stockfish 19 #174](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/174) ya está publicado en `1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f`. La base publicada actual incorpora también [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) en `832c3ff568f38116150e686ea24672c3233ee9f4`, READY en Vercel. La base conserva #160, #161, #162, #164 y #166. Las nuevas candidaturas web siguen en borrador y requieren decisiones separadas.

| Proyecto | Resultado verificable | Puerta pendiente |
|---|---|---|
| CAISSA-WEB | #174 y #165 publicadas, cuatro defectos corregidos en #175 | Validar OAuth, aprobar entregas por separado y resolver la divergencia de Scanner |
| CAISSA-DESKTOP | Nuevo Portable y arranque nativo comprobados | QA visual y gateway privado |
| CAISSA-MARKET | Contrato del ZIP e idempotencia SQL comprobados | Ciclo de pago y recuperación en sandbox |
| CAISSA-BOOK-STUDIO | En otra edición, ONNX acertó 3/10 tableros y el comparador 0/10 | Revisión humana y permisos |
| CAISSA-META | Season 018 verificada localmente | Elegibilidad en el Dashboard sin acreditar |

## CAISSA-WEB

[Informe completo](CAISSA-WEB.md) · [PR de seguimiento #167](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167)

**Inventario**. Quedan siete PR abiertas. [El propietario documentó la publicación y los cierres](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167#issuecomment-8026158820). En el recuento de cinco borradores SUPERSEDED figuran [#44, Insights original](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/44#issuecomment-8026132252), [#168, motor e informes](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168#issuecomment-8026141215), [#171, manifiesto](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/171#issuecomment-8026141856), [#172, navegación y CSP](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/172#issuecomment-8026142603) y, en quinto lugar, [#173, cobro idempotente](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/173#issuecomment-8026143307). Las cinco ramas siguen en sus SHA de cierre. #174 precede a la publicación de seguridad #165.

| PR abierta | SHA o base de seguimiento | Próximo paso seguro |
|---|---|---|
| [#149 · Lichess](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | `68f6bd45e13946dda824b4a7bace057a3dc3ab30` | OAuth real bloqueado por identidades externas. Conservar la reserva y Unlink deshabilitado. |
| [#163 · Daily](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `a12772197edd452d1c4f39f2ce50ad2aea1d0284` | **BLOCKED**. SQL y compensación ensayados. 156/168 sin #175 y 168/168 con ella en local. Resolver también el contrato de Play. |
| [#175 · Online](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/175) | `253ab445eca952b526a6b3f3c58f1aaaf4a7f4bb` | Cuatro defectos corregidos, 12/12 casos en tres motores. 165/165 sobre main. Pendiente de aprobación separada y del control de Play. |
| [#169 · Scanner](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/169) | `1356c2ffa7bf91e663f7beef9efa711b1cdde870` | Conflicto con main y esquema de laboratorio divergente. Mantener en espera. |
| [#170 · Exportación](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/170) | `05d8542b1dc0808524c7a78063295ec4dbc07d72` | Depende de #169. No adelantar el consumidor al esquema. |
| [#103 · Scanner histórico](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/103) | `493be924f391ece03cca21c053c08640810e1ad0` | Preservar diferencias, migraciones y obligaciones pendientes. |
| [#167 · Seguimiento](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167) | Rama documental `docs/caissa-backlog-closure-report` | Mantener el registro separado del código de producto. |

[Certificado Daily y plan de reversión](CAISSA_DAILY_163.md) · Node 246/246 y seguridad 18/18. Navegadores 87/87 y 51/51. PostgreSQL 17.12 y pg_cron real, una sucesora con y sin rating. En 32 cierres el p95 fue de 139 ms. Un torneo independiente completó en 67 ms. Cien vencimientos y un cierre manual tardaron 718 ms. Sin duplicados ni interbloqueos. Reinicio, compensación y reaplicación conservaron 13 relaciones. El control adicional de Play y otros módulos quedó en 120/123 por una contradicción de URL también reproducida en main. Resolver Play, aprobar #175 por separado y repetir la certificación después de sincronizar #163. Pendiente de autorización del propietario para SQL y publicación.

Daily y la corrección de escritorio se comprobaron por separado frente a #165. Cada cambio de base exige repetir el control de manifiesto, las pruebas afectadas, las revisiones y la comprobación de Preview. [El informe anterior](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/178b733cbce50006f8cc6bdc0d5b1e387cbcc726/docs/reports/CAISSA-WEB.md) conserva los ensayos originales.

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
