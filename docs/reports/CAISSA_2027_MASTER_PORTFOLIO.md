# CAISSA 2027 · Certificación de la cartera

**26 de diciembre de 2026 UTC · cinco proyectos independientes.** [Insights Stockfish 19 #174](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/174) ya está publicado en `1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f`. La base pública incorporó también [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) en `832c3ff568f38116150e686ea24672c3233ee9f4`, READY en Vercel. La base conserva #160, #161, #162, #164 y #166. Las nuevas candidaturas web siguen en borrador y requieren decisiones separadas. La publicación de [#175](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/175) se conserva en [#188](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/188). Después de [Daily #163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) y el empaquetado ONNX [#190](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/190), los dos proyectos Vercel tienen Production READY en [`3f8c53707d5cb3f1eed8877fe9352b3e418406fd`](https://github.com/elcriollito/TVLavin-Chess-Game2/commit/3f8c53707d5cb3f1eed8877fe9352b3e418406fd). El sitemap público sirve 56 URL canónicas.

| Proyecto | Resultado verificable | Puerta pendiente |
|---|---|---|
| CAISSA-WEB | Play #175, temporada #188, Daily #163 y ONNX #190 integrados. Scanner se ensayó con dos cuentas sintéticas. | OAuth y Scanner siguen separados. Mantener las compuertas de Scanner apagadas. |
| CAISSA-DESKTOP | Nuevo Portable y arranque nativo comprobados | QA visual y gateway privado |
| CAISSA-MARKET | Contrato del ZIP e idempotencia SQL comprobados | Ciclo de pago y recuperación en sandbox |
| CAISSA-BOOK-STUDIO | En otra edición, ONNX acertó 3/10 tableros y el comparador 0/10 | Revisión humana y permisos |
| CAISSA-META | Season 018 verificada localmente | Elegibilidad en el Dashboard sin acreditar |

## CAISSA-WEB

[Informe completo](CAISSA-WEB.md) · [PR de seguimiento #167](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167)

**Inventario**. Quedan cinco PR abiertas. [El propietario documentó la publicación y los cierres](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167#issuecomment-8026158820). En el recuento de cinco borradores SUPERSEDED figuran [#44, Insights original](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/44#issuecomment-8026132252), [#168, motor e informes](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/168#issuecomment-8026141215), [#171, manifiesto](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/171#issuecomment-8026141856), [#172, navegación y CSP](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/172#issuecomment-8026142603) y, en quinto lugar, [#173, cobro idempotente](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/173#issuecomment-8026143307). Las cinco ramas siguen en sus SHA de cierre. #174 precede a la publicación de seguridad #165.

| PR abierta | SHA o base de seguimiento | Próximo paso seguro |
|---|---|---|
| [#149 · Lichess](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | `68f6bd45e13946dda824b4a7bace057a3dc3ab30` | OAuth real bloqueado por identidades externas. Conservar la reserva y Unlink deshabilitado. |
| [#169 · Scanner](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/169) | `7ce3d4e6c9dcd44cc12879104413daefc67f2e11` | Cinco migraciones en PostgreSQL 17 aislado. Comparación global retirada. Integrar junto con #170 sin tráfico intermedio. |
| [#170 · Exportación](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/170) | `cb53797c587f4b131191b42a33114aa712a50239` | Account Control aceptado con el código de entrega en una Preview aislada. Requiere autorización y compuertas apagadas. |
| [#103 · Scanner histórico](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/103) | `493be924f391ece03cca21c053c08640810e1ad0` | Preservar diferencias, migraciones y obligaciones pendientes. |
| [#167 · Seguimiento](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167) | Rama documental `docs/caissa-backlog-closure-report` | Mantener el registro separado del código de producto. |

### Scanner · aceptación final de Account Control del 26 de diciembre de 2026 UTC

Las cuatro Previews de #169 y #170 están protegidas y READY. La Preview independiente usó el árbol de #170 sin cambios locales, dos identidades sintéticas de Clerk, ONNX CPU, PostgreSQL 17.12 y Storage privado. El [contrato de confianza](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/cb53797c587f4b131191b42a33114aa712a50239/docs/scanner-privacy-consent/SCANNER_ACCOUNT_TRUST.md) vincula el proyecto, el origen firmado y la autoridad. Sin credenciales productivas. Se bloquearon las cuentas de prueba y quedaron cero sesiones activas.

Cada cuenta exportó sus datos antes y después de la retirada. Las solicitudes cruzadas devolvieron 400. Ambas preparaciones de eliminación devolvieron 409 para revisión manual, sin token ni operación. [La migración de aislamiento](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/7ce3d4e6c9dcd44cc12879104413daefc67f2e11/docs/scanner-privacy-consent/SCANNER_EVIDENCE_ISOLATION.md) separa identificadores por titular y conserva la auditoría. La retirada concurrente impidió nuevas aperturas y firmas. El enlace ya emitido siguió utilizable hasta su caducidad. Una escritura interrumpida siguió contando para la cuota y su reintento dejó un objeto. Ningún permiso de entrenamiento.

Las revisiones independientes de código y seguridad cubren los SHA de la tabla. [Verificación de Scanner](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51906592898) · [Integridad del sitemap](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51906592941). La aceptación técnica se limita al entorno aislado. Mantener #103 abierta. Antes de cualquier cambio se requieren autorización expresa, conciliación de esquema, respaldo y restauración comprobada de base y objetos, y un plan de corte sin versiones antiguas accesibles. Recogida, revisión y entrenamiento permanecen cerrados. Los textos de consentimiento, derechos, menores, plazos de conservación y acceso privado requieren decisiones separadas. Sin cambios de Production.

#### Scanner · decisión operativa de publicación coordinada

**NO-GO operativo · 26 de diciembre de 2026 UTC.** Se mantiene la aceptación técnica de los dos SHA anteriores en el entorno aislado. No se ha autorizado fusionar, desplegar ni migrar Production.

- **Recuperación.** Hay siete respaldos físicos completos y PITR está desactivado. Falta demostrar la restauración de Production en un destino aislado. La [restauración en otro proyecto](https://supabase.com/docs/guides/platform/clone-project) implica coste y puede iniciar tareas externas. No se creó un proyecto de pago. [Storage requiere copia propia](https://supabase.com/docs/guides/platform/backups). Se recuperaron en memoria los 96 objetos privados de Beta desde una copia cifrada. Se comprobaron los hashes y se resolvieron las 95 referencias a 94 objetos. Mantener y conciliar los dos objetos sin asociación verificada, con custodia separada y sin abrir su contenido.
- **Ensayo de corte.** Sobre una copia local sintética de PostgreSQL 17 se inyectó un fallo antes de cada uno de los cinco commits. Las huellas permanecieron intactas. Restaurar el tercer punto y aplicar los dos pasos restantes produjo el mismo esquema. Se conservaron cuentas, partidas, puntuaciones, retiradas y auditoría de prueba. Este ensayo no acredita la restauración del respaldo físico.
- **Tráfico.** El bloqueo HTTP local y el vaciado de sesiones se ensayaron fuera de Production. Una credencial compartida conserva capacidades del servicio actual. La actualización de los dominios públicos no invalida los despliegues anteriores, los lectores externos ni las firmas emitidas. Antes de cortar, aislar clientes antiguos, verificar sesiones y colas vacías, confirmar el cierre de los accesos a Storage y esperar el vencimiento de firmas previas.
- **Publicación.** Preparar un solo árbol final de #170 sobre #169. Impedir una producción intermedia y revalidar controles y Previews del SHA que se vaya a integrar. Publicar en el proyecto titular de los dominios. Mantener desactivadas las nuevas opciones, la revisión, el entrenamiento y la eliminación automática. Tras un commit de esquema, mantener el bloqueo y corregir hacia delante sin perder retiradas. Cualquier acción productiva requiere una nueva decisión del propietario.

#### Scanner · remediación del NO-GO del 26 de diciembre de 2026 UTC

**Continúa el NO-GO.** Se mantuvieron los SHA aceptados de #169 y #170, sus cuatro Previews y la separación de #103. Este avance afecta al expediente operativo.

- **Custodia.** Se ensayó el cifrado portátil y la recuperación íntegra en memoria de los 96 objetos y su catálogo. Un lector separado verificó tamaños, huellas y referencias. El ensayo usó un solo equipo. Falta repetirlo con un custodio independiente autorizado. Las dos filas sin referencia tienen hashes distintos a los de los dos objetos sin vínculo. Conservarlos restringidos, sin asignarlos por descarte ni incorporarlos a revisión o entrenamiento.
- **Acceso anterior.** El ensayo en PostgreSQL 17 confirmó que impedir nuevas conexiones deja sesiones activas y que revocar un permiso compartido también afecta al sustituto. Se ensayaron permisos separados y el cierre de sesiones sintéticas. Antes de migrar, proteger la continuidad de Daily, Insights, Account Control, Beta y demás consumidores, cerrar las vías antiguas y acreditar que no quedan tareas, transacciones ni enlaces vigentes. El ensayo no certifica el cierre en Production.
- **Restauración.** Sigue pendiente restaurar y cotejar un respaldo físico real en aislamiento. La [restauración administrada](https://supabase.com/docs/guides/platform/clone-project) puede ejecutar tareas al arrancar y factura los recursos replicados. Exigir garantías previas de aislamiento, presupuesto confirmado y aprobación. Una copia lógica o un ensayo sintético cubren riesgos distintos.
- **Decisión.** No iniciar el corte hasta completar la custodia, resolver el tratamiento de las excepciones, verificar la restauración y autorizar una ventana controlada. Mantener las compuertas apagadas y la publicación conjunta pendiente de autorización expresa.

#### Scanner · Season 002 · 26 de diciembre de 2026 UTC

**NO-GO operativo.** El expediente interno `CAISSA-2027-SCANNER-RECOVERY-SEASON-002` amplía la evidencia sin cambiar los SHA de #169 y #170. #103 continúa separado.

- **Ejecutado localmente.** Se verificó un segundo lote de archivos cifrados, con el catálogo y los 96 objetos íntegros. Ambas copias siguen en el mismo equipo. Los dos objetos sin vínculo permanecen excluidos de atribución, revisión y entrenamiento.
- **Recuperación física sintética.** Un clúster PostgreSQL 17 se restauró desde una copia física con WAL. Se cotejaron tablas, permisos, políticas y páginas. Una retirada posterior al respaldo se reincorporó dos veces sin duplicar auditoría. La restauración administrada de un respaldo real sigue pendiente y requiere aislamiento de tareas y salidas antes del arranque.
- **Accesos.** Se revisó la procedencia de las versiones antiguas y se simuló el cierre por generaciones. Los ensayos de interfaz cubrieron operaciones de Play por invitación, separación de titulares en Insights y continuidad de cuotas de Account Control. Una retirada directa de la configuración heredada rompería dependencias. Falta validar la sustitución integrada y demostrar el rechazo efectivo de los accesos antiguos en una ventana autorizada.
- **Decisión.** Exigir custodia en otro dispositivo, recuperación real cotejada, cierre demostrado y ausencia de regresiones críticas antes de solicitar publicación conjunta. Mantener desactivadas las opciones nuevas. No se autorizaron gastos ni acciones de Production.

### Daily · evidencia histórica previa a la integración de #163

[Certificado Daily y plan de reversión](CAISSA_DAILY_163.md) · Se verificaron 1.418 casos Node y 443 de navegador. El anexo refleja 18 fallos de 306 casos adicionales que coinciden con la base publicada. PostgreSQL 17 y pg_cron recuperaron 100 vencimientos sin bloquear otro torneo. Se verificaron 599 partidas puntuadas y 1.198 participaciones sin duplicación. Avance, reversión y reaplicación se ensayaron exclusivamente en laboratorio. Las dos revisiones independientes corresponden al SHA final.

[Delta de Daily y certificación](https://github.com/elcriollito/TVLavin-Chess-Game2/compare/ca156d071304417875d04fdc561a25ec0571df17...0149ff0f414679868f28609bd698df3ce6823c1b) · [Certificación previa](https://github.com/elcriollito/TVLavin-Chess-Game2/blob/3b117818fe2222d069b16de0942c6e6cd787aaa2/docs/reports/CAISSA_DAILY_163.md). La certificación anterior a la integración se limitó al laboratorio.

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
