# Auditoría cruzada del PR #84 · segunda ronda

Rama `fix/hallazgos-auditoria-pr84-20261209`. Corrige los cuatro errores reproducidos sobre `9101cb7` en `src/migracion/rehomologacion-v2.mjs` y un quinto error detectado por las pruebas de navegador. No se modificaron las tablas de homologación, la estética, `vendor/`, las claves de acceso ni datos de producción.

## Correcciones en la rehomologación

| # | Error | Corrección | Regresión |
|---|-------|------------|-----------|
| 1 | Dos orígenes homologados hacia un mismo destino: revertir uno eliminaba el destino. | Cada operación registra sus incorporaciones efectivas (`incorporados`) y las claves de procedencia que creó (`clavesCreadas`). Un destino solo se retira cuando ninguna otra homologación vigente depende de él. Si se conserva por esa dependencia, queda retenido en el registro (`retenidos`) y la última reversión lo retira. Un destino que la escuela ya tenía nunca se retira. | Regresiones 1 y 1b |
| 2 | Si la escuela había retirado el destino y no había sustituto, se borraba el ID histórico del plan. | Sin sustituto no se propone ninguna operación: el contenido sigue pendiente y se informa como observación. Si la escuela retiró solo uno de varios destinos, el ID histórico se conserva junto al sustituto. La aplicación rechaza una vista previa sin destinos. | Regresiones 2 y 2b |
| 3 | La reversión eliminaba partes históricas editadas después por la escuela. | Se registra la huella completa de la fila propia y de su procedencia (`huellaFila`, `huellaParte`). Si cambió cualquier campo (texto, eje, referencias o procedencia), la reversión se rechaza sin cambios. | Regresión 3 |
| 4 | La reversión dejaba referencias huérfanas si el contenido se usaba en otro plan. | Antes de retirar, se revisan todos los planes vigentes del espacio (con los registrados ya restaurados), incluidos los creados después. Para las partes también se revisan los demás espacios. Si hay uso, se rechaza sin cambios. | Regresiones 4 y 4b |
| 5 | Al reaplicar una operación revertida, su número de orden se repetía y la reversión posterior fallaba. Lo detectó la prueba de navegador N4. | El orden es único y creciente. La entrada anterior se conserva en `historial`. | Regresión 5 |

Las ocho regresiones (`tests/rehomologacion-regresiones.test.mjs`) fallan sobre `9101cb7` y pasan con esta corrección.

## Pruebas de navegador nuevas

`tests/hallazgos-pr84-browser.mjs` se ejecuta sobre la aplicación real (`pci-orientaciones.html` → `entrada.mjs` → `cargador.mjs`). La API se simula con revisiones por PCI y el mismo compare-and-set (`expected_revision` / 409) que la Edge Function.

| Escenario | Verifica |
|-----------|----------|
| N1 Media | Editor de planes: las selecciones históricas se ven con su texto original y se conservan al guardar. Solo se retira la que se destilda. |
| N1 Técnica | Igual, con IDs de la Matriz anterior, del banco técnico y de Tutoría. |
| N1 BA +15 | Igual, con IDs de la Matriz anterior y de Tutoría. |
| N2 | Aplicar y revertir la rehomologación desde la interfaz, con guardado remoto. Sin duplicados, sin repetir la incorporación inicial, conservando el trabajo de la escuela. No se vuelve a ofrecer lo ya aplicado. |
| N3 | Aislamiento de cuatro PCI de una misma escuela: Media Economía mañana, Media Turismo tarde, Técnica Computación y BA +15 noche. Operar uno no altera los documentos de los otros. |
| N4a | Dos sesiones. A aplica; B, abierta antes, guarda sobre la revisión vieja → 409. La rehomologación de A no se pisa, el cambio de B queda resguardado en su navegador y se le ofrece recuperarlo. |
| N4b | Las dos sesiones aplican la misma rehomologación al mismo tiempo. Exactamente una gana y la otra recibe 409. Sin partes duplicadas. |

La tabla publicada no se modifica: las aprobaciones de prueba se sirven solo a ese navegador. La prueba verifica al final las huellas de `vendor/` y `data/homologacion/`.

## Diagnóstico de las diez fallas de navegador preexistentes

Las diez fallan igual en la base `c3981dd`. Ninguna se debe a los cambios de esta rama.

| Prueba | Causa | Tipo | Estado |
|--------|-------|------|--------|
| aviso-aceptacion-v2 | Espera `/bimestre/i`, pero el aviso dice "Planes bimestrales" (no contiene "bimestre"). | Expectativa desactualizada | Corregida (`/bimestral/i`); pasa completa |
| browser-smoke-v2 | El proxy del entorno de prueba bloquea Google Fonts y el error de consola cuenta como falla. Con las fuentes simuladas pasa completa. | Entorno | Sin cambios |
| browser-smoke | Busca `.creator-credit`, renombrada a `.site-credit`. También exige la autoría en el acceso de escuela, que se retiró por diseño. No está en la integración continua; la reemplaza browser-smoke-v2. | Prueba obsoleta | Retirar o actualizar |
| multipci-portal | Espera `#historicalPciLink` con `href` (hoy es el botón "Descargar FG anterior") y botones "Abrir Mapa de la Oferta" del portal anterior. Desde `8a233b3` la portada es `src/aplicacion-v2/escuela.mjs`, con enlaces "1 · Constructor curricular". | Prueba del portal anterior | Actualizar selectores |
| v2-familia-portal | Mismo selector del portal anterior. | Prueba del portal anterior | Actualizar selectores |
| v2-integrado-portal | Mismo selector del portal anterior. | Prueba del portal anterior | Actualizar selectores |
| pci-nueva-escuela | Con `?nuevo=1` y sin PCI, el portal anterior abría solo el formulario de alta. La portada nueva muestra "Primer ingreso" y el formulario se abre con "+ Agregar PCI". | Cambio de comportamiento | Decidir: actualizar la prueba o restaurar la apertura automática (cambia la navegación; no se hizo) |
| preview-pr47 | `revision-pr47.html` es una copia congelada del portal anterior sin `#v2OriginalSave`. `orientaciones-online.mjs` le asigna `onclick` y falla con "Cannot set properties of null". | Página de vista previa obsoleta | Retirar la prueba o la página |
| pvf-media | El simulador de API no responde `release-status` (control de habilitación institucional agregado en `8a233b3`). Recibe 403 y el PCI no abre. | Simulador desactualizado | Agregar `release-status` al simulador |
| v2-original-embebido | Todas las verificaciones locales pasan. El paso final descarga una vista previa pública en raw.githack.com de una rama del 2026-11-20, y el entorno no tiene esa red. | Entorno y dependencia externa | Retirar la verificación remota o volverla opcional |
