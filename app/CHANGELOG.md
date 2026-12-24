## [0.87.31](https://github.com/Wilfredery/SystemFact/compare/v0.87.30...v0.87.31) (2026-12-24)

### Features

* **ci:** escaneo de credenciales filtradas con gitleaks en CI (auditoría 2026-12-24, opción b). Nuevo job `secret-scan`, requerido por `ci-gate` y NO omitible en PRs solo de documentación (una credencial en un archivo de docs sigue siendo una fuga). Usa el BINARIO oficial de gitleaks 8.30.1 fijado por versión y verificado con sha256 antes de extraerlo (sin acción de terceros, sin secretos del repositorio); en PR escanea `base..head` y en push `before..sha` (solo el commit de cabeza si es rama nueva o force push), con `--redact`. Config `.gitleaks.toml` con las reglas por defecto y una allowlist mínima para dos falsos positivos observados en el historial completo (1199 commits, 0 credenciales reales). Subir la versión es un PR deliberado, revisado cada trimestre.

## [0.87.30](https://github.com/Wilfredery/SystemFact/compare/v0.87.29...v0.87.30) (2026-12-24)

### Bug Fixes

* **repo:** higiene de secretos (auditoría 2026-12-24): el `.gitignore` de la RAÍZ solo ignoraba unos pocos nombres de archivos de entorno (`.env`, `.env.local` y variantes `*.local`), así que un archivo de entorno de producción, de integración o de `vercel env pull` colocado en la raíz NO habría sido ignorado (el `.gitignore` de `app/` ya cubría todo `.env*` dentro de `app/`). La raíz ahora ignora `.env*` a cualquier profundidad con las mismas dos excepciones documentadas (las dos plantillas `.example`), más la carpeta `.vercel/` (`vercel env pull` escribe archivos de entorno locales dentro) y los archivos `*.pem`. Verificado: el remoto solo versiona las dos plantillas bajo `app/` (listado del árbol de GitHub, solo nombres). Sin cambio de código ni de runtime. También se rotó la clave de firma de los enlaces públicos de factura (v1 → v2) en Vercel: la clave anterior se eliminó y los enlaces firmados con ella responden 404.

## [0.87.29](https://github.com/Wilfredery/SystemFact/compare/v0.87.28...v0.87.29) (2026-12-24)

### Bug Fixes

* **venta:** los fallos de transporte de la impresora TCP ahora se traducen a un solo código del catálogo, `IMPRESION_NO_DISPONIBLE` ("No se pudo enviar el recibo a la impresora"), por decisión del dueño del 2026-12-24 sobre el hallazgo M6 de la auditoría (el catálogo único de errores, sin códigos ad hoc en los adaptadores). El adaptador `recibo80-tcp.ts` conserva sus cuatro códigos internos sin cambios (ni las guardas SSRF) y un mapper puro nuevo (`traducirErrorImpresionTcp`) es la frontera: cualquier fallo se convierte en ese código y el código y mensaje del adaptador nunca llegan al resultado, porque pueden contener datos del host. El adaptador sigue sin llamador en producción: el mapper queda como la frontera lista, sin cambio de comportamiento para el usuario.

## [0.87.28](https://github.com/Wilfredery/SystemFact/compare/v0.87.27...v0.87.28) (2026-12-24)

### Refactors

* **inventario, compra, cobros:** se quitó el teclado numérico en pantalla de los tres formularios (ajuste de inventario, compras y registro de pago), por decisión del dueño del 2026-12-24 ("Remove it everywhere like the POS"), igual que el POS el 2026-12-13. Los campos de cantidad, costo y monto siguen siendo entradas de texto con `inputMode="decimal"`, así que el teléfono muestra solo su propio teclado numérico. La validación al escribir no cambia (el `onChange` ya guardaba el texto tal cual y la validación sigue al enviar). Se eliminó el componente `NumericKeypad` porque ya nadie lo usa.

## [0.87.27](https://github.com/Wilfredery/SystemFact/compare/v0.87.26...v0.87.27) (2026-12-24)

### Bug Fixes

* **venta:** guardia en la base de datos para el monto recibido del pago (`odd/tasks/pago-monto-recibido-check.md`). La migración `20261224010000_pago_monto_recibido_cambio_check` agrega el CHECK `PAGO_montoRecibido_cambio_check`: una fila de `PAGO` solo puede tener `montoRecibido` si es un `COBRO`, `montoRecibido > 0` y `montoRecibido >= monto`; NULL siempre se acepta (reembolsos, cobros de crédito y filas anteriores). Es una segunda pared detrás de las validaciones de la aplicación, que no cambian. Es aditiva (no toca columnas, datos ni código de la app) y su reversa está documentada en el encabezado de la migración (`DROP CONSTRAINT IF EXISTS` más una migración de seguimiento o corrección del registro, porque el control de deriva no ve los CHECK). Evidencia en producción (solo lectura, 2026-12-24): 0 filas que la violen entre 226 pagos. Requiere el lanzador de migraciones privilegiado del dueño antes del despliegue.

## [0.87.26](https://github.com/Wilfredery/SystemFact/compare/v0.87.25...v0.87.26) (2026-12-23)

### Bug Fixes

* **venta:** el transporte TCP de impresora ya no reenvía un recibo tras una escritura completa (auditoría de opcionales 2026-12-24, ítem 1). El envío se da por bueno al vaciar la escritura (sin esperar el cierre del peer); un RST o timeout posterior no lo convierte en error ni prueba otra IP resuelta, y tras enviar el primer byte nunca se intenta otra dirección. La resolución DNS queda acotada por `timeoutConexionMs` (`TIMEOUT_CONEXION`), `permitirLoopback` se rechaza con `TARGET_BLOQUEADO` en producción y el timeout, el tope y el payload vacío se validan. El adaptador sigue sin llamador en producción. Tras escribir con éxito el socket se cierra de forma ordenada (FIN, drenando lo que la impresora responda y destruyendo al `close` o a más tardar tras ~1 s) en vez de destruirse al instante, para que un RST no descarte la cola de un recibo grande. `permitirLoopback` ahora solo se acepta con `NODE_ENV` exactamente `development` o `test` (cualquier otro valor, incluido indefinido, devuelve `TARGET_BLOQUEADO`). Se corrigió el comentario de `timeoutConexionMs`: DNS y conexión tienen temporizadores separados (peor caso ~2x).

## [0.87.25](https://github.com/Wilfredery/SystemFact/compare/v0.87.24...v0.87.25) (2026-12-23)

### Bug Fixes

* **venta:** accesibilidad de la pantalla del recibo 80mm y del control "Revocar enlace público" (auditoría de opcionales 2026-12-24, ítem 3). El recibo anuncia "Cargando recibo…" en una región `role="status"` siempre montada y el documento tiene nombre accesible ("Recibo de venta"); se quitó el estado `imprimiendo` del botón Imprimir (nunca se veía deshabilitado). El aviso de revocación vive en una región `role="status"` siempre montada (vacía hasta revocar), el diálogo se nombra por su título (`aria-labelledby`) y, tras revocar, el foco pasa al aviso en vez de perderse en el cuerpo de la página.

## [0.87.24](https://github.com/Wilfredery/SystemFact/compare/v0.87.23...v0.87.24) (2026-12-23)

### Bug Fixes

* **venta:** el QR del recibo con enlace público ahora se puede escanear con el teléfono y el aviso de revocación se nota (factura-pdf-qr S3, S7; prueba real en producción del 2026-12-24). En pantalla el QR se dibuja a 176 px con zona de silencio de 4 módulos (antes 96 px sin margen, unos 2.3 px por módulo); en papel (ESC/POS) el módulo pasa de 3 a 5 puntos, con tope para que el ancho nunca pase de 576 puntos. El enlace antiguo de la app conserva exactamente su dibujo y sus bytes. Tras "Revocar enlace público" se muestra un aviso verde, de tamaño normal y con `role="status"`: "Enlace público revocado. El QR de esta factura ya no descarga el PDF."; una factura ya revocada carga en ese mismo estado; nunca se imprime.

## [0.87.23](https://github.com/Wilfredery/SystemFact/compare/v0.87.22...v0.87.23) (2026-12-23)

### Bug Fixes

* **venta:** el PDF público de la factura ignora los cobros revertidos o no aplicados al mostrar el método de pago (factura-pdf-qr L10(c)). La lectura pública filtra ahora `tipo: "COBRO"` y `estado: "APLICADO"`; antes un cobro `REVERTIDO` podía alterar el método mostrado. La bandera `FACTURA_PDF_PUBLICO` sigue APAGADA, así que no hay ningún cambio visible para clientes. Prueba de integración contra la BD real con el rol de la app.

## [0.87.22](https://github.com/Wilfredery/SystemFact/compare/v0.87.21...v0.87.22) (2026-12-23)

### Features

* **venta:** un administrador puede revocar el enlace público del PDF de UNA factura (factura-pdf-qr T7, S7). En la pantalla autenticada `/venta/factura/<id>` aparece, solo para administradores y solo en pantalla (nunca al imprimir), el botón secundario "Revocar enlace público" con un paso de confirmación; tras revocar muestra "Enlace público revocado" y queda deshabilitado, y una factura ya revocada carga en ese estado. Servidor: `revocarEnlaceFacturaAction` y `consultarEstadoEnlaceFacturaAction` (`http/actions.enlace.ts`, `withTenantTransaction` con `suscripcion: "omitir"`: revocar un enlace es un control de privacidad que debe funcionar aun con la suscripción vencida y no mueve dinero, stock ni NCF). La autorización es SOLO ADMINISTRADOR y se aplica en el caso de uso, dentro de la transacción, con el rol leído de la base de datos (`ROLES_ADMIN_ONLY`, el mismo mecanismo de las demás acciones de administrador) ANTES de leer o escribir nada: un no administrador no escribe nada ni aprende nada; ocultar el botón nunca es el control. `factura-enlace-repository.ts` lee la factura por `id` + `empresaId` y guarda en la fila el `sucursalId` PROPIO de la factura (nunca el de quien revoca) con `createMany skipDuplicates`: revocar dos veces (o dos clics a la vez) es idempotente, nunca un error. Auditoría: una fila append-only (`ACTUALIZAR`, entidad `FacturaEnlace`, `valorNuevo` `{"enlacePublico":"REVOCADO"}`) en la misma transacción y solo cuando la revocación es nueva; no hace falta migración ni código nuevo en el catálogo de errores de venta (no encontrada reutiliza `FACTURA_NO_ENCONTRADA`; el rechazo reutiliza el código de transporte `NO_AUTORIZADO`). Efecto: `obtenerFacturaPublica` devuelve `{ ok: false }` para esa factura (404 genérico en `/f/*`) mientras el enlace de otra factura sigue funcionando; un PDF ya descargado no se puede retirar (S10). Pruebas: unitarias del caso de uso (administrador, no administrador con cero escrituras, no encontrada, idempotencia, auditoría una sola vez), de la acción y del componente (oculto para no administradores, confirmación, estado revocado, error, doble clic); integración contra la BD real con el rol de la app (fila con la sucursal de la factura, no administrador sin escrituras, idempotente y concurrente, otro tenant o sucursal = no encontrada, lectura pública antes y después) y E2E de recorrido autenticado.

## [0.87.21](https://github.com/Wilfredery/SystemFact/compare/v0.87.20...v0.87.21) (2026-12-23)

### Features

* **venta:** el QR del recibo de 80 mm apunta al enlace público firmado cuando la función está ENCENDIDA (factura-pdf-qr T6). Con la bandera `FACTURA_PDF_PUBLICO` apagada (producción hoy) NO cambia ningún recibo: mismo QR (`/venta/factura/<id>`), mismos bytes ESC/POS y mismo texto "Ver esta factura en la app:". Encendida y con claves válidas, `consultarFacturaParaImpresionAction` mina en el SERVIDOR `<origen canónico>/f/<segmento>` (nuevo campo opcional `enlaceQrPublico` del DTO; solo viaja la URL final, nunca la clave) usando `empresaId`/`sucursalId` del contexto del tenant y el id de la factura; cualquier problema (bandera apagada, clave mal configurada, origen ausente o inválido, error al firmar) da `null` y el recibo conserva el QR anterior, nunca un enlace sin firmar. `Recibo80Layout` lleva `qrEnlacePublico` para que HTML y ESC/POS elijan la misma leyenda: con el enlace público, "QR NO FISCAL" + "Descargar factura (PDF):" (en ESC/POS la leyenda va sobre el QR); con el anterior, el texto de siempre. Nueva variable de entorno de servidor `APP_PUBLIC_ORIGIN` (origen canónico, p. ej. `https://systemfact.vercel.app`; https, o http solo en localhost; sin ruta, query ni credenciales; documentada en el docblock de `lib/factura-enlace-config.ts`, el archivo de ejemplo de entorno no se toca). `cargarConfigEnlace` ahora expone `versionActual` para firmar siempre con la clave actual. Lista para ENCENDER la función (L12): (1) generar `FACTURA_LINK_KEY_<ID>` (>= 32 bytes aleatorios, base64url) y `FACTURA_LINK_KEY_VERSION` en Vercel; (2) definir `APP_PUBLIC_ORIGIN`; (3) el dueño crea la regla de rate limit del Vercel Firewall sobre `/f/*` (sugerido 20 req / 60 s por IP); (4) medir el arranque en frío del PDF en el plan real; (5) T7 (revocación admin + E2E de recorrido) enviado; (6) recién entonces `FACTURA_PDF_PUBLICO=true`. Pruebas: minter (flag apagado, clave mala, origen malo, URL verificable con `verificarSegmentoEnlace`), acción, layout, ESC/POS (bloque de almacenamiento `GS ( k` con enlace de ~90 caracteres) y pantalla HTML.

## [0.87.20](https://github.com/Wilfredery/SystemFact/compare/v0.87.19...v0.87.20) (2026-12-23)

### Features

* **venta:** ruta pública del PDF de factura (factura-pdf-qr T5b, detrás de la bandera `FACTURA_PDF_PUBLICO`, APAGADA por defecto: no cambia nada visible, todavía no hay ningún enlace público). `GET /f/<segmento>` (`app/src/app/f/[segmento]/route.ts`, runtime nodejs, `force-dynamic`): bandera apagada, claves mal configuradas, enlace inválido/falsificado/vencido/revocado, error o timeout de la BD y fallo del PDF devuelven el MISMO 404 genérico (mismo cuerpo, estado y cabeceras, con `no-store` y `noindex`; ninguna causa se distingue desde fuera, y un 500 nunca se filtra). Éxito: PDF generado DESPUÉS de cerrar la transacción, con `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment; filename="factura.pdf"` y sin cookies. Nunca se pasa `ahoraFallback` (reloj de la BD) y nunca se registra el segmento, la URL ni una clave: solo una línea JSON estructurada con un código cerrado. `lib/factura-enlace-config.ts`: cargador que nunca lanza; variables de entorno `FACTURA_PDF_PUBLICO` (solo la cadena exacta `true` la enciende), `FACTURA_LINK_KEY_VERSION` (id de la clave actual, `/^[a-z0-9]{1,8}$/`), `FACTURA_LINK_KEY_<ID en mayúsculas>` (secreto base64url de al menos 32 bytes) y opcional `FACTURA_LINK_KEY_PREVIOUS_VERSION` con su propia `FACTURA_LINK_KEY_<ID>` para rotar. Bandera encendida con clave ausente, corta o no decodificable = 404 genérico más un error estructurado sin secretos (S13c). `proxy.ts`: retorno temprano para `/f/` antes de cualquier llamada a Supabase (un visitante sin sesión llega a la ruta, una sesión abierta no se redirige, la CSP con nonce se mantiene). Smoke público de producción: `/f/garbage` y un segmento bien formado pero sin firma devuelven 404 con `no-store`/`noindex` y sin redirigir a `/login`. PRECONDICIÓN para encender la bandera: regla de rate limit del Vercel Firewall sobre `/f/*` (la configura el dueño) y medir el arranque en frío del PDF en el plan real.
* **legal:** política de privacidad v1.5 (vigente desde 2026-12-23) con la sección "9. Descarga pública de facturas por QR": cualquiera con el enlace impreso puede bajar el PDF durante 30 días; el PDF muestra datos fiscales de la empresa, líneas y totales, y nombre y RNC del cliente solo en facturas B01 a una empresa con RNC de 9 dígitos (si no, "Consumidor final"; nunca teléfono, dirección ni cédula); el enlace no está atado a la identidad del comprador y la empresa puede revocarlo; el comprador es titular de los datos; sin cookies ni rastreo. Los términos siguen en 1.4. Nota: subir la versión de la política manda a TODA persona usuaria de TODA empresa por la puerta de re-aceptación una vez.

## [0.87.19](https://github.com/Wilfredery/SystemFact/compare/v0.87.18...v0.87.19) (2026-12-23)

### Features

* **venta:** generador del PDF público de factura (factura-pdf-qr T5a, solo el constructor, sin ruta y sin cambio de runtime: nada lo importa todavía). `factura-publica-pdf.ts`: `generarPdfFacturaPublica(vista)` con pdfkit y Helvetica estándar (como el PDF de cierre de caja), A4, saltos de página automáticos con encabezado de tabla repetido (hasta 500 líneas), cliente o "Consumidor final", ITBIS por tasa, descuento, total, método de pago, las dos etiquetas obligatorias, fecha y hora de generación en America/Santo_Domingo y estado al generar. Montos desde cadenas Decimal (nunca number); caracteres fuera de WinAnsi se sustituyen por "?"; metadatos mínimos (título "Factura"). Pruebas unitarias sin base de datos que extraen el texto del PDF.

## [0.87.18](https://github.com/Wilfredery/SystemFact/compare/v0.87.17...v0.87.18) (2026-12-23)

### Features

* **venta:** lectura pública de factura por enlace firmado (factura-pdf-qr T4, solo application + infrastructure, sin ruta y sin cambio de runtime: nada lo importa todavía). `contexto-publico.ts`: `crearContextoPublico(empresaId, sucursalId)` con `usuarioId` centinela 0 (ninguna fila de USUARIO, igual al `COALESCE(...,'0')` de la política `PREFERENCIA_USUARIO`, la única que lee `app.current_usuario_id`) y `esAdmin=false`. `factura-publica-repository.ts` (único acceso Prisma): lectura con `select` explícito por `id AND empresaId AND sucursalId`, reloj de la BD (`now()`) y fila de revocación en la misma transacción; no lee saldo, cajero, autorizador ni costos. `obtener-factura-publica.ts`: verifica el segmento (sin BD si falla) → transacción con contexto público → validez S6 → datos del cliente → DTO; una sola forma de fallo `{ ok: false }` (sin oráculo). Pruebas unitarias (spy: cero llamadas a BD con enlace inválido) e integración contra BD real con el rol de la app (11): ruta feliz sin campos excluidos, cambio entre tenants/sucursales, ANULADA/CANCELADA, cliente anonimizado, empresa inactiva, revocada y vencida.

## [0.87.17](https://github.com/Wilfredery/SystemFact/compare/v0.87.16...v0.87.17) (2026-12-23)

### Features

* **venta:** dominio puro del enlace PDF público de factura (factura-pdf-qr T3, solo dominio, sin cambio de runtime: nada lo importa todavía). `factura-enlace.ts`: segmento firmado `<v>.<empresa>.<sucursal>.<factura>.<mac>` con HMAC-SHA256 y verificación estricta (largo máximo, 5 partes, ids canónicos, MAC de 43 caracteres, `timingSafeEqual`, forma única de fallo, claves < 32 bytes = no encontrada). `factura-enlace-validez.ts`: vigencia de 30 días (`DIAS_VIGENCIA_ENLACE`) y reglas de lectura fail-closed. `factura-publica.ts`: decisión de datos del cliente (solo B01 con RNC de 9 dígitos), cliente anonimizado (reusa `ANONIMIZADO_CAMPO`) y DTO público por lista blanca con límite de 500 líneas y etiquetas obligatorias. Pruebas unitarias sin base de datos.

## [0.87.16](https://github.com/Wilfredery/SystemFact/compare/v0.87.15...v0.87.16) (2026-12-23)

### Features

* **venta:** `FACTURA_ENLACE_REVOCADO` (factura-pdf-qr T2, diseño aprobado por Judgment Day): tabla insert-only que registra la revocación admin del enlace PDF público de una factura (PK `facturaId` = revocar dos veces es idempotente). RLS ENABLE+FORCE con políticas SELECT e INSERT por empresa + disyunción de sucursal (igual que `FACTURA`); el INSERT exige además que la factura exista en esa misma empresa y sucursal (subconsulta con columnas de la fila calificadas: sin calificar, Postgres las ligaba al alias `f` y el chequeo era una tautología; lo cazó la prueba de integración con GUC de sucursal vacío). `UPDATE`/`DELETE` revocados al rol de la app y bloqueados por trigger (`ENLACE_REVOCADO_INMUTABLE`, `search_path` fijado). Sin cambio de runtime todavía: ninguna ruta pública ni código lee esta tabla. Pruebas de integración contra BD real (14): aislamiento entre tenants, factura de otra empresa/sucursal, rol de sucursal fija, PK, inmutabilidad (rol app y superusuario), RLS forzado, políticas y privilegios.

## [0.87.15](https://github.com/Wilfredery/SystemFact/compare/v0.87.14...v0.87.15) (2026-12-23)

### Bug Fixes

* **venta:** endurecimiento del recibo 80mm y su QR (auditoría 2026-12-23: M1, M3, M4, L1): el QR ahora dice en texto visible `QR NO FISCAL` en ambos carriles (pantalla/HTML y papel ESC/POS, línea previa al QR), el nivel de corrección de errores del QR se fija en `M` de forma explícita en HTML (`level="M"`) y en ESC/POS (`GS ( k` función 69), y el codificador ESC/POS ya no deja pasar bytes de control (`< 0x20` y `0x7F`) desde texto controlado por el usuario —por ejemplo un nombre de producto con `ESC`/`GS`— sino que los imprime como espacio, cerrando la inyección de comandos de impresora. Pruebas RED→GREEN en `recibo80-escpos.test.ts` y `recibo80-print.spec.tsx`.

## [0.87.14](https://github.com/Wilfredery/SystemFact/compare/v0.87.13...v0.87.14) (2026-12-23)

### Bug Fixes

* **venta:** hardening slice C2 (auditoría 2026-12-13, S9, diseño D9 — KEEP confirmado por las dos rondas de Judgment Day): `cancelarVentaConfirmada` toma el ancla global de locks en el orden documentado — la lectura `FOR UPDATE` de la `FACTURA` VIGENTE (`leerFacturaVigenteDeVentaEnTx`) ocurre ANTES del flip guardado `CONFIRMADA → CANCELADA` (`cancelarVentaConfirmadaEnTx`), alineando la cancelación con el ancla `FACTURA → EMPRESA → INVENTARIO` que usan devolución, cobro y reembolso (`crear-devolucion.ts:284-294`); el flip-primero era la única inversión VENTA→FACTURA en un camino de dinero (el cancel esperaba el lock de la factura YA con la fila VENTA bloqueada en escritura). Comportamiento idéntico observado: una `FACTURA` no VIGENTE corta con el mismo `CONCURRENCIA_CONFLICTO` y cero escrituras (el flip ni corre), y el guard cero-filas del flip perdido aborta bajo el lock de la FACTURA sin escribir nada; todo lo demás (anulación, líneas, NCs previas, reposición neta, auditorías) conserva su orden, y la ruta borrador queda intacta. También se corrige el docblock contradictorio de `devolucion-repository.ts` (decía `EMPRESA → INVENTARIO → FACTURA`; el ancla real es `FACTURA → EMPRESA → INVENTARIO`, con puntero al ancla de código en `crear-devolucion.ts`). Pruebas: unit RED→GREEN del orden de llamada y del corte pre-flip sin flip (`venta-service.test.ts`, 35/35); suite nueva de dos transacciones contra BD real (`cancelar-vs-devolucion-lockorder.integration.test.ts`, 3/3, harness de `devolucion-concurrency`): el cancel estacionado tras el lock de FACTURA NO sostiene `RowExclusiveLock` en VENTA (ROJO verificado contra el código anterior: el lock aparecía), completa sin deadlock con estado final correcto (venta CANCELADA, factura ANULADA, reposición y ambas auditorías exactas); FACTURA no VIGENTE → `CONCURRENCIA_CONFLICTO` con ceros (stock, movimientos y auditoría intactos); y cancel + `crearDevolucion` reales sobre la misma factura se serializan en el ancla FACTURA sin deadlock en ambos órdenes de liberación (devolución primero: NC VIGENTE + reposición neta 6; cancel primero: `FACTURA_NO_VIGENTE` a cero escrituras + reposición 10).

## [0.87.13](https://github.com/Wilfredery/SystemFact/compare/v0.87.12...v0.87.13) (2026-12-23)

### Bug Fixes

* **auth:** hardening slice C4 (auditoría 2026-12-13, S14/S16, diseños D15/D16 revisados en la ronda 3 de Judgment Day): el `logoutAction` comprueba el origen ANTES de tocar estado —el header `Origin` de la petición (alternativa `Referer`) se compara por HOST contra el host de la petición en el helper puro nuevo `modules/auth/domain/logout-origin.ts`; ambos headers ausentes se permiten (espeja el chequeo nativo de Next para Server Actions), el `Origin: null` literal se RECHAZA, y un origen presente distinto no cierra la sesión ni escribe nada —solo redirige a `/login`; same-origin se comporta exactamente como antes. El ciclo `/login` ↔ `/dashboard` de un usuario autenticado pero no activo se cierra con la resolución TRIESTADO de sesión (`resolverEstadoSesionTenant` en `tenant-runtime.ts`: contexto activo | `inactivo_mapeado` llevando `empresaId`/`usuarioId` | `irresoluble` para sesión de Auth sin USUARIO mapeado/resoluble; sin sesión sigue siendo `null`; `getCurrentTenantHeader` delega y conserva su contrato `TenantHeaderCtx | null` para sus once consumidores). El layout `(app)` redirige los dos estados autenticados-no-activos (solo ellos; sin sesión sigue a `/login`) a la ruta GET nueva `/sesion-invalida` —camino PROTEGIDO: no entra en `PUBLIC_PATHS` y no vive bajo `/login`, por lo que pasa por el passthrough del proxy (`proxy.ts` sin cambios) y el rebote público no puede dispararse. El handler re-resuelve primero: un usuario ACTIVO va a `/dashboard` sin sign-out (un GET nunca puede ser un logout-CSRF); inactivo/irresoluble firma out, escribe la limpieza de las cookies `sb-*` del request AUNQUE `signOut()` lance, fija `Cache-Control: no-store` y redirige a `/login` en un solo salto; la fila LOGOUT de auditoría se registra solo para el caso mapeado inactivo (path existente `registrarAuditoriaSesion`) —el irresoluble no tiene usuario atribuible: cero escrituras. Pruebas: unit del helper y del cableado de la acción (los 4 casos del diseño), del resolver triestado, del handler de ruta (6 casos) y del layout (nuevos pines de redirección); journey `e2e/sesion-invalida.spec.ts` (viaja como `E2E-gestion-objetivo`, semilla/restauración SQL de superuser sin DELETE) asevera en (a) usuario inactivo mapeado y (b) sesión sin USUARIO mapeado: llegada a `/login` sin ciclo, cookies limpiadas, fila LOGOUT presente en (a) y ausente en (b), y cero violaciones CSP. D17 (sufijo de imágenes del matcher del proxy) sigue descartado: sin código.
## [0.87.12](https://github.com/Wilfredery/SystemFact/compare/v0.87.11...v0.87.12) (2026-12-23)

### Bug Fixes

* **tenant:** hardening slice C1 (auditoría 2026-12-13, S8, diseño D8 revisado en ronda 3): las seis ventanas de lectura ampliada (widen) inline duplicadas se deduplican sobre el helper compartido `tenant/infrastructure/widen-sucursal-guc.ts` — `venta-repository.ts` (correlativo FACTURA), `inventario-repository.ts` (`stockTotalEmpresaEnTx`), `pago-repository.ts` (pre-chequeo de idempotencia), `compra-repository.ts` (correlativo CMP), `consultar-auditoria.repository.ts` (`enVentanaEmpresa`) y `recibo.repository.ts` (correlativo de recibo) ahora envuelven su lectura con `conSucursalAmpliadaEnTx`; en los tres asignadores de correlativo el lock `EMPRESA ... FOR UPDATE` queda inline exactamente como estaba y el `UPDATE/INSERT` ramal del llamador sigue ocurriendo después del restore (la ventana de GUC vacío es solo lectura: la función no emite ninguna escritura). El helper acepta ahora `{ sucursalId }` como objetivo de restauración (los asignadores solo tienen el número de sucursal, no el ctx completo — cambio de tipo hacia atrás compatible). `repo-sucursal.ts` (`liberarSucursalActivaEnTx`/`activarSucursalEnTx`, primitivas de cambio de sucursal que NO restauran a propósito) y `devolucion/**` quedan excluidos por decisión de Judgment Day. Comportamiento equivalente, no byte a byte ante doble fallo: el helper re-lanza el error de lectura en lugar del error de restauración (aceptado en el diseño); el restore sigue en `finally`. Pruebas: pins unitarios nuevos del orden lock → clear → lectura → restore y del restore ante lectura fallida (`venta-repository.test.ts`, `pago-repository.test.ts`, `recibo.repository.test.ts`, `compra-repository.test.ts` vía `confirmarCompraEnTx`) más el pin existente de la ventana en `consultar-auditoria.repository.test.ts`; suites de integración de las rutas calientes (venta lifecycle/cancelar-vs-devolucion, correlativo, stock, cobro/recibo, compra, auditoría, sucursal-activar) verdes.

## [0.87.11](https://github.com/Wilfredery/SystemFact/compare/v0.87.10...v0.87.11) (2026-12-23)

### Bug Fixes

* **tenant:** hardening slice C3 (auditoría 2026-12-13, S13/S18, diseño D12/D13/D14a): `guardarTasasItbis` toma el lock de la fila `EMPRESA` (`FOR UPDATE`, helper compartido nuevo `tenant/infrastructure/empresa-lock.ts`, sin importar el repositorio de devolución — ADR-013) ANTES de leer la ventana actual: dos primeras guardas concurrentes ya no pueden leer ambas `null` e insertar dos ventanas abiertas (no existe único de ventana-única; el único compuesto es `(empresaId, clave, vigenciaInicio)`). `cambiarEstadoSucursal` ancla arriba con `FOR NO KEY UPDATE` sobre `EMPRESA` — el conteo `ULTIMA_ACTIVA` corría sin lock y dos desactivaciones concurrentes de las últimas dos sucursales activas pasaban ambas; el modo `NO KEY UPDATE` serializa desactivaciones entre sí y con los `FOR UPDATE` de cobro/confirmación sin cycle con los `FOR KEY SHARE` de las FK (audit, PAGO, USUARIO) — las variantes SUCURSAL-set y EMPRESA `FOR UPDATE` quedaron rechazadas por Judgment Day. `reemplazarRolesEnTx` valida antes de escribir: el `usuarioId` objetivo debe ser de la empresa (el pin real — `empresaId` se recibía e ignoraba en el createMany) y cada `rolId` existe Y está `activo` en el catálogo global `ROL` (que no tiene `empresaId`); el rechazo es un error de negocio tipado (`USUARIO_FORANEO`/`ROL_NO_VALIDO`), y `usuariorol_isolation` queda de respaldo. Pruebas: dos transacciones reales con marca de tiempo distinta (`itbis-primera-ventana.integration.test.ts`, `sucursal-ultima-activa-race.integration.test.ts` — incluida la carrera ULTIMA_ACTIVA y las carreras contra `moverUsuarioDeSucursal`/`cambiarSucursalActiva` sin deadlock; `usuario-roles-pinning.integration.test.ts`) + unit RED→GREEN; suites vecinas `sucursal-activar`, `devolucion-concurrency`, `venta-lifecycle`, `config-tasas-edit` verde.
* **compra:** `cancelarCompra` añade el guard de sucursal explícito con el código estable `COMPRA_SUCURSAL_INVALIDA` antes de cualquier escritura de estado (diseño D11, S12 — defensa en profundidad: hoy la RLS oculta la fila de otra sucursal y llega como `COMPRA_NO_ENCONTRADA`); el mensaje del catálogo se reescribe neutral a la operación (decía «solo puede recibirse», ilegible para cancelar) y pasa a «la acción solo puede realizarse en su propia sucursal». Prueba unitaria con repositorio simulado + integración con lectura ampliada (`compra-cancelar-guard.integration.test.ts`): rechazo tipado, cero escrituras, sin fila de auditoría.
* **reportes:** `estadoInventarioEnTx` (dashboard) fija el join de `PRODUCTO` a la empresa de la sucursal (`p."empresaId" = s."empresaId"`, diseño D14b, S18 — la RLS ya ocultaba la fila foránea; el pin explícito es defensa en profundidad sobre el patrón multi-tenant de todo join). Prueba estructural en `dashboard-repository.test.ts` + `reportes-dashboard.integration.test.ts` verde.

## [0.87.10](https://github.com/Wilfredery/SystemFact/compare/v0.87.9...v0.87.10) (2026-12-23)

### Bug Fixes

* **tenant:** hardening slice C5 (auditoría 2026-12-13, S10, diseño D10): la página `/administracion` resuelve el gate `puedeVer` ANTES de leer la pestaña — el `Promise.all` anterior disparaba la acción de lectura (`listarUsuarios`/`listarSucursales`/`listarRoles`/`consultarConfiguracion`) incluso cuando el permiso negaba; un llamador denegado ya no paga ninguna ronda de datos, y el costo aceptado es una ronda secuencial extra (gate→lectura) en cargas autorizadas. Pruebas de la ruta afirman cero lecturas con el gate denegado o la sonda de permisos fallida, y una sola lectura para el usuario autorizado.
* **inventario:** `ajustarInventario` valida la magnitud del delta SIN redondear (S15a/D18): `delta.abs().toFixed(3)` convertía un delta de 4 decimales (`0.0005`, `1e-4`) en uno válido para los llamadores no-HTTP; ahora se rechaza cuando la magnitud no coincide con su propio `toDecimalPlaces(3)` (error estable `CANTIDAD_INVALIDA`, sin acceso a BD) y el Decimal pasa intacto al repositorio; `0.125` (3 decimales exactos) sigue aceptándose. Pruebas unitarias RED→GREEN en `ajustar-inventario.test.ts`.
* **reportes:** `rellenarAlnum` (DGII 606/607/608) mide y rellena por BYTES UTF-8 (`TextEncoder`, global de Node — el folder dominio sigue puro) en lugar de la longitud UTF-16 (S15b/D19): un valor multibyte que cabía en caracteres pero desbordaba la columna en bytes (6 × `Ñ` = 12 bytes en ancho 11) ahora se rechaza con `REPORTE_DGII_ANCHO_EXCEDIDO`, y el relleno completa `longitud` bytes exactos (`Á` gana 9 espacios, no 10); los campos ASCII quedan byte a byte idénticos. Pruebas unitarias RED→GREEN en `formato.test.ts`.
## [0.87.9](https://github.com/Wilfredery/SystemFact/compare/v0.87.8...v0.87.9) (2026-12-23)

### Bug Fixes

* **seguridad:** hardening slice B3 (auditoría 2026-12-13, S5/S6): la migración `20261223140000_suscripcion_bootstrap_scope` reescribe el cuerpo de `systemfact_suscripcion_empresa_insert()` (trigger `empresa_crea_suscripcion`, AFTER INSERT ON EMPRESA) para que capture el valor previo de `app.is_bootstrap`, lo fije a `'true'` solo alrededor del INSERT de `SUSCRIPCION` y lo restaure a `COALESCE(v_prev, '')` después — antes, toda sentencia posterior de la transacción insertora corría como bootstrap; el aprovisionamiento (`provision-empresa.ts`) conserva su propia bandera y la definición del trigger no cambia. Prueba de integración contra la BD real (`suscripcion-bootstrap-scope.integration.test.ts`, RED→GREEN) afirma los tres escenarios: llamada sin bandera vuelve a no-bootstrap con la fila `PRUEBA` creada, llamada con bandera la conserva, y el rol menos privilegiado sigue sin poder escribir el libro sin la bandera. Decisiones registradas en `odd/tasks/security-audit-2026-12-13-fixes.md`: D6 (búsqueda SECURITY DEFINER de las banderas GUC) aplazada con su desencadenante de revisión; D7 (lecturas empresa-wide de factura/boleta por clave única) queda por diseño; D17 (sufijo de imágenes en el matcher del proxy) se descarta porque esas peticiones nunca llegan a una ruta protegida ni al layout `(app)`.

## [0.87.8](https://github.com/Wilfredery/SystemFact/compare/v0.87.7...v0.87.8) (2026-12-23)

### Bug Fixes

* **seguridad:** hardening slice B2 (auditoría 2026-12-13, S2/S3/S4): la migración `20261223130000_audit_select_and_movinventario_appendonly` recrea `audit_select` para que las filas de auditoría con `sucursalId IS NULL` (LOGIN/LOGOUT y acciones de empresa) solo sean visibles con `app.current_es_admin = 'true'` — una sesión fijada a una sucursal sin rol admin ya no lee el historial de acceso de toda la empresa; la escapatoria empresa-wide (GUC de sucursal vacío) se conserva; `movinventario_isolation` (`FOR ALL`) se reemplaza por `movinventario_select` + `movinventario_insert` con el predicado de sucursal en el `WITH CHECK` (semántica del slice B1), y el trigger statement-level `movimiento_inventario_appendonly` convierte cualquier UPDATE/DELETE en el error explícito `MOVIMIENTO_INVENTARIO_INMUTABLE` (función endurecida con `search_path = ''`); `verify-rls.ts` afirma el trigger, la forma de las dos políticas y el gate de `audit_select`; prueba de integración de comportamiento y forma (10/10); el probe `stock-shape.probe.ts` envuelve su limpieza de movimientos dentro de la transacción que deshabilita y re-habilita el trigger.

## [0.87.7](https://github.com/Wilfredery/SystemFact/compare/v0.87.6...v0.87.7) (2026-12-23)

### Bug Fixes

* **seguridad:** hardening slice B1 (auditoría 2026-12-13, S2): la migración `20261223120000_rls_withcheck_sucursal` replica el predicado de sucursal del `USING` en el `WITH CHECK` de `inventario_isolation`, `detalleventa_isolation`, `detallemnc_isolation` y `detallecompra_isolation` (antes el `WITH CHECK` anclaba solo la empresa: una sesión fijada a una sucursal podía insertar filas de una sucursal hermana); la escapatoria de GUC vacío (contexto empresa-wide de aprovisionamiento) se conserva; `verify-rls.ts` afirma los tokens semánticos de las cuatro políticas y el trigger `usuario_login_flow_column_guard`; prueba de integración de forma y comportamiento (inserción/actualización foráneas rechazadas, propias permitidas). `MOVIMIENTO_INVENTARIO` queda en el slice B2.

## [0.87.6](https://github.com/Wilfredery/SystemFact/compare/v0.87.5...v0.87.6) (2026-12-23)

### Chores

* **repo:** versiona los artboards de diseño ya implementados (`design/cobros-header/`, `design/factura-print-80mm/`) e ignora en `.gitignore` los artefactos locales de trabajo (`.unslop-anything/`, `/Factura/`, `/fix/`). Sin cambios en `app/`: sin deploy.

## [0.87.5](https://github.com/Wilfredery/SystemFact/compare/v0.87.4...v0.87.5) (2026-12-23)

### Bug Fixes

* **ci:** elimina el binding sin uso `manifestBase` en `versionIncreased` del guardián de version bump (`app/tools/scripts/check-version-bump.mjs`); sin cambio de comportamiento (59 pruebas del guardián en verde) y sin advertencia de lint. Solo CI: sin deploy.

## [0.87.4](https://github.com/Wilfredery/SystemFact/compare/v0.87.3...v0.87.4) (2026-12-22)

### Bug Fixes

* **auth:** el gate del proxy verifica el JWT localmente con `getClaims()` (JWKS ES256 cacheado) en rutas protegidas y conserva `getUser()` en `/login` para romper el ciclo de sesión revocada (Judgment Day ronda 1: JD-A-001/JD-B-001 verificados); un error o throw de `getClaims()` falla cerrado a `/login`; pruebas de la división por ruta (20/20) y viaje E2E de sesión revocada con cookies limpiadas y sin violaciones CSP.

## [0.87.3](https://github.com/Wilfredery/SystemFact/compare/v0.87.2...v0.87.3) (2026-12-22)

### Bug Fixes

* **ci:** `timeout-minutes` por job y `persist-credentials: false` en cada checkout; `issues: write` de prod-smoke acotado a su job; cachés de Playwright, `.next/cache` y atajo docs-only (job `changes` + allowlist del juez `ci-gate-decision.mjs`, 42 pruebas); job `dependency-review` (action v5.0.1 pineada, `fail-on-severity: high`, solo PR) en el gate; repo en squash-only, borra rama al mergear y exige SHA pinning. Sin cambios de app.

## [0.87.2](https://github.com/Wilfredery/SystemFact/compare/v0.87.1...v0.87.2) (2026-12-22)

### Bug Fixes

* **ui:** visible focus ring on the inventory links and the shared dialog/menu popups; the non-focusable menu positioner no longer strips an outline; the error panels say what failed and the next step instead of "Algo salió mal". The functional HSV hue slider keeps its gradient (owner-approved color picker) with an explicit inline ignore.

## [0.87.1](https://github.com/Wilfredery/SystemFact/compare/v0.87.0...v0.87.1) (2026-12-22)

### Bug Fixes

* **ci:** se elimina `release-please-config.json`, retirado el 2026-12-11 y sin lectores; el guardián de commits convencionales ya no lo menciona en comentarios ni en su texto de ayuda (lista de tipos sin cambios).

## [0.87.0](https://github.com/Wilfredery/SystemFact/compare/v0.86.0...v0.87.0) (2026-12-21)

### Features

* **venta/cobros:** CAMBIO en el recibo 80mm — el POS captura el monto recibido en el paso de confirmación (diálogo por borrador, captura NUNCA en el carrito), guardia PRE-CONSUMO tipada `CAMBIO_INVALIDO` (código nuevo del catálogo, censo 32), `Pago.montoRecibido Decimal(12,2)?` en migración propia, cambio DERIVADO con `calcularCambio` (decimal.js, jamás materializado) impreso solo si > 0, lectura fail-closed del Pago CONTADO COBRO. Reversión deliberada de R-V22/R-V15 con lista completa de documentos. Reversión de reembolsos/cobros de crédito intacta. Diseño aprobado por Judgment Day (2 críticos corregidos y verificados). Reversión de contrato de Venta Confirm — el payload puede llevar `montoRecibido` opcional.

## [0.86.0](https://github.com/Wilfredery/SystemFact/compare/v0.85.0...v0.86.0) (2026-12-21)

### Features

* **venta:** fase 2 rebanada 1 del carril 80mm — transporte TCP `enviarReciboEscposTcp` con guardas SSRF endurecidas (JD-A-007): DNS de una pasada con fijación de IP (anti-rebinding), bloqueo de loopback/metadata/multicast, **accept LAN-only** (RFC 1918 / ULA), lista de puertos (9100), tope de payload; fiabilidad: reintento por dirección y éxito = escritura completa (las impresoras ESC/POS cierran apenas reciben). 31 pruebas contra sockets locales reales. Sin superficie de ajustes hasta tener impresora de red real (Log L9).

## [0.85.0](https://github.com/Wilfredery/SystemFact/compare/v0.84.16...v0.85.0) (2026-12-21)

### Features

* **venta:** carril de impresión térmica 80mm para facturas B01/B02 (254-06, sin artefactos e-CF): modelo puro `Recibo80Layout` en `modules/venta/domain/` con marcadores de tasa data-driven y banners de estado CANCELADA/ANULADA; renderizador HTML (ruta `/venta/recibo80/[facturaId]` con su propia CSS de impresión `@page` 80mm y QR **no fiscal** al detalle de la factura, decisión del dueño 2026-12-21) y renderizador de bytes ESC/POS con emulador virtual (`tools/recibo80-emulador.ts`), ambos consumen el MISMO layout — cero matemática fiscal duplicada. Lectura aditiva del DTO de impresión (`Producto.codigo`, método de pago de los pagos persistidos; sin migración, sin CAMBIO). La pantalla de factura existente no cambia (16 pruebas de regresión en verde). Pendiente Phase 2: transporte TCP con guardas SSRF (odd/tasks/factura-print-80mm.md L7/L8).

## [0.84.16](https://github.com/Wilfredery/SystemFact/compare/v0.84.15...v0.84.16) (2026-12-19)

### Code Refactoring

* **tenant:** `AdministracionScreen.tsx` pasa de 1279 a 474 líneas — los diálogos y tablas (acción de usuario, usuarios con sus acciones, sucursal, sucursales, empresas, roles) y el panel de configuración, junto con las constantes y los tipos compartidos, se mueven tal cual a `ui/administracion/`, sin cambio de marcado, clases ni comportamiento; el archivo de entrada conserva `AdministracionScreen` y reexporta los tipos públicos (`UsuariosInicial`, `SucursalesInicial`, `ConfiguracionInicial`, `RolesInicial`), así que ningún importador cambia. Mismas 43 suites / 665 pruebas antes y después, `tsc` limpio y 3 avisos de lint (igual que antes) (odd/tasks/refactor-optimizacion-r2.md R2-9).

## [0.84.15](https://github.com/Wilfredery/SystemFact/compare/v0.84.14...v0.84.15) (2026-12-19)

### Bug Fixes

* **db:** se fija `search_path = public, pg_temp` en las cuatro funciones de guarda (trigger) que el linter de Supabase marcaba como `function_search_path_mutable` — `usuario_login_flow_column_guard`, `empresa_activa_guard`, `empresa_codigo_immutable` y `usuario_nombre_prefijo_guard`. Son plpgsql `SECURITY INVOKER` que solo usan funciones de `pg_catalog`, columnas `NEW`/`OLD` y `public."EMPRESA"`, así que no cambia ninguna resolución de nombres; solo impide que un `search_path` de sesión manipulado las redirija. Migración aditiva e idempotente (`ALTER FUNCTION ... SET`), probada sobre una base nueva con las 47 migraciones y con la guarda de drift en verde; debe aplicarse a producción con el lanzador de migraciones (odd/tasks/refactor-optimizacion-r2.md R2-5).

## [0.84.14](https://github.com/Wilfredery/SystemFact/compare/v0.84.13...v0.84.14) (2026-12-19)

### Code Refactoring

* **cobros:** `CxcBoardScreen.tsx` pasa de 982 a 393 líneas — los subcomponentes (resumen, próximas a vencer, filtro de vistas, secciones y filas de cobro, reimpresor de recibo) y las constantes compartidas se mueven tal cual a `ui/cxc-board/`, sin cambio de marcado, clases, `data-testid` ni comportamiento; la entrada pública (`CxcBoardScreen`, `CxcBoardScreenProps`) y el efecto de montaje único con su `eslint-disable` quedan donde estaban, y ningún importador cambia. Mismas 22 suites / 234 pruebas antes y después, `tsc` limpio y 3 avisos de lint (igual que antes). Los repositorios de inventario y de saldo CxC no se dividen: son código de dinero/stock y el corte no tiene beneficio medido (odd/tasks/refactor-optimizacion.md B8).

## [0.84.13](https://github.com/Wilfredery/SystemFact/compare/v0.84.12...v0.84.13) (2026-12-19)

### Code Refactoring

* **lint:** se limpian cuatro avisos reales del linter sin cambio de comportamiento — la constante `SUPERFICIE_ATENUADA` y la variable `accentRgb` sin uso en el panel de color de la empresa, una directiva `eslint-disable` obsoleta en `csv-writer.ts` y una variable `container` sin uso en una prueba del POS; los avisos pasan de 7 a 3 (dos en artefactos de cobertura generados y uno en la guarda de versión de CI, que se deja a propósito). Se omite quitar las directivas `"use client"` sin interactividad: no ahorran nada porque todos sus importadores ya son cliente (odd/tasks/refactor-optimizacion.md B9).

## [0.84.12](https://github.com/Wilfredery/SystemFact/compare/v0.84.11...v0.84.12) (2026-12-19)

### Build System

* **ci:** nueva guarda de drift entre migraciones y `schema.prisma` — el job de integración, tras aplicar las migraciones, ejecuta `pnpm check:schema-drift` (`prisma migrate diff --script`) y falla ante cualquier sentencia fuera de la lista permitida (`app/tools/ci/schema-drift.ts`; la única permitida son los dos defaults conocidos de `PRODUCTO`). Tres índices declarados en el schema estuvieron diez días sin migración porque nada comparaba ambos. Con prueba unitaria (6 casos) y comprobada de punta a punta en una base de prueba: limpia sale 0, con un índice menos sale 1 y lo nombra (odd/tasks/refactor-optimizacion.md).

## [0.84.11](https://github.com/Wilfredery/SystemFact/compare/v0.84.10...v0.84.11) (2026-12-19)

### Performance Improvements

* **db:** tres índices de facturación que `schema.prisma` ya declaraba y ninguna migración creaba — `SUSCRIPCION (empresaId, closedAt)`, `SOLICITUD_CANCELACION (empresaId)` (la tabla no tenía ningún índice) y `CONFIGURACION_PLATAFORMA (clave, vigenciaHasta)` —, aditivos con `IF NOT EXISTS`; revisados por Judgment Day (dos jueces ciegos, SEGURO) y comprobados en una base de prueba: las 46 migraciones aplican, los tres índices existen y el único drift que queda son los dos defaults conocidos de `PRODUCTO`. Debe aplicarse a producción con el lanzador de migraciones (odd/tasks/refactor-optimizacion.md).

## [0.84.10](https://github.com/Wilfredery/SystemFact/compare/v0.84.9...v0.84.10) (2026-12-19)

### Code Refactoring

* **ncf,reportes,venta,cobros:** se retiran cuatro símbolos muertos y se dejan de exportar dos constantes internas en zonas fiscales, tras revisión Judgment Day (dos jueces ciegos independientes: SEGURO en los seis puntos) — `esRangoAgotado` (el agotamiento de rango se aplica y prueba en `consumir-ncf.ts` con `NCF_AGOTADA`), `TIPO_RETENCION_ISR_POR_DEFECTO` (el default se aplica en `derivarTipoRetencionISR`), `leerFacturaDeVentaConfirmadaEnTx` (delegador sin llamadores), y se vuelven privadas `ESTADOS_COMPRA_606` y `DIAS_VENTANA_PROXIMAS_A_VENCER`; sin cambio de comportamiento (odd/tasks/refactor-optimizacion.md B7).

## [0.84.9](https://github.com/Wilfredery/SystemFact/compare/v0.84.8...v0.84.9) (2026-12-19)

### Code Refactoring

* **tenant:** la consulta de autorización por rol `tieneRolPermitidoEnTx` pasa de ocho copias (venta, compra, cliente, producto, proveedor, categoría, inventario y tenant) a una única implementación en `tenant/infrastructure/roles-usuario.ts`; cada repositorio la re-exporta, así que ninguna ruta de importación ni mock de prueba cambia. Misma consulta (`id` + `empresaId`, usuario desconocido niega), sin cambio de comportamiento; verificada con las 9 suites de integración sobre Postgres real, idénticas antes y después (odd/tasks/refactor-optimizacion.md B5).

## [0.84.8](https://github.com/Wilfredery/SystemFact/compare/v0.84.7...v0.84.8) (2026-12-19)

### Code Refactoring

* **tenant,categoria,producto,proveedor:** el grupo de roles «solo Administrador» (`ROLES_ADMIN_ONLY`) se define una única vez en `tenant/domain/grupos-de-roles.ts` (módulo puro) y los `http/shared.ts` de tenant, categoría, producto y proveedor lo re-exportan en lugar de repetir la lista; mismo valor, sin cambio de comportamiento ni de autorización (odd/tasks/refactor-optimizacion.md B6). Los `resolverCtx` por módulo se dejan a propósito: son cuatro líneas y cada módulo los simula en sus pruebas.

## [0.84.7](https://github.com/Wilfredery/SystemFact/compare/v0.84.6...v0.84.7) (2026-12-19)

### Code Refactoring

* **venta,producto,reportes:** se eliminan dos símbolos muertos confirmados por grep y knip (`ALL_GUARDADO_ERROR_CODES`, `esProductoExento`) y se dejan de exportar tres helpers que solo se usan dentro de su archivo (`messageForVentaGuardado`, `resolverEstadoProducto`, `resumenAPagina`); sin cambio de comportamiento. Se omiten a propósito los símbolos de NCF, DGII y saldo CxC (zonas que requieren revisión de dominio) y `src/lib/utils.ts` (alias de shadcn) (odd/tasks/refactor-optimizacion.md B7).

## [0.84.6](https://github.com/Wilfredery/SystemFact/compare/v0.84.5...v0.84.6) (2026-12-19)

### Performance Improvements

* **layout,dashboard:** las lecturas independientes se ejecutan a la vez — el layout `(app)` lee la aceptación de términos y la personalización de la empresa en paralelo, y el dashboard arranca la consulta de KPIs junto con el contexto de usuario; menos viajes en serie antes de pintar, sin cambiar redirecciones ni datos consultados. Tiempos no medidos (sin pila de auth local); cubierto por pruebas de concurrencia (odd/tasks/refactor-optimizacion.md B3).

## [0.84.5](https://github.com/Wilfredery/SystemFact/compare/v0.84.4...v0.84.5) (2026-12-19)

### Performance Improvements

* **db:** cinco índices de acceso aditivos en su propia migración (`20261219193500_indices_acceso`): `MOVIMIENTO_INVENTARIO(fecha, id)` para el listado cronológico (33x-281x), `CLIENTE(empresaId, nombre, id)` (6x-91x), `DETALLE_VENTA(productoId)` (2.6x-4.4x), `DETALLE_COMPRA(productoId)` (2.9x-7.9x) y `PAGO(empresaId, facturaId)` para el historial por factura (hasta 23x; no acelera la consulta canónica de saldo); el índice de NOTA_CREDITO/NOTA_DEBITO quedó refutado en la pasada 2 y no se agrega; `prisma migrate diff` contra una base creada desde todas las migraciones no reporta drift para ninguno de los cinco (odd/tasks/refactor-optimizacion.md B2).

## [0.84.4](https://github.com/Wilfredery/SystemFact/compare/v0.84.3...v0.84.4) (2026-12-19)

### Performance Improvements

* **cobros,devolucion:** Zod sale del JavaScript de primera carga — los códigos y mensajes de transporte pasan a `transport-errors.ts` (sin Zod) y el esquema se carga bajo demanda al confirmar un pago o una devolución, con el botón deshabilitado desde el primer clic. Medido en build: `/venta` 183 → 94 KB gzip, `/cobros/cxc-board` 181 → 92 KB, `/cobros` 181 → 92 KB (odd/tasks/refactor-optimizacion.md B1).

## [0.84.3](https://github.com/Wilfredery/SystemFact/compare/v0.84.2...v0.84.3) (2026-12-19)

### Bug Fixes

* **ajustes:** en tema oscuro, el panel «Color de la empresa» ya no pinta blanco en las muestras, tiras de zona y vista previa cuando no hay color elegido — el respaldo usa los colores de superficie del tema en lugar de #FFFFFF (owner 2026-12-19).
* **inventario:** las cifras del resumen ahora sí se ven en text-3xl — la regla `group-data-[size=sm]/card:text-sm` del componente Card ganaba sobre text-3xl, así que el aumento de 0.84.1 nunca se aplicaba (owner 2026-12-19).

## [0.84.2](https://github.com/Wilfredery/SystemFact/compare/v0.84.1...v0.84.2) (2026-12-17)

### Bug Fixes

* **cobros:** el encabezado de «Cuentas por cobrar» adopta la dirección «tipografía pura» del canvas (design/cobros-header/02-tipografia-pura.html, elección del dueño) — título serif y tres cifras en línea en UNA fila con separadores punteados y sin tarjetas; el total pendiente es la figura protagonista (34px), «En mora» conserva su tono de peligro con el saldo como detalle, la fila de búsqueda/impresión queda bajo un filete y las cifras siguen sin partirse en dos líneas (owner 2026-12-17).

## [0.84.1](https://github.com/Wilfredery/SystemFact/compare/v0.84.0...v0.84.1) (2026-12-17)

### Bug Fixes

* **venta:** el teclado numérico en pantalla sale del POS por decisión del dueño — la entrada numérica queda en los inputs (teclado físico o táctil del sistema); el componente compartido NumericKeypad sigue sirviendo a cobros, compras e inventario, y la grilla vuelve a dos zonas con la columna de formularios limitada a 400px en 2xl (owner 2026-12-13).
* **cobros:** el resumen de cuentas por cobrar pasa de tira-recibo a tres tarjetas KPI con cifras grandes (text-2xl) en una sola fila flex — se conserva la densidad del viewport de 1093px, el tono de peligro de «En mora» y los testids, y la figura ya no parte en dos líneas (whitespace-nowrap).
* **inventario:** las cifras del resumen de inventario suben de text-2xl a text-3xl — misma tarjeta, mismo lugar, lectura sin forzar la vista en el viewport efectivo del dueño (owner 2026-12-13).

## [0.84.0](https://github.com/Wilfredery/SystemFact/compare/v0.83.2...v0.84.0) (2026-12-16)

### Features

* **ajustes:** el panel «Color de la empresa» adopta la dirección zonas-primero del canvas — selector HSV (cuadrado de sombra + escala de tono) que escribe en el campo HEX, tres zonas (encabezado, cuerpo, sidebar) con «Usar»/«Quitar» por zona y mini-muestra, columna sticky con vista previa en vivo del shell y lectura de contraste con el par vivo mientras se elige y el par del servidor tras guardar; el sidebar pinta el gancho `--zone-sidebar` validado con derivado oscuro (migración aditiva propia), y un estado viejo de versión ahora es conflicto tipado con recarga, nunca sobreescritura silenciosa (odd/tasks/ajustes-color-picker.md S1-S8).

## [0.83.2](https://github.com/Wilfredery/SystemFact/compare/v0.83.1...v0.83.2) (2026-12-16)

### Features

* **auth:** el login siembra la cookie `sf-tema` desde el tema persistido del usuario — un tema guardado en Ajustes aplica en cualquier dispositivo desde el primer inicio de sesión, antes de la primera elección explícita; la lectura viaja dentro de la transacción de auditoría con savepoint aislado y un fallo jamás bloquea el login (odd/tasks/ui-identity-arc.md S2).

## [0.83.1](https://github.com/Wilfredery/SystemFact/compare/v0.83.0...v0.83.1) (2026-12-16)

### Bug Fixes

* **venta:** tres usos de la clase inexistente `text-muted` (ClienteSelector y dos en PosScreen) pasan a `text-ink-muted` del registro ratificado — el texto secundario recupera su tono en lugar de heredar el del padre (odd/tasks/ui-identity-arc.md, seguimiento del restyle #413).

## [0.83.0](https://github.com/Wilfredery/SystemFact/compare/v0.82.0...v0.83.0) (2026-12-16)

### Features

* **caja,compra:** caja y compras adoptan la identidad tinta y sello — jerarquía de paneles por rol con cifras tabulares y enlace sin flecha en caja; chip de estado compartido (punto + etiqueta) y separaciones estructurales sin punto medio en compras; el anillo del banner y las cadenas de inquilino fijadas por tests quedan intactas (odd/tasks/ui-identity-arc.md S4).

## [0.82.0](https://github.com/Wilfredery/SystemFact/compare/v0.81.0...v0.82.0) (2026-12-16)

### Features

* **reportes:** los reportes adoptan la identidad tinta y sello — jerarquía de paneles por rol en lugar de seis tarjetas idénticas, cifras tabulares en todas las magnitudes monetarias, resúmenes con separaciones estructurales punteadas sin punto medio y paginación sin flechas añadidas (odd/tasks/ui-identity-arc.md S4).

## [0.81.0](https://github.com/Wilfredery/SystemFact/compare/v0.80.0...v0.81.0) (2026-12-16)

### Features

* **cobros:** las subpantallas de cobros (estado de cuenta, detalle de factura, reimpresión de recibo) adoptan la identidad tinta y sello — chips de estado con punto de color y etiqueta para todos los estados (corrige el par PAGADA roto), títulos de documento en serif con el correlativo como elemento propio, separaciones estructurales sin punto medio y la regla de cabecera punteada derivada de tokens; el bloque de impresión fiscal queda intacto (odd/tasks/ui-identity-arc.md S4).

## [0.80.0](https://github.com/Wilfredery/SystemFact/compare/v0.79.0...v0.80.0) (2026-12-16)

### Features

* **venta:** el POS adopta la identidad tinta y sello y todo su copy pasa a español — carrito con la receta compartida de tablas, chip de estado con punto y etiqueta, separaciones estructurales sin punto medio y dinero tabular; la cuadrícula 2xl de la tercera zona queda intacta (odd/tasks/ui-identity-arc.md S4).

## [0.79.0](https://github.com/Wilfredery/SystemFact/compare/v0.78.0...v0.79.0) (2026-12-16)

### Features

* **dashboard:** primera familia del restyle tinta y sello — la receta compartida de tablas pasa a separadores punteados con `border-separate` y encabezados sin mayúsculas forzadas (16 listas la heredan), el dashboard pierde su encabezado de marca duplicado, saluda con elementos estructurales sin punto medio y presenta sus KPIs con cifras tabulares en paneles jerárquicos sobrios (odd/tasks/ui-identity-arc.md S4).

## [0.78.0](https://github.com/Wilfredery/SystemFact/compare/v0.77.0...v0.78.0) (2026-12-15)

### Features

* **ajustes:** pantalla `/ajustes` — tu cuenta (nombre de usuario y rol, tema claro/oscuro por usuario aplicado antes del primer pintado, sin parpadeo) y, para administradores, el color de la empresa con validación de contraste por el dominio puro (par de acento por registro, equivalentes oscuros derivados por el servidor, zonas opcionales, restaurar a los valores predeterminados). Entrada `Ajustes` en el menú para todos los roles; la sección de color solo se renderiza para administradores (rama de servidor). Journey E2E del flujo y entrada en el smoke de producción (odd/tasks/ui-identity-arc.md S2-S3).

## [0.77.0](https://github.com/Wilfredery/SystemFact/compare/v0.76.0...v0.77.0) (2026-12-15)

### Features

* **ajustes:** fundamento de datos para la pantalla Ajustes — migración con las tablas `PREFERENCIA_USUARIO` (tema claro/oscuro por usuario, escritura RLS solo de la fila propia) y `PERSONALIZACION_EMPRESA` (color de marca y zonas por empresa, escritura solo-admin con equivalentes oscuros derivados por el servidor) más el dominio puro de validación de color con la aritmética WCAG del diseño aprobado por JD (par de acento por registro, banda muerta con ajuste y reporte, derivaciones oscuras, pisos de zona), cubierta por 40 tests (odd/tasks/ui-identity-arc.md S2-S3).

## [0.76.0](https://github.com/Wilfredery/SystemFact/compare/v0.75.0...v0.76.0) (2026-12-15)

### Features

* **cobros:** la pizarra de cuentas por cobrar adopta la identidad tinta y sello — separadores punteados derivados de tokens (el encabezado fijo conserva su regla), banda de troquel bajo las cifras del resumen, correlativo en la familia serif de documentos, chips de estado y de filtro con etiqueta y color, paginación discreta y estados hover/seleccionado distinguibles; sin cambios de datos, RLS ni paginación (odd/tasks/ui-identity-arc.md S4, diseño JD-aprobado).

## [0.75.0](https://github.com/Wilfredery/SystemFact/compare/v0.74.0...v0.75.0) (2026-12-15)

### Features

* **ui-shell:** primera fase de la identidad visual tinta y sello — la familia Source Serif 4 se incluye via next/font con el token `--font-serif` para títulos de documentos fiscales y correlativos, se añaden los hooks `--zone-header`/`--zone-body` para el color por empresa (fase Ajustes), el encabezado deja de unir empresa y sucursal con punto medio (etiqueta estructurada) y la navegación activa y el anillo de foco usan el color de acento (odd/tasks/ui-identity-arc.md S4, diseño design/ui-identity/03-tinta-sello.html aprobado por JD).

## [0.74.0](https://github.com/Wilfredery/SystemFact/compare/v0.73.20...v0.74.0) (2026-12-15)

### Features

* **suscripcion:** la pantalla de suscripción queda totalmente oculta en esta versión — la entrada `Suscripción` sale del menú lateral, `/suscripcion` redirige al dashboard y el aviso de suscripción se desmonta del shell; la ruta `suscripcion/exportar-datos` sigue viva y el módulo `modules/suscripciones` queda intacto para la versión futura con Paddle (odd/tasks/ui-identity-arc.md S1, decisión del dueño 2026-12-15).

## [0.73.20](https://github.com/Wilfredery/SystemFact/compare/v0.73.19...v0.73.20) (2026-12-15)

### Bug Fixes

* **seguridad:** las cookies de sesión de Supabase (`sb-*`) ahora llevan `httpOnly: true` cuando la petición es HTTPS, además de `Secure`; la app no tiene cliente de Supabase en el navegador (pineado por `tools/config/supabase-session-model.test.ts`) y solo el proxy refresca la sesión, así que JavaScript de página no necesita los tokens de acceso/refresco y un XSS ya no puede leerlos desde `document.cookie`. En http plano (local/E2E) se conserva el valor por defecto de `@supabase/ssr` (run-5 X-193926c624).

## [0.73.19](https://github.com/Wilfredery/SystemFact/compare/v0.73.18...v0.73.19) (2026-12-15)

### Bug Fixes

* **seguridad:** las escrituras de `EMPRESA` ahora exigen `app.is_bootstrap = 'true'` — `empresa_modify` (FOR ALL con rama de empresa propia) se reemplaza por policies `empresa_insert` y `empresa_update` con `WITH CHECK` solo-bootstrap y sin policy de DELETE (denegado por defecto), así una sesión de tenant ya no puede modificar ni borrar la fila raíz de su empresa; la lectura (`empresa_select`) y el bloqueo `SELECT ... FOR UPDATE` que usan los correlativos por empresa no cambian (run-5 F-e0a8fe874f). `rls:verify` ahora afirma la forma de las policies de escritura de `EMPRESA`.

## [0.73.18](https://github.com/Wilfredery/SystemFact/compare/v0.73.17...v0.73.18) (2026-12-15)

### Bug Fixes

* **ci:** the three judge scripts (CI gate decision, conventional-commits checker, E2E skip assert) now execute from the BASE ref on pull_request events instead of the PR's own checkout, so a PR can no longer weaken the checks that judge it (run-5 X-8b545dfdf9); the commits checker and the E2E skip assert now require a version bump like the other non-exempt paths, closing their silent exemption (run-5 X-09f7ecc310). Pinned action SHAs unchanged.

## [0.73.17](https://github.com/Wilfredery/SystemFact/compare/v0.73.16...v0.73.17) (2026-12-15)

### Bug Fixes

* **categorias:** la desactivación ahora bloquea la fila de la categoría (`FOR UPDATE`) antes de contar los productos activos, y la validación de categoría al crear o recategorizar productos toma un bloqueo compartido (`FOR SHARE`) sobre una categoría activa; ambas operaciones se serializan y un producto activo ya no puede quedar bajo una categoría desactivada (run-5 F-bdcb13f91a).

## [0.73.16](https://github.com/Wilfredery/SystemFact/compare/v0.73.15...v0.73.16) (2026-12-15)

### Bug Fixes

* **seguridad:** los scripts de herramientas que aún abrían conexiones a Supabase sin el helper de TLS con CA fijada (`seed-retencion-config`, `seed-venta-config`, `seed-consumidor-final`, `verify-venta-config`, `seed-e2e-automation` con sus tres clientes, `provision-empresa`, `seed-ncf`, el sondeo `stock-shape.probe` y el harness de integración) ahora usan `supabaseDatabaseSsl` con verificación completa del certificado, igual que la aplicación y sus scripts hermanos (run-5 X-7a2d3b9bea, X-fc057699dd, X-d6229c237e, X-e6dbb8ab9e, X-b946eb3efb; sitios adicionales de la misma clase hallados por el barrido).

## [0.73.15](https://github.com/Wilfredery/SystemFact/compare/v0.73.14...v0.73.15) (2026-12-15)

### Bug Fixes

* **ci:** the conventional-commit checker now rejects commit messages containing the git-log framing bytes (`0x1e`/`0x1f`), which could forge phantom records that hid attribution text from the checker (run-5 F-bcb2fa9a4f).
* **seguridad:** the proxy's redirect branches no longer discard the refreshed auth cookies (and cache headers), so a rotated refresh token can no longer be lost on a redirect and trigger forced logouts (run-5 X-8448819320); the branch switch refuses to leave the source branch without an active administrator (run-5 X-3ee1e98be9); the branch-listing actions and the selector loader re-prove the administrator role inside the transaction instead of trusting the pre-transaction flag (run-5 X-8e12b5bf9e, X-2b6895b43f, X-1ec79cb666).
* **supabase:** the local/e2e auth config matches the documented policy — password minimum 12 and signups disabled (run-5 X-2cbc381015, X-ad427540a4; hosted dashboard settings remain an owner action).
* **herramientas:** operator CLIs neutralize ANSI/OSC control sequences in tenant-controlled output (purge report, company/client names) and the e2e credential file is written owner-only (mode 0600) (run-5 F-04cf881f60, F-b0a692d758).

## [0.73.14](https://github.com/Wilfredery/SystemFact/compare/v0.73.13...v0.73.14) (2026-12-15)

### Bug Fixes

* **paginacion:** five listing transports accepted an unbounded page number, letting one cheap request force a full OFFSET scan of the filtered set (venta/venta-drafts, compra, inventario, proveedor, cobros): each transport schema now caps `page` at `PAGINA_MAXIMA` and each application layer bounds it as defense in depth, mirroring the pattern the auditoria/categoria/producto/reportes/tenant modules already apply (run-5 X-325b49df80, X-be346cde08, X-b05f2146d5, X-64ebe666cc, X-36637498d8).

## [0.73.13](https://github.com/Wilfredery/SystemFact/compare/v0.73.12...v0.73.13) (2026-12-15)

### Bug Fixes

* **cobros:** the credit-limit gate no longer nets over-collected (negative) receivable balances against real debt — a row's pending amount only counts when it is greater than zero, matching the module's own rule that a negative balance "is not a debt and never offsets another one" (run-5 F-3ce59445e2).

## [0.73.12](https://github.com/Wilfredery/SystemFact/compare/v0.73.11...v0.73.12) (2026-12-15)

### Bug Fixes

* **suscripciones:** filing a cancellation against an already-expired period no longer re-opens the subscription write gate: the effective date is clamped to the paid period's end when it is already past, so the withdraw-and-re-request cycle cannot extend an unpaid subscription indefinitely (run-5 X-db5e88df3e); filing itself stays allowed even when locked.

## [0.73.11](https://github.com/Wilfredery/SystemFact/compare/v0.73.10...v0.73.11) (2026-12-15)

### Bug Fixes

* **seguridad:** las herramientas de operación y E2E ahora verifican el certificado TLS de Supabase igual que la aplicación: cada cliente de base de datos usa el certificado raíz fijado (CA) con verificación completa; el respaldo de la nube usa `verify-full` por defecto y monta la CA en cada invocación de `psql`/`pg_dump` (falla si falta) dejando `require` solo para hosts locales; el script obsoleto de TLS se niega a ejecutarse y remite a `harden-cloud-tls.ps1`; la migración de producción construye DSNs sin parámetros TLS y los verifica con la comprobación de marcador/limpieza; y el arranque falla en cerrado si `DATABASE_URL` o `DIRECT_URL` traen `sslmode`/`uselibpqcompat`.

## [0.73.10](https://github.com/Wilfredery/SystemFact/compare/v0.73.9...v0.73.10) (2026-12-14)

### Bug Fixes

* **seguridad:** tres refuerzos de la auditoría: reemplazar los roles de un usuario ahora elimina únicamente filas ligadas a usuarios de su propia empresa (el borrado antes no fijaba la empresa); las lecturas del registro fiscal 607 y del producto más vendido del tablero fijan ahora la empresa en sus uniones con FACTURA, CLIENTE y PRODUCTO; y la exportación de datos de un cliente deriva el indicador de administrador de los roles reales del usuario en la base de datos en vez de darlo por cierto.

## [0.73.9](https://github.com/Wilfredery/SystemFact/compare/v0.73.8...v0.73.9) (2026-12-14)

### Bug Fixes

* **tenant:** corrected the misleading docblock on the "another branch" user flag: the disabled actions are the "move first, then edit" flow (the administrator may move the user to their own branch and then edit them), not a permanent prohibition.

## [0.73.8](https://github.com/Wilfredery/SystemFact/compare/v0.73.7...v0.73.8) (2026-12-14)

### Bug Fixes

* **seguridad:** the FIRST login of an account now only links the identity when the access was created by the operator provisioning scripts (a service-role-set marker inside the signed session that a credential holder cannot forge). A self-registered access can no longer claim a provisioned user on first login, even if hosted signups were ever re-opened; later logins of already-linked users are unchanged and no data migration is needed. The provisioning scripts now write the marker when they create or update accesses.

## [0.73.7](https://github.com/Wilfredery/SystemFact/compare/v0.73.6...v0.73.7) (2026-12-14)

### Bug Fixes

* **seguridad:** lote de correcciones de la auditoría: la ventana del margen global ya no puede reutilizarse después de borrarse; no se puede quitar una tasa de ITBIS mientras haya productos usándola (el mensaje dice cuántos, por tasa); las exportaciones CSV neutralizan fórmulas de hoja de cálculo que llegan precedidas por caracteres de control invisibles; las exportaciones por rango de fechas se limitan a 366 días y exigen ambas fechas; listar categorías escribe a lo sumo una fila de auditoría por usuario cada 60 segundos; todas las listas tapan la página pedida en 1000 y el término de búsqueda de auditoría en 100 caracteres.
## [0.73.6](https://github.com/Wilfredery/SystemFact/compare/v0.73.5...v0.73.6) (2026-12-14)

### Bug Fixes

* **seguridad:** guessing the password of one username from many different addresses is now slowed down. After 20 failed attempts on the same username within 15 minutes (from any address), further attempts are delayed for a while (1 minute, doubling up to 5 minutes), and the delay lifts by itself; it is never a permanent lock. The existing limit per address and username is unchanged. Usernames written with non-standard characters now share one counter. This adds a database index for the new check.

## [0.73.5](https://github.com/Wilfredery/SystemFact/compare/v0.73.4...v0.73.5) (2026-12-14)

### Bug Fixes

* **seguridad:** the endpoint that receives browser security-violation reports (CSP) now counts its logging allowance once per violation instead of once per request, so a single request carrying many violations can no longer write many log lines for the price of one. A request that carries no valid violation no longer uses up any of the allowance. The answer to the browser does not change.
* **ci:** the merge gate now treats a skipped required check as a failure (only the pull-request-only checks may be skipped outside a pull request), and the version-bump rule is now judged by the copy of the guard on the target branch, so a pull request can no longer weaken the rule that checks it. The guard itself now also requires a version bump when it changes.
* **ci:** the production smoke and demo workflows now run only from master, and their browser configuration refuses any address other than the production site (or localhost for a local run), so a repository setting can no longer send production credentials elsewhere. A dead report-upload step was removed.

## [0.73.4](https://github.com/Wilfredery/SystemFact/compare/v0.73.3...v0.73.4) (2026-12-14)

### Bug Fixes

* **seguridad:** deactivating a client, product or supplier while a sale or purchase for it was being saved at the same moment could leave an open document pointing at an inactive record. Deactivation now waits for the document (and then refuses with the usual "has sales/purchases" message), or the document waits for the deactivation (and is then rejected as inactive). Confirming a sale for an inactive client, or a purchase from an inactive supplier, is now rejected, and an inactive product or supplier can no longer be edited (the stale edit form reports a conflict and asks to reload).

## [0.73.3](https://github.com/Wilfredery/SystemFact/compare/v0.73.2...v0.73.3) (2026-12-14)

### Bug Fixes

* **seguridad:** several money figures that belong only to managers now stay out of other roles' screens and API responses: the client's credit limit and term (sales roles keep seeing whether credit is enabled — yes/no), the branch inventory value on the inventory screen, the product margin, and the pending balance on the printed invoice. When a credit sale is rejected, a Despachador now sees one neutral message instead of the specific reason, and the POS shows the invoice due date (computed by the server) instead of the credit term.

## [0.73.2](https://github.com/Wilfredery/SystemFact/compare/v0.73.1...v0.73.2) (2026-12-14)

### Bug Fixes

* **inventario:** returning a DAMAGED unit (DANADO) on a credit note debited the branch stock a second time. The unit had already left the shelf when it was taken back damaged, so the ledger showed a phantom loss and the return was even rejected when the shelf was already empty. The damaged line now records a zero-net movement (0.000) that never changes the branch balance, and the return succeeds on a sold-out shelf. Sellable (VENDIBLE) returns restock exactly as before.

* **cobros:** cancelling a sale erased its payments from history (they flipped to REVERTIDO), which rewrote already-closed cash-register days after the fact and could even leave a refund recorded against cash the system had just un-recorded. Cancelling now touches NO payment: every COBRO and REEMBOLSO keeps its recorded state and amount, so closed cash days never move and no balance can go negative.

## [0.73.1](https://github.com/Wilfredery/SystemFact/compare/v0.73.0...v0.73.1) (2026-12-13)

### Bug Fixes

* **reportes:** a DGII 606/607/608 period that is larger than the file limit is split into several TXT files, but the screen showed only ONE download link (part 1) while the text said to download each part. Someone could file an incomplete return without noticing. The screen now shows one link per part ("Parte 1 de 3", "Parte 2 de 3", ...) and says how many files the period has. A period with one file looks exactly as before. The count comes through the same administrator-only check as the download itself; if it cannot be read, the screen falls back to the single link.

## [0.73.0](https://github.com/Wilfredery/SystemFact/compare/v0.72.0...v0.73.0) (2026-12-13)

### Features

* **cobros:** the customer statement (estado de cuenta) now has an Imprimir button. It prints only the statement (invoices, totals and the pending balance), without the side menu, the header or the Cobrar and Volver buttons.

### Bug Fixes

* **cobros:** printing a receipt (Imprimir on the receipt reprint screen) printed the whole app, with the side menu, header and buttons around the receipt. It now prints only the receipt, like the invoice does. Opening a receipt or statement address with extra characters after the number (for example `/cobros/recibo/12abc`) no longer opens receipt 12; it returns to the receivables board. A new test checks the printed output of the receipt, the invoice and the statement.

## [0.72.0](https://github.com/Wilfredery/SystemFact/compare/v0.71.5...v0.72.0) (2026-12-13)

### Features

* **cobros:** the receivables board gains a bucket filter: chips above the table (Todas / En mora / Parciales / Pendientes) show ONE table at a time instead of three stacked sections, each chip carrying the whole-company count of its bucket (narrowed by the active search only). The filter runs in the SQL query — server-side — and pagination counts only the selected bucket, so a bucket never advertises an empty page. The filter state lives in the URL (`?vista=`), so a filtered view can be bookmarked or shared; anything else than a valid value falls back to "Todas". Default "Todas" renders the board exactly as before, and the "Próximas a vencer" panel and the totals strip ignore the filter. No balance formula, role or data change; the board keeps its branch scope as today.

## [0.71.5](https://github.com/Wilfredery/SystemFact/compare/v0.71.4...v0.71.5) (2026-12-13)

### Bug Fixes

* **menu:** the Suscripción screen (plan, data download, cancel or withdraw cancellation) existed at `/suscripcion` but had no entry in the side menu, so it could only be reached by typing the address. The menu now shows "Suscripción" for administrators, after Auditoría. The screen and its rules are unchanged.

## [0.71.4](https://github.com/Wilfredery/SystemFact/compare/v0.71.3...v0.71.4) (2026-12-13)

### Bug Fixes

* **cobros:** the receivables table now shows all its columns, including the row buttons (Estado de cuenta, Detalle, Cobrar), at laptop sizes without sideways scrolling. Before, the "Próximas a vencer" panel took a third of the width from 1024px up, squeezing the table to about 614px at 1093px wide (it needs about 884px), so the Cobrar button sat off-screen. Now the panel sits below the table until 1536px wide and beside it from there. The table also starts much higher on short screens: the title and the three totals share one row, search and receipt reprint share the next, empty groups (En mora, Parciales, Pendientes) shrink to one line, and the table cells are a little tighter so the three row buttons stay on one line. At 1093x600 the first Cobrar button now shows without scrolling the page (and the header plus first row fit at 1093x480). Measured at 1093x600, 1093x480, 1366x768, 1536x864 and 1920x1080. No data, balance or other screen change.

## [0.71.3](https://github.com/Wilfredery/SystemFact/compare/v0.71.2...v0.71.3) (2026-12-13)

### Bug Fixes

* **ventas, cobros:** two credit sales for the same client confirmed at the same moment (for example from two branches) can no longer jointly exceed the client's credit limit. Before, both checks read the balance before either sale was saved, so both passed. Now confirming a credit sale briefly locks that one client's record, so the second sale waits and is checked against the real balance after the first is saved; the limit and credit settings are read after the wait, so a limit change made meanwhile is honored. Cash sales take no lock. A double click on the same sale near the limit now answers "already confirmed" instead of a wrong "limit exceeded" message. No balance formula, screen or database change.

## [0.71.2](https://github.com/Wilfredery/SystemFact/compare/v0.71.1...v0.71.2) (2026-12-13)

### Bug Fixes

* **ventas, cobros:** the credit check that decides whether a client can buy on credit now sees what the client owes across EVERY branch of the company, not only the branch making the sale. Before, the check read only the acting branch's invoices and payments, so a client over the limit because of debt in another branch could be granted credit there, an overdue invoice in another branch did not block, and a client who had already paid at another branch could be wrongly refused. Only the credit check's read was widened (read-only; the acting branch setting is restored before any write): the balance formula, the CxC board and the invoice printout are unchanged, other companies stay invisible, and a refused sale still burns no invoice number.

## [0.71.1](https://github.com/Wilfredery/SystemFact/compare/v0.71.0...v0.71.1) (2026-12-12)

### Bug Fixes

* **clientes, productos, proveedores:** the checks that decide whether a client, product or supplier can be deactivated or anonymized now look at the whole company, not only the branch the admin is working in. Before, an admin in one branch could fully anonymize (erase name and RNC of) a client whose only invoice, or unpaid balance, was in another branch, or deactivate a product or supplier still used there; now those cases are refused, or the client is anonymized in the partial mode that keeps the fiscal identity the documents point to. The client data export (Ley 172-13 access file) also includes the documents and audit rows of every branch. Only reads are widened: the update and the audit row still run under the acting branch, other companies remain invisible, and no migration or balance query was changed. If the restore of the branch setting fails after a failed read, the original error is now the one reported.

## [0.71.0](https://github.com/Wilfredery/SystemFact/compare/v0.70.0...v0.71.0) (2026-12-12)

### Features

* **clientes:** deactivated clients can now be reactivated from the row menu (`Reactivar`, admin-only, with a plain confirmation). An anonymized client is never offered Reactivar or Anonimizar, and the server refuses both. Anonymization now asks you to type the client name before the button enables (UX safeguard; the server stays the authority) and is refused while the client still owes money. The menu rules are: Exportar datos always, Desactivar for active clients, Reactivar for deactivated non-anonymized clients, Anonimizar for non-anonymized clients.

### Bug Fixes

* **clientes:** the reserved `ANONIMIZADO` text is rejected in phone and address, so the anonymized state can no longer be forged by typing it on a real client (which would have made it impossible to reactivate or fully anonymize); deactivating a client now bumps its version and the edit write refuses inactive rows, closing an edit-vs-deactivate race; the anonymize dialog fits and scrolls on short screens (verified at 1093×600, 1366×768, 1920×1080 and 1093×480). Known limit, tracked for the next PR: the document and balance probes only see the acting branch (row-level security), so a client whose only invoice sits in another branch is not yet protected.

## [0.70.0](https://github.com/Wilfredery/SystemFact/compare/v0.69.0...v0.70.0) (2026-12-12)

### Features

* **reportes:** reports are organised by category (owner idea): a chip row — Todos, Ventas y productos, Inventario, Cobros y pagos, Análisis, Impuestos (DGII) — with a one-line plain-language subtitle for the selected category, and the report tabs below show only that category, each with its short description. The selector now also hides the reports a role cannot read (a Cobrador sees only Cobros y pagos > CxC; an Operador or Despachador sees a plain "no reports for your role" note); the server permission gate is unchanged and still authoritative, and the `?reporte=` deep link is unchanged. Removed the unreachable "próximamente" marker and fallback (a domain test now proves every catalog report is implemented) and corrected the dashboard row comment in the role matrix. Verified in-browser at 1093×600, 1366×768 and 1920×1080 (chips and tabs ≥44px, pointer cursor, no horizontal overflow) plus the reportes E2E.

## [0.69.0](https://github.com/Wilfredery/SystemFact/compare/v0.68.4...v0.69.0) (2026-12-12)

### Features

* **clientes:** the row actions are now a split button — `Editar` plus a `▾` menu with `Exportar datos`, `Desactivar` (active clients only) and, last and in red, `Anonimizar` (owner idea). The menu only opens the existing confirmation dialogs; nothing runs from the menu itself, and Operador/Despachador still see no controls (server actions re-check the role). Built on the base-ui Menu (keyboard navigation, Escape, focus return, portalled so the table never clips it) through a new tokens-only `dropdown-menu` primitive. Verified in-browser at 1093×600, 1366×768 and 1920×1080 (menu inside the viewport, on top of the table, pointer cursor on every item, 44px hit areas) plus the clientes E2E.

## [0.68.4](https://github.com/Wilfredery/SystemFact/compare/v0.68.3...v0.68.4) (2026-12-12)

### Bug Fixes

* **ui:** every enabled button now shows the pointer cursor and every disabled one shows not-allowed (Tailwind 4 stopped setting a button cursor; one global base-layer rule restores it, and the Button primitive no longer hides the disabled cursor with pointer-events-none). The raw buttons that had no hover, no focus ring or a sub-44px hit area (Clientes, Productos, Proveedores, Compras, Administración, Auditoría, Devolución, Estado de cuenta, Movimientos, Ajuste, print buttons, error panels, dashboard sign-out, drafts header) now go through the shared button variants or carry the same hover/focus/disabled tokens, with their semantic colors unchanged. Verified in-browser with computed styles at 1093×600, 1366×768 and 1920×1080 (cursor, color, height).

## [0.68.3](https://github.com/Wilfredery/SystemFact/compare/v0.68.2...v0.68.3) (2026-12-12)

### Bug Fixes

* **dashboard:** the KPI grid reflows with the viewport — "Inventario valorizado" now sits beside "CxC — saldo pendiente" at the 2-column rows (sm/lg, the owner's effective ≈1093px viewport and the 1366 laptop) and all four tiles share one line at xl; "Productos más vendidos (mes)" joins the same grid (¾ width beside the "Ir a Reportes" button at xl, full width at sm/lg) instead of being pinned full-width. Verified in-browser with computed styles at 1093×600, 1366×768 and 1920×1080.
* **venta:** the POS numeric keypad gets a live display — it shows the active target (quantity / unit price / money received, with the product name) and its current value on every keystroke, and with an empty cart it states "no target — add a product to the cart first" instead of silently doing nothing. The unit-price cell now also shows the keypad-target marker (quantity already had it). Keypad composition into the cart model and the preview recompute are unchanged (R-V23).

## [0.68.2](https://github.com/Wilfredery/SystemFact/compare/v0.68.1...v0.68.2) (2026-12-12)

### Bug Fixes

* **ui:** the expanded sidebar keeps its scroll but no longer shows the scrollbar (owner question: "is it necessary that the scrollbar appears in the sidebar?"). The scroll itself is necessary — 12 items do not fit the short effective viewport, and without it the tail items are unreachable (the v0.63.2 bug) — but the visible bar inside the narrow rail is noise: hidden via scrollbar-width/-ms-overflow-style/webkit rules (VS Code/Slack pattern); wheel and trackpad scrolling, the cut-off tail item and the active-item auto-scroll all still communicate the overflow.

## [0.68.1](https://github.com/Wilfredery/SystemFact/compare/v0.68.0...v0.68.1) (2026-12-12)

### Bug Fixes

* **ui:** tables size naturally again — the table-level vertical cap is retired (owner report: every list grew a second scrollbar that competed with the page scrollbar at common screen heights). The page is the single vertical scroll context at every size; horizontal overflow handling and the pinned identity column stay; the sticky header retires with the cap (stickiness required that internal scroll). Zebra, hover, alignment discipline and the pinned column are unchanged.

## [0.68.0](https://github.com/Wilfredery/SystemFact/compare/v0.67.0...v0.68.0) (2026-12-12)

### Features

* **ui:** table system step B — the pinned row-identity column (owner-approved artboard `design/table-ux/01-quiet-zebra.html`, "Vista estrecha"): on every list table the first identifying column (Nombre, Código, Correlativo, Fecha-Hora...) stays FIXED while the other columns scroll horizontally — the row identity never gets lost at the small/effective viewport (~1093px). Zebra and hover keep painting through the pin (`bg-inherit` over an opaque row base, probe-verified in Chromium); the pin is unconditional (the artboard pins in both its demos; CSS cannot detect overflow). Tables with no horizontal overflow (3-4 short columns) were deliberately skipped. `CLASE_TABLA_TR` gains an explicit opaque `bg-surface` base so the pinned cell never goes see-through. 16 tables across 12 screens; POS cart and print views still untouched; palette guards green.

## [0.67.0](https://github.com/Wilfredery/SystemFact/compare/v0.66.0...v0.67.0) (2026-12-12)

### Features

* **ui:** the "quiet zebra" table system (owner-approved design `design/table-ux/01-quiet-zebra.html`, step A): ONE shared recipe (`components/ui/table-classes.ts`) for every list table — the table region scrolls internally under a viewport cap with a STICKY header, zebra striping (`even:` rows, artboard phase) plus hover confirmation, and alignment discipline (numbers right + tabular-nums, text left, actions right). Applied to clientes, productos, proveedores, compras + CxP, administracion (7 tables), auditoria, caja, cobros board + payment history, inventario + movimientos, and the four reportes panels. POS cart and print views do not opt in. `Table` primitive gains an additive optional `containerClassName` (default behavior pinned). Tokens only; palette guards green.

## [0.66.0](https://github.com/Wilfredery/SystemFact/compare/v0.65.0...v0.66.0) (2026-12-12)

### Features

* **ui:** button colors step 2 — blue and amber join the semantics (owner: "same orange and blue can be add", "step by step"). New warning variant (solid amber via the registered warn pair) and info-outline variant (blue outline for informational, non-mutating navigation) in the shared Button; Estado de cuenta / Detalle (cobros), Ver detalle (compras) and Ver historial (inventario) are now blue instead of anonymous gray; the nota de crédito button and the Devolver outline standardize on the warn pair with the same hover pattern as the red outline. Labels always carry the meaning; palette guards stay green.

## [0.65.0](https://github.com/Wilfredery/SystemFact/compare/v0.64.0...v0.65.0) (2026-12-12)

### Features

* **ui:** button colors identify the action (owner request: "adding color to identify the actions"). The destructive variant is now a SOLID red fill with its own foreground token (--danger-fg, light+dark, WCAG AA) instead of a pale 10% tint; a new destructive-outline variant replaces the ad-hoc text-danger overrides on row actions; the POS void-sale dialog lost its broken red-on-green pair (now solid destructive); unambiguous actions stopped being anonymous gray: Confirmar/Recibir (compras) and Nueva sucursal are green primaries, Desactivar/Anonimizar/Cancelar rows are red outlines, draft Cancel/Void rows too. Labels always carry the meaning; palette guards stay green (tokens only).

## [0.64.0](https://github.com/Wilfredery/SystemFact/compare/v0.63.2...v0.64.0) (2026-12-12)

### Features

* **ui:** persistent app chrome (owner request: "the sidebar go down if we scroll down") — the header is now sticky and the sidebar rail is sticky right below it (top at the header height, filling the rest of the viewport): on long pages the navigation and the empresa header stay visible while the content scrolls, at every screen size; the expanded list still scrolls internally on short viewports (v0.63.2). Verified scrolled 1800px on a prod build: header top 0, rail fully visible.

## [0.63.2](https://github.com/Wilfredery/SystemFact/compare/v0.63.1...v0.63.2) (2026-12-11)

### Bug Fixes

* **ui:** on short effective viewports (display scaling / browser zoom) the expanded sidebar clipped its tail — navigating to Administración (#11 of 12) showed the list only up to Reportes and hid the active highlight (owner report). The expanded overlay now SCROLLS instead of clipping (collapsed stays clipped), and opening it auto-scrolls the ACTIVE page into view so the highlight is always visible. Verified at an emulated 1093x600 viewport: Administración visible + highlighted.

## [0.63.1](https://github.com/Wilfredery/SystemFact/compare/v0.63.0...v0.63.1) (2026-12-11)

### Bug Fixes

* **ui:** the expanded sidebar overlay clipped items 7-12 (Proveedores→Auditoria) on short-content pages — the shell's min-h-full resolved against an auto-height body and never stretched (owner report with screenshot: proveedores/clientes/productos/inventario/administracion). The shell now fills the viewport (min-h-screen); measured on a prod build: nav 707px at 1366x768, all 12 items visible on hover.
* **ui:** the streaming fallback ((app)/loading.tsx) was a bare "Cargando…" text flash on every navigation — it is now a layout-shaped skeleton (heading + KPI strip + table rows) matching the common page anatomy, with a motion-safe pulse (prefers-reduced-motion users get a static skeleton) and a screen-reader label.

## [0.63.0](https://github.com/Wilfredery/SystemFact/compare/v0.62.0...v0.63.0) (2026-12-11)

### Features

* **ui:** the ten remaining list/table screens go fluid (fluid-layout completion, owner decision "lists fluid, forms capped") — compras, inventario (+ movimientos), productos, proveedores, caja, clientes, administracion, reportes and auditoria drop their max-w-4xl/5xl/6xl caps and use the available width like cobros/venta/dashboard; document and form views (facturas, recibos, ajuste de inventario, aceptar-terminos) keep their intentional reading caps. The CSP walker now ASSERTS full-width on the ten list routes, so a re-introduced cap fails CI. Full audit of all 22 (app) routes measured at 1366x768 and 1920x1080 (screenshots in fixingIssues/audit/).

## [0.62.0](https://github.com/Wilfredery/SystemFact/compare/v0.61.1...v0.62.0) (2026-12-11)

### Features

* **ui:** the POS (/venta) grid reflow (fluid-layout step C) — the main drops the max-w-6xl cap (fluid at every resolution); at 2xl (≥1536px, e.g. 1920 monitors) the screen becomes THREE grid zones — client/product/discount forms | cart + totals + save | cash keypad/calculator BESIDE the totals — while 1366-class screens keep today's two-column stacked layout unchanged (the keypad sits under the totals at lg). Explicit col/row placement keeps zone order stable.
## [0.61.1](https://github.com/Wilfredery/SystemFact/compare/v0.61.0...v0.61.1) (2026-12-11)

### Bug Fixes

* **ui:** the /cobros route wrapper still carried max-w-4xl after v0.61.0 (the page-file change was silently dropped from that PR add), re-capping the fluid board at 896px on big monitors — the dead-space bug survived its own fix. The route now renders the screen bare (the screen owns the fluid <main>); a route-shell test pins the contract so a wrapper cap cannot ship again.

## [0.61.0](https://github.com/Wilfredery/SystemFact/compare/v0.60.1...v0.61.0) (2026-12-11)

### Features

* **ui:** the CxC board (/cobros) goes fluid (fluid-layout step B) — the screen now owns its <main> with NO max-width cap (the dead-space culprit was max-w-4xl on the page wrapper: 896px on a 1920 monitor), the "En mora" client name renders in full (the max-w-56 truncate cap is gone — Saldo and every column visible at any width), and loading/error states share the same stable fluid shell. Verified at 1366x768 (1287px wide) and 1920x1080 (1856px wide).

## [0.60.1](https://github.com/Wilfredery/SystemFact/compare/v0.60.0...v0.60.1) (2026-12-11)

### Bug Fixes

* **ui:** the collapsed sidebar rail leaked clipped label words ("Das…", "Ven…"… caught by the owner in production, v0.60.0) — the rail is now truly ICON-ONLY when collapsed (labels sr-only, icons centered) and labels appear on hover/focus expansion. Red tests pin both states.

## [0.60.0](https://github.com/Wilfredery/SystemFact/compare/v0.59.3...v0.60.0) (2026-12-11)

### Features

* **ui:** sidebar icon rail with hover-expand overlay (fluid-layout step A) — the authenticated navigation collapses to a 64px icon rail at md+ (44px rows, one geometric icon per module); hovering OR keyboard-focusing it expands an absolutely-positioned overlay over the content (zero layout shift, like a hamburger); Escape closes and it stays closed until pointer/focus leaves; labels live in the DOM (clipped while collapsed) so accessible names never depend on hover; below md the full-label stacked sidebar is preserved. Replaces the per-row nav islands with one client island (still zero role knowledge — items arrive server-filtered).

## [0.59.3](https://github.com/Wilfredery/SystemFact/compare/v0.59.2...v0.59.3) (2026-12-11)

### Bug Fixes

* **auth:** the post-login landing for users who owe legal documents is now a SINGLE redirect decided by the login action — straight to `/aceptar-terminos?next=<destino>` (the acceptance service read rides the login bootstrap window with the same RLS-safe GUC shape as the audit row; a failed read degrades to the plain landing and the `(app)` layout gate still enforces). The old chain (login action → `/dashboard` → layout gate → terms page) raced the Next.js client router into an empty hydrated root — a BLACK `/aceptar-terminos` after login. Pinned by a new E2E journey spec on a dedicated identity and by new unit tests.
* **ui:** `/aceptar-terminos` and `/selector-empresa-sucursal` now render inside `<main>` like every other `(app)` screen (the AuthShell has none; these were the only two screens without it — invisible until the CSP walker gained a content assertion, which is also new: every visited authenticated page must render its `<main>`, so "renders nothing" can no longer pass silently). The production smoke's `/aceptar-terminos` entry upgraded to the standard `main h1` check.

## [0.59.2](https://github.com/Wilfredery/SystemFact/compare/v0.59.1...v0.59.2) (2026-12-11)

### Miscellaneous

* **ci:** retire the parked release-please workflow (removed 2026-12-11; its stale auto-release PRs keep reopening) and clean the stale references in ci.yml comments and AGENTS.md — manual versioning remains the version of record.

## [0.59.1](https://github.com/Wilfredery/SystemFact/compare/v0.59.0...v0.59.1) (2026-12-11)

### Bug Fixes

* **suscripciones:** billing follow-ups — `retirar-cancelacion` now applies the same row-lifetime rule as the request path: a cancellation request superseded by a renewal (webhook opened a fresh ACTIVA row) no longer governs, so withdrawing it refuses with `CANCELACION_NO_PROGRAMADA` instead of writing a misleading RETIRO row (parked follow-up from Judgment Day round-2 NEW-1). The `/suscripcion/exportar-datos` 500 catch now logs its cause server-side (`console.error`) while keeping the client response unchanged.

## [0.59.0](https://github.com/Wilfredery/SystemFact/compare/v0.58.0...v0.59.0) (2026-12-11)

### Features

* **legal:** text version 1.4 (effective 2026-12-11) — the invoicing clause now says Paddle (our payment partner, as merchant of record) issues the charge and the invoice, with Dominican fiscal receipts coordinated on request (replacing the per-charge NCF promise, per the Paddle rail decision); the retention wording now covers expiry as well as cancellation ("tras cancelar o vencer tu acceso" / "cancela el servicio o su acceso vence"). Users re-accept once. Legal prerequisite for billing PR4's purge behavior reaching production.

## [0.58.0](https://github.com/Wilfredery/SystemFact/compare/v0.57.0...v0.58.0) (2026-12-11)

### Features

* **suscripciones:** cancellation flow + purge job (billing PR4) — admin-only "Cancelar suscripción" / "Retirar la cancelación" on /suscripcion (allowed even while locked); the request stores `efectivoDesde` = max(request + 15 calendar days, paid-period end; trial = now) on the INSERT-only ledger; withdrawal = a new typed RETIRO row (migration 20261211030000 adds `tipo`); the write gate locks automatically when efectivoDesde passes (shared derivation, no new enforcement code). Operator CLI gains `purgar`: derives the access end from ledger dates, adds the 30-business-day export window fail-closed on FERIADO_RD coverage, then anonymizes the company's clients through the existing Ley 172-13 machinery (idempotent, audited; fiscal documents and audit/login rows untouched). Paddle-side scheduling stays an operator step (no API key provisioned; the webhook already writes the CANCELADA ledger row).

## [0.57.0](https://github.com/Wilfredery/SystemFact/compare/v0.56.0...v0.57.0) (2026-12-11)

### Features

* **suscripciones:** per-company data export (billing PR3b) — admin-only GET `/suscripcion/exportar-datos` returning a ZIP of the company's own data as capped JSON files (identity/branches/users, clientes, proveedores, productos, categorias, ventas + line details, facturas, notas crédito/débito, inventario, cobros, compras, inventory movements, audit trail via the hard allowlist, subscription ledger + Paddle events) plus a manifest; the "Descargar mis datos" entry on /suscripcion; always allowed even while the tenant is locked (reads never gate); tenant-readable EVENTO_PADDLE select policy (migration 20261211020000) so the billing section is non-empty under RLS; Judgment Day dual review: round-1 findings fixed, both judges PASS; new direct dependency `fflate` 0.8.3 (prod audit clean).

## [0.56.0](https://github.com/Wilfredery/SystemFact/compare/v0.55.1...v0.56.0) (2026-12-11)

### Features

* **suscripciones:** the subscription enforcement gate (billing PR3a) — withTenantTransaction gained the explicit suscripcion decision on all 75 action call sites (verificar on writes, omitir on reads); gate dormant until FECHA_INICIO_FACTURACION, fail-closed once activated; new local ESLint rule enforces the explicit decision everywhere. No tenant-visible change until the owner activates.

## [0.55.1](https://github.com/Wilfredery/SystemFact/compare/v0.55.0...v0.55.1) (2026-12-11)

### Bug Fixes

* **suscripciones:** /suscripcion renders inside `<main>` so the session smoke heading assertion works (PR2 follow-up; caught by the production smoke coverage guard).

## [0.55.0](https://github.com/Wilfredery/SystemFact/compare/v0.54.0...v0.55.0) (2026-12-11)

### Features

* **suscripciones:** tenant-visible billing (PR2) — subscription banner in the app shell (trial days, scheduled cancellation, vencida warning), /suscripcion screen with plan cards deep-linking the Paddle checkout (operator-configured URLs; unconfigured = explicit "próximamente"), signature-verified idempotent Paddle webhook route (no tenant-visible change until the owner sets FECHA_INICIO_FACTURACION and wires Paddle), operator bootstrap CLI, ledger close amendment (bootstrap may set closedAt only).
* **db:** migration 20261211010000_suscripcion_cierre — narrow bootstrap UPDATE policy + grant + close-only row trigger + widened cierre check for closed trial rows.

## [0.54.0](https://github.com/Wilfredery/SystemFact/compare/v0.53.0...v0.54.0) (2026-12-10)

### Features

* **suscripciones:** billing schema for the service itself — SUSCRIPCION append-only ledger, SOLICITUD_CANCELACION (INSERT-only), CONFIGURACION_PLATAFORMA parameters, FERIADO_RD calendar, EVENTO_PADDLE idempotency; every new company starts its trial automatically; SD-timezone trial/business-day domain math. Gate stays dormant until the owner sets FECHA_INICIO_FACTURACION. (billing PR1)

## [0.53.0](https://github.com/Wilfredery/SystemFact/compare/v0.52.0...v0.53.0) (2026-12-10)

### Features

* **legal:** pricing, trial, refund and cancellation wording (US$ 10/100, price includes ITBIS, NCF per charge, 7-day trial, no refunds, 15-day notice, data downloadable 30 business days after cancelling) and the 30-business-day rights deadline; legal text version 1.3 (effective 2026-12-10). Users re-accept once.

## [0.52.0](https://github.com/Wilfredery/SystemFact/compare/v0.51.0...v0.52.0) (2026-12-10)

### Features

* **legal:** real legal identity (ShineTechData, contact@shinetechdata.com), cedula/RNC made optional, legal text version 1.2 (effective 2026-12-10). Deploying it makes the production smoke placeholder checks pass and closes issue #307. Users re-accept the terms once.

## [0.51.0](https://github.com/Wilfredery/SystemFact/compare/v0.50.1...v0.51.0) (2026-12-06)

### Changed

* **legal:** privacy notice and terms are now version 1.1 (effective 2026-12-06), from the boss's answers of 2026-12-05.
* **legal:** the controller identity now shows the legal name AND the cedula/RNC (required, no longer optional). A new placeholder `RNCCEDULAHERE` stands in for it, so `pnpm check:legal-entity` and the production smoke placeholder check stay red until real values exist.
* **legal:** the privacy notice states a 30-day deadline for access, rectification, update, suppression and objection requests ("responderemos en un plazo de 30 días").
* **legal:** the terms name the jurisdiction city: "Santo Domingo, Distrito Nacional, República Dominicana".
* **legal:** retention wording is now plain: fiscal documents are never deleted; audit rows and login-attempt rows (including the IP address) are kept with no deletion deadline; people and clients are deactivated or anonymized, not deleted.
* **legal:** the other sections (roles, cookies, hosting in the United States, liability cap, fiscal disclaimer) are unchanged.

### Deploy note

* Every user will be asked to accept the new version once (the acceptance log records version 1.1). The production smoke user `DEMO-prod-smoke` must accept it by SQL after the deploy, or the session smoke stops at the terms page. See `odd/tasks/prod-smoke.md`.

## [0.50.1](https://github.com/Wilfredery/SystemFact/compare/v0.50.0...v0.50.1) (2026-12-06)

### Fixed

* **deploy:** `.vercelignore` now also excludes `test-results` and `playwright-report`, so local Playwright output (which can hold data from a smoke run against the real login) is never uploaded to Vercel with a deploy.

## [0.50.0](https://github.com/Wilfredery/SystemFact/compare/v0.49.4...v0.50.0) (2026-12-06)

### Added

* **producto:** the product edit dialog suggests a sale price from the average cost and the product's margin, or the global margin when the product has none (ITBIS is shown on top). An administrator can apply the suggestion to the price field and save; nothing changes until they press Save, and saving uses the same audited update as any other price change. Products with no cost yet or no margin get an explanatory message instead.

### Deploy note

* The migration `20261206120000_producto_margen_porcentaje` must be applied to production BEFORE deploying this version.

## [0.49.4](https://github.com/Wilfredery/SystemFact/compare/v0.49.3...v0.49.4) (2026-12-06)

### Added

* **tenant:** an administrator can set or clear one global margin percentage per company in Administración > Configuración (0 to 999.99, up to 2 decimals; an empty setting means no global margin). Changes keep their history and are recorded in the audit log. Nothing is priced from it yet, and there is no database migration.

## [0.49.3](https://github.com/Wilfredery/SystemFact/compare/v0.49.2...v0.49.3) (2026-12-05)

### Added

* **producto:** an administrator can set or clear a product's own margin percentage (0 to 999.99, up to 2 decimals) in the product edit dialog. An empty field means the product has no margin of its own. The margin is not used to price anything yet.

## [0.49.2](https://github.com/Wilfredery/SystemFact/compare/v0.49.1...v0.49.2) (2026-12-06)

### Added

* **producto:** a product can now store its own margin percentage (0 to 999.99, up to 2 decimals), editable through the existing product edit action and recorded in the audit log. The database also enforces the range. This is the second step of the margin-based suggested sale price: no screen shows or edits it yet and no price changes, so nothing changes for users.

## [0.49.1](https://github.com/Wilfredery/SystemFact/compare/v0.49.0...v0.49.1) (2026-12-06)

### Added

* **producto:** pure domain function `calcularPrecioSugerido` (first step of the margin-based suggested sale price): average cost x (1 + margin %), half-up to 2 decimals, ITBIS previewed on top, none for exempt products, no suggestion without cost or margin. Not wired to any screen yet, so nothing changes for users.

## [0.49.0](https://github.com/Wilfredery/SystemFact/compare/v0.48.0...v0.49.0) (2026-12-05)

### Added

* **clientes:** an administrator can anonymize a client (Ley 172-13). A client with no fiscal documents loses name, phone, address and RNC/cédula; a client with fiscal documents keeps name and RNC/cédula, because issued invoices and the 607/608 reports read them, and loses phone and address. The dialog warns that an open credit balance stays collectable. Anonymizing twice changes nothing.
* **clientes:** an administrator can download all personal data held about one client (access right): the client row, its fiscal documents and its audit rows, as a file that is never cached.
* **legal:** after login each user must accept the current privacy policy and terms once per version; the acceptance (document, version, UTC time) is stored in a new append-only table with row-level security. No IP address is stored.
* **docs:** a written breach-response protocol in `odd/breach-protocol.md`.

### Changed

* **auditoría:** new audit rows for client changes record which fields changed, never the personal values. Existing rows are untouched.

### Deploy note

* The migration `20261122120000_usuario_aceptacion` must be applied BEFORE the code is deployed, or every user is locked out of the app. Test users of the production smoke must accept the current terms once by hand.

## [0.48.0](https://github.com/Wilfredery/SystemFact/compare/v0.47.16...v0.48.0) (2026-11-22)

### Added

* **legal:** public privacy policy (`/privacidad`) and terms and conditions (`/terminos`) in Spanish, readable with or without a session, each with a version and an effective date. The privacy policy states that only strictly necessary login cookies are used and no trackers, names the controller and processor roles, and lists the Ley 172-13 rights. The login footer links to both. The text is a draft pending legal review, and the legal entity data (`LEGAL_ENTITY`) still holds placeholders the owner must fill before deploy.
* **seguridad:** the auth gate now lets `/privacidad` and `/terminos` through for everyone; every other route is still protected, and a signed-in user is not redirected away from them.
## [0.47.16](https://github.com/Wilfredery/SystemFact/compare/v0.47.15...v0.47.16) (2026-12-05)

### Changed

* **accesibilidad (CI):** every `eslint-plugin-jsx-a11y` recommended rule now fails lint (it was 6 rules as warnings), and a Playwright check runs axe (WCAG 2.1 A/AA) on the public login page. No visible change for users.

## [0.47.15](https://github.com/Wilfredery/SystemFact/compare/v0.47.14...v0.47.15) (2026-12-05)

### Fixed

* **dependencias:** `cross-spawn` is forced to 7.1.2 or later inside its major (override in `app/pnpm-workspace.yaml`). It reached production scope through the Prisma CLI chain and had three advisories: GHSA-ghv9-86vm-4v8m (critical), GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f (high), all command or argument injection on Windows. `pnpm audit --prod --audit-level high` is clean again.

## [0.47.14](https://github.com/Wilfredery/SystemFact/compare/v0.47.13...v0.47.14) (2026-11-22)

### Fixed

* **factura impresa:** the banner of a cancelled (CANCELADA) document now reads "no se reporta en el 607 ni en el 608". It used to say "606/607", but the 606 is purchases and never applies to a sale, and a cancelled sale is not reported in the 607 either. Annulled (ANULADA) documents are unchanged and still say they are reported in the 608.

## [0.47.13](https://github.com/Wilfredery/SystemFact/compare/v0.47.12...v0.47.13) (2026-11-22)

### Fixed

* **factura impresa:** a negative pending balance (a credit note issued after the invoice was fully paid) now prints as "Saldo a favor" (status row and amount row, amount shown as the credit, e.g. RD$ 50.00) instead of "Saldo pendiente RD$ -50.00", which read as if the customer owed money. Other statuses are unchanged.
* **categorías (auditoría):** the capped audit copy of a very long category name now ends with "…" so a truncated value is never mistaken for the full one, and the cut never splits an emoji.

## [0.47.12](https://github.com/Wilfredery/SystemFact/compare/v0.47.11...v0.47.12) (2026-11-22)

### Fixed

* **devolución:** when loading the sale for a return fails because of a connection problem, the message now carries a stable error code ([CONEXION_FALLIDA]) like the other return errors, so it can be quoted to support. The text is the same catalog message; the raw error is still never shown. The "could not confirm the credit note" message after a failed submit now carries [RESULTADO_INCIERTO] too, with the same wording (it still asks to check the sale's returns before retrying). Both messages now live in the error catalog instead of the component.

## [0.47.11](https://github.com/Wilfredery/SystemFact/compare/v0.47.10...v0.47.11) (2026-11-22)

### Fixed

* **auditoría:** the "Anterior → Nuevo" column now also shows three pure state changes for administrators: a category deactivated (Activa → Inactiva), a sale cancelled (Borrador or Confirmada → Cancelada) and an invoice voided (Vigente → Anulada). Other Venta, Factura and Categoria rows (totals, client ids, typed names) stay hidden: the list is default-deny and the raw stored values never leave the server.

## [0.47.10](https://github.com/Wilfredery/SystemFact/compare/v0.47.9...v0.47.10) (2026-11-22)

### Fixed

* **categorías:** creating or renaming a category with a very long name (about 240+ characters) no longer fails. The audit entry stores the name inside a 255-character column, so the database rejected it and the whole operation was rolled back. The audit copy of the name is now capped at 100 characters; the category keeps its full name.

## [0.47.9](https://github.com/Wilfredery/SystemFact/compare/v0.47.8...v0.47.9) (2026-11-22)

### Fixed

* **factura impresa:** the invoice no longer claims "Contado" or "Crédito". The system does not store a sale's payment condition (balances are derived, ADR-017), so the old label was a guess from the balance: a settled credit sale printed "Contado — pagada" and a refunded cash sale would print "Crédito". The row is now "Estado del pago" and shows only what the data proves: "Pagada" (balance zero) or "Saldo pendiente". Amounts, NCF and taxes are unchanged. Storing the payment condition on the invoice stays a possible follow-up (needs a migration and a decision on old invoices).

## [0.47.8](https://github.com/Wilfredery/SystemFact/compare/v0.47.7...v0.47.8) (2026-11-22)

### Fixed

* **devolución:** the "Devolver venta" opener is locked while a credit note is being issued, so it can no longer close the form and hide the NC/NCF result. If the submit call itself fails, the message now says it could not be confirmed whether the credit note was issued and asks to check the sale's returns before retrying. The "Cerrar" button looks disabled while sending.
* **factura impresa:** a negative pending balance (a credit note issued after full payment) prints again with the "RD$" prefix ("RD$ -50.00"), as before v0.47.6.

## [0.47.7](https://github.com/Wilfredery/SystemFact/compare/v0.47.6...v0.47.7) (2026-11-22)

### Fixed

* **devolución:** the return form no longer hangs or locks when the server call itself fails. If reading the sale rejects, the form shows a connection error instead of "Loading…" forever; if issuing the credit note rejects, the error is shown and the submit button is enabled again. The form and its opener are now in Spanish ("Devolver venta", "Motivo de la devolución", "Emitir nota de crédito", "Nota de crédito NC #… emitida"). Business rules, payload and the single-flight guard are unchanged.

## [0.47.6](https://github.com/Wilfredery/SystemFact/compare/v0.47.5...v0.47.6) (2026-11-22)

### Fixed

* **factura impresa:** the printable invoice no longer formats or compares money through floating-point numbers. Amounts print through the shared money formatter and zero checks (discount, exempt subtotal, pending balance, line discount) use exact decimals. The printed document is unchanged for normal values. The invoice state is now typed from the schema (VIGENTE/CANCELADA/ANULADA), so a new state cannot silently print the "anulado" banner.

## [0.47.5](https://github.com/Wilfredery/SystemFact/compare/v0.47.4...v0.47.5) (2026-11-22)

### Fixed

* **selector de sucursal:** the branch dropdown showed the branch's database id (for example `4`) instead of its name; it now shows the name, with `(actual)` on the current branch, the same text as in the open list. The page title is now a real level-1 heading (the page had none). Found by the final production crawl of the screen audit; covered by two new unit tests.

## [0.47.4](https://github.com/Wilfredery/SystemFact/compare/v0.47.3...v0.47.4) (2026-11-22)

### Changed

* **design system (screen audit, T5):** the last screens on raw Tailwind colors move to the design-system tokens of the wireframe-aligned boards: the printable invoice screen, the return form and its button, the fiscal and operational report panels, the dialog backdrop and the page titles of Clientes, Productos and Proveedores. The unused `dark:` variants are gone. The invoice's print stylesheet keeps its own literal colors on purpose (paper output must not depend on a theme).
* **guard:** one app-wide test now scans every component and page under `app/src` and fails on any raw palette class, arbitrary color or `dark:` variant, so a new file is covered the moment it exists. It replaces the need to keep per-screen lists.

## [0.47.3](https://github.com/Wilfredery/SystemFact/compare/v0.47.2...v0.47.3) (2026-11-22)

### Changed

* **clientes, productos, proveedores (screen audit, T4):** the three master-data screens, their create/edit forms and their deactivate dialogs use the design-system tokens of the wireframe-aligned boards instead of raw Tailwind colors: primary buttons on the accent green, inputs and tables on `line`/`surface`, table headers on `surface-muted`, the Activo badge on the `success` pair, the Inactivo badge muted, error notices on `danger` and the success notice on `success`. The unused `dark:` variants are gone. One guard test covers all nine files. Layout and copy are unchanged.

## [0.47.2](https://github.com/Wilfredery/SystemFact/compare/v0.47.1...v0.47.2) (2026-11-22)

### Changed

* **dashboard (screen audit, T3):** the dashboard header, greeting, alerts and KPI tiles (also shown on `/reportes`) use the design-system tokens of the wireframe-aligned boards instead of raw Tailwind colors: logo tile on the accent green, text on `ink`/`ink-muted`, borders on `line`, the role notice on the `warn` pair and the error notice on `danger`. The unused `dark:` variants are gone (the design system is light-only). A source-level guard test keeps raw palette, arbitrary colors and `dark:` out of both files. Layout and copy are unchanged.

## [0.47.1](https://github.com/Wilfredery/SystemFact/compare/v0.47.0...v0.47.1) (2026-11-22)

### Fixed

* **compra:** a purchase (create and draft edit) now accepts at most 100 lines, the same bound as returns. The lines feed `id IN (...)` lookups and had no upper limit.
* **producto:** the category selector of the products screen is capped at 200 rows (the value the inventory category filter already uses). Audit of the other five `findMany` without a limit found them bounded by their input or a calculation input where a cap would silently corrupt the result (balances, mora, reversed-payment audit rows, role validation), so they stay as they are.

## [0.47.0](https://github.com/Wilfredery/SystemFact/compare/v0.46.1...v0.47.0) (2026-11-22)

### Added

* **boundaries (screen audit, PR-A):** branded Spanish pages on the design-system tokens for a page that does not exist (`not-found`, 44px targets, link home), for a failed screen (`error`, inside the app shell for the authenticated area, plus a `global-error` last resort; they show only an opaque reference code, never the error message) and for a screen that is loading (`loading`, announced as a busy status). The 404 renders per request, so Next can stamp the CSP nonce on its scripts: the default 404 logged two Content-Security-Policy script violations in the browser console.

### Changed

* **root:** `/` redirects to the login (an authenticated user is bounced to the dashboard by the proxy). The create-next-app starter page and its five starter `public/*.svg` files are gone; the security-headers e2e that used `/next.svg` as its static-asset probe now uses a dedicated `public/asset-probe.svg`.
* **venta:** the POS heading is now "Punto de venta" (was "Point of sale"); the e2e specs and the production smoke/demo lanes that wait for it follow.

### Fixed

* **caja:** the "Exportar PDF" link no longer triggers Next's viewport prefetch. That prefetch fired a `_rsc` request at the PDF route handler on every page view and it never completed, so the page never went network-idle on desktop.

## [0.46.1](https://github.com/Wilfredery/SystemFact/compare/v0.46.0...v0.46.1) (2026-11-22)

### Changed

* **e2e:** the local Playwright config no longer offers the opt-in Vercel protection-bypass header (`E2E_PROTECTION_BYPASS`). It contradicted the project rule of no protection-bypass option at all; no workflow or document used it. A guard test now pins that the config never offers one. Nothing the deployed app serves changed.

## [0.46.0](https://github.com/Wilfredery/SystemFact/compare/v0.45.0...v0.46.0) (2026-11-21)

### Added

* **auditoria (UI/UX board 09, slice C):** the audit table has an `Anterior → Nuevo` column. It shows values only for a hard, default-deny allowlist: Producto CREAR (code and ITBIS rate), Producto CANCELAR (Activo/Inactivo) and Producto LEER (result count); every other row shows a dash, because the other writers store personal data, amounts, NCFs, costs or free text.

### Security

* **auditoria:** the raw `valorAnterior`/`valorNuevo` columns no longer leave the repository. Before this release they were sent to the browser in every audit row (hidden by the UI but readable in the response by an administrator); now the row carries only the allowlisted, server-built display text, and a malformed or unexpected payload yields no text at all.

## [0.45.0](https://github.com/Wilfredery/SystemFact/compare/v0.44.0...v0.45.0) (2026-11-21)

### Added

* **auditoria (UI/UX board 09, slice B):** the audit table shows the user's login name (with the company-code prefix, full name on hover) and the branch name instead of numeric ids, and the Usuario and Sucursal filters are now selects ("Todos" / "Todas" first) fed by the company's users (capped at 500, active first) and branches. Inactive users and branches stay selectable and are labelled, because old audit rows reference them. The names come from the same page query inside the existing company-wide read window, behind the same admin gate; only login name, full name and active flag leave the server. The old → new values stay hidden (separate decision).

## [0.44.0](https://github.com/Wilfredery/SystemFact/compare/v0.43.1...v0.44.0) (2026-11-21)

### Added

* **auditoria (UI/UX board 09, slice A):** the audit screen aligns to the factura.penpot wireframe 09 — a `Solo Administrador` badge, the wireframe subtitle, the footer note "Registro de auditoría — Solo lectura · Inmutable (append-only)", the six columns in wireframe order with the new `Entidad` column (`scope="col"` headers), the whole screen on the F0 design-system tokens pinned by a no-raw-palette guard, 44px touch targets and accessible names equal to the visible labels. The `Auditoría` sidebar link is now shown to administrators only; the server-side gate of `/auditoria` is unchanged and stays the real security. Not in this slice (separate decisions): user and branch names with selects, and the old → new values, which stay hidden.

## [0.43.1](https://github.com/Wilfredery/SystemFact/compare/v0.43.0...v0.43.1) (2026-11-21)

### Changed

* **login (UI/UX board 01):** the card follows the wireframe copy ("Inicia sesión para continuar.", button "Iniciar sesión") and shows the `CÓDIGO-usuario` format hint under the username field. The inert "Recuperar contraseña" control (a focusable fake link; self-service reset cannot exist because the sign-in email is not a real mailbox, ADR-014) is replaced by plain text pointing to the administrator. The username field disables phone auto-capitalisation, autocorrect and spell-check, and the error alert is linked to both fields (`aria-invalid`, `aria-describedby`). No auth logic, error message or format check changed, so login stays a non-enumeration surface. The shared E2E login helper follows the new button name.

## [0.43.0](https://github.com/Wilfredery/SystemFact/compare/v0.42.2...v0.43.0) (2026-11-21)

### Added

* **multi-company (company code):** every company now has a mandatory, immutable `EMPRESA.codigo` (3-6 characters `A-Z0-9`, unique, never reused) and every username is `<CODIGO>-<usuario>` (for example `DEMO-admin`), both enforced in the database by triggers (`empresa_codigo_immutable`, `usuario_nombre_prefijo_guard`) and validated in the app. Login stays lenient and canonicalises what is typed (`demo-Admin` -> `DEMO-admin`) without adding any new error, so it is not an enumeration oracle. New operator script `provision-empresa.ts` creates a company (code, first branch, roles, settings, its OWN NCF ranges, first administrator) in one transaction, dry-run by default. Seeds, CI fixtures and docs follow the new rule. Decision record: `odd/tasks/multi-company-codigo.md` (ADR-021).

### Changed

* The production test users are renamed with the `DEMO-` prefix at rollout, together with their Supabase Auth emails and the `PROD_USER`/`DEMO_USER` secrets.

## [0.42.2](https://github.com/Wilfredery/SystemFact/compare/v0.42.1...v0.42.2) (2026-11-21)

### Fixed

* **security (tenant kill switch):** `Empresa.activa` was declared but never enforced. Login now refuses a user of an inactive company (new stable code `AUTH_EMPRESA_INACTIVA`, session signed out, not counted as a throttle attempt) and every per-request session resolves to no session for an inactive or unreadable company (fail closed). A new database trigger (`empresa_activa_guard`) makes `EMPRESA.activa` changeable only in bootstrap mode, closing the hole where any tenant session could flip its own company's flag through `empresa_modify`. Production has one company and it is active, so no tenant is affected. The migration is applied to production separately, on the owner's approval.

## [0.42.1](https://github.com/Wilfredery/SystemFact/compare/v0.42.0...v0.42.1) (2026-11-21)

### Fixed

* **administracion:** the tab bar follows the WAI-ARIA tabs pattern — roving tabindex, ArrowLeft/ArrowRight (wrap), Home and End move focus only, Enter/Space activate; and a link to `/administracion` without `tab` but with `busqueda`, `activo` or `page` opens the Usuarios tab again, so old bookmarks keep their filters.

## [0.42.0](https://github.com/Wilfredery/SystemFact/compare/v0.41.0...v0.42.0) (2026-11-21)

### Added

* **administracion (UI/UX board 08):** the Administración screen aligns to the factura.penpot wireframes 08a/08b/08c — five tabs in wireframe order (Empresas, Sucursales, Usuarios, Roles, Configuración) opening on Empresas; a read-only Empresas tab (company and all its branches with how many are active, no create/edit/delete: no company write use case exists and master entities are never deleted); a read-only Roles tab fed by the new server-gated `listarRolesAdministracionAction`; a "Buscar sucursal..." search on Sucursales; the Usuarios Roles column lists every role joined with " · "; tablist/tabpanel accessibility semantics; the whole admin scope retrofits to the F0 design-system tokens, pinned by a source-level no-raw-palette guard. NCF sequences stay read-only and there is no global "Guardar cambios" (per-card edits keep their own confirm).

## [0.41.0](https://github.com/Wilfredery/SystemFact/compare/v0.40.0...v0.41.0) (2026-11-20)

### Added

* **reportes (UI/UX board 07):** Rentabilidad por producto and Analítico comparativo align to the factura.penpot wireframes 07a/07b — the 07a table adopts the wireframe columns (Ventas and Costo in; Inversión/Capital as KPI tiles), with a TOTAL row sourced from the same page-independent summary as the CSV footer; the 07b comparativa renders per-period rows (actual/anterior) with Variación RD$/% columns; KPI tiles on both boards; the whole board scope retrofits to the F0 design-system tokens (31 raw-palette sites, source-level no-raw-palette guard).

### Fixed

* Rentabilidad Costo is the true COGS (Salida × costoPromedio — the term the margin subtracts), and the margen derives from the rounded costo so Ventas − Costo = Margen holds to the cent; the CSV export gains the Costo column for EXP-2 parity (JD dual review round 1, CRITICAL).
* Reportes route shell error/empty states and the report selector use semantic tokens; two integration dead bindings removed.
## [0.40.0](https://github.com/Wilfredery/SystemFact/compare/v0.39.0...v0.40.0) (2026-11-20)

### Added

* **caja (UI/UX board 06):** the Cierre diario de caja and Resumen del día screens align to the factura.penpot wireframes 06a/06b — the whole module retrofits to the F0 design-system tokens (23 raw-palette sites, source-level no-raw-palette guard), the negative Diferencia KPI renders with the danger token, the disabled Cerrar caja control adopts the shared disabled recipe, and the method table gains proper column semantics. Behavior decisions kept: the day is server-derived (America/Santo_Domingo, no date control) and Cerrar caja stays disabled — the close is a derived report, never stored.

### Fixed

* CajaScreen converted to a server component (zero interactivity): no client JS shipped for the view (AGENTS.md server-by-default, gga adjudication).
* Two integration-test dead bindings removed (lint hygiene).
## [0.39.0](https://github.com/Wilfredery/SystemFact/compare/v0.38.2...v0.39.0) (2026-11-20)

### Added

* **compra (UI/UX board 05):** the purchase screens align to the factura.penpot wireframes 05a/05b — a nota-fiscal banner whose NCF kind shares the Comprobante line source (B01 for MERCANCIA, B11 otherwise; retention law figures as owner-approved fixed copy), the shared F0 NumericKeypad on Cantidad and Costo unitario (first tap replaces the focused value, later taps append, keypad closes on non-keypad focus), and "Ver detalle" granted to every read role while write actions stay Administrador-gated.
* **compra + inventario (F0 retrofit, boards 04–05):** every raw Tailwind palette class in the compra UI (list, form, CxP panel, cancellation dialog, route shell) and the inventario screens maps to system.md tokens, guarded by a source-level no-raw-palette test.
* **inventario (UI/UX board 04):** consulta and ajuste aligned to wireframe 04 — row menu with ajustar-prefill and exact product history filter, frozen MOTIVOS_AJUSTE enum, NumericKeypad quantities, top-right +Ajustar CTA, Disponible copy, --success foreground token.

### Fixed

* compra draft-edit keypad no longer silently corrupts stored quantities/costs (first-tap-replace rule pinned by tests); two stale lint warnings removed.

## [0.38.1](https://github.com/Wilfredery/SystemFact/compare/v0.38.0...v0.38.1) (2026-11-19)

### Fixed

* **smoke/demo lanes:** the production smoke now covers the new `/cobros/factura/[facturaId]` route and matches the board-03 F0 markup; the demo POS helper follows the shipped post-confirm flow (S5 receipt navigation, collapsed draft list S6) and validates the NCF grammar on both surfaces. Test-only; no production code changed.

## [0.38.0](https://github.com/Wilfredery/SystemFact/compare/v0.37.3...v0.38.0) (2026-11-19)

### Added

* **venta (UI/UX board 02):** the POS aligns to the factura.penpot wireframe — Despachador granted POS access per the wireframe role map (ROLES_VENTA), quick-amounts row (exact/RD$100/200/500/1000/2000/5000) beside the on-screen numeric keypad, per-line ITBIS-rate chips, cash-only sales navigate to the generated receipt, drafts collapsed by default, server-side role matrix pinned by tests.
* **cobros (UI/UX board 03):** Cobrador joins the collections role matrix per the wireframe; board shows client names and days outstanding; KPI strip (total pendiente / facturas pendientes / en mora) computed from the canonical ADR-017 saldo; search plus "Próximas a vencer" panel; new per-invoice detail route with payment history; payment form gains a server-banded fecha del pago and optional referencia (new Pago.referencia column, migration 20261118120000); confirmation is an explicit F0 modal with the shared keypad; the whole module retrofits to F0 tokens.
* **inventario (UI/UX board 04):** consulta rows gain a manage-group ⋯ menu (Ajustar prefills the adjust form with the product's code; Historial opens the movement history filtered by EXACT product code, a new `productoCodigo` filter taking precedence over the free-text search); "Cantidad a ajustar" label with the shared NumericKeypad; the manual-adjustment reason becomes a frozen `MOTIVOS_AJUSTE` enum enforced at the zod transport and domain boundary before composition; the UI retrofits to F0 tokens/primitives with a new `--success-fg` WCAG-AA token.

### Fixed

* Judgment-Day dual review remediations across the three boards: cash sale no longer navigates away before the crédito verdict/NCF banner renders; hidden return button for roles the server rejects; payment modal can no longer be closed during an in-flight confirm (double-coBRO guard); fecha del pago horizon config read lazily; a per-row menu rendered only with the server-granted permission; keypad decimal edge states; stale docblock comments and idempotency notes corrected.

## [0.37.3](https://github.com/Wilfredery/SystemFact/compare/v0.37.2...v0.37.3) (2026-11-18)

### Fixed

* **cobros/devolucion:** security hardening from the scoped audit (owner-approved): the `DEVOLUCION:` idempotency-key namespace is reserved server-side — a manual refund claiming it (any casing) is rejected with the new stable code `PAGO_IDEMPOTENCIA_RESERVADA` before any lookup, so it can no longer pre-block a predictable future return; the devolución auto-refund now uses its own entry point that mints those keys. Branch-GUC restores moved to `finally` in the cobros receipt allocator, the idempotency lookup, and the compra correlativo. The return flow locks FACTURA before EMPRESA and inventory (global FACTURA→EMPRESA→INVENTARIO, same order as the cobro/refund paths), removing a cross-flow deadlock window, and fails closed if the invoice stops being VIGENTE under the lock. The audited role exception is documented: the automatic refund runs under the return's role gate and is capped at the ITBIS-inclusive value of the returned goods and the cash actually collected; free-form manual refunds stay Administrador-only.

## [0.37.2](https://github.com/Wilfredery/SystemFact/compare/v0.37.1...v0.37.2) (2026-11-18)

### Fixed

* **devolucion:** credit notes and cash refunds now net on the ITBIS-inclusive basis in every CxC balance (canonical ADR-017 aggregate, its coupling fragment, the row-locked payment-gate recompute, and the estado de facturas report grid). A fully returned CONTADO sale no longer computes a negative saldo — it nets to exactly 0.00, matching what DGII 607/IT-1 already report. The return flow also auto-registers the cash refund (`REEMBOLSO`) bounded by what the cliente actually paid, takes the EMPRESA row lock first (removing a deadlock cycle against a concurrent sale confirmation), and rolls back the whole return if the refund is rejected.

## [0.37.1](https://github.com/Wilfredery/SystemFact/compare/v0.37.0...v0.37.1) (2026-11-17)

### Fixed

* **venta:** CONFIRMADA rows in the POS "My drafts" list now carry a "Ver factura" link to the print view `/venta/factura/{facturaId}` (the list rows expose the linked invoice's id) — closing the discoverability gap the changelog previously documented as future work. **ci:** the production-demo CSP walker resolves the new `[facturaId]` dynamic segment from the estado de cuenta UI (its own UI-derived id discipline), which un-blocks the demo lane after the print view shipped.

## [0.37.0](https://github.com/Wilfredery/SystemFact/compare/v0.36.2...v0.37.0) (2026-11-17)

### Features

* **venta:** the fiscal invoice now prints. After confirming a sale, `/venta/factura/{facturaId}` (reachable for Administrador/Operador; a POS shortcut link is future work) renders the persisted VIGENTE invoice as a print-ready document following DGII 254-06/NG 06-2018: voucher denomination per type top-right, the NCF visible with its expiry date resolved from the sequence range that contains it (never hardcoded, never "today's" range), emisor identity (name/RNC/address/phone/sucursal), receptor identity (RNC for B01), the frozen sale lines, ITBIS desglosado per rate (pure aggregation of the frozen line rates — a later TASA_ITBIS edit can never rewrite a past invoice), descuento, total, and forma de pago derived from the ADR-017 canonical balance. The view is a representation of the persisted record: it mints no NCF and mutates nothing; CANCELADA/ANULADA invoices render prominent banners (sin efecto fiscal / reportado en el 608). First real print CSS in the app (`@media print` isolation so only the document prints, `@page` margins; scripts stay nonce-only under the enforced CSP). Visual output verified by print-media emulation screenshots + PDF (odd/tasks/factura-print.md L3); local lane 32 passed / 0 failed; server-side role gates on every path.

## [0.36.2](https://github.com/Wilfredery/SystemFact/compare/v0.36.1...v0.36.2) (2026-11-17)

### Fixed

* **security:** the CSP report endpoint now bounds log volume across requests, not just within one: a per-instance token budget (30 lines per rolling 60 s window) sits in front of the logger, so repeated small POSTs can no longer grow log volume without bound. Stated honestly in code: this is real protection per serverless instance and no global guarantee — the durable global cap belongs to a Vercel Firewall rate rule on this path, recommended in the tracker for the dashboard owner; dropped reports still answer 204, so the browser contract never changes. Also: the overclaiming comments ("a hostile POST cannot buy log lines") now say exactly what the code enforces, and the declared-`Content-Length` short-circuit branch (untested — a string-built Request carries no content-length) has dedicated tests both over and under the cap.
* **ci:** the version-bump guard now reads `git diff --name-only -z` and parses by NUL without trimming, so git C-quoted paths (quotes, backslashes, control chars) and real filenames with leading/trailing spaces are classified correctly instead of misread into false failures; the root-anchoring comment now states that a slash-less pattern is deliberately stricter than gitignore; and the exempt-list comment is now truthful after the AGENTS.md amendment adds `**/*.test.tsx`/`**/*.spec.tsx` (the rule exempts tests, not one extension — the project ships RTL `.test.tsx` suites).

## [0.36.1](https://github.com/Wilfredery/SystemFact/compare/v0.36.0...v0.36.1) (2026-11-17)

### Fixed

* **ci:** the version-bump guard now verifies that the version actually INCREASED (app/package.json strictly greater at HEAD than at the base, and .release-please-manifest.json agreeing), not merely that one of the three version files was touched — so a one-byte CHANGELOG edit no longer satisfies the guard, and an `app/package.json`-only change with runtime fields (dependencies, engines) and an unchanged version now fails instead of shipping untagged. The job also diffs the live `origin/<base_ref>` instead of the event-frozen PR base sha, matching the `commits` job, so a master that advances mid-PR can no longer make the guard name paths the PR never touched. All three defects were found and confirmed by the Judgment Day audit before the fix; 45 node:test cases cover the new rule.


## [0.36.0](https://github.com/Wilfredery/SystemFact/compare/v0.35.1...v0.36.0) (2026-11-16)

### Features

## [0.35.2](https://github.com/Wilfredery/SystemFact/compare/v0.35.1...v0.35.2) (2026-11-16)

### Changed

* **ci:** the release-bump rule from AGENTS.md (2026-11-04 amendment) is now enforced mechanically: a new `version-bump` job in the CI gate runs `app/tools/scripts/check-version-bump.mjs`, which fails the PR when any non-exempt path changed (app/src/**, app/prisma/**, next.config.ts, proxy.ts, runtime package.json fields, .github/workflows|actions/**) and none of app/package.json, .release-please-manifest.json or app/CHANGELOG.md did. Exempt paths (docs/**, odd/**, *.md, README*, LICENSE*, *.test.ts(x), *.spec.ts(x), app/tools/**) ride into the next changelog without paying a tag, exactly as the rule reads. The guard's glob and decision logic is covered by 42 node:test cases; this PR's own diff is non-exempt and carries its bump.

## [0.35.1](https://github.com/Wilfredery/SystemFact/compare/v0.35.0...v0.35.1) (2026-11-16)

### Changed

* **security:** the development-only dependency audit is now clean: zero known vulnerabilities across the whole project (production was already clean). Upgrades, quoted per the dependency rule: shadcn 4.21.4 -> 4.23.0 (upstream release notes: shadcn 4.22.0 moves the CLI to Zod 4 and 4.23.0 switches the MCP server to the TypeScript SDK v2, which clears the high-severity zod advisory GHSA-mrhx-c7xc-m3w5 from the dev tree), and two cross-major overrides to the now-patched versions glob 14.0.2 (GHSA-3g3m-2fjr-6pw4, AbortSignal cancellation bypass) and minimatch 11.0.1 (GHSA-3h5v-q93c-6h6q, globparts amplification). Nothing that runs in production changes: these are developer tools, so no deploy and no release artifacts beyond the version files. Verified with the full green suite including an eslint run (the minimatch chain) and a jest coverage run (the glob chain), plus integration tests and the production build.

## [0.35.0](https://github.com/Wilfredery/SystemFact/compare/v0.34.13...v0.35.0) (2026-11-16)

### Features

* **itbis:** the Configuración tab in Administración now has a card to edit the company's list of allowed ITBIS rates (TASA_ITBIS, today 18,16,0), Administrador only (odd/tasks/itbis-tasas-edit.md, first MINOR release under the confirmed versioning rule). The screen shows the current list and its validity window; you type the new comma-separated list and save. Saving closes the current validity window at the change moment and opens a new row from it, so history is preserved and no past document changes: the new list governs from the moment of the save onward. Saving the same list again is a no-op. The form validates the format (comma-separated values between 0 and 100, no duplicates, no empty items) before sending, and the server re-checks with the same rules; a simultaneous edit by another admin returns a clear conflict message instead of overwriting. Every change writes one audit entry. The card carries a caution: confirm the legality of any new rate with your accountant before saving it; the screen enforces the format, not the legality. A database migration now restricts writes on the configuration table to Administrador sessions at the database level as well (SELECT unchanged; rows are never deleted through the application); the migration must be applied before deploying this release.

## [0.34.13](https://github.com/Wilfredery/SystemFact/compare/v0.34.12...v0.34.13) (2026-11-16)

### Changed

* **itbis:** the old hardcoded list of ITBIS rates in the code (`0, 16, 18`) was deleted (odd/tasks/itbis-tasas-config.md, sub-slice 3g, end of the feature). Nothing a visitor or user sees changes: the allowed rates come from the company's database list (`TASA_ITBIS`, today `18,16,0`) since the previous slices, and sales, purchases and products already validate against it (returns keep validating the frozen line rate by shape only, by design). The only code-level remnant is the static fallback sentence in the product error catalog, kept byte-identical ("La tasa de ITBIS debe ser 0%, 16% o 18%") for the generic default copy. From now on, changing a company's allowed rate set is a reviewed database change, not a code change. Also added a test pinning that editing a purchase validates its lines against the purchase's own stored date.

## [0.34.12](https://github.com/Wilfredery/SystemFact/compare/v0.34.11...v0.34.12) (2026-11-16)

### Features

* **itbis:** a purchase now validates each line's ITBIS rate against the company's list of allowed rates stored in the database (`TASA_ITBIS`, today `18,16,0`) at the purchase date, instead of a fixed set in the code (`odd/tasks/itbis-tasas-config.md`, sub-slice 3e). The accepted rates do not change (the same three). A well-formed rate that is no longer in the list (a retired rate, for example 7) refuses the purchase at draft time with `LINEA_INVALIDA` — you must fix the product's rate before the purchase can be saved; an editing purchase is validated against its own stored date, so changing its date is not required to keep editing. If the `TASA_ITBIS` configuration is ever missing, the purchase create and edit fail with the stable error `TASA_ITBIS_CONFIG_FALTANTE` instead of using a silent default. The purchase form on screen now only checks that the typed values are well-formed; whether the product's rate is allowed is decided by the server at save. The purchase code no longer borrows the product module's rate constants (the two domains are independent). Covered by real-database tests (full confirmed purchase at 18/16/0; a retired rate refused and a missing configuration fail on the previous code).

## [0.34.11](https://github.com/Wilfredery/SystemFact/compare/v0.34.10...v0.34.11) (2026-11-16)

### Features

* **itbis:** a sale now validates each line's ITBIS rate against the company's list of allowed rates stored in the database (`TASA_ITBIS`, today `18,16,0`) at the sale date, instead of a fixed set in the code (`odd/tasks/itbis-tasas-config.md`, sub-slice 3d). The accepted rates do not change (the same three); a product whose stored rate is written with extra zeros (`18.00`) is now accepted because it matches the list numerically. A well-formed rate that is no longer in the list (a retired rate, for example 7) refuses the sale at draft/prepare time with `LINEA_INVALIDA` — per the owner's decision, you must fix the product's rate before the sale can be saved; confirmed sales are never affected. If the `TASA_ITBIS` configuration is ever missing, the sale save fails with the stable error `TASA_ITBIS_CONFIG_FALTANTE` instead of using a silent default. The cart on screen now only checks that the typed values are well-formed; whether the product's rate is allowed is decided by the server at save. Covered by real-database tests (full sale at 18/16/0 already covered; a retired rate refused and a missing configuration fail on the previous code).

## [0.34.10](https://github.com/Wilfredery/SystemFact/compare/v0.34.9...v0.34.10) (2026-11-16)

### Features

* **itbis:** the product screens no longer crash on a product whose stored ITBIS rate is not in the company's list of allowed rates (`odd/tasks/itbis-tasas-config.md`, sub-slice 3c). Before, the product list, detail and search threw an error for such a product; now it is shown normally, with its rate followed by a **(retirada)** marker in the table and as a selected **"N% (retirada)"** option in the edit form, so an old product never shows a blank or wrong rate. The rate options in the product form now come from the company's database list (`TASA_ITBIS`, today `18%`, `16%`, `0% (exento)` in that order, default 18%) instead of a fixed list in the code. Nothing changes for the rates in use today. If the `TASA_ITBIS` configuration is ever missing, the product list, detail and search (including the product pickers in sales and purchases) fail with the stable error `TASA_ITBIS_CONFIG_FALTANTE` instead of using a silent default. Covered by a real-database test that fails on the previous code with the original crash.

## [0.34.9](https://github.com/Wilfredery/SystemFact/compare/v0.34.8...v0.34.9) (2026-11-16)

### Features

* **itbis:** creating or editing a product now checks the ITBIS rate against the company's list of allowed rates stored in the database (`TASA_ITBIS`, today `18,16,0`) instead of a fixed set in the code (`odd/tasks/itbis-tasas-config.md`, sub-slice 3b). The accepted rates do not change (the same three). What changes: a rate written with extra zeros (`18.00`, `18.0`, `018`) was rejected before and is now accepted and stored in its normal form (`18`); a well-formed rate that is not allowed (for example 19) now returns the clear error `TASA_ITBIS_INVALIDA` ("La tasa de ITBIS debe ser 0%, 16% o 18%") instead of the generic validation error; a malformed rate (empty, text, negative) still returns the validation error. An old product whose rate is no longer in the list can still be edited as long as its rate is not changed. If the `TASA_ITBIS` configuration is ever missing, the product create and edit fail with the stable error `TASA_ITBIS_CONFIG_FALTANTE` instead of using a silent default. Covered by a real-database test that fails on the previous code.

## [0.34.8](https://github.com/Wilfredery/SystemFact/compare/v0.34.7...v0.34.8) (2026-11-16)

### Bug Fixes

* **devolucion:** a return now validates the ITBIS rate FROZEN on the original sale line by shape only, not against the company's current list of allowed rates (`odd/tasks/itbis-tasas-config.md`, sub-slice 3f). Nothing changes for the rates in use today (18, 16, 0); the fix makes sure that when a rate is retired from the list later, sales made at that rate can still be returned with their original rate. Malformed rates (empty, non-numeric, negative, above 100, more than 2 decimals) are still refused with `LINEA_INVALIDA`. Covered by a real-database test that fails on the previous validation.

## [0.34.7](https://github.com/Wilfredery/SystemFact/compare/v0.34.6...v0.34.7) (2026-11-16)

### Maintenance

* **itbis:** sub-slice 3a of making the app read the allowed ITBIS rates from the database (`odd/tasks/itbis-tasas-config.md`). Adds the pure parser of the `TASA_ITBIS` comma list (rejects empty, duplicate, non-decimal, more than 2 decimals and rates above 100), the rate labels, the sentence builder, the stable error `TASA_ITBIS_CONFIG_FALTANTE` ("Falta la configuración TASA_ITBIS requerida; no se puede validar la tasa de ITBIS") and the reader `leerTasasItbisEnTx`. **Nothing calls them yet**, so there is no visible change; the following sub-slices wire the product, sale, return and purchase paths one at a time. The integration fixtures now provision `TASA_ITBIS = 18,16,0` for both test companies.

## [0.34.6](https://github.com/Wilfredery/SystemFact/compare/v0.34.5...v0.34.6) (2026-11-15)

### Features

* **itbis:** slice 2 of moving the allowed ITBIS rate list to the database (`odd/tasks/itbis-tasas-config.md`). A data migration, `20261115140000_seed_tasa_itbis`, provisions the `TASA_ITBIS` key (`18,16,0`: exactly the rates allowed today) for every existing empresa in `CONFIGURACION_EMPRESA`, idempotent (`ON CONFLICT DO NOTHING`, never updates or demotes an existing row). `pnpm seed:venta` provisions the same key for new environments and `pnpm config:verify` now checks it. **Nothing reads the new row yet** (slice 3), so applying it changes no behavior. The migration must run as a role that bypasses row-level security (production `postgres` does); verify after applying that the `TASA_ITBIS` row count equals the empresa count.

## [0.34.5](https://github.com/Wilfredery/SystemFact/compare/v0.34.4...v0.34.5) (2026-11-15)

### Maintenance

* **itbis:** slice 1 of moving the allowed ITBIS rate list to the database (`odd/tasks/itbis-tasas-config.md`). The five hardcoded copies of the set `0 / 16 / 18` (product domain and zod validations, sale calculators, return calculators, product form options) now come from ONE shared pure constant, `app/src/shared/domain/tasas-itbis.ts`. **No behavior change:** same accepted rates, same error codes and message ("La tasa de ITBIS debe ser 0%, 16% o 18%"), same form options and order. Checked by a differential run of 20 input values through 5 validators on the old and the new code: byte-identical output. No migration, nothing stored differently. The next slices add the per-empresa `TASA_ITBIS` list in the database (owner applies that migration) and then make the application read it.

## [0.34.4](https://github.com/Wilfredery/SystemFact/compare/v0.34.3...v0.34.4) (2026-11-15)

### Maintenance

* **lint:** removes 15 unused imports (0 warnings left in `src`): `auth/http/actions.login.ts` (3), `devolucion/http/actions.devolver.ts` (5), `devolucion/http/actions.shared.ts` (6) and one unused type in `venta/ui/__tests__/carro.spec.ts`. They were leftovers of the actions split in #82 (logout and current-user live in `actions.logout.ts` / `actions.user.ts`; the return action still checks the role, runs in `withTenantTransaction` and calls `crearDevolucion`). No behavior change.

## [0.34.3](https://github.com/Wilfredery/SystemFact/compare/v0.34.2...v0.34.3) (2026-11-15)

### Maintenance

* **deps:** dev-scope security advisories **35 -> 4** with patch/minor-level overrides in `app/pnpm-workspace.yaml`, one selector per vulnerable major with an upper bound (brace-expansion 1/2/5, handlebars 4 [2 critical], undici 7, systeminformation 5, body-parser 2, hono 4, @hono/node-server 2, qs 6, js-yaml 4), each with its GHSA ids in a comment. None of these packages is in the production dependency graph (`pnpm ls --prod` empty, `pnpm audit --prod --audit-level high` clean before and after), so production code is unchanged. Four advisories stay on purpose, documented in the same file: zod 3.x (patched only in 4.x), deepmerge (no patched version), glob 10 and minimatch 9/10 (patched only in a new major of the consumer). Verified: tsc, eslint, jest 225 suites / 2423 tests and the production build all pass.

## [0.34.2](https://github.com/Wilfredery/SystemFact/compare/v0.34.1...v0.34.2) (2026-11-15)

### Maintenance

* **engines:** `engines.node` is now `>=24.0.0`, the version CI, Vercel and `@types/node` already use (Playwright 1.65 no longer tests Node 20). Anyone installing on Node 20 or 22 now gets the engines warning.
* **ui:** `formatearFechaHoraSD` moves from `auditoria/ui/format` to `shared/ui/format` (the Inventario movements screen was importing it from another module). Same output (`15/09/2026, 00:00:00`), now with two unit tests; no visible change.

## [0.34.1](https://github.com/Wilfredery/SystemFact/compare/v0.34.0...v0.34.1) (2026-11-15)

### Maintenance

* **ci:** Playwright **1.57.0 → 1.65.1** (exact pin, lockfile touches only `@playwright/test`, `playwright`, `playwright-core`; the optional `fsevents` is dropped upstream). Playwright supports Ubuntu 26.04 since 1.61.0 (release notes: "Playwright now supports Ubuntu 26.04"), so the three Playwright workflows (`ci.yml` e2e job, `prod-smoke.yml`, `prod-demo.yml`) go back from the `ubuntu-24.04` pin to `ubuntu-latest`. Upstream breaking changes between 1.57 and 1.65 reviewed against this suite: none applies (no page-object classes, `tsconfig` target ES2020, `test.skip(condition, reason)` unchanged, Node 24 in CI); 1.64 now forwards `screen` from `devices["Desktop Chrome"]`. Runtime code is unchanged. `pnpm audit --prod --audit-level high`: no known vulnerabilities.

## [0.34.0](https://github.com/Wilfredery/SystemFact/compare/v0.33.0...v0.34.0) (2026-11-15)

### Features

* **tenant:** the Administrador can **deactivate and reactivate branches** from the Sucursales tab of Administración (**Desactivar** / **Activar**, with an **Inactiva** badge). A branch cannot be deactivated while it has active users, stock above zero, draft sales or draft/pending purchases, or customers with an unpaid balance; the message lists every blocker with its count. The current branch and the last active branch cannot be deactivated. Deactivation is serialized with user moves and branch switches (row locks) and uses optimistic locking; every change writes one audit row. No migration.

### Bug Fixes

* **tenant:** activating a user whose branch is inactive is now refused (`TEN_USUARIO_SUCURSAL_INACTIVA`).

## [0.33.0](https://github.com/Wilfredery/SystemFact/compare/v0.32.0...v0.33.0) (2026-11-15)

### Features

* **tenant:** the Administrador can **create and edit branches** from the Sucursales tab of Administración: a **Nueva sucursal** button and an **Editar** action on each row, with one dialog for both (nombre, dirección, teléfono; each required, trimmed, up to 255 characters). The table now shows Nombre, Dirección, Teléfono and Estado. A new branch is active at once and appears in the branch switch and in the **Mover de sucursal** dialog; it needs no stock setup (stock rows are created on first movement).
* **Rules, enforced on the server:** only the Administrador can write branches (Operador and Despachador are refused at the action and by the database). A branch name is unique per company, ignoring case and surrounding spaces, **and inactive branches count too** (the message says so, since the admin only sees active ones); a concurrent double create of the same name returns the same clear error instead of a crash. Editing uses optimistic locking: if someone changed the branch meanwhile you get the usual conflict message, the list reloads and nothing is overwritten; sending the same values again is a no-op that writes nothing. Each create and each real edit appends one audit row.

### Database (migration — apply to production BEFORE deploying)

* `20261115120000_sucursal_writes_admin_only`: the single `FOR ALL` policy on `SUCURSAL` is replaced by a read policy identical to the old one plus admin-only insert/update policies, and a delete policy that only the seed/provisioning path can pass (branches are never deleted); it also adds the `version` column (default 1) and a unique index on the company and the trimmed, lower-cased name. Production was checked read-only: one company, one branch, no duplicate names. Additive and compatible with the previous release (it never writes branches). **Deploy order: apply the migration first, then the code**, because the new code reads the `version` column.

### Notes

* Still open: activating and deactivating branches. When that lands, the user move must also lock the destination branch row (review advisory) so a concurrent deactivation cannot leave a user on an inactive branch.

### Tests

* **unit:** the pure branch rules (trimming, case-insensitive name, no-op detection, rename to the same name with different case), the use cases and actions, and 32 UI tests (buttons only for who can manage, validation, create/edit calls, errors, conflict reload, no retry, new branch in the move dialog). **integration (real Postgres, `systemfact_app`):** Operador refused for insert/update/delete, Administrador insert/update, cross-company refused, bootstrap insert, reads unchanged, the unique index (exact, case and space variants, other company allowed), create/edit/stale/no-op/audit, a parallel double create (exactly one wins). **e2e:** the Administrador creates a branch through the UI, sees it with its address and phone, edits it, a case/space variant of the name is refused, and it appears in the move dialog; it cleans up and must not skip.

## [0.32.0](https://github.com/Wilfredery/SystemFact/compare/v0.31.1...v0.32.0) (2026-11-14)

### Features

* **tenant:** the Administrador can **move a user to another active branch** of the company: a new **Mover de sucursal** action in the Usuarios table of Administración, available on every row except your own (use the branch selector to change yours). The dialog lists the company's active branches except the user's current one and asks for explicit confirmation; the new state is shown only after the server confirms. Rows of other branches keep their role and activate/deactivate buttons disabled, as before; only the move is enabled on them.
* **Safeguards, all enforced on the server inside one transaction:** a user cannot move themselves; a move that would leave the **source** branch without an active Administrador is refused (the count is of the source branch, not of the session branch); the destination must be an active branch of the same company; a stale screen (the user changed meanwhile) is refused with the usual conflict message and nothing changes; moving a user to the branch they already have is a no-op that writes nothing and no audit row. A successful move appends one audit row (who, the user, branch before and after) and takes effect on the moved user's next request.
* History stays where it was made: sales, invoices, payments, purchases and stock movements keep their own branch; only the user's branch changes.

### Notes

* **No migration and no RLS change.** The existing write policy already lets an Administrador update a user when the branch setting is blank; the move clears that setting only around the lock, the source-branch administrator count and the single version-checked update, restores it before writing the audit row, and never touches the company setting. The Operador and Despachador are refused at the action and, with the action bypassed, by the database.
* **Still open (need a SUCURSAL policy migration):** creating and renaming branches, and activating/deactivating them. When branch deactivation lands, the move must lock the destination branch row (review advisory) so a concurrent deactivation cannot leave a user on an inactive branch.

### Tests

* **unit:** the pure move decision (self, same branch, last Administrador of the source), the use case (order of checks, source re-read under the lock, restore of the branch setting), the action (gate, input), and the dialog, the new button on every row, the own-row title, the empty state and every error message. **integration (real Postgres, `systemfact_app`):** move across branches, other-empresa and inactive destinations refused, last Administrador of the source refused, self-move, stale version and replay, no-op without audit or version bump, exactly one audit row, the branch setting restored after both a successful and a refused move, the moved user's next context on the new branch, the database wall for an Operador, and two parallel moves of a branch's two administrators (at most one succeeds). **e2e:** the Administrador moves a fixture user to a second branch and sees it in the list; it must not skip.

## [0.31.1](https://github.com/Wilfredery/SystemFact/compare/v0.31.0...v0.31.1) (2026-11-14)

### Bug Fixes

* **inventario:** the movement history no longer sends the author's internal numeric user id to anyone. Since 0.31.0 every row carried it so the Administrador's name lookup could work, which meant an Operador or Despachador received that id for authors of another branch (same company, no name). The id is now dropped from every row inside the use case, for every role; what each role sees on screen is unchanged. This makes the 0.31.0 statement that other roles keep the dash with no privacy change exact.

### Tests

* **unit and integration (real Postgres):** no returned row has a `usuarioId` property, for an Administrador with a resolved name, for a name that stays unresolved, and for a non-admin.

## [0.31.0](https://github.com/Wilfredery/SystemFact/compare/v0.30.0...v0.31.0) (2026-11-14)

### Features

* **tenant:** the **Usuarios** tab of Administración now lists the users of **every branch of the company** for the Administrador (it used to list the session branch only). A user of another branch is shown but its **Cambiar roles** and **Activar/Desactivar** buttons are disabled with an explanation, because the write policies stay pinned to the session branch (a branch move or branch management is a separate step). Other roles keep the branch-only scope.
* **inventario:** the **Usuario** column of the movement history now shows the name of an author from another branch **for the Administrador** (one name-only lookup per page, inside the company-wide read widen). Operador and Despachador keep "—", exactly as before: no privacy change.

### Notes

* **No migration and no RLS change.** `usuario_select` already reads the whole company when the branch setting is blank; the existing `conSucursalAmpliadaEnTx` helper clears it for these two read-only calls only and restores it before the transaction continues, with the company setting never touched. This removes the "Known limitation" listed under 0.30.0.

### Tests

* **unit:** the use case widens only for an Administrador and takes its scope from the session, never from input; one name lookup per page, pinned to the company; the author fallback for every role; the disabled actions of another branch's row. **integration (real Postgres, `systemfact_app`):** an admin sees all branches of its company and never another company; a non-admin sees only its branch; a write right after the listing in the same transaction is still branch-pinned; the history author is resolved for an admin and stays null for a non-admin.

## [0.30.0](https://github.com/Wilfredery/SystemFact/compare/v0.29.0...v0.30.0) (2026-11-14)

### Features

* **inventario:** the **Historial de movimientos** (`/inventario/movimientos`), read-only, reached from a "Ver historial de movimientos" link on the stock list. Columns: Fecha (America/Santo_Domingo), Producto, Tipo, Cantidad movida, Cantidad anterior, Cantidad nueva, Usuario and Motivo. Filters: tipo de movimiento, producto (literal search over codigo/nombre) and a date range; 25 per page. **Administrador only** (`ROLES_GESTION_INVENTARIO`, deny-by-default; Operador and Despachador get the access message and no link), because the history shows who adjusted stock and why. **Session branch only**, filtered in the query itself on top of RLS. **Bounded by design:** the range is mandatory (default the last 30 days, maximum 90, typed errors `RANGO_FECHAS_INVALIDO` / `RANGO_FECHAS_EXCEDIDO`), one `findMany` plus one `count` with the same `where`, explicit select, ordered `fecha desc, id desc`. It never exposes the idempotency key or any cost. No migration, no RLS change, no write path, and no change to any writer of `MovimientoInventario`.

### Known limitation

* The **Usuario** column shows "—" when the author belongs to another branch: `USUARIO` is branch-scoped by RLS, so the name is not readable from this branch. Showing it needs the company-wide user listing (a separate RLS decision).

### Tests

* **unit:** the pure range rules and labels for all seven movement types, validations, repository, use case, action role gate, and the RTL table, filters, pagination, empty state, access message and link. **integration (real Postgres, `systemfact_app`):** only the session branch's rows (never another branch or empresa), exact Santo Domingo day boundaries, filters, pagination with total equal to count, ordering with a tie, default and maximum range, no `idempotencyKey` or cost. **e2e:** the Administrador opens the history after an adjustment and sees the two AJUSTE rows; Operador and Despachador see only the access message. No test may skip.

## [0.29.0](https://github.com/Wilfredery/SystemFact/compare/v0.28.1...v0.29.0) (2026-11-14)

### Features

* **tenant:** the **Configuración** tab of Administración now shows the **ITBIS rates in use** instead of "No disponible aún": a read-only table with Tasa (%), Vigente desde, Vigente hasta ("Sin fin" when open-ended), Productos (count of active products) and an Estado badge, "Vigente" or "No vigente" for today in `America/Santo_Domingo` (a rate is "Vigente" when its window overlaps today's business day). The data is the company's active products (`PRODUCTO.tasaItbis` with its validity window) aggregated in one SQL `GROUP BY`, pinned to the session empresa; nothing is hardcoded, an empresa without active products shows an explicit empty state, never a fabricated rate. No write control, no migration, no RLS change. **Deliberately not done:** the allowed rate set (0/16/18) is still fixed in producto/venta/devolucion; moving it to the database is a separate fiscal decision.

### Tests

* **unit:** the pure domain (day-overlap validity with the SD boundary, numeric ordering, rate kept as string), the repository aggregation, the use case and the action mapping, and the RTL table (badge, "Sin fin", empty state). **integration (real Postgres):** counts and windows match seeded products, inactive products and other empresas are excluded. **e2e:** `administracion.spec.ts` asserts the ITBIS table headers and the seeded product's 18.00 row. No test may skip.

## [0.28.1](https://github.com/Wilfredery/SystemFact/compare/v0.28.0...v0.28.1) (2026-11-14)

### Bug Fixes

* **tenant:** the **branch switch** now pins `empresaId` in its own `USUARIO` write. `reescribirSucursalUsuarioEnTx` used `update({ where: { id } })` and relied on RLS alone for the tenant boundary; it is now a verified `updateMany({ where: { id, empresaId } })` that reports whether exactly one row changed. If none did (the session user is not a row of the caller empresa) the use case fails closed with `TEN_OPS_NO_AUTORIZADO` and never pins the target branch, instead of surfacing a raw Prisma error. No behavior change for a valid session. Found by the pre-commit review of the Administración writes PR; not reachable through the UI today.

### Tests

* **unit:** the port signature and the fail-closed path (target branch never pinned). **integration:** a session whose user belongs to another empresa gets the typed denial with that user's branch and `version` untouched.

## [0.28.0](https://github.com/Wilfredery/SystemFact/compare/v0.27.0...v0.28.0) (2026-11-14)

### Features

* **tenant:** the **Administración** screen can now **change a user's roles** and **activate or deactivate a user** (Step 7b), Administrador only. The Usuarios tab gets an `Acciones` column with "Cambiar roles" (one checkbox per active role, at least one required) and "Desactivar"/"Activar" (confirmation dialog). The new state is shown only after the server confirms it, the list is re-read so the next write carries the new `version`, and every refusal renders its catalog message (a version conflict reloads the row and asks for an explicit retry). Your own row is disabled. Operador and Despachador still see only the access message. **Out of scope on purpose:** creating users, passwords, branch moves and a company-wide listing; creation stays operator-side (`app/USER-PROVISIONING.md`), no service-role key in the app.
* **tenant (backend):** `cambiarRolesUsuarioAction` and `cambiarEstadoUsuarioAction` behind `ROLES_GESTION_USUARIOS` (deny-by-default, `TEN_OPS_NO_AUTORIZADO`), strict input validation (ids bounded to int4), all inside `withTenantTransaction`. Inside the transaction: the target and the branch's active administrators are locked in id order, the actor is re-checked as an active Administrador under the lock, a stale `version` always conflicts (`TEN_CONCURRENCIA_CONFLICTO`), no self-deactivation or self-demotion (`TEN_AUTO_PROTECCION`), the branch always keeps an active Administrador (`TEN_ULTIMO_ADMINISTRADOR`), an unknown, foreign-tenant or other-branch id is `TEN_USUARIO_NO_ENCONTRADO` (no oracle), and an invalid role is `TEN_ROL_NO_VALIDO`. A repeat with the same effect is a no-op (no version bump, no audit row). Every real change appends one audit row with before and after. Users are never deleted. Deactivation takes effect on the user's next request.

### Security

* **rls (migration `20261114120000_usuario_writes_admin_only`):** writes on `USUARIO` and `USUARIO_ROL` are now **role-aware at the database**: INSERT, UPDATE and DELETE require `app.current_es_admin = 'true'` plus the tenant and branch scope (or bootstrap). Before, any same-branch session could write them at the DB level. SELECT policies are unchanged; `ROL` and audit are untouched. The login flow keeps its one exception, the lazy `authUserId` bind.
* **rls (migration `20261114130000_usuario_login_flow_column_guard`):** a `BEFORE UPDATE` trigger lets the login flow change only `authUserId` (RLS cannot restrict columns; found by the native review of the previous migration). A drift test fails if `USUARIO` gains a column the guard does not list.

### Tests

* **unit:** domain invariants, use cases, validations and actions (76 new), the Usuarios list and roles catalog readers, and the RTL suite for the column, dialogs, error mapping, pending state and own row (29).
* **integration (real Postgres, `systemfact_app` role):** the DB wall (Operador refused on UPDATE, INSERT and DELETE, cross-tenant, SELECT unchanged, login flow and bootstrap intact), the login-flow column guard, and the write use cases including a concurrency test on the last administrator and the audit rows.
* **e2e:** `administracion.spec.ts` runs the write flow on a dedicated throwaway user (`e2e-gestion-objetivo`, seeded in the CI fixture) and restores it; Operador and Despachador see no controls. No test may skip.

## [0.27.0](https://github.com/Wilfredery/SystemFact/compare/v0.26.0...v0.27.0) (2026-11-14)

### Features

* **caja:** the **Caja** screen (`/caja`), Step 8 of the screens plan: the **Cierre diario de caja** for today in `America/Santo_Domingo` (no retroactive date selector) with Total facturado, Total cobrado, Efectivo esperado and Diferencia, the per-method Ventas/Cobros table and the corte block, plus the separate **Resumen del día** (ventas, costo de lo vendido, margen bruto, margen %). Negative figures keep their sign, the scope label states the real scope (branch or company), and Total cobrado counts only cobros. **Cerrar caja** stays disabled with a "Próximamente" hint: the close is a derived report, nothing is persisted. No migration, no schema change, RLS untouched.
* **caja:** **Exportar PDF** of the daily close, generated server-side at `/api/caja/cierre-pdf` (Node runtime, session required, role gate before any aggregate, everything inside `withTenantTransaction`, no query parameters, `Cache-Control: no-store`). It reuses the screen's own use case, labels and formatters, so PDF and screen cannot diverge.
* **caja (backend, additive):** a pure domain (SD day window, efectivo esperado, diferencia, margen) with no DB or framework imports, a read-only repository over `PAGO`/`VENTA` by SQL aggregation, and read-only Server Actions behind `ROLES_VER_CAJA`, deny-by-default.

### Dependencies

* **pdfkit** 0.20.2 and **@types/pdfkit** 0.17.7 added in their own commit, for the server-side PDF only (built-in Helvetica, no client JS).

### CI

* **ci:** the Playwright jobs (`e2e` in `ci.yml`, `prod-smoke.yml`, `prod-demo.yml`) run on `ubuntu-24.04` instead of `ubuntu-latest`: the runner image moved to Ubuntu 26.04, where Playwright 1.57.0 fails with "does not support chromium on ubuntu26.04-x64". Revisit when Playwright is upgraded.

### Tests

* **unit:** the domain (day boundary incl. 03:59 UTC, efectivo esperado, diferencia, margen), the use cases, the repository, the validations and role gate, the screen and page RTL suites, and the PDF builder (real pdfkit) and route specs (401/403/200/typed refusal).
* **integration:** `caja.integration.test.ts` against a real Postgres for the daily close.
* **e2e:** `caja.spec.ts` (3 tests). No test may skip.

## [0.26.0](https://github.com/Wilfredery/SystemFact/compare/v0.25.0...v0.26.0) (2026-11-10)

### Features

* **tenant:** the **Administración** screen (`/administracion`), Step 7 of the screens plan, **read-only first** (owner decision: directory only, no RLS change): three tabs over one server page and a client island. **Usuarios** lists the session branch's users (search by `nombreUsuario`/nombre debounced at 300 ms, Activos/Inactivos/Todos filter, 25 per page, "Página X de Y") with Usuario, Nombre, Rol, Empresa/Sucursal and Activo/Inactivo badges — the branch scope is the existing `usuario_select` RLS policy, so a company-wide listing stays deferred. **Sucursales** shows the caller empresa's active branches from the existing use case. **Configuración** renders the read-only system parameters: the retentions, the NCF sequences (rango, secuencia actual, vigencia fin and % used) and an explicit "No disponible aún" note for the ITBIS rates, because no backend reader exposes a rate with its validity window yet. No create, edit, role or branch assignment, activate/deactivate or `Acciones` column anywhere — for any role. The "Administración" menu entry is enabled in the same release.
* **tenant (backend, additive):** one named role group, `ROLES_VER_ADMINISTRACION` (Administrador), in `tenant/http/shared.ts` — the single place a role name is written for this capability, deny-by-default for Operador and Despachador. Four read-only Server Actions inside `withTenantTransaction`: `listarUsuariosAction` (paginated `empresaId`-scoped listing, branch scope left to RLS), `listarSucursalesDeEmpresaAction` (thin adapter over the existing use case), `obtenerPermisosAdministracionAction` and `consultarConfiguracionAction` (a read-only view over the existing configuration/NCF readers; a missing or expired retention config renders as "no configurada", never a fabricated 0%). No Prisma in `http`, no error code invented (denial reuses `TEN_OPS_NO_AUTORIZADO`), no existing behavior changed.

### Tests

* **unit:** the role group on every read action and on the permission seam, the paginated/tenancy-scoped listing, the configuration view (retentions absent, NCF % used) and the pure NCF usage math. RTL suites cover the three tabs, the columns and rows, the debounced search and estado filter, pagination, the empty state, the URL contract and both deny paths (no data, only the access message).
* **e2e:** `administracion.spec.ts` has the Administrador read all three tabs — the Usuarios rows asserted by set equality against the branch's users in the database, the branch rows and the seeded B01/B02 NCF sequences — and Operador and Despachador land on the access message with no tabs, no tables and no rows. No write control exists for any of them. No test may skip.

## [0.25.0](https://github.com/Wilfredery/SystemFact/compare/v0.24.0...v0.25.0) (2026-11-10)

### Features

* **compra:** the **Compras** screen (`/compras`), Step 6 of the screens plan: a paginated list (25 per page) with the corrida columns correlativo, proveedor, tipo, NCF, estado badge, fecha and total, plus estado and tipo de compra filters and a debounced supplier search that both keep the page size and the frozen enums. Menu entry enabled in the same release.
* **compra:** the **purchase dialog** — supplier with its RNC, fecha (the `America/Santo_Domingo` business day), tipo de compra with its receipt kind shown as text (`B01` for mercancía, `B11` otherwise), the session **sucursal read-only** (the backend takes it from the context), and a lines editor with product search, quantity and cost as the exact typed Decimal strings and the per-line ITBIS rate frozen from the product. The fiscal breakdown is computed by the purchase **domain's own calculators**, never by float math and never re-implemented in the screen; the retention rows show the values the confirm returned, because the rates are tenant configuration. **Guardar Borrador** and **Confirmar Compra** persist in the right order, and the **Recibir mercancía al confirmar compra** checkbox chains the receipt after a settled confirmation: a typed refusal is shown and the purchase stays visible, never rolled back or retried.
* **compra:** **row actions per frozen state** — Editar and Confirmar for `BORRADOR`, Recibir for `PENDIENTE`, Cancelar for `BORRADOR`/`PENDIENTE` with a **mandatory motivo**, and **no cancel control on `RECIBIDA`** because the domain has no path back from it. Row Confirmar shows the returned ISR/ITBIS retentions, a read-only detail reuses the existing single-purchase read, and the write buttons disable while a row is being processed. A cancellation is not a deletion: the correlativo and the history are preserved.
* **compra:** the read-only **Cuentas por pagar** section (S8/FIN-3) below the list: documento, proveedor, fecha, sucursal, total, pagos, saldo pendiente and estado, plus the page-independent summary strip and link pagination that keeps the list filters. The gate is **server-side**: the same permission seam the Acciones column uses decides whether the report read is issued at all, and a refusal renders no section — never an empty shell. No payment-creation surface exists (YAGNI).
* **compra (backend, additive):** one named role group per capability in `compra/http/shared.ts` — `ROLES_VER_COMPRAS` (Administrador, Operador, Despachador) and `ROLES_GESTION_COMPRAS` (Administrador) — so reads (list, detail, permisos) and writes (create, update, confirm, cancel, receive) each name a group instead of a literal role, and no screen reads a role name. `listarCompras` gained the optional `estado`, `tipoCompra` and `proveedorBusqueda` filters (AND-combined, the same `where` for page and count), and a new `obtenerPermisosCompraAction` mirrors the proveedor permission seam (deny-by-default). No existing behavior changed for callers that pass none of the new filters.

### Tests

* **unit:** the role groups on the read and write actions and on the permission seam, the filtered listing (filters, pagination and tenancy), the purchase dialog (local rules, Decimal strings, the domain preview, confirm with the returned retentions, reception chaining and its typed refusal), the row-action state matrix including no cancel for `RECIBIDA`, and the CxP panel (columns, summary strip, empty state, link pagination, no write controls). The Compras page test covers the role gate, the URL filters, the CxP gate and the deny-by-default fallback.
* **e2e:** `compras.spec.ts` has the Administrador create a draft (the supplier is created through the Proveedores screen, because the CI fixture seeds none), assert the domain preview and the stored totals, edit the lines, confirm (asserting the atomic `CMP-%06d` correlativo and the frozen retentions), receive (asserting the `ENTRADA_COMPRA` movement and the branch stock delta) and cancel a second draft (asserting `CANCELADA` and that both rows still exist). Operador and Despachador read the list with no manage controls and no CxP section. No test may skip.

## [0.24.0](https://github.com/Wilfredery/SystemFact/compare/v0.23.0...v0.24.0) (2026-11-10)

### ⚠ BREAKING CHANGES

* **proveedor:** `Operador` can no longer create or edit suppliers; only `Administrador` manages them (deactivation was already Administrador-only). Owner decision, screens plan Step 4 with L9: "Operador and Despachador view-only for both, with the Administrador managing." The Proveedores screen needs one named role group per capability in `src/modules/proveedor/http/shared.ts` (`ROLES_VER_PROVEEDORES`, `ROLES_GESTION_PROVEEDORES`, `ROLES_ADMIN_ONLY`), so changing who may do what later is a one-line edit. `Operador` and `Despachador` still READ the supplier list — they receive purchases.

### Features

* **proveedor:** the **Proveedores** screen (`/proveedores`), Step 4 of the screens plan: a paginated list (25 per page) with search by name or RNC and an Activos / Todos los estados filter, the columns name, RNC, contacto, teléfono, tipo de proveedor, tipo de persona and status, and a **create/edit dialog** with nombre o razón social, **RNC validated with the domain's own rule** (separators stripped, 9–11 digits, blank allowed for an informal supplier, so the form stops exactly what the server would refuse), contacto, teléfono and the two frozen fiscal classifications (`tipoProveedor` FORMAL/INFORMAL, `tipoPersona` FISICA/JURIDICA). **Desactivar** asks for confirmation and sets `activo=false`: a supplier is never deleted, so its history, its purchases and its RNC are preserved; the server still refuses while a non-cancelled purchase references it. The edit dialog prefills from a fresh single-supplier read and sends the row `version` back, so a concurrent edit is refused with the fixed conflict message instead of silently overwritten. **Roles (S3/L9):** the Administrador manages; Operador and Despachador are view-only and get no manage markup at all, and the write actions re-check the role group on the server. Menu entry enabled in the same release.
* **proveedor (backend, additive):** a single-supplier read use case and action (`obtenerProveedor` / `obtenerProveedorAction`) returning the stored `version` for the optimistic lock, a permission seam (`obtenerPermisosProveedorAction`) that answers the screen from the manage role group, and the read actions moved to the named view group (`ROLES_VER_PROVEEDORES`: Administrador, Operador, Despachador). No existing behavior below the new fields changed: the listing DTO, the search translation and the deactivation guard keep their contract.

### Tests

* **unit:** the single-supplier read (stored version, foreign-tenant id indistinguishable from a missing one, invalid id refused without store access), the new actions (view group on list and detail, manage group on create/edit, Admin-only deactivation asserted against a refusal for every write) and the permission seam (manage yes/no, no session). Component tests mirror the clientes-ui/clientes-page specs: list columns and rows, view-only markup with zero manage controls, filters, debounced search, pagination, create (including the RNC the domain refuses and the blank RNC sent as `null`), edit (prefill from the single read, `version` round-trip, conflict message) and deactivation with confirmation; the page test covers the role gate, the query parameters, the deny-by-default permission fallback and the `/login` redirect.
* **e2e:** `proveedores.spec.ts` has the Administrador create a supplier (unique 9-digit RNC), check it against the database, edit its contact and phone (asserting the version bump), and deactivate it (asserting `activo=false` and that the row still exists), then Operador and Despachador read the list with no manage controls and no screen alert. The CSP guard needs no edit: it derives the routes from the filesystem and now covers `/proveedores`.

## [0.23.0](https://github.com/Wilfredery/SystemFact/compare/v0.22.0...v0.23.0) (2026-11-10)

### ⚠ BREAKING CHANGES

* **cliente:** `Operador` can no longer create, edit or deactivate clients; only `Administrador` manages them, and the credit fields stay Administrador-only on both create and edit. Owner decision, screens plan Step 3 with L9: "Operador and Despachador view-only for both, with the Administrador managing." The Clientes screen needs one named role group per capability in `src/modules/cliente/http/shared.ts` (`ROLES_VER_CLIENTES`, `ROLES_GESTION_CLIENTES`, `ROLES_GESTION_CREDITO`, `ROLES_ADMIN_ONLY`), so changing who may do what later is a one-line edit. `Operador` and `Despachador` still READ the client list — they sell to and collect from those clients.

### Features

* **cliente:** the **Clientes** screen (`/clientes`), Step 3 of the screens plan: a paginated list (25 per page) with search by name or RNC/cédula and an Activos / Inactivos / Todos los estados filter, the columns name, RNC/cédula, phone, type, credit, limit, term and status, and a **create/edit dialog** with nombre o razón social, **RNC/cédula validated with the shared DGII mod-11 rule** (the same one the domain runs, so the form stops exactly what the server would refuse), teléfono, dirección, classification and the **credit fields** (habilitar crédito, límite de crédito as a Decimal(12,2) string, plazo de crédito in days). **Desactivar** asks for confirmation and sets `activo=false`: a client is never deleted, so its history, its documents and its RNC are preserved; the server still refuses while a non-cancelled sale references the client. The edit dialog prefills from a fresh single-client read and sends the row `version` back, so a concurrent edit is refused with the fixed conflict message instead of silently overwritten. **Roles (S3/L9):** the Administrador manages; Operador and Despachador are view-only and get **no credit fields at all**, not even as read-only columns, and the write actions re-check both the manage group and the credit group on the server. Menu entry enabled in the same release.
* **cliente (backend, additive):** `listarClientes` gained the `estado` filter (activos / inactivos / todos) while the previous `incluirInactivos` switch keeps deciding when `estado` is absent, returns the page size for the screen's pagination, and clamps a page past the end instead of rendering an empty table; a permission seam (`obtenerPermisosClienteAction`) answers "may manage" and "may see credit" from the named role groups; `llevaCreditoEnCreacion` mirrors `llevaCamposDeCredito` so a credit-bearing creation needs the credit group. No existing behavior below the new fields changed, and the venta/devolucion/cobros suites that consume the listing action keep their contract.

### Tests

* **unit:** the estado filter translation (activos / inactivos / todos, still tenant-scoped, `todos` winning over `incluirInactivos`), the returned page size and the page clamp, the new role groups on the read and write actions (view group for list and detail, manage + credit groups for create, credit-group-only for a credit-bearing creation) and the permission seam (admin sees both, view-only sees neither, no session denies). Component tests mirror the productos-ui/productos-page specs: list columns and rows, view-only markup with zero credit fields, filters, debounced search, pagination, create (including the DGII refusal and the credit-hidden payload), edit (prefill from the single read, `version` round-trip, conflict message) and deactivation with confirmation; the page test covers the role gate, the query parameters and the deny-by-default permission fallback.
* **e2e:** `clientes.spec.ts` has the Administrador create a client (with a generated DGII-valid RNC), check it against the database, edit its phone and credit limit (asserting the version bump), and deactivate it (asserting `activo=false` and that the row still exists), then Operador and Despachador read the list with no manage controls and no credit columns. The CSP guard needs no edit: it derives the routes from the filesystem and now covers `/clientes`.

## [0.22.0](https://github.com/Wilfredery/SystemFact/compare/v0.21.0...v0.22.0) (2026-11-10)

### Features

* **producto:** the **Productos** screen (`/productos`), Step 2 of the screens plan: a paginated list (25 per page) with search by name or code, a category selector and an estado selector (Activos / Inactivos / Todos los estados), the columns code, name, category, unit, ITBIS, price and status, and a **create/edit dialog** with codigo, nombre, categoria, unidad, precio (Decimal(12,2), never a float), ITBIS (0/16/18) and descripcion. **Desactivar** asks for confirmation and sets `activo=false`: a product is never deleted, so its history and its code are preserved. The edit dialog prefills from a fresh single-product read and sends the row `version` back, so a concurrent edit is refused with the fixed conflict message instead of silently overwritten. **Roles (S3/L9):** the Administrador manages; Operador and Despachador are view-only — they get no manage markup at all, and the write actions re-check the role group on the server. The category selector degrades to "No hay categorías activas." when the caller cannot see any, without widening the categoria permissions. Menu entry enabled in the same release.
* **producto (backend, additive):** a filtered read use case and action (`consultarProductosAction`) returning the projection the screen needs — id, codigo, nombre, descripcion, categoriaId + category name, unidadMedida, precioVenta as a Decimal string, the ITBIS rate with its validity window, activo and version — with the `estado` filter while the previous `incluirInactivos` switch keeps working for old callers; a single-product read use case and action (`obtenerProductoPorIdAction`) with the full projection including `version`; and a permission seam (`obtenerPermisosProductoAction`) that answers the UI from the manage role group. `crear`/`actualizar` now accept `unidadMedida` (edited and audited like the other fields); a creation without an explicit ITBIS validity starts its window now. No existing behavior below the new fields changed.

### Tests

* **unit:** the new filtered read (projection, estado/legacy `incluirInactivos`, search and category filters, page clamp, pagination errors), the single-product read (full detail with version, missing/foreign tenant, invalid id), the unit passthrough of crear/actualizar with its audit diff, and the new actions (role groups, validation, error mapping). Component tests for the screen cover the read-only role (zero manage markup), filters, debounced search, pagination, create (including the price the server would refuse and the no-categories case), edit (prefill from the single read, `version` round-trip, conflict message) and deactivation with confirmation; a page test covers the role gate and the deny-by-default permission fallback.
* **e2e:** `productos.spec.ts` has the Administrador create a product, check it against the database, edit its price, and deactivate it (asserting `activo=false` and that the row still exists), then Operador and Despachador read the list with no manage controls. The CSP guard needs no edit: it derives the routes from the filesystem and now covers `/productos`.

## [0.21.0](https://github.com/Wilfredery/SystemFact/compare/v0.20.0...v0.21.0) (2026-11-08)

### Features

* **inventario:** the stock **adjust form** (`/inventario/ajuste`), built as drawn in wireframe `04-Inventario-Ajuste` and reachable from a new `+ Ajustar` link on the Inventario screen. **Administrador only**: the link is shown only to the manage role group, and anyone else who opens the URL gets an access message instead of the form (the adjust action re-checks on every call). Fields: product search, Entrada or Salida, one of six motivos (Conteo físico, Merma, Producto dañado, Producto vencido, Corrección de error, Otro), the amount to add or remove (owner decision, 2026-11-08: "Amount to add or remove"; the label "Nueva cantidad" is kept as drawn, with a live line `Existencia actual 150 → quedará 160` so it cannot be mistaken for the new total), and optional observaciones (200 characters). A Salida larger than the stock is stopped in the form ("Stock insuficiente") and, as always, by the server. An Entrada that would push the stock past what the column holds (999,999,999.999) is stopped in the form and by the server with a new stable error code, `STOCK_MAXIMO_EXCEDIDO` (before, the database raised a numeric overflow). An amount the form does not accept (a comma, `.5`, more than 3 decimals, zero) now says why instead of leaving a dead button. Every adjustment writes its `AJUSTE` movement and audit row, with the motivo and observaciones in the movement. **Idempotent.** Every adjustment carries a one-time request id (the form generates it); the server looks it up inside the transaction, after locking the stock row, and a repeat of the same request returns the first result without changing the stock, adding a second movement or a second audit row. The same id with a different amount is refused with a new stable code, `IDEMPOTENCIA_CONFLICTO`. After a timeout or network failure the form locks its fields and offers `Reintentar ajuste`, which resends the same request: if the first attempt had been applied, it is not applied twice. A page reload starts a new form with a new id, so after an unknown outcome check the Inventario list before adjusting again.

### Database

* **Migration `20261108200000_movimiento_inventario_idempotency_key`:** adds a nullable `idempotencyKey` column to `MOVIMIENTO_INVENTARIO` and a unique index on `(inventarioId, idempotencyKey)` (per inventory row, because the table has no `empresaId`). Existing movements and every movement written by a sale, purchase, cancellation or return keep `NULL`; Postgres allows several NULLs in a unique index. Same shape as the refund key on `PAGO`. **It must be applied to production before this version is deployed**, because the new code writes the column. Rollback is in the migration file (drop the index, drop the column).

### Tests

* **e2e:** `inventario-ajuste.spec.ts` adjusts stock as Administrador (Entrada 5, then Salida 5 to restore it) and asserts the database, not only the page: the `INVENTARIO` quantity and the `AJUSTE` movement with its motivo, previous and new quantity. Operador and Despachador get no `+ Ajustar` link and an access message on the direct URL. The spec also reads the Existencia cell of the Inventario table after each redirect, and a cleanup hook puts the stock back if the test dies midway. `inventario.spec.ts` now expects the link for Administrador only. Real-database integration tests pin the idempotency (a replay returns the first result and writes nothing; the same id with another amount is refused; the id is scoped to the inventory row) and the stock ceiling (an entry landing exactly on it passes, one thousandth more is rejected and rolled back).

## [0.20.0](https://github.com/Wilfredery/SystemFact/compare/v0.19.7...v0.20.0) (2026-11-08)

### ⚠ BREAKING CHANGES

* **producto, inventario:** `Operador` and `Despachador` are now **view-only** on products and inventory; only `Administrador` creates or edits products and adjusts stock. Before, `Operador` could. Owner decision, 2026-11-08: "Operador and Despachador view-only for both, with the Administrador managing." Each capability reads one named role group in the module's `http/shared.ts` (`ROLES_VER_PRODUCTOS`, `ROLES_GESTION_PRODUCTOS`, `ROLES_VER_INVENTARIO`, `ROLES_GESTION_INVENTARIO`), so changing who may do what later is a one-line edit. The product list also feeds the sales product search, which `Operador` and `Administrador` already use; `Despachador` still cannot sell.

### Features

* **inventario:** the **Inventario** screen (`/inventario`), built as drawn in wireframe `04-Inventario-Consulta`: four KPI cards (Total productos, Bajo stock, Agotados, Valor de inventario), search by name or code, category and status filters, the stock table with Disponible / Bajo stock / Agotado badges, and pagination (25 per page, 100 max). The KPI cards count the whole branch, never just the filtered page; the value is the sum of stock x average cost, kept as a decimal string. Products without an inventory row in the branch show as stock 0 (Agotado). Read-only: the adjust form and row actions (`04-Inventario-Ajuste`, Administrador only) are the next step. The menu entry is enabled in the same release.

### Tests

* **e2e:** the local E2E fixture seeds the `Operador` and `Despachador` roles and one user each, and the new `inventario.spec.ts` opens the screen as Administrador, Operador and Despachador (KPIs, seeded product, search, empty state, status filter, no adjust control). Real-database integration tests cover the consulta query (filters, literal `%` and `_` search, status rule shared with the domain, KPI scope, tenant isolation).

## [0.19.7](https://github.com/Wilfredery/SystemFact/compare/v0.19.6...v0.19.7) (2026-11-08)

### Bug Fixes

* **nav:** the "Cobros" menu entry led to a page that did not exist (404). `/cobros` now serves the receivables board, which is the wireframe's `03-Cobros` page, and a guard test (`tools/config/nav-routes.test.ts`) fails whenever an enabled menu link has no page behind it. No behaviour change elsewhere.

## [0.19.6](https://github.com/Wilfredery/SystemFact/compare/v0.19.5...v0.19.6) (2026-11-07)

### Features

* **ci:** a production **demo lane** that runs the local E2E flows against the deployed app by writing demo data into the demo company only (`odd/tasks/prod-demo-lane.md`, owner decisions S1-S2: "I give u the permison to create demo examples just to make sure the production(backend, frontend, supabase and vercel works well)" and company 5 "is only test/demo data"). It is a **separate lane** from the read-only production smoke, whose rule "it never writes" is unchanged: its own workflow `.github/workflows/prod-demo.yml` (`workflow_dispatch` only, never scheduled, never in `ci-gate`; the `confirm` input must equal `WRITE-DEMO-DATA` or the first step fails before anything is installed or run; `permissions: contents: read`; environment `prod-demo` with secrets `DEMO_USER`/`DEMO_PASSWORD` and variables `DEMO_EMPRESA_NAME`/`DEMO_BASE_URL`; the same pinned action SHAs as the smoke; skips fail the run; no artifact upload), its own `playwright.prod-demo.config.ts` (trace, screenshot and video off, no `webServer`, one worker, no retries, stops at the first failure) and the script `pnpm e2e:prod-demo`. The specs (`e2e-prod-demo/`) are UI-driven only (no `DATABASE_URL`): after login the empresa name shown by the app must equal `DEMO_EMPRESA_NAME` or the run aborts before any write; then a cash sale (B02), a credit sale to the first CREDITO client (B01) with a partial cobro visible on the estado de cuenta, a return of that sale (B04), the branch stock change read from the app's own insufficient-stock warning, and a walk of every authenticated page that fails on any CSP violation (a page the role cannot see must redirect, which is asserted as the deny-by-default). The demo user needs ONE role, `Operador` (role matrix with code evidence in the lane doc; provisioning steps with placeholder SQL and no password in `app/USER-PROVISIONING.md`). One run consumes 1 B01, 1 B02 and 1 B04 NCF for good. Pinned by `tools/config/prod-demo-guard.test.ts` (guard logic) and `tools/config/prod-demo-lane.test.ts` (the workflow keeps no schedule/push/pull_request trigger and keeps the confirmation input; the config keeps trace/screenshot/video off). Proven only against the local Docker and Supabase stack with an `Operador`-only user: 5 passed, 0 skipped; nothing was run against production.

## [0.19.5](https://github.com/Wilfredery/SystemFact/compare/v0.19.4...v0.19.5) (2026-11-07)

### Features

* **security:** the Content-Security-Policy is now **enforced** (docs/22 T1 stage 2, owner decision S7 in `odd/tasks/csp-nonce.md`: "check it through local first and if everythings correct process to the production"). `proxy.ts` sends `Content-Security-Policy` instead of `Content-Security-Policy-Report-Only` on the request (so Next still stamps its inline scripts with the nonce), on the response and on both auth-gate redirects; the policy itself is unchanged (`script-src 'self' 'nonce-…' 'strict-dynamic'`, no `'unsafe-inline'` or `'unsafe-eval'` for scripts, styles keep `'unsafe-inline'`, `connect-src` from `NEXT_PUBLIC_SUPABASE_URL`) and no report-only header is sent anymore. Measured locally before flipping, on `next build` + `next start` against the local Supabase stack: a new E2E guard (`e2e/csp-authenticated.spec.ts`) logs in and visits all 8 authenticated pages under `app/(app)` (dashboard, venta, cobros board, estado de cuenta, recibo, reportes, auditoria, selector) and fails on any `securitypolicyviolation`, and it reports 0; the full local E2E suite then passes under enforcement, sales, collections and returns included (19 passed, 0 skipped). The headers E2E and the production smoke now assert the enforcing header and that no report-only one remains (the smoke will fail against a deployment older than this release, by design). Rollback is one word in `proxy.ts`: `CSP_HEADER` back to `"Content-Security-Policy-Report-Only"`.

### Bug Fixes

* **security:** zod no longer probes `new Function` in the browser. Zod 4 tries `new Function("")` in a try/catch to decide whether to JIT its schemas; the throw is swallowed and nothing broke, but a strict CSP reports it as a violation, and venta, cobros board and estado de cuenta loaded it (3 `script-src` `eval` violations in the first authenticated measurement). `src/lib/zod.ts` now sets `z.config({ jitless: true })` before any schema is built and the 14 modules that imported "zod" import it from there; jitless only turns off zod's speed shortcut, so validation results are identical. Pinned by `tools/config/zod-wrapper.test.ts` (no other file under `src/` may import a runtime value from "zod") and `src/lib/zod.test.ts` (parsing makes 0 `new Function` calls). The CSP was NOT loosened: `'unsafe-eval'` stays out of `script-src`.

## [0.19.4](https://github.com/Wilfredery/SystemFact/compare/v0.19.3...v0.19.4) (2026-11-07)

### Features

* **security:** the proxy now sends a nonce-based `Content-Security-Policy-Report-Only` (docs/22 T1 stage 2, owner decisions S1-S4 in `odd/tasks/csp-nonce.md`). **Nothing is blocked**: the browser only reports. A fresh nonce is generated per request (Web Crypto, 16 random bytes) and passed to the app as `x-nonce` plus the request CSP, which is how Next stamps its own inline scripts; the header is also on the auth gate's 307 redirects, whose targets are unchanged. Scripts are nonce-only (`'self' 'nonce-…' 'strict-dynamic'`, per the Next 16 CSP guide; never `'unsafe-inline'` or `'unsafe-eval'`), styles keep `'unsafe-inline'` by owner decision, and `connect-src` takes the Supabase origin from `NEXT_PUBLIC_SUPABASE_URL` (an invalid URL fails loudly). The five static headers stay in `next.config.ts`, untouched. The production smoke (`e2e-prod/`) now fails on any `securitypolicyviolation` on `/login` and on the login-to-dashboard journey, logging directives and hosts only. **`/login` now renders per request** (`await connection()` in the login layout, the Next 16 CSP guide's way): a prerendered page cannot carry the nonce, and a local `next start` run before this change reported 13 violations on `/login`. After it, all 3 inline scripts carry the request's nonce and the same run reports 0 violations; the cost is that `/login` is no longer a static, cached response (it answers `no-store` and renders on every visit). Authenticated routes were already dynamic but are only provable by the production smoke. Enforcing is a separate, later release.

## [0.19.3](https://github.com/Wilfredery/SystemFact/compare/v0.19.2...v0.19.3) (2026-11-07)

### Bug Fixes

* **auth:** the production auth cookies were missing the `Secure` flag, proven by the prod smoke (`e2e-prod/session-smoke.spec.ts`: "must be Secure. Expected true, Received false"; docs/22 T6). `@supabase/ssr` and Next never set it on their own, so it is now set explicitly when the request is HTTPS (first `x-forwarded-proto` token, via the pure `withSecureOnHttps` helper) in both cookie-writing paths, `client.ts` and the proxy. Plain http (local and E2E) behaves exactly as before, and `httpOnly: false` / `sameSite: "lax"` are unchanged on purpose. To be re-proven by the prod smoke after the next manual deploy.

## [0.19.2](https://github.com/Wilfredery/SystemFact/compare/v0.19.1...v0.19.2) (2026-11-07)

### Bug Fixes

* **auth:** removed the unused browser-side Supabase client (`client-component.ts`, imported by nothing) and pinned with a test that none comes back. Only the proxy refreshes the session, which is what makes the Supabase inactivity timeout mean what it says once the project is on Pro. Also documented in `client.ts` why the auth cookies keep `httpOnly: false` (docs/22 T6). No behaviour change at runtime.

## [0.19.1](https://github.com/Wilfredery/SystemFact/compare/v0.19.0...v0.19.1) (2026-11-05)

### Bug Fixes

* **auth:** the throttle's count and insert are now **one locked decision** (docs/22 T3, finding `R4-002`). They used to be two statements, so a concurrent burst for one pair could all read the same count and all proceed — the provider's 150/5 min bucket bounded the damage, but the control did not do what it claimed under concurrency. The port is now a single `intentar(ip, clave, ahoraMs)` that takes `pg_advisory_xact_lock(hashtext(pair))`, reads the window newest-first, applies the policy and only then inserts, all inside one transaction; the lock is `xact`, so it cannot leak on a throw, and it serializes only the same pair. The policy decision moved into the repository because it has to run inside the lock to mean anything, while the application keeps the counter key, the loud fail-open path, the undo and the clear. `R4-003` becomes structurally impossible rather than handled, since there is no window between "recorded" and "verdict" left to throw in. **Verified in both directions on real Postgres:** with the lock, 8 concurrent attempts for one pair yield exactly the threshold; with the lock temporarily removed, the same test lets 8 of 8 through — so the test is not vacuous and the lock, not the connection pool, is what does the work.

## [0.19.0](https://github.com/Wilfredery/SystemFact/compare/v0.18.8...v0.19.0) (2026-11-05)

### Features

* **auth:** failed logins are now throttled per `(ip, nombreUsuario)` (docs/22 T3, ADR-020). Supabase's password rate limit is keyed on the IP of whoever calls it, and this app calls it from a Server Action, so the provider sees the **server's** IP for every user: it protects Supabase, hands a single attacker an app-wide lockout lever (one 429 bucket shared by everybody), and cannot tell one attacker from one user. The pair is the smallest unit that can. The policy is a 15-minute sliding window, 5 failures, then an exponential delay from 30 s that doubles per extra failure and is capped at 15 min so it always expires - a **delay, never a permanent lockout**, because a hard per-username lock is itself a denial-of-service lever against a user whose name an attacker already knows. Storage is `LOGIN_INTENTO`, the single documented exception to the `withTenantTransaction` rule: login runs before any `empresaId` exists, so the table carries no tenant data, is written only through Prisma (never PostgREST), and is born with RLS plus a PERMISSIVE policy scoped to the runtime role (`systemfact_app` is NOSUPERUSER NOBYPASSRLS and does not own tables) - a RESTRICTIVE deny-all is ANDed with every permissive policy and would have denied the app too, leaving the control silently inert. Two deliberate failure modes, both recorded rather than implied: the check **fails open** when the counter cannot be read (a broken counter must not become a login outage, and a database that cannot answer it cannot complete a sign-in either), and only a **rejected password** is counted - an inactive account or a policy refusal is reached with credentials Auth already accepted, so counting it would let anyone who knows a valid password lock that account out. A provider `429` now maps to its own typed code (`AUTH_AUTENTICACION_NO_DISPONIBLE`) instead of `AUTH_CREDENCIALES_INVALIDAS`, because during a project-wide bucket every user would otherwise be told a falsehood about their own password. The counter key folds case and spacing (the ADR-014 row lookup stays byte-exact) and is cleared on a successful sign-in, so honest typos do not follow a user into their next session. Test-first: RED observed for the action wiring and for the 429 mapping before either implementation existed. Residual, stated plainly: an attacker rotating IPs is slowed, not stopped - CAPTCHA stays the recorded go-public follow-up.

## [0.18.8](https://github.com/Wilfredery/SystemFact/compare/v0.18.7...v0.18.8) (2026-11-04)

### Bug Fixes

* **auth:** a password that no longer meets the current policy now has its own typed outcome (`AUTH_PASSWORD_POLICY`) instead of being reported as `Credenciales invalidas`. Raising the minimum length (docs/22 T7: 12 characters, no forced rotation, passphrases allowed) makes GoTrue refuse an existing account at sign-in with error code `weak_password`. That is not a credential failure: collapsing it into `AUTH_CREDENCIALES_INVALIDAS` told a legitimate user their credentials were wrong and left them no next step. The mapping reads the **stable error code** only - the provider message is prose about project configuration that changes with the dashboard, so matching it would turn the lookup into a guess - and the provider text is never surfaced: the auth error catalog owns the copy, which deliberately names no policy number, because the minimum length is Supabase configuration and not an app constant. No tenant read, no write and no audit row on this branch, the same posture as the generic rejection. Test-first: the RED assertion reproduced the collapse before the mapping existed.
## [0.18.7](https://github.com/Wilfredery/SystemFact/compare/v0.18.6...v0.18.7) (2026-11-04)

### Chores

* **ci:** Dependabot no longer opens npm **version** PRs (`open-pull-requests-limit: 0`), by owner decision after the first batch proposed changes nobody asked for. The clearest one was `@types/node` **26.6.6** for a project that runs **Node 24** (local `v24.22.1`, CI `node-version: "24"`, Vercel 24.x): typing against another major's API is how imports compile and then fail at runtime. Security-update PRs are unaffected — GitHub keeps a separate limit for them — and the alarm that matters is the `audit` job inside `ci-gate`: a production-scope advisory blocks the merge, naming the advisory and the patched version. The `github-actions` entry stays on, because a pinned SHA that never moves is its own risk.

## [0.18.6](https://github.com/Wilfredery/SystemFact/compare/v0.18.5...v0.18.6) (2026-11-04)

### Bug Fixes

* **db:** `_prisma_migrations` had a RESTRICTIVE deny-all policy and **no RLS enabled**, and no migration turned it on. `20261012192000` only creates the policy, and `20260902120000_enable_rls` lists the application tables by hand; the HOSTED project reads `relrowsecurity = true` only because an operator ran the `ALTER TABLE` by hand during the October advisor cleanup. Consequence: a database rebuilt from migrations alone - CI's ephemeral stack, or a disaster-recovery restore - came up with Prisma's ledger readable by the application role, because a policy on a table whose RLS is disabled is decoration. New migration `20261104230000_prisma_migrations_enable_rls` enables it; owner and superusers still bypass RLS, so `prisma migrate deploy` keeps working, and `FORCE` is deliberately not set so a rebuilt database matches the hosted posture instead of changing it.
* **ci:** `pnpm rls:verify` now proves **coverage**, not just the role. The existing checks assert the connection role is NOBYPASSRLS, which is a different claim from "every table has policies": a new context-aware table could ship with RLS off and zero policies while that check stayed green, and then any query that forgets `empresaId` returns another tenant's rows. The script enumerates `pg_class.relrowsecurity` plus its `pg_policy` count for every table and fails naming each offender in both directions (RLS off; RLS on with zero policies), and fails closed when the query returns nothing. This is what found the `_prisma_migrations` gap on its first real run.

**Verification:** local stack - guard GREEN (`all 26 tables have RLS enabled and at least one policy`), RED after `ALTER TABLE "CONFIGURACION_EMPRESA" DISABLE ROW LEVEL SECURITY` (error named the table), GREEN again after re-enabling. `tsc --noEmit` 0, `eslint` 0. CI runs the same guard inside the integration job, which is inside `ci-gate`.

## [0.18.5](https://github.com/Wilfredery/SystemFact/compare/v0.18.4...v0.18.5) (2026-11-04)

### Bug Fixes

* **deps:** the production audit was not a chore, it was a hole. `pnpm audit --prod` reported **37 advisories — 15 high, 3 critical**, and all three criticals were **`next` 16.3.3**: remote code execution in `next/og` ImageResponse, unauthenticated RCE in Image Optimization, and RCE in `use cache`, patched in `>=16.3.6` / `>=16.4.1`. Now **`next` 16.4.5**, `eslint-config-next` 16.4.5, `zod` 4.6.7, and `fast-uri` / `source-map-js` forced to their patched floors in `app/pnpm-workspace.yaml` (they arrive through prisma's CLI chain and postcss). `shadcn` — a CLI that never ships — moved from `dependencies` to `devDependencies`, where it was pulling a Windows command-injection advisory into the production tree for nothing. Result: **`pnpm audit --prod --audit-level high` → no known vulnerabilities** (37 → 0).
* **ci:** that finding is now enforced instead of remembered. Job `audit` runs `pnpm audit --prod --audit-level high` and is listed in **`ci-gate`'s `needs`**, so a new advisory blocks a merge instead of surfacing months later. All **12 third-party action refs are pinned to commit SHAs** (previously `@vN` tags: a moved tag is code execution inside CI) and `.github/dependabot.yml` groups weekly npm/Actions updates so those SHAs and versions move through PRs that CI actually checks.
* **docs:** the plan document behind this work (`docs/22`, kept out of this repo's git on purpose — `docs/` is ignored) had two things to correct and both are corrected there: T1's checkbox claiming the `middleware.ts` → `proxy.ts` rename was "zero behavior change, verified" was **false**, and the auth gate stayed dead for several releases because of it (0.18.1 fixed the code; the box now names the observation that would have failed), and T2 closes with the measured baseline. Nothing under `docs/` is shipped by this PR.

**Verification:** local `next build` green and still emitting `ƒ Proxy (Middleware)` (16.4.5 resolves `src/proxy.ts` the same way), `tsc --noEmit` 0, `eslint` 0 errors (17 pre-existing warnings), unit **141 suites / 1319 tests passed**. CI covers integration and E2E on the PR, plus the new audit job.

## [0.18.4](https://github.com/Wilfredery/SystemFact/compare/v0.18.3...v0.18.4) (2026-11-04)

### Chores

* **ci:** drop the `url` from the `prod-smoke` environment, reverting 0.18.3. It was meant to turn the deployment record into a link to production, but it earns its keep the other way: the hash-based deployment URLs sit behind Vercel Deployment Protection (SSO), so the button leads to a Vercel login screen rather than to the app, and the record is more useful as a plain `prod-smoke` entry per run. The environment itself stays - it is what scopes `PROD_USER`/`PROD_PASSWORD` to that single job - and no protection rules are added.

## [0.18.3](https://github.com/Wilfredery/SystemFact/compare/v0.18.2...v0.18.3) (2026-11-04)

### Chores

* **ci:** the `prod-smoke` environment now declares a **url** (`https://systemfact.vercel.app`), so the deployment record this repo already shows for each smoke run links to production instead of being a bare name. What the record IS does not change: it comes from the GitHub Actions environment that scopes `PROD_USER`/`PROD_PASSWORD` to that single job, and the manual `vercel deploy --prod` still creates nothing in GitHub - no deployment entry, no commit status. No protection rules, deliberately: the check lasts seconds and must run after every deploy, not wait for a click.

## [0.18.2](https://github.com/Wilfredery/SystemFact/compare/v0.18.1...v0.18.2) (2026-11-04)

### Documentation

* **docs:** close the production-smoke tracker with the runs that matter: `41894569175` (3 passed / 1 failed) is the run that FOUND the auth-gate regression of 0.18.1 by asking `/` for a 307 and getting 200, and `41897923869` on `22f6573` is the green one - **4 passed / 0 failed in 6.6s** - after redeploying the fix.
* **docs:** record how production is actually deployed, because it cost an hour here. The Vercel project `systemfact` keeps **Root Directory `.`** while the Next app lives in `app/`, so a git-source production deployment fails with `[NEXT_NO_VERSION] No Next.js version detected` (Vercel looks for a package.json at the repo root). The working recipe is an upload from the app directory: `cd app && vercel deploy --prod`, with `app/.vercel/project.json` already linked and gitignored. It creates no GitHub Deployment entry - the only `deployments` entries in the repository are the `prod-smoke`/`e2e` GitHub *environments* used by Actions, which is what the owner wanted to avoid from Vercel.

## [0.18.1](https://github.com/Wilfredery/SystemFact/compare/v0.18.0...v0.18.1) (2026-11-04)

### Bug Fixes

* **security:** the auth gate was not running in ANY build since #132. `proxy.ts` sat at the project root, but this app uses a `src/` directory, and Next only detects the proxy inside `src/` in that case: the build never printed `ƒ Proxy (Middleware)` and no warning said so. The consequence was invisible because every `(app)` page redirects from its own layout, so `/dashboard` still answered 307; what changed was that anything WITHOUT a page-level guard stopped being protected. A deployment that finally matched `master` showed it: an anonymous `/` served the Next.js scaffold page with 200, and an unknown path answered 404 instead of redirecting to `/login`. The fix is the file location - `app/src/proxy.ts` - and the build now names `ƒ Proxy (Middleware)`.
* **e2e:** add `app/e2e/auth-gate.spec.ts`. The existing suite asked for `/dashboard` without a session and expected 307, which passes even when the proxy never runs, because the `(app)` layout redirects on its own. The new spec hits two cases that only the proxy can satisfy: the static `/` and an unknown path, both of which must answer 307 to `/login`. With the file at the root both fail (200 and 404); at `src/proxy.ts` both pass.

* **e2e:** `security-headers.spec.ts` asked for a **404** on an unknown path and was green for as long as the proxy was dead, so the suite had encoded the consequence of the bug as correct behaviour. With the gate running, an unknown path is protected by default and answers 307 to `/login`; the case now asserts that redirect with the five headers, and the comment records why an anonymous 404 is unreachable (covering a 404 needs a session - follow-up).

**Verification:** RED with `proxy.ts` at the project root - build output has no `ƒ Proxy`, the spec fails 2/2 (`/` = 200, unknown = 404). GREEN at `src/proxy.ts` - build prints `ƒ Proxy (Middleware)`, anonymous `/` = 307, spec 2 passed (1.7s). Found by the production smoke on its first run against a deployment that actually contained `master`; the earlier green on that assertion only held because the deployed build predated #132.

## [0.18.0](https://github.com/Wilfredery/SystemFact/compare/v0.17.9...v0.18.0) (2026-11-04)

### Features

* **e2e:** a **production smoke** that answers "does production work" against the deployed app, as a lane separate from the local-stack E2E job. `app/playwright.prod.config.ts` declares **no `webServer`** (it must never boot a local server and call the result production), trace and screenshots are **off** (a trace of a live production login can carry the password, and the artifacts are uploaded in a public repo), and there is **no Vercel protection bypass at all**: the lane has to see what a visitor sees, and an opt-in flag whose trigger sits in a repository variable is weaker than the secret it gates.
* **e2e:** the suite is two spec files. `app/e2e-prod/public-smoke.spec.ts` asserts the anonymous surface (`/` redirects to `/login`, the login page answers 200 and carries the five baseline security headers); `app/e2e-prod/session-smoke.spec.ts` logs in through the real form as a single-branch **Operador**, asserts `/dashboard`, the `Hola, <nombre>` greeting and the tenant line, asserts the `Su rol no incluye paneles de reporte.` denial, and asserts that **no KPI tile renders** - a role-gate leak is a security regression, so it fails the run. Missing credentials **fail** the check instead of skipping it.
* **ci:** `.github/workflows/prod-smoke.yml` is `workflow_dispatch` only, uses its own `prod-smoke` **environment** for `PROD_USER`/`PROD_PASSWORD`, and deduplicates its failure issue. It is deliberately **not** part of `ci-gate`: production is deployed by hand from Vercel (no Vercel-to-GitHub integration), so a red production smoke must inform, never block a merge.

### Bug Fixes

* **e2e:** scope the role-gate assertion to `main`. An unscoped `getByRole("alert")` matches both the denial paragraph and Next's route announcer (`#__next-route-announcer__`), so strict mode failed the assertion before it could say anything about the gate.

**Verification:** with a real least-privilege identity against the deployed app, `pnpm e2e:prod` reports **`3 passed / 1 failed`** in 8.0s: the session smoke is green (login, dashboard, greeting, tenant line, denial, no KPI tile) and the single failure is the deployed build `2a76c31` (#118) missing four baseline headers, which predates v0.17.3 and clears on the next manual Vercel deploy. `tsc --noEmit` and `eslint` are clean; a failing run leaves only `test-results/.last-run.json`.

## [0.17.9](https://github.com/Wilfredery/SystemFact/compare/v0.17.8...v0.17.9) (2026-11-04)

### Documentation

* **docs:** `SETUP-LOCAL.md` no longer claims the hosted E2E path works. Both robot identities in the hosted project (`e2e-automation@users.systemfact.internal` and `e2e@users.systemfact.internal`) are **banned** — `banned_until` to 2126, `auth.sessions` and `auth.refresh_tokens` cleared — and the verification is a real password grant that returned `200` before and `400 user_banned` after, not the `UPDATE`'s own return value. The local stack (`supabase start` + `.github/ci/provision-local-e2e.sh`) is the only supported path and the one CI has run since v0.17.7; the reversal and completion SQL are recorded on issue #138 so the decision stays reversible without archaeology. The two `auth.users` rows were then deleted, which is the step that makes the removal permanent — the ban was deliberately the reversible half first. Post-deletion the same grant answers `400 invalid_credentials` (the identity no longer exists), and `auth.users`/`identities`/`sessions`/`refresh_tokens` all count 0 for it. The hosted `USUARIO` row (empresa 5, rol `Administrador`, `authUserId = null`) is untouched by the auth deletion and is now simply unreachable; deleting an app row is a separate decision with its own audit trail.
* **docs:** this release exists so that `master` and the version ledger agree: the merged change was documentation only, so the entry above is the entirety of it. No application behaviour changed.
## [0.17.8](https://github.com/Wilfredery/SystemFact/compare/v0.17.7...v0.17.8) (2026-11-04)

### Bug Fixes

* **e2e:** CI now runs the smoke against the **compiled production server** (`pnpm build && pnpm start`) instead of `next dev`. Two flake classes lived in the dev path and both vanish in a build. First, Turbopack's `next/font` machinery failed to resolve this app's Google font on a cold dev start (`NextFontGoogleFontFileReplacer … resolve_internal failed`, then `Timed out waiting 120000ms from config.webServer`) while the **same font compiled fine in `next build` during the same run** — one failure in four attempts, on a gate that is required for every PR. Second, the first spec to hit a route paid that route's compile cost inside its own per-test timeout: the double-click idempotency test took `32.7s` against the `30000ms` default and failed, then passed in `28.3s` on a warm run. A gate must not go red for a bundler it is not testing, and a re-run habit is how a real failure gets waved through. Measured effect of the change: the same 12 specs went from `6–33s` each to `1–5s` each (nothing compiles at test time) and the whole suite from `1.0–2.1m` to `1.1m` including the build. Local runs keep `pnpm dev`, and `reuseExistingServer` still honours an already-running server.
* **e2e:** the skip guard now fails a report that **contains failures**. Running it by hand against a report with one failing test printed `OK: 11 test(s) ejecutados, 0 salteados.` and exited 0 — the same lie as a skip, from the same file. In CI the Playwright step fails first, so the gate was never fooled; the guard was, and it is the artifact people read to decide whether a run counted. Covered by four synthetic reports: 12 passed → `OK`, 11 passed + 1 failed → exit 1, 3 flaky → `OK`, empty → exit 1.
## [0.17.7](https://github.com/Wilfredery/SystemFact/compare/v0.17.6...v0.17.7) (2026-11-03)

### Chores

* **ci:** the E2E lane no longer authenticates against the hosted Supabase project. It boots its own **ephemeral local Supabase stack** (`supabase start`, configured by the new committed `supabase/config.toml`) and provisions it inside the runner, so CI holds **no real credential at all** (issue #138, option C). Deleted with it: the `E2E preflight` job and its `needs`/`if` wiring, `environment: e2e`, the four secret references, and the `postgres:17.6` service container. The job now **always** runs — an unstartable stack fails it instead of silently skipping the suite — and the fail-on-skip guard is unchanged. Only `postgres`, `kong`, `gotrue` and `postgrest` boot: studio, mail, storage, realtime, edge runtime and analytics are off, and `db.seed` is off because Prisma owns the schema.
* **ci:** add `.github/ci/provision-local-e2e.sh`, one recipe for CI and for a developer. It applies the Prisma migrations as **`supabase_admin`** (the plain `postgres` role is not superuser in Supabase's local stack, and `ALTER ROLE postgres NOBYPASSRLS` fails under it), sets a per-run password on the RLS-bound `systemfact_app` role, loads `.github/ci/e2e-fixture.sql`, runs `seed:venta`/`seed:ncf`/`seed:cliente`/`config:verify`, and writes the env file the app and the specs read.
* **ci:** add `.github/ci/upsert-e2e-auth-user.mjs`: find-or-create the GoTrue user for `E2E_USER` through the admin API and **verify the password grant** before Playwright starts, so a broken identity fails with its real cause instead of a login timeout. The password is generated per run and never printed.
* **chore:** `.gitattributes` pins `*.sh` to LF — a CRLF checkout turns `set -euo pipefail` into a syntax error — and `app/.gitignore` now ignores the `e2e-results.json` run artifact.

### Documentation

* **docs:** `SETUP-LOCAL.md` gains the reproducible local-stack recipe (three commands) plus the local facts that matter: API `54321`, Postgres `54322` (no clash with the `5433` compose), `supabase_admin` is the real superuser, the app role password is per-run, and `ANON_KEY`/`SERVICE_ROLE_KEY` are static public defaults. `AGENTS.md` documents the lane, and the fixture, `playwright.config.ts` and the skip guard no longer describe auth as necessarily remote.

**Verification:** proven locally with the exact CI order on a wiped stack (`stop --no-backup` → `start` → provision → Playwright → guard): `Running 12 tests` → `12 passed` → `OK: 12 test(s) ejecutados, 0 salteados.` The PR's own CI run is the authoritative proof; the `e2e` environment and its four secrets are deleted only after it reports the same counts.

## [0.17.6](https://github.com/Wilfredery/SystemFact/compare/v0.17.5...v0.17.6) (2026-11-03)

### Chores

* **ci:** move the four E2E secrets (`E2E_USER`, `E2E_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) from repository scope into a GitHub **Environment** named `e2e`, and declare `environment: e2e` on **both** the `E2E preflight` job and the `E2E smoke` job. Declaring it on only one would leave the preflight reading empty values and silently skipping the suite — the exact failure mode that hid a real defect for two releases. The repository-level copies were deleted first, so the verification could not fall back to them: one copy exists now, and it can be rotated from the environment without touching the repository.
* **chore:** add `.github/CODEOWNERS` covering the two paths by which a change can read repository secrets or alter the CI gate: `.github/workflows/` and `.github/ci/`. It is **documentation only** — "Require review from Code Owners" is deliberately NOT enabled, because GitHub does not let a single maintainer approve their own PR and the rule would permanently block any PR touching those files. The file records why, and how to enable it once a second maintainer exists. It also states what CODEOWNERS cannot fix: a maintainer who edits a workflow still reaches the secrets, so the real mitigation is a dedicated, least-privilege, rotable credential.

## [0.17.5](https://github.com/Wilfredery/SystemFact/compare/v0.17.4...v0.17.5) (2026-11-03)

### Chores

* **ci:** seed the demo CREDITO client (`Comercios Clara, SRL (demo)`) in the CI-only E2E fixture. Three specs look it up by name + `tipoCliente` + `creditoHabilitado` + `activo` and were skipping without it (`cobros.spec.ts` ×2 and the credit-sale case of `confirm-venta.spec.ts`), so the E2E job reported success having executed 9 of 12 tests. Seeded in the fixture, deliberately NOT via `pnpm seed:bootstrap`: that script writes `auth.users` over a privileged connection (`PROD_PRIVILEGED_URL` first) and belongs to the real project.
* **ci:** add `app/e2e/assert-no-skips.mjs` and wire it into the E2E job. A skipped test now fails the run (the E2E secrets always exist in that job, so no skip is legitimate), a report with no tests at all fails, and a missing or unparseable report fails with a message naming the step and the expected file instead of an unhandled `JSON.parse` exception.

### Bug Fixes

* **test:** the same-day CxC test is time-injected. One `now` instantiates the fixture's `fechaEmision` and is also passed as the domain clock of `consultarSaldoCxcPaginado`/`consultarSaldoCxC`, so a Santo Domingo midnight boundary can no longer split fixture and assertions; `crearFactura` gained an optional emission date instead of a duplicated fixture helper that could drift.
* **e2e:** the board settled-state detector scopes its `role="alert"` check to the board region and throws the board's own error text, so a failed board read names its real cause instead of degrading into `Invoice N not found`; a board that settles with neither rows nor an error still fails loudly after the deadline. The walk-and-throw contract is unchanged.

### Documentation

* **docs:** the `pnpm dev` / `next/font` troubleshooting entry now records the second, transient mode — the same message failing `next build` on a fresh CI checkout and clearing on re-run, while the same tree built locally in ~22s — and says to re-run first, clearing `.next` only if the failure persists locally.

## [0.17.4](https://github.com/Wilfredery/SystemFact/compare/v0.17.3...v0.17.4) (2026-11-03)

### Bug Fixes

* **e2e:** wait for the CxC board's client island to settle before counting rows. `filaCxcEnBoard` called `page.goto("/cobros/cxc-board")` and counted immediately, but the board renders "Cargando cuentas por cobrar…" until its mount `consultarSaldoCxcAction` resolves and only renders its pagination control once loaded. On a slow first render — a cold dev compile in CI is seconds — the walk read an empty board, found no "Página siguiente" button, broke on its first iteration and threw `Invoice N not found on any board page`, a false failure that read like a product defect (issue #133). The wait observes only the island's settled state (loading copy gone plus rows or the typed alert); the walk still throws when an invoice really is missing.
* **test:** pin same-day CxC visibility deterministically. `cobros-saldo-cxc-tablero.integration.test.ts` dated every fixture invoice `2026-09-01`, so no deterministic test ever covered an invoice emitted on the current business day; the only same-day path was the Playwright spec that was failing.

### Documentation

* **docs:** `SETUP-LOCAL.md` troubleshooting entry for `pnpm dev` returning 500 on every route (`Module not found: @vercel/turbopack-next/internal/font/google/font`): an inconsistent `.next` cache, most often caused by running `pnpm build` or deleting `.next` while `next dev` is serving. Includes the rule that build and dev never run in parallel.

## [0.17.3](https://github.com/Wilfredery/SystemFact/compare/v0.17.2...v0.17.3) (2026-11-03)

### Chores

* **security:** send baseline security response headers (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) on every route from `app/next.config.ts`, so the proxy redirect and 404s carry them too (docs/22 T1 stage 1). Pinned by a unit test that imports the real config plus one Playwright header assertion. The nonce CSP is deliberately not here: it forces dynamic rendering and needs its own Report-Only pass.
* **security:** move the auth gate to the Next 16 `proxy` file convention (`app/middleware.ts` -> `app/proxy.ts`, `createMiddlewareClient` -> `createProxyClient`). Behavior unchanged: unauthenticated requests still redirect with `307` to `/login`, and an authenticated visit to `/login` still lands on `/dashboard`.
## [0.17.2](https://github.com/Wilfredery/SystemFact/compare/v0.17.1...v0.17.2) (2026-11-03)

### Chores

* **infra:** run local Docker and both CI Postgres service containers on `postgres:17.6`, the engine the Supabase project runs, so integration, RLS and concurrency suites certify the version production uses (parity was `16` locally and in CI). Data moved by logical dump/restore into a new volume `sf-pgdata17`, leaving the previous volume untouched for rollback.
* **infra:** add `.gitattributes` (`*.sql text eol=lf`) so Windows checkouts stop storing CRLF inside plpgsql function bodies, which made a Windows-migrated database differ from CI.
* **infra:** add `provision-integration-db.sql` plus the runbook fix, so a local volume recreate restores test-database object ownership instead of failing the harness with `permission denied for table FACTURA` (SQLSTATE 42501).
## [0.17.1](https://github.com/Wilfredery/SystemFact/compare/v0.17.0...v0.17.1) (2026-11-02)

### Bug Fixes

* **venta:** allow re-editing BORRADOR drafts that carry MONTO discounts (`EDICION_DESCUENTO_NO_DISPONIBLE` no longer fires for amount discounts), and require an admin to cancel a CONFIRMADA sale via a server-side `DESCUENTO_NO_AUTORIZADO` gate (issue #127).

## [0.17.0](https://github.com/Wilfredery/SystemFact/compare/v0.16.2...v0.17.0) (2026-10-24)

### Features

* **venta:** F0 POS restyle with the fiscal preview parity contract — light-only token surface, touch-first controls and the empty-cart guard, while every displayed figure keeps coming from the same pure domain calculators the server re-runs on save.
* **venta:** credit surfaces — `ConfirmarVentaOutput.credito` exposes the derived form (CONTADO/CREDITO) and due date as presentation-only data (ADR-017: nothing persisted), rendered as the read-only credit strip.
* **venta:** per-line discount wiring — admin-gated amount/percentage inputs compose the line money through the released calculators, with the cap and actor decided server-side (R-V21, ADR-018 preview parity).
* **venta:** vuelto panel and shared numeric keypad — reference-only VUELTO/FALTA display with an inert SIN_DATOS state; the received amount never enters any payload.
* **venta:** admin anulación dialog — CONFIRMADA rows gain an admin-only *Void sale* control that requires a reason in the UI and routes through `cancelarVentaAction`; the fiscal outcome (annulled invoice, Formato 608, restocked stock) is named in the success copy.
* **e2e:** shared POS harness (`login`, `db`, `venta-pos` helpers) reused by the four specs, plus the contado COBRO assertion and a self-skipping credit case that proves confirm settles nothing for a CREDITO client.

## [0.16.2](https://github.com/Wilfredery/SystemFact/compare/v0.16.1...v0.16.2) (2026-10-22)

### Miscellaneous Chores

* **deps:** bump @types/node to 24 to match the Node.js 24 runtime (installed 24.22.1 post-security-update); no runtime behavior change, 	sc --noEmit and 1262 jest tests green.
## [0.16.1](https://github.com/Wilfredery/SystemFact/compare/v0.16.0...v0.16.1) (2026-10-14)

### Bug Fixes

* **auth:** pin pp.current_empresa_id (two-phase) inside uscarUsuarioPorAuthSub's resolving transaction - the session resolver's relation selects (empresa/sucursal) resolved to NULL under empresa_select RLS (no login-flow exception) and crashed (app) header rendering for F1 landing; found by the ratificado E2E credential walkthrough (selector-sucursal 3/3 with the dedicated e2e-automation principal); second-phase read now also filters empresaId explicitly (defense-in-depth); suites updated to the documented 2-call contract (1262 jest green, e2e walkthrough green).
* **tools:** dedicated e2e-automation robot principal (seed:e2e-automation + prod launcher; GoTrue-correct identity semantics provider_id=email; always-rotate credential policy in the gitignored app/.env.e2e.local).

## [0.16.0](https://github.com/Wilfredery/SystemFact/compare/v0.15.0...v0.16.0) (2026-10-14)

### Features

* **tenant:** admin-only listing of active empresa sucursals (S1) — per-module error catalog (`TEN_OPS_NO_AUTORIZADO`, and the deliberately tenant-blind `TEN_SUCURSAL_NO_VALIDA`), Prisma port with the schema-pinned `activa` narrow select, and the no-scope-parameter use case `listarSucursalesDeEmpresa` (deny-before-read for non-admins; empty active set returns a valid success)
* **tenant:** switch active sucursal for admins (S2) — `cambiarSucursalActiva` with the server-side role gate, the idempotent no-op short-circuit on the current branch, foreign-empresa/inactive targets sharing ONE stable code, and the D1 rewrite of `Usuario.sucursalId` (version++, ZERO audit rows, one `withTenantTransaction`); the RLS `usuario_modify` policy is honored inside the wrapper via blank → update → re-pin GUC sequence
* **auth:** post-login landing for multi-branch admins (D2) — `AuthResult` gains `esAdmin` + `activeBranchCount`, the count piggybacking the session-audit transaction inside the same login bootstrap window; the login action routes multi-branch admins to `/selector-empresa-sucursal` while non-admins and single-branch admins keep `/dashboard`; middleware untouched
* **tenant-ui:** `/selector-empresa-sucursal` board 02 (S3) — admin-only server loader with both-way guards (no session → `/login`; non-admin → `/dashboard`), F0-only composition (Card/Select/Button/Badge), the static "free" plan badge via the new `shared/version-plan.ts` seam, and an empty state with the confirm affordance unrendered; the shell "Cambiar sucursal" placeholder is now a real ≥44px `next/link` into the selector (S5), non-admin shell unchanged
* **auth-ui:** login board-01 restyle (S4) — F0 tokens/light-only surface with exactly two credential fields (no email, no synthetic suffix on screen, ADR-014), touch-first submit, an inert but keyboard-reachable "Recuperar contraseña", and `AUTH_CREDENCIALES_INVALIDAS` pinned to the exact user-visible copy `"Credenciales inválidas"` (intentional adapter-level copy change; the silence-about-cause semantics are untouched)

### NOTES

* The branch switch is ACCOUNT-WIDE for the admin: every session of that
  `USUARIO` resolves to the new branch (`Usuario.sucursalId` remains the single
  resolution point, D1) and the path writes zero audit rows (a branch switch is
  NOT re-authentication; REQ-AUTH-AUD-001 untouched).
* Scenario traceability, design decisions (D1–D8) and per-slice verification
  live in the SDD trail at `openspec/changes/auth-tenant-selector/`.

## [0.15.0](https://github.com/Wilfredery/SystemFact/compare/v0.14.13...v0.15.0) (2026-10-13)

### Features

* **ui:** SDD ui-foundation (F0, PR #121) - presentation foundation: semantic Tailwind 4 token registry (light Penpot base + WCAG-AA dark via preferred-color-scheme + dormant .dark hook), Source Sans 3 as the sole font (Geist/Arial removed), shadcn base-nova/@base-ui registry vendored with exactly 8 touch-first primitives (44/48px hitboxes via CVA, no per-primitive dark: overrides), one shared home for DOP money (`formatearMonto`, RD$ en-US grouping) and SD dates (`formatearFechaSD`, dd/MM/yyyy America/Santo_Domingo from UTC via date-fns-tz) replacing duplicated helpers in venta/cobros/reportes (DGII fiscal formatter untouched), and the permanent App Shell over the new (app) route group: server-rendered header with always-visible empresa+sucursal, Cambiar sucursal gated server-side to Administrador (never CSS-hidden), sidebar with the 8 module entries (4 future-route placeholders) and one tiny usePathname island for active-path highlight plus a theme-hook placeholder. DraftList now renders the ratified dd/MM/yyyy contract (intentional, note #2 in the PR). SDD trail mirrored at openspec/changes/ui-foundation/; app-shell credential walkthrough deferred to openspec/PENDING.md (item 4).

## [0.14.13](https://github.com/Wilfredery/SystemFact/compare/v0.14.12...v0.14.13) (2026-10-13)

### Bug Fixes

* **cobros:** re-pin the fase-6 CxC E2E to the server-paged board (`app/e2e/cobros.spec.ts`) —
  PR #114 (v0.14.9) replaced client-side bucket navigation with server-side paged navigation
  (cut of 25, "Página anterior"/"Página siguiente" buttons), leaving the E2E naive
  `fila.waitFor` paged on page 1 only; a shared prod holding more than 25 outstanding receivables
  would strand the fresh self-seeded invoice on a later page. The spec now reaches the row by
  walking the pagination (bounded, throws on a confirmed-but-missing row instead of timing out)
  and documents the page-scoped bucket-count behavior change.

## [0.14.12](https://github.com/Wilfredery/SystemFact/compare/v0.14.11...v0.14.12) (2026-10-13)

### Code Refactoring

* **shared:** ONE canonical ConfiguracionEmpresa active-window reader seam `src/shared/infrastructure/configuracion-empresa.ts` (R-QC-08, PR5, tasks 5.1-5.8) — design D8 contract verbatim: `leerConfigActivaEnTx` (findFirst + newest-`vigenciaInicio` tie-break, R-V17) and `leerConfigsActivasEnTx` (batched `clave in` findMany, compra's serving shape) carry the single `{empresaId, clave, activa, vigenciaInicio lte fecha, vigenciaFin gte fecha}` predicate; the seam compares absolute `timestamptz` instants by design (risk #8 — every existing caller already does instant comparison; SD-date resolution stays at the callers' ratified conversions) and knows no module semantics (per-key value grammars and hard-fail/default codes remain in the consumer modules)
* **venta:** the three DESC_MAX-family readers (`DESC_MAX`, `PLAZO_DEVOLUCION`, `RETROACTIVO_FECHA_VENTA_DIAS`) consume the seam instead of re-encoding the predicate; `VentaConfigError` codes, message copy, details and grammars are byte-unchanged (R-C4; the existing arg-pin unit spec passes untouched)
* **compra:** `leerTasasRetencionEnTx` serves its 4-key batch through `leerConfigsActivasEnTx`; `CONFIG_RETENCION_FALTANTE` discipline unchanged (R-V17)
* **reportes:** `PLAZO_CREDITO` plus the DGII 607 readers (UMBRAL_CONSUMO_607 / DGII_TIPO_INGRESO_607) consume the seam; `null`-on-gap and statutory-default fallbacks unchanged. Grep guard: the window predicate is encoded only once (one seam), 4 consumer files import it

## [0.14.11](https://github.com/Wilfredery/SystemFact/compare/v0.14.10...v0.14.11) (2026-10-12)

### Bug Fixes

* **auditoria:** consolidate the 12 duplicated audit append sites on the canonical writer `registrarEventoAuditoriaEnTx` (AU-1, design D5) — the existing thin named builders keep their signatures and call sites, their bodies now delegate to the canonical repository; rows stay byte-identical (record/replay pin over a recording tx asserts every field minus the code-set `fechaHora`, delegation spied); M2 scope is net-negative LOC (site repositories −169/+142 total, canonical writer untouched); no new port/abstraction (YAGNI); `movimientoAuditoria.create` occurrences outside `registrar-evento.repository.ts` = 0 (grep guard)
* **producto:** throttle `producto.listed` to at most ONE audit row per actor per rolling 60-second window (M4, REQ-PROD-010) — a bounded `findFirst` over the existing `(empresaId, usuarioId, fechaHora, id)` index (UTC-instant comparison, no schema change, no lock) runs inside the listing's own transaction; reads inside an open window append NOTHING and their items are never retro-merged (the log is append-only: the DB-side `AUDITORIA_INMUTABLE` trigger rejects UPDATE by construction, pinned in the integration suite); the accepted race (two parallel same-actor listings may each append once) is documented in the helper. Separately seeded per-actor windows and same-tx rollback semantics pinned on real Postgres

### NOTES (payload contract change — risk #6)

* **`registrarProductoListadoEnTx` signature change:** the `count` parameter is dropped (was `page, count, total`, now `page, total` — the sole call site `listar-productos.ts` updated); the row's `valorNuevo` payload changed from `{count: items.length, total}` to `{count: total}` — the filtered total of THE read that opened the window, per the corrected REQ-PROD-010 semantics (obs 1069). The auditoria UI is display-only and unaffected
## [0.14.10](https://github.com/Wilfredery/SystemFact/compare/v0.14.9...v0.14.10) (2026-10-12)

### Features

* **reportes:** data-layer page cuts for the three remaining interactive report screens (PR3, tasks 3.1-3.9) —
  * **aging (FIN-6):** `consultarCxcAging` stops fetching the full set and slicing; the screen page is one LIMIT/OFFSET cut inside `cobros/infrastructure/saldo-cxc.repository.ts` over the canonical ADR-017 fragment (CLIENTE plazo join + `dbPlazo` bind + the SD `AT TIME ZONE` day expression) with the pinned order `diasVencido DESC, saldoPendiente::numeric DESC, facturaId ASC`, plus `resumirAgingSqlEnTx` — a SQL bucket-summary whose frozen CASE mirrors `clasificarBucketAging`; the pure `construirFilaAging` recomputes day/date/bucket on the PAGE rows only. The CSV export path (`leerCxcAgingCompleto`) stays a deliberately unbounded full read (runtime guard: a pageSize-1 filter still exports the full dataset)
  * **rentabilidad (REN-4):** the screen page is LIMIT/OFFSET-cut inside `rentabilidadFilasEnTx` (pinned `ORDER BY p."id" ASC`), the filtered total is the new `contarRentabilidadFilasEnTx` (COUNT over the ONE shared WITH + PRODUCTO universe), and REN-1 metric math stays pure per row (byte-identical across page sizes — 110-fixture page walk 1..5 + 250→100 clamp). The summary keeps `resumirRentabilidad` over the same un-paged grouped read the CSV reuses (bounded distinct-product aggregate, risk-#7 sibling), so screen-vs-CSV parity holds by construction
  * **estadoFacturas (OP-6):** the grid gains the `limitePaginaSql` tail behind the explicit deterministic `ORDER BY estado, tipoNcf`; both columns are frozen Postgres ENUMs, so the observable pin is the ENUM declaration order (VIGENTE/CANCELADA/ANULADA; B01/B02) — stronger than the design's alphabetical wording and identical to the pre-slice implicit order; page 1 at the default 25 always holds the whole ≤6-cell grid. The page-independent summary keeps its own full-grid read per documented design risk #7
  * Pins shipped with the diff: `aging-sql-pin` unit suite (boundary fixtures + CASE mirror 0..400), the aging integration suite (516-fixture order-pin page walk, SQL-vs-domain `diasVencidoEnSD` parity, ADR-017 balance probe, export guard), the rentabilidad REN-4 integration describe, and the OP-6 estadoFacturas describe; canonical ADR-017 block byte-identical (grep-verified), export paths and audit inventory untouched (diff empty)
## [0.14.9](https://github.com/Wilfredery/SystemFact/compare/v0.14.8...v0.14.9) (2026-10-12)

### Features

* **cobros:** server-side pagination of the CxC board (R-C9) — the outstanding-filtered page cut (LIMIT/OFFSET, echaEmision DESC, id DESC order pinned) executes in SQL through an outward wrapper over the canonical ADR-017 aggregate (kept byte-identical; the coupling-fragment rule follows the existing loquearYCalcularSaldoFacturaEnTx pattern); the action returns typed metadata {filas, total, page, pageSize, totalPages}; page size normalizes 0/absent→25, 250→100 before data access; the customer statement keeps its whole-account full read via the dedicated consultarEstadoDeCuentaAction (the board's outstanding filter would lose settled rows). Pins: order page-walk parity vs the canonical order at pageSize 25/100, PAGADA-boundary SQL parity (cobrosAplicados < total re-encoding ONLY the classifier's threshold — incl. cobros>total and debit-note re-inflation exclusions), 110-row clamp walk
* **auditoria:** absorb the consultation pagination helpers into the shared contract (AU-4) — local caps/normalizers/object-shape calcularOffset deleted; a non-positive pageSize now folds to the shared default 25 instead of 1 (uniform clamp; audit zod already rejects sizes below 1 transport-side)
* **reportes:** single pagina<T> assembler in 
eportes/domain/reporte-resultado.ts (D7) — the duplicated copies in operacional.ts/inanciero.ts deleted; fixtures-equivalence test pins byte-equal Pagina output; duplicated pagination helpers in the cobros board + auditoria + financiero/operacional scope = 0
* **cobros:** ACCEPTED BEHAVIOR CHANGE (design risk #3): the board's three bucket counts/rows are PAGE-SCOPED — per-bucket totals across the whole tenant would require the derived mora/estado rules re-encoded in SQL (forbidden second encoding); board page navigation is server-driven (Anterior/Siguiente honoring 	otalPages), and cobros/ui/board.ts paginar is now a composition over the server page metadata (the in-memory full-set page cut is gone)
## [0.14.8](https://github.com/Wilfredery/SystemFact/compare/v0.14.7...v0.14.8) (2026-10-12)

### Refactors

* **inventario:** batch the product-ownership guard into ONE tenant-safe query — the per-product `findFirst` ownership loop is replaced by a single `findMany` (`{id: in ids, empresaId}`) + pure set-difference; deny-by-default unchanged (single missing id keeps the `{productoId}` throw context, multi-missing names every id); the `FOR UPDATE` per-row lock loops are untouched (R-INV-B1)
* **shared:** new pure pagination contract `src/shared/domain/pagination.ts` (caps 25/100 + `normalizarTamanoPagina`/`normalizarPagina`/`calcularOffset`/`calcularTotalPages`, numeric signatures, function-only per design D3/D7) — the reportes filter (`reporte-filtro.ts`) and the cobros board `paginar<T>` now compose it; no module-local 25/100 literals remain in the absorbed sites (R-QC-07). Uniform clamp: pageSize 0 now yields the default 25 (previously 1; the HTTP zod layer already rejected 0, so no transport-visible change)
## [0.14.7](https://github.com/Wilfredery/SystemFact/compare/v0.14.6...v0.14.7) (2026-10-12)
* **ncf:** compute seed vigencia year on the Santo Domingo business calendar ([85f86b2](https://github.com/Wilfredery/SystemFact/commit/85f86b202b00ef8635ed04d9ffc66eeb785981e1))

## [0.14.7](https://github.com/Wilfredery/SystemFact/compare/v0.14.6...v0.14.7) (2026-10-12)

### Bug Fixes

* **db:** explicit RESTRICTIVE deny-all RLS policy on `_prisma_migrations` silences the Supabase `rls_enabled_no_policy` lint while keeping the implicit deny semantics (app roles never read the migration ledger)

## [0.14.6](https://github.com/Wilfredery/SystemFact/compare/v0.14.5...v0.14.6) (2026-10-12)

### Bug Fixes

* **venta:** reposicion-neta aggregates sale lines by product before netting — multi-line same-product sales no longer under-credit ([#110](https://github.com/Wilfredery/SystemFact/pull/110))
* **reportes:** csv formula neutralization checks the trimmed lead (whitespace-then-metacharacter cells covered) ([#110](https://github.com/Wilfredery/SystemFact/pull/110))
* **scripts:** stock-shape probe asserts the post-fix net reposition and hardens the audit-trigger bypass ([#110](https://github.com/Wilfredery/SystemFact/pull/110))

## [0.14.5](https://github.com/Wilfredery/SystemFact/compare/v0.14.4...v0.14.5) (2026-10-10)

### Bug Fixes

* **venta:** confirmed-cancel reposition nets against VIGENTE devoluciones — closes audit run-3 phantom-stock finding ([#109](https://github.com/Wilfredery/SystemFact/pull/109))

## [0.14.4](https://github.com/Wilfredery/SystemFact/compare/v0.14.3...v0.14.4) (2026-10-10)

### Bug Fixes

* **cobros:** refund bound counts committed refunds as net cash — audit run-3 cumulative over-refund drain ([#108](https://github.com/Wilfredery/SystemFact/pull/108))
* **reportes:** csv-writer neutralizes spreadsheet-formula metacharacter cells — audit run-3 formula injection ([#108](https://github.com/Wilfredery/SystemFact/pull/108))

## [0.14.3](https://github.com/Wilfredery/SystemFact/compare/v0.14.2...v0.14.3) (2026-10-10)

### Bug Fixes

* **e2e:** the cobros assertions no longer depend on the PaymentForm success toast surviving the canonical refetch — the parent reload legitimately unmounts the fully-paid row's form, and the R-C7 spec requires disable-on-first-click + at most one persisted collection (DB proof), not a long-lived toast. Trace-verified: one aborted action call + one `ok:true` + exactly one `PAGO` row (pagoId 22).

## [0.14.2](https://github.com/Wilfredery/SystemFact/compare/v0.14.1...v0.14.2) (2026-10-10)

### Bug Fixes

* **db:** verify-full TLS to the Supabase pooler: embed the official `prod-ca-2021.crt` (SHA-256 pinned) and pass explicit `ssl {ca, rejectUnauthorized: true, minVersion TLSv1.2}` through `@prisma/adapter-pg`, replacing the sslmode=require + uselibpqcompat (encrypted but UNVERIFIED) posture. Requires the operator launcher `tools/scripts/harden-cloud-tls.ps1` to scrub the TLS query params from the Vercel DATABASE_URL/DIRECT_URL (pg 8.23 DSN parse overrides the explicit ssl object).

## [0.14.1](https://github.com/Wilfredery/SystemFact/compare/v0.14.0...v0.14.1) (2026-10-10)

### Bug Fixes

* **db:** migration function_search_path_lockdown - pins search_path='' on both lint-0011-flagged trigger functions (systemfact_audit_readonly, systemfact_usuario_auth_user_id_no_null). Rollback via RESET search_path documented.

## [0.14.0](https://github.com/Wilfredery/SystemFact/compare/v0.13.0...v0.14.0) (2026-10-10)

### Features

* **e2e:** the cobros suite self-seeds its own credit sales through the validated POS UI (deterministic: no operator-curated prod state), proving revision with DB-ledger idempotency and a settled-own-invoice hygiene step; new READ-ONLY diag-cxc-prod tool reconciles the ADR-017 derived balances against raw rows.
* **seed-bootstrap:** provisions the demo CREDITO client (Comercios Clara, limite 10000/plazo 15d) as part of the minimum flows skeleton.

### Validation

* Full E2E suite on the private Vercel preview: **4/4 PASS** (cobros x2, confirm-venta NCF chain, devolucion B04 cycle) - 50.4s serial.

## [0.13.0](https://github.com/Wilfredery/SystemFact/compare/v0.12.2...v0.13.0) (2026-10-10)

### Features

* **e2e:** cloud validation tooling for the private Vercel preview (prod seed launchers, E2E cloud launcher with hidden-input secrets, TLS-parse fix helper); confirmed-venta + devolucion smokes PASS on prod, cobros explicit design-skips until a credit sale exists.

### Bug Fixes

* **devolucion:** drop the use-server directive from the shared helpers module (prod-only 'found object' hard-fail at first server-action invocation).
* **seed-bootstrap:** USUARIO.passwordHash now stores a dead random bcrypt placeholder instead of a replayable copy of the live GoTrue credential; idempotent remediation for existing rows.

## [0.12.2](https://github.com/Wilfredery/SystemFact/compare/v0.12.1...v0.12.2) (2026-10-10)

### Chores

* **deploy:** add .vercelignore excluding the local .env (localhost dev values) from Vercel CLI deploys, so the private preview project (wilfrederys-projects/systemfact, SSO-protected, no git connection) never carries local service credentials; cloud DB/auth values live as encrypted Vercel env vars. Closes the deferred-Vercel private-preview checklist (OpenSpec deploy-vercel-pending-frontend).

# Changelog

## [0.12.1](https://github.com/Wilfredery/SystemFact/compare/v0.12.0...v0.12.1) (2026-10-10)

### Chores

* **db:** add the production-migration operator tooling — `tools/scripts/supabase-prod-migrate.ps1` (hidden-input password launcher with session-pooler host auto-discovery) + `tools/scripts/set-prod-app-role.ts` (runtime role password via charset-whitelisted `ALTER ROLE`, never persisted), `tools/scripts/prod-connection-diag.{ts,ps1}` (verbose connection probe with AUTH/NET/DBS/OTHER failure classes), and the tsx-CJS `main()`/path fixes that made them run. Tooling only; no runtime code changes.
* **deployment:** record the deferred-Vercel resume checklist in OpenSpec (`openspec/changes/deploy-vercel-pending-frontend/proposal.md`): confirmed Supabase production state (15 migrations incl. NCF BigInt, FORCE RLS 25/25, registry-only recoveries documented in `_prisma_migrations.logs`), the exact 4 Vercel env vars, working session-pooler host and post-deploy validation sequence.

## [0.12.0](https://github.com/Wilfredery/SystemFact/compare/v0.11.38...v0.12.0) (2026-10-09)

### Features

* **ncf:** convert `NCF_SECUENCIA` range/sequence columns to BigInt (`bigint` end-to-end: schema, migration `20261009202000_ncf_secuencia_bigint`, domain rules, repository raw queries and tests; `%08d` fiscal composition unchanged). Closes the explicit deferred item H4 from the Prisma schema evaluation.

## [0.11.38](https://github.com/Wilfredery/SystemFact/compare/v0.11.37...v0.11.38) (2026-10-09)

### Chores

* **auth:** close the non-blocking review follow-ups from the native bounded review of the v2r-01 change — fix the run-together word in the tenant-runtime resolution docblock (`nuncalogueada` → `nunca logueada`), consolidate the duplicated v2r-01 rationale into the canonical narrative (`auth/infrastructure/auth-identity.ts` + `auth/README.md`; TS/schema comments now point at it, applied migration SQL stays frozen), and add direct unit coverage for `getCurrentTenantContext` (7 tests pinning sub-keyed resolution, enumerated select, login-flow RLS pin and derived `esAdmin` — `R3-002`).

## [0.11.37](https://github.com/Wilfredery/SystemFact/compare/v0.11.36...v0.11.37) (2026-10-09)

### Bug Fixes

* **auth:** pin verify-rls v2r-01 index check by the exact index name instead of the first row of an unordered `pg_indexes` scan (`R3-001`, native bounded review) ([#81](https://github.com/Wilfredery/SystemFact/pull/81)) ([c70fac9](https://github.com/Wilfredery/SystemFact/commit/c70fac9))

## [0.11.36](https://github.com/Wilfredery/SystemFact/compare/v0.11.35...v0.11.36) (2026-10-06)

### Code Refactoring

* **http:** split venta actions into lectura/escritura with shared helpers (final module of selective backend refactor) ([#94](https://github.com/Wilfredery/SystemFact/pull/94)) ([c20ac0b186f621fd66ca6fa66a13d44f858e610c](https://github.com/Wilfredery/SystemFact/commit/c20ac0b186f621fd66ca6fa66a13d44f858e610c))

## [0.11.35](https://github.com/Wilfredery/SystemFact/compare/v0.11.34...v0.11.35) (2026-10-06)

### Code Refactoring

* **http:** split reportes actions into read-only lectura/shared with barrel (no write actions exist) ([#93](https://github.com/Wilfredery/SystemFact/pull/93)) ([9118c1ddd0ba3b4a3f4c85638f5600cbf1fa3634](https://github.com/Wilfredery/SystemFact/commit/9118c1ddd0ba3b4a3f4c85638f5600cbf1fa3634))

## [0.11.34](https://github.com/Wilfredery/SystemFact/compare/v0.11.33...v0.11.34) (2026-10-06)

### Code Refactoring

* **http:** split compra actions into lectura/escritura with shared helpers ([#92](https://github.com/Wilfredery/SystemFact/pull/92)) ([e7c078fd518040ac97b18b4a68fd773dcba5d8c8](https://github.com/Wilfredery/SystemFact/commit/e7c078fd518040ac97b18b4a68fd773dcba5d8c8))

## [0.11.33](https://github.com/Wilfredery/SystemFact/compare/v0.11.32...v0.11.33) (2026-10-06)

### Code Refactoring

* **http:** split cliente actions into lectura/escritura with shared helpers ([#91](https://github.com/Wilfredery/SystemFact/pull/91)) ([06b1862de21d3f7c1b9d5527d0022e795d2d0a75](https://github.com/Wilfredery/SystemFact/commit/06b1862de21d3f7c1b9d5527d0022e795d2d0a75))

## [0.11.32](https://github.com/Wilfredery/SystemFact/compare/v0.11.31...v0.11.32) (2026-10-06)

### Code Refactoring

* **http:** split producto actions into lectura/escritura with shared helpers ([#89](https://github.com/Wilfredery/SystemFact/pull/89)) ([ae60512dc30c43f0d5885a0f0a11e26ec1e3f45b](https://github.com/Wilfredery/SystemFact/commit/ae60512dc30c43f0d5885a0f0a11e26ec1e3f45b))

## [0.11.31](https://github.com/Wilfredery/SystemFact/compare/v0.11.30...v0.11.31) (2026-10-06)

### Code Refactoring

* **http:** split cobros actions into lectura/escritura with shared helpers ([#88](https://github.com/Wilfredery/SystemFact/pull/88)) ([74670f3](https://github.com/Wilfredery/SystemFact/commit/74670f33c4712a128cbda37fb1d421b93d7c4897))

## [0.11.30](https://github.com/Wilfredery/SystemFact/compare/v0.11.29...v0.11.30) (2026-10-06)

### Code Refactoring

* **http:** split proveedor actions into lectura/escritura with shared helpers ([#87](https://github.com/Wilfredery/SystemFact/pull/87)) ([4696eeb](https://github.com/Wilfredery/SystemFact/commit/4696eebb889da82be74eadec717f8acd22a782e2))

## [0.11.29](https://github.com/Wilfredery/SystemFact/compare/v0.11.28...v0.11.29) (2026-10-05)

### Bug Fixes

* **eslint:** enforce tenant wrapper on split server action files ([#84](https://github.com/Wilfredery/SystemFact/pull/84)) ([d80bd3f](https://github.com/Wilfredery/SystemFact/commit/d80bd3fbcf0374092da9f6be05491af0ee52d9c1))

### Code Refactoring

* **http:** split inventario and categoria actions into lectura/escritura with shared helpers (slices 1, 2a) ([#84](https://github.com/Wilfredery/SystemFact/pull/84)) ([3c7c63f](https://github.com/Wilfredery/SystemFact/commit/3c7c63f048a1cd8d581765dca7d3ceed098f9cbc))

## [0.11.28](https://github.com/Wilfredery/SystemFact/compare/v0.11.27...v0.11.28) (2026-10-02)

### Code Refactoring

* **http:** split backend-pure Server Actions (auth, devolucion) into operation/shared files with barrel re-exports; behavior preserved. Fix Next.js build by making shared helpers async under Server Actions context. tsc --noEmit OK, production build OK.
## [0.11.27](https://github.com/Wilfredery/SystemFact/compare/v0.11.26...v0.11.27) (2026-10-01)

### Bug Fixes

* **auth:** close run-2 security audit finding `v2r-01` MEDIUM (ADR-014 binding hardening) -- the per-request identity no longer trusts the mutable synthetic email. `getCurrentTenantContext`, `getCurrentUser` and `resolverUsuarioDeSesion` previously decoded `nombreUsuario` back OUT of the JWT email and looked `USUARIO` up by it; because an Auth admin can change a user's email, whoever controls that attribute controlled which `USUARIO` row (and therefore which `empresa`) a request resolved to. Resolution is now keyed on the immutable Auth `sub`: bound lazily on first login by `enlazarAuthSub` (compare-and-set, idempotent, refuses both conflict directions without overwriting, translates the `P2002` violation to `AUTH_ENLACE_DUPLICADO`). `normalizarAuthSub` (pure, `auth/domain`) validates the claim is a canonical UUID before any query reaches Postgres, so a malformed claim returns `null` instead of surfacing as an opaque cast error. The synthetic email now survives only as the login-flow bootstrap, and even there it is not email-trusting: `buscarUsuarioPorNombreUsuario` receives `nombreUsuario` as an already-validated argument rather than decoding it from the session. Also removes `decodeNombreUsuario` -- the synthetic email is now built but never parsed -- and updates the module README to match the `sub`-keyed identity model. **Error taxonomy by inspection:** an absent row and a cross-tenant row are INDISTINGUISHABLE by construction (the `empresaId` filter plus RLS make both invisible), and that indistinguishability IS the defense, so both map to the single tenant-blind code `AUTH_ENLACE_NO_RESUELTO`; a row already held by a concurrent login under a different `sub` is NOT distinguishable from the different-`sub` case and stays `AUTH_ENLACE_CONFLICTO`. **`enlazarAuthSub` pins `app.current_empresa_id`** to the anchor's company before its UPDATE because the `usuario_modify` RLS policy does NOT honor `app.is_login_flow` (only `usuario_select` does), which is what makes the bind RLS-authorized for the pinned company alone. **Operational notes:** every session issued before this deploy is asked to log in exactly once (the binding is written at that login); this is not worked around with a silent email fallback, which is precisely the vulnerability being removed. A stale-session user who logs out BEFORE that re-login resolves no identity, so that single LOGOUT writes no audit row -- a transient, self-closing gap inside an already transient window, not a behavioural regression. Verified `tsc --noEmit` exit 0, lint 0 errors, `prisma validate` clean, 119/119 suites and 1154/1154 unit tests green (including the new `auth-sub`, `errors` and `auth-identity` suites, which assert the `REQ-AUTH-AUD-001` audit contract and the exact `app.current_empresa_id` GUC pin on the auth write path); CI applies the migration with `prisma migrate deploy` against real Postgres 16 before the integration suite.

## [0.11.26](https://github.com/Wilfredery/SystemFact/compare/v0.11.25...v0.11.26) (2026-10-01)

### Bug Fixes

* **db:** land the `USUARIO.authUserId` storage half of run-2 security audit finding `v2r-01` (ADR-014 binding hardening), schema only. Adds a nullable `USUARIO.authUserId UUID` column plus a hand-written `UNIQUE PARTIAL` index `usuario_auth_user_id_uk ... WHERE "authUserId" IS NOT NULL`; the Prisma DSL cannot express a partial index, and annotating `@unique` would misdescribe it as total. A second migration installs a `BEFORE UPDATE` trigger that raises when a row already carries an `authUserId` and the update tries to null it, so a bound identity can never be silently un-linked at the database level. The column is nullable and deliberately NOT backfilled: `sub` values live in Supabase Auth, not Postgres, so any offline backfill would have to fabricate UUIDs. **This PR carries no application code.** Nothing reads or writes `authUserId` yet, so the trigger is dormant and the column stays null for every existing row; the identity-resolution half that actually binds the session lands in the follow-up PR.

## [0.11.25](https://github.com/Wilfredery/SystemFact/compare/v0.11.24...v0.11.25) (2026-09-29)

### Documentation

* **schema:** document the `RETROACTIVO_FECHA_VENTA_DIAS` key in the `ConfiguracionEmpresa.clave` comment so the schema comment mirrors the full key catalog (`DESC_MAX`, `PLAZO_DEVOLUCION`, and the sale-date retroactivity horizon provisioned by migration `20260929120000_seed_retroactivo_fecha_venta_dias`); `prisma validate` clean

## [0.11.24](https://github.com/Wilfredery/SystemFact/compare/v0.11.23...v0.11.24) (2026-09-29)

### Bug Fixes

* **venta:** remove the manual `pnpm seed:venta` step as the only path for the sale-date band — new data migration `20260929120000_seed_retroactivo_fecha_venta_dias` provisions `RETROACTIVO_FECHA_VENTA_DIAS=7` (canonical window `2000-01-01…2099-12-31`) for every existing empresa at `migrate deploy` time, so sales can no longer be blocked by a forgotten manual seed after deploy; idempotent by the frozen compound unique index `("empresaId","clave","vigenciaInicio")` via `ON CONFLICT DO NOTHING` (no-ops when the seed already ran, creates exactly the missing rows when it did not — verified `INSERT 0 0` / `INSERT 0 1` against real Postgres 16), values copied from the same constants `seed-venta-config.ts` uses (one source of truth); deliberately scoped to the new key only because `DESC_MAX`/`PLAZO_DEVOLUCION` keep the seed script's R-V17 demote + fail-fast repair that a plain INSERT cannot replicate safely; `SETUP-LOCAL.md` runbook and venta README updated; verified `tsc --noEmit` exit 0 and seed unit suite 7/7

## [0.11.23](https://github.com/Wilfredery/SystemFact/compare/v0.11.22...v0.11.23) (2026-09-29)

### Bug Fixes

* **reportes,dgii:** close run-2 security audit finding `v2r-07:reportes-export-unbounded` HIGH (Phase 6 remediation) — the DGII TXT fiscal exporters no longer allow unbounded or cross-month payloads: `generarTxt606`/`generarTxt607`/`generarTxt608` enforce a single calendar month in `America/Santo_Domingo` via the pure `periodoSdDeVentana`/`periodoAprobadoDeVentana` guard in `reportes/domain/dgii/ventana.ts`, so the `PERIODO=AAAAMM` header can never be filed under a period the guard did not approve (a 31-day window `2026-04-01..2026-05-01` could previously label April rows as `202605`); oversized exports fail fast with `REPORTE_DGII_VENTANA_EXCEDIDA` / `REPORTE_DGII_TAMANO_EXCEDIDO` (50 MiB UTF-8 byte cap `verificarTamanoExportacionDgii` shared by 606/607/608) before any query, with `ReportResult.details` carrying the concrete reason to export month by month; also aligned the 607 `tipo-ingreso` grammar with the official DGII instructivo (single digit 1–6): `esCodigoTipoIngresoValido` pins `/^[1-6]$/`, `leerMapaTipoIngreso607EnTx` discards invalid configured values at the repository boundary, and the default stays `1`; verified 1104 unit tests green across 116 suites (including the new ventana/tipo-ingreso suites), `tsc --noEmit`, lint 0 errors, `prisma validate` clean, `lint:commits` clean; integration coverage runs in CI against real Postgres 16 (local run requires the out-of-band harness role password)

## [0.11.22](https://github.com/Wilfredery/SystemFact/compare/v0.11.21...v0.11.22) (2026-09-28)

### Bug Fixes

* **venta:** close run-2 security audit finding `v2r-11:fecha-venta-unbounded` MEDIUM (Phase 5 remediation) — the sale date is now bounded at the application boundary against the server clock: pure `validarFechaVenta` in `venta/domain/fecha-venta.ts` accepts only `[hoy_SD − horizonte, hoy_SD]` inclusive (America/Santo_Domingo calendar days via ICU `en-CA` compare) and always rejects the future, with the per-empresa horizon read from the DB (`RETROACTIVO_FECHA_VENTA_DIAS`, seeded default `7`, may be `0`, newest-`vigenciaInicio` tie-break); a missing config row fails loud (`RETROACTIVO_FECHA_VENTA_FALTANTE`) instead of silently widening the window; `crearVenta` and `actualizarVenta` both gate through `validarFechaVentaEnTx` (create before the client resolver, update after the existence read so a foreign id stays `VENTA_NO_ENCONTRADO`), and rejections surface stable codes `FECHA_VENTA_FUTURA` / `FECHA_VENTA_RETROACTIVA_EXCEDIDA` as typed errors without touching CF/NCF/audit/stock; integration `venta-retroactivo` replay proves the harness horizon `999` is confined to fixtures while production runs at `7` (sale exactly at max is accepted, one day beyond throws before any write); deploy-time integrity guard `pnpm config:verify` (`tools/scripts/verify-venta-config.ts`) audits every empresa for `DESC_MAX`, `PLAZO_DEVOLUCION` and `RETROACTIVO_FECHA_VENTA_DIAS` active and in force, exiting 1 with all missing pairs — it reads through `DIRECT_URL` (the app role outside a tenant transaction sees zero rows because `CONFIGURACION_EMPRESA` has RLS ENABLE+FORCE keyed on `app.current_empresa_id` default `'0'`) and runs in CI only inside the E2E seed step, never in the Jest integration job whose fixtures create empresas without business seeds; verified 1073 unit + 207 integration tests green (including the new fecha-venta, config-repository, venta-service suites), `tsc --noEmit`, lint 0 errors, `pnpm config:verify` exit 0 against the seeded DB, `git diff --check` clean

## [0.11.21](https://github.com/Wilfredery/SystemFact/compare/v0.11.20...v0.11.21) (2026-09-26)

### Bug Fixes

* **compra,reportes,dgii:** close run-2 security audit finding `dgii-606:compra-ncf-free-text-control-chars` HIGH (Phase 4 remediation) — the purchase NCF input is no longer free text: `validarNcf` in `compra/http/validations.ts` enforces the frozen grammar `/^B(?:01|11)\d{8}$/` (11 chars) plus a Decimal(12,2) unit-cost bound at the wire, `crearCompra`/`actualizarCompra` re-enforce the same grammar and the tenant scope (`empresaId`/`sucursalId`) below the transport, and the domain shares one single-source quantity/cost width rule; the DGII exporters stop emitting attacker-influenced bytes: `ensamblarDetalle607`/`ensamblarDetalle606` normalize via that grammar, compose zero-fill before sanitize (never fabricating plausible NCFs), validate the composed text instead of the raw DB text, and fail loud — `formatearMonto` rejects non-finite values and scale > 2, `validarPeriodoAAAAMM` rejects non-`AAAAMM` periods, `ensamblarEncabezado5` asserts the `codigoInformacion` is 606/607, and every width overflow throws `ReporteDomainError` with one of the stable codes (`REPORTE_DGII_ANCHO_EXCEDIDO`, `REPORTE_DGII_PERIODO_INVALIDO`, `REPORTE_DGII_MONTO_INVALIDO`, `REPORTE_DGII_CODIGO_INVALIDO`); `TIPOS_NCF` (runtime list with derived `TipoNcf` union) is pinned against the generated Prisma `TipoNcfSecuencia` enum by a parity test, and the compra tests were typed honestly with `jest.mocked`; verified 322 unit tests green (reportes + compra + ncf modules), `tsc --noEmit`, lint 0 errors

## [0.11.20](https://github.com/Wilfredery/SystemFact/compare/v0.11.19...v0.11.20) (2026-09-25)

### Bug Fixes

* **rls,env,ci:** close run-2 security audit finding `usuariorol_isolation.missing-is_login_flow-branch` MEDIUM (Phase 3 remediation) — new hand-written migration `20260925120000_fix_usuariorol_login_flow` recreates the `usuariorol_isolation` policy with the single added clause `OR COALESCE(NULLIF(current_setting('app.is_login_flow', true), ''), '') = 'true'` in USING (mirroring `usuario_select` at `20260902120000_enable_rls` line 108, per that migration's own header lines 18-20 which document the USUARIO + USUARIO_ROL `findUnique` auth pair): the policy created at lines 157-179 of the same migration never carried the exception, so the post-`signInWithPassword` lookup of the caller's own role rows could not read them before a tenant context exists; WITH CHECK is deliberately unchanged, so the exception grants login-flow READ only and never login-flow writes; `assertAppRoleUrl` in `src/lib/env.ts` replaces the `SUPERUSER_LIKE_ROLES` denylist with a `systemfact_app` ALLOWLIST that accepts only `systemfact_app` and the dotted transaction-pooler form `systemfact_app.<project-ref>`, because a denylist of superuser-looking names can never be exhaustive and in fact admitted `supabase_admin` plus every dotted pooler variant (`postgres.<project-ref>`, `supabase_admin.<project-ref>`), each of which silently disables every RLS policy; `isAppRoleUsername` and `assertAppRoleUrl` are exported for direct testing and covered by a new `src/lib/env.test.ts` (20 cases: plain, dotted and mixed-case app role accepted; `supabase_admin`, `postgres`, `postgresql`, `root`, `admin`, `dbo`, `sa` and their dotted pooler forms rejected — all of which the old denylist let through, verified red against it); the `integration` CI job now runs `pnpm rls:verify` between database provisioning and the RLS-enforced Jest suite, so the role-level guarantees that were only ever checked by hand (not `postgres`/`supabase_admin`, no BYPASSRLS, not the table owner) now gate every PR; verified 989 unit tests green (969 baseline + 20 new), `tsc --noEmit`, lint (0 errors) and `prisma validate` clean

## [0.11.19](https://github.com/Wilfredery/SystemFact/compare/v0.11.18...v0.11.19) (2026-09-25)

### Bug Fixes

* **cobros,venta,devolucion:** close run-2 security audit findings v2r-02 MEDIUM, v2r-09 MEDIUM, v2r-04 MEDIUM (Phase 2 remediation) — `registrarReembolso` now derives `cobrado = total − saldoPendiente` from the same `FOR UPDATE` locked facts used for the null-check and rejects `monto > cobrado` with the new stable code `REEMBOLSO_EXCEDE_SALDO` before writing the PAGO row (previously an unbounded REEMBOLSO/APLICADO could be committed verbatim against any VIGENTE invoice, even one with zero payments); `cancelarVentaConfirmada` now reverts every live `APLICADO` payment of the invoice to `REVERTIDO` inside the same transaction, BEFORE the ANULADA flip, with one append-only audit row per reverted payment (previously a paid CONTADO sale's single COBRO/APLICADO was orphaned: both refund sinks require FACTURA VIGENTE and the canonical CxC balance filters VIGENTE, so recorded cash vanished from every derived view); venta line input now rejects repeated `productoId` via a shared `zLineasUnicas` zod refine on both create/update schemas plus a defense-in-depth mirror gate in `prepararLineasVenta` (`LINEA_INVALIDA`), `DetalleVenta` gained `@@unique([ventaId,productoId])` (hand-written migration `20260925_detalle_venta_unique_venta_producto`, own commit, verified zero duplicates in dev+test DBs before applying) and `resolverLineasContraVentaOriginal` now groups ORIGINAL rows per productoId, SUMS quantities and throws `LINEA_INVALIDA` when `precioUnitario`/`tasaItbis` differ across rows of the same product (previously a duplicate-producto sale collapsed via `new Map` last-write-wins: first row's units became unreturnable and frozen NC money came from the wrong row); regression coverage via offline 2-case devolucion harness (2.000 and 6.000 of 7 sold units now pass, 8.000 still caps), boundary tests on both venta schemas, cancel-paid-sale integration (PAGO estado=REVERTIDO, derived balance pre-sale, stock restored), refund-bound integration (seed partial cobro then assert REEMBOLSO_EXCEDE_SALDO) and updated auditoria-cobros fixture; verified 969 unit + 199 integration tests green (sole integration failure is the pre-existing v2r-10 harness parking flake, reproduced at true baseline), `tsc --noEmit`, lint, `prisma validate` and production build clean

## [0.11.18](https://github.com/Wilfredery/SystemFact/compare/v0.11.17...v0.11.18) (2026-09-24)

### Bug Fixes

* **compra,venta:** close confirm TOCTOU races against concurrent draft edits (run-2 security audit v2r-03 HIGH, v2r-10 MEDIUM) — `confirmarCompra` now locks the `COMPRA` row (`SELECT ... FOR UPDATE`, `estado='BORRADOR'`) before re-deriving totals from a converged re-read under the held lock, so a draft edited mid-confirm can no longer persist stale header totals over its final lines (the 354.00 divergence repro); `confirmarVenta` now pins the guard `updatedAt` snapshot in `confirmarVentaFlipEnTx` (`WHERE ... estado='BORRADOR' AND updatedAt=<read value>`, mirroring `actualizarVentaBorradorEnTx`), so a draft edited between read and flip fails the flip (zero rows) and the transaction throws — un-burning its NCF consume — instead of emitting an invoice with stale totals; regression coverage via real-DB integration suites (`compra-concurrency.integration.test.ts`, `confirmar-venta.integration.test.ts`: 2-connection interleavings, pg_locks assertions, persisted-header==final-lines convergence check, NCF-unburn check 521 no-consumption) and updated unit tests; verified 951 unit + 197 integration tests green, `tsc --noEmit`, lint, `prisma validate` and production build clean

# [0.11.17](https://github.com/Wilfredery/SystemFact/compare/v0.11.16...v0.11.17) (2026-09-19)

### Documentation

* **sdd:** archive backend-quality-polish — canonical backend-code-quality spec + final gate report (8-PR chain, 63→28 issues, 0 BLOCKER/CRITICAL, dup 1.0%) (#71 pending)
## [0.11.16](https://github.com/Wilfredery/SystemFact/compare/v0.11.15...v0.11.16) (2026-09-19)

### Refactored

* **inventario,reportes:** backend quality-polish batch + dedup (SDD `backend-quality-polish` stage 5b, R-QC-02/R-QC-05) - `inventario-repository.ts`: extract the shared async `guardarPertenenciaProductosEnTx` Phase-A ownership read used by the ajustar/entrada-compra/salidas/reposicion/devolucion batches (each batch skeleton and lock/write ordering stays separate; entrances vs exits never merged) and unify the three per-path audit emitters into one `registrarAuditoriaStockEnTx` parameterized by `AccionAuditoria` (AJUSTAR/CREAR/ACTUALIZAR), removing the duplicated guard + audit blocks with zero behaviour change; `reportes/infrastructure/cxp-repository.ts` + `operacional-repository.ts`: replace the repeated raw SQL segments with business-intent named `Prisma.Sql` fragments (`joinPagosAplicadosEnTx`, `whereVentaConfirmadaEnTx`, `whereInventarioPorEmpresaSucursal`, shared `limitePaginaSql`) preserving bind order and byte-identical screen/CSV predicate parity (EXP-2); `reportes/domain/dgii/formato.ts`: `rellenarAlnum` nullish-guard ternary to `??` (S6606); no undefined-vs-null patch semantics touched; verified 945 unit + 195 integration tests green (all affected DB-backed suites unmodified), `tsc --noEmit` and lint clean

## [0.11.15](https://github.com/Wilfredery/SystemFact/compare/v0.11.14...v0.11.15) (2026-09-18)

### Refactored

* **ui:** mechanical quality-polish batch (SDD `backend-quality-polish` stage 5a) - `readonly` prop typing across the 11 venta/devolucion/login-layout component prop objects (S6759, type-only), `formatearMonto` thousands-grouping regex in `venta/ui/carro.ts` replaced with a pinned `en-US` `Intl.NumberFormat` plus a colocated `formatearMonto.test.ts` behavioural lock (S8786, presentation-only; the provably-redundant `dec === "00"` branch dropped), two nested ternaries flattened to an exhaustive `tono` badge lookup (`cobros/ui/CxcBoardScreen.tsx`) and a save-caption if/else (`venta/ui/PosScreen.tsx`) (S3358), and `venta/ui/DiscountPanel.tsx` label text wrapped in `<span>` to match the codebase's own label convention (S6772); no behaviour change - 945 unit tests green (937 baseline + 8 lock tests), `tsc --noEmit` and lint clean

## [0.11.14](https://github.com/Wilfredery/SystemFact/compare/v0.11.13...v0.11.14) (2026-09-18)

### Chores

* **deps:** override vulnerable prisma transitive bundles (SDD `backend-quality-polish` stage 4, R-QC-03) â€” `lodash` 4.17.21â†’4.18.1, `deepmerge-ts` 7.1.5â†’8.0.2 and `mysql2` 3.15.3â†’3.24.4 arrive only inside the `prisma@7.10.0` bundle and are pinned by prisma's own ranges, so they are forced to their GHSA-patched floors via `app/pnpm-workspace.yaml` `overrides` (pnpm 11+ ignores `package.json#pnpm.overrides`); Prisma is already at the newest compatible 7.x (8.x is RC-only) so no version bump applies; the open `mysql2 >=3.22.0` floor resolves to 3.24.4, which also clears the 3.23.1 decompression-bomb advisory; verified `prisma validate`/`generate` pass, `pnpm audit --prod` = 0, 937 unit + 195 integration tests green, tsc/lint clean

## [0.11.13](https://github.com/Wilfredery/SystemFact/compare/v0.11.12...v0.11.13) (2026-09-18)

### Tests

* **quality-polish:** wire honest real-database integration coverage into the Sonar lab (SDD `backend-quality-polish` slice 3) â€” add a `pnpm coverage:integration` script (`test:integration` + `--coverage --coverageReporters=lcov --coverageDirectory=coverage-integration`) and scope `jest.integration.config.js` `collectCoverageFrom` to backend `src/**` sources only (excluding the generated Prisma client, the integration/test-support harnesses and the Next.js `src/app/**` pages, which the `node`-env integration run cannot instrument), so the emitted `coverage-integration/lcov.info` merges with the unit lcov via a comma-separated `sonar.javascript.lcov.reportPaths` (documented in `app/README.md`); test-DB `DATABASE_URL` still comes from the git-ignored `app/.env.integration` (no secrets committed) and no application-code smell is touched (verified: 937 unit + 195 integration tests, `tsc --noEmit` and lint green)

## [0.11.12](https://github.com/Wilfredery/SystemFact/compare/v0.11.11...v0.11.12) (2026-09-18)

### Refactored

* **tenant:** relocate the `withTenantTransaction` GUC/RLS integration probe out of the Jest/Sonar source tree to `app/scripts/withTenantTransaction.probe.ts` (SDD `backend-quality-polish` slice 2) so the tsx-only probe is no longer flagged as a source-less test (S2187); imports rewritten to `@/modules/...`, `pnpm probe:tenant` script added, the now-redundant per-file Jest exclusion dropped (`scripts/` stays excluded), and the sibling `-options.test` header updated to the new path â€” no `.itest.ts` rename; GUC behavior coverage is unchanged (the mocked timeout/`set_config`-failure cases and the live-probe assertions both stay)

## [0.11.11](https://github.com/Wilfredery/SystemFact/compare/v0.11.10...v0.11.11) (2026-09-18)

### Refactored

* **quality-polish:** pass-2 complexity split of 5 updater/normalizer functions so every one clears the Sonar S3776 â‰¤15 cognitive-complexity ceiling â€” `actualizarProducto` 25â†’10 (pure `validarInvariantsFiscales` + async `sondarIntegridadReferencial`), `actualizarProveedor` 23â†’13 (pure `prepararPatchProveedor`/`resolverRncFinalSeguro` + async `sondaRncDuplicado` + `calcularDifAuditoria`, row guards inline to avoid non-null assertions), `actualizarCliente` 21â†’12 (pure `prepararValidacionCliente` + async `sondaFiscalDuplicada` + `calcularDifAuditoria`), `resolverRangoSD` 18â†’8 (`resolverPresetFechas` + `validarRangoPersonalizado` + `normalizarFechaCruda`, error precedence unchanged) and `confirmarVenta` 16â†’15 (PRE-consume pure `resolverRechazoCredito`; the consumeâ†’flipâ†’invoiceâ†’salidas/cobro R-V15 chain stays inline and ordered) (SDD `backend-quality-polish` slice 1f â€” behavior-preserving: the 937-test unit suite and the confirmar/cliente/reportes integration suites pass with zero golden or characterization churn)

## [0.11.10](https://github.com/Wilfredery/SystemFact/compare/v0.11.9...v0.11.10) (2026-09-18)

### Refactored

* **venta,devolucion:** extract pure pre-consume helpers `verificarDisponibilidadPreNcf` (R-V15 hard stock-preview predicate) and `resolverLineasContraVentaOriginal` (R-D5 original-line freeze) with colocated unit tests; close both S3735 `void` findings (drop the unused NCF `secuencial` capture in `confirmarVenta`; explicit if-and-return guard replaces the unreachable `void gate` dismissal in `cancelarVentaConfirmada`) and fix S6582 on the factura guard via optional chaining (SDD `backend-quality-polish` slice 1e â€” behavior-preserving; the consumeâ†’flipâ†’invoiceâ†’salidas/cobro ordering stays inline and ordered, the confirmar/devolucion and cancelar-confirmada integration suites pass unmodified)

## [0.11.9](https://github.com/Wilfredery/SystemFact/compare/v0.11.8...v0.11.9) (2026-09-18)

### Refactored

* **reportes:** dispatch-only `REPORTE_ID â€” {consultar, Panel}` registry + single dispatch in the `/reportes` page, replacing the 10 per-report action+Panel conditionals (SDD `backend-quality-polish` slice 1d â€” S3776 cognitive-complexity, behavior-preserving; authorization stays in the server actions, DB-2 integration suites untouched)

## [0.11.8](https://github.com/Wilfredery/SystemFact/compare/v0.11.7...v0.11.8) (2026-09-18)

### Refactored

* **reportes,auditoria:** extract pure `resolverRangoSD(entrada, now)` (SD-range resolve/preset/validate/UTC-convert) and pure `normalizarAccion`/`normalizarTexto` trim helpers out of the two `normalizarFiltro` functions (SDD `backend-quality-polish` slice 1c â€” S3776 cognitive-complexity, behavior-preserving; existing filter suites stay green, no test churn) (#62 pending)

## [0.11.7](https://github.com/Wilfredery/SystemFact/compare/v0.11.6...v0.11.7) (2026-09-18)

### Refactored

* **venta,proveedor:** decompose `prepararLineasVenta` into pure `validarPrecondicionesLineas`/`construirLineasPersistibles`/`colectarWarningsStock` + async `validarDescuentosAutorizadosYTopes`, and extract pure `construirPatchProveedor`/`resolverRncFinal` (SDD `backend-quality-polish` slice 1b â€” S3776 cognitive-complexity, behavior-preserving; colocated discount-branch unit tests added)

## [0.11.6](https://github.com/Wilfredery/SystemFact/compare/v0.11.5...v0.11.6) (2026-09-18)

### Chores

* **agents:** codify release conventions â€” every PR carries its own version bump, semver `refactor:`/`test:` â†’ PATCH, UTF-8 BOM rule for machine-consumed files (#59 CI root cause)

## [0.11.5](https://github.com/Wilfredery/SystemFact/compare/v0.11.4...v0.11.5) (2026-09-18)

### Refactored

* **producto,cliente:** table-driven patch + audit-diff builder, undefined-vs-null goldens pinned (SDD slice 1a) (#58) ([v0.11.5](https://github.com/Wilfredery/SystemFact/releases/tag/v0.11.5))

## [0.11.4](https://github.com/Wilfredery/SystemFact/compare/v0.11.3...v0.11.4) (2026-09-18)

### Fixed

* **db:** unconditional append-only audit trigger (AUDITORIA_INMUTABLE) + schema credit-defaults sync (#57) ([v0.11.4](https://github.com/Wilfredery/SystemFact/releases/tag/v0.11.4))
## [0.11.3](https://github.com/Wilfredery/SystemFact/compare/v0.11.2...v0.11.3) (2026-09-18)

### Fixed / Maintenance

* **test:** replace `Math.random` test-data suffixes with `crypto.randomUUID` integration fixtures (#55) ([v0.11.3](https://github.com/Wilfredery/SystemFact/releases/tag/v0.11.3))

## [0.11.2](https://github.com/Wilfredery/SystemFact/compare/v0.11.1...v0.11.2) (2026-09-18)

### Documentation

* **sdd:** archive fase-7b-reportes Ã¢â‚¬â€ 6 canonical specs synced + chain close report (#54) ([v0.11.2](https://github.com/Wilfredery/SystemFact/releases/tag/v0.11.2))

## [0.11.1](https://github.com/Wilfredery/SystemFact/compare/v0.11.0...v0.11.1) (2026-09-17)

### Chores

* release 0.11.0 Ã¢â‚¬â€ package.json bump 0.5.0 Ã¢â€ â€™ 0.11.0, manifest and CHANGELOG backfill (#53) ([v0.11.1](https://github.com/Wilfredery/SystemFact/releases/tag/v0.11.1))

## [0.11.0](https://github.com/Wilfredery/SystemFact/compare/v0.10.0...v0.11.0) (2026-09-17)

### Features

* **reportes:** slice E Ã¢â‚¬â€ IT-1 fiscal summary + DGII 606/607/608 TXT exports (#52): signed per-period ITBIS summary + IT-1 casilla self-check; DGII fixed-width exporters 607/606/608 (DB-backed B02 threshold, deterministic cap split, en-cero, U1 encoding gates); `/reportes/exportar-txt` route, fiscal panel and actions (Fiscal Admin-only, no audit rows) ([v0.11.0](https://github.com/Wilfredery/SystemFact/releases/tag/v0.11.0))
* **reportes:** slice D Ã¢â‚¬â€ per-product rentabilidad report (#51): current-cost margin math, REN-3 limitation surfaced, rentabilidad panel + CSV ([v0.10.0](https://github.com/Wilfredery/SystemFact/releases/tag/v0.10.0))
* **reportes:** slice C Ã¢â‚¬â€ CxC aging, CxP and comparativa financiera (#50): ADR-017-derived balances, aging buckets, Cobrador branch-pin, cash-flow window deltas ([v0.9.0](https://github.com/Wilfredery/SystemFact/releases/tag/v0.9.0))
* **reportes:** slice B Ã¢â‚¬â€ operational reports + CSV export + aggregation indexes (#49): product ranking, stock state, sales by period, inventory valuation, invoice state ([v0.8.0](https://github.com/Wilfredery/SystemFact/releases/tag/v0.8.0))

## [0.7.0](https://github.com/Wilfredery/SystemFact/compare/v0.6.1...v0.7.0) (2026-09-17)

### Features

* **reportes:** slice A Ã¢â‚¬â€ shared reportes infra + role-aware dashboard (#48): filter/pagination/role-gate contracts, Santo-Domingo calendar boundaries, RFC4180 CSV writer seam, company-wide read widen, dashboard KPIs, selector-first `/reportes` shell ([#48](https://github.com/Wilfredery/SystemFact/pull/48))

## [0.6.1](https://github.com/Wilfredery/SystemFact/compare/v0.6.0...v0.6.1) (2026-09-17)

### Documentation

* **sdd:** archive fase-7a-auditoria Ã¢â‚¬â€ spec sync + archive report (#47)

## [0.6.0](https://github.com/Wilfredery/SystemFact/compare/v0.5.0...v0.6.0) (2026-09-17)

### Features

* **auditoria:** fase 7a Ã¢â‚¬â€ audit consultation screen, cobros/auth write backfill, append-only audit port (#46): admin `/auditoria` screen, `AuditoriaWritePort`, LOGIN/LOGOUT/PAGAR audit events, tenant read indexes

## [0.5.0](https://github.com/Wilfredery/SystemFact/compare/v0.4.2...v0.5.0) (2026-09-15)


### Features

* **devolucion:** B04 nota de credito use case, repository seam and http action ([5a01df1](https://github.com/Wilfredery/SystemFact/commit/5a01df1f52e070071305313c00c89508a48b2518))
* **venta,devolucion:** B04 credit-note returns core (fase-5d slice 1) ([55681b7](https://github.com/Wilfredery/SystemFact/commit/55681b7325644331f94c8144dbe2378aadd50882))
* **venta,devolucion:** idempotent retry gate + critical integration tests (fase-5d slice 3) ([#33](https://github.com/Wilfredery/SystemFact/issues/33)) ([a7eb2be](https://github.com/Wilfredery/SystemFact/commit/a7eb2be4f843e43c58b051a8f9b864e63f3025ae))
* **venta,devolucion:** return UI + E2E B04 happy path (fase-5d slice 2) ([#30](https://github.com/Wilfredery/SystemFact/issues/30)) ([a05accc](https://github.com/Wilfredery/SystemFact/commit/a05accc143659f43851e6efe43155e6be03b7aad))
* **venta:** return error codes 601-604, plazo-devolucion reader and NCF B04 seed ([9a6fdda](https://github.com/Wilfredery/SystemFact/commit/9a6fddacad5c4f691d0191d40b20186cbdccd5a9))


### Bug Fixes

* **ncf:** compute seed vigencia year on the Santo Domingo business calendar ([85f86b2](https://github.com/Wilfredery/SystemFact/commit/85f86b202b00ef8635ed04d9ffc66eeb785981e1))


### Documentation

* **devolucion:** module README + JSDoc pass (fase-5d pr5d4 closure) ([#36](https://github.com/Wilfredery/SystemFact/issues/36)) ([6d20bfe](https://github.com/Wilfredery/SystemFact/commit/6d20bfe571a7bd767e7bed890637b1ea8fe6c45a))

## [0.4.2](https://github.com/Wilfredery/SystemFact/compare/v0.4.1...v0.4.2) (2026-09-15)


### Documentation

* **sdd:** archive fase-5d-devolucion-b04 (spec sync + verify envelope) ([#40](https://github.com/Wilfredery/SystemFact/issues/40)) ([ef8ff84](https://github.com/Wilfredery/SystemFact/commit/ef8ff84a2678c57191925dcd7603b175b611586b))
* **sdd:** reconcile apply-progress + verify-report (fase-5d lifecycle closure) ([#38](https://github.com/Wilfredery/SystemFact/issues/38)) ([aa08311](https://github.com/Wilfredery/SystemFact/commit/aa083111e756c9d1eaed1cf4c62459280da31846))

## [0.4.1](https://github.com/Wilfredery/SystemFact/compare/v0.4.0...v0.4.1) (2026-09-15)


### Documentation

* **devolucion:** module README + JSDoc pass (fase-5d pr5d4 closure) ([#36](https://github.com/Wilfredery/SystemFact/issues/36)) ([6d20bfe](https://github.com/Wilfredery/SystemFact/commit/6d20bfe571a7bd767e7bed890637b1ea8fe6c45a))

## [0.4.0](https://github.com/Wilfredery/SystemFact/compare/v0.3.0...v0.4.0) (2026-09-15)


### Features

* **venta,devolucion:** idempotent retry gate + critical integration tests (fase-5d slice 3) ([#33](https://github.com/Wilfredery/SystemFact/issues/33)) ([a7eb2be](https://github.com/Wilfredery/SystemFact/commit/a7eb2be4f843e43c58b051a8f9b864e63f3025ae))

## [0.3.0](https://github.com/Wilfredery/SystemFact/compare/v0.2.0...v0.3.0) (2026-09-14)


### Features

* **venta,devolucion:** return UI + E2E B04 happy path (fase-5d slice 2) ([#30](https://github.com/Wilfredery/SystemFact/issues/30)) ([a05accc](https://github.com/Wilfredery/SystemFact/commit/a05accc143659f43851e6efe43155e6be03b7aad))

## [0.2.0](https://github.com/Wilfredery/SystemFact/compare/v0.1.0...v0.2.0) (2026-09-14)


### Features

* **devolucion:** B04 nota de credito use case, repository seam and http action ([5a01df1](https://github.com/Wilfredery/SystemFact/commit/5a01df1f52e070071305313c00c89508a48b2518))
* **venta,devolucion:** B04 credit-note returns core (fase-5d slice 1) ([55681b7](https://github.com/Wilfredery/SystemFact/commit/55681b7325644331f94c8144dbe2378aadd50882))
* **venta:** return error codes 601-604, plazo-devolucion reader and NCF B04 seed ([9a6fdda](https://github.com/Wilfredery/SystemFact/commit/9a6fddacad5c4f691d0191d40b20186cbdccd5a9))


### Bug Fixes

* **ncf:** compute seed vigencia year on the Santo Domingo business calendar ([85f86b2](https://github.com/Wilfredery/SystemFact/commit/85f86b202b00ef8635ed04d9ffc66eeb785981e1))

* **security:** CSP violations are now observable: the enforced policy gained `report-uri /api/security/csp-report` and the app serves that endpoint (POST-only, 204 either way, bounded 32 KB reads, one structured `csp_violation` log line per report — visible in Vercel logs; nothing is written to the database, CSP reports are an observability signal, never audit data). The endpoint is reachable before login in both directions and never throws on malformed input. Deliberate choices, documented in code: no `'self'` token inside `report-uri` (it takes URLs, not source expressions) and no `report-to` directive — the proxy does not advertise `Reporting-Endpoints`, and a CSP naming a group the origin never advertises silently reports nothing. Every CSP directive value is now frozen by test, so a future loosening fails loudly. No policy directive was loosened; scripts stay nonce-only with no `'unsafe-eval'`.
