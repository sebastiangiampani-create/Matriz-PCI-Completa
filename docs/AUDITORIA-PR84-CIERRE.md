# Auditoría PR #84 · cierre técnico

Rama `fix/hallazgos-auditoria-pr84-20261209`. Base de esta ronda: `3d25b7b` (ChatGPT). No se fusiona ni se despliega. No se escribe en Supabase. `vendor/pci-sec-aprende-v2`, las tablas curriculares, la estética, la navegación y las claves no se modifican.

Este documento se actualiza por bloque, y cada bloque tiene su commit.

## Bloque 1 · Auditoría independiente de `propiedadActiva` (a7ab7e4)

**Método.** Se ejecutaron contra la implementación de ChatGPT las invariantes de ciclo de vida que Claude había preparado por separado (`tests/rehomologacion-ciclos-auditoria.test.mjs`):

- Casos A y B de la auditoría anterior.
- Cinco vueltas de aplicar, revertir en parte, reaplicar y revertir todo, con altas y bajas manuales de la escuela.
- 300 secuencias pseudoaleatorias con semilla fija (84), de diez pasos cada una.

Después de cada paso se verifica:

- No hay duplicados.
- D está presente si y solo si hay dependencias vigentes o es de la escuela.
- La procedencia coincide con las dependencias vigentes.
- No quedan claves vacías.
- La propiedad está vigente solo mientras hay dependencias, y nunca se atribuye a la escuela.
- No hay referencias huérfanas en los planes.
- Al revertir todo junto, el estado vuelve al inicial.

**Resultado.** La implementación pasa todas las invariantes.

| Aspecto | Verificación | Resultado |
|---|---|---|
| Dependencias compartidas | Casos A y B, ciclos y secuencias | Correcto |
| Extinción de la propiedad al revertir la última dependencia | Invariante "propiedad solo con dependencias" | Correcto |
| Reasignación manual posterior de la escuela | Caso A, vueltas con alta y baja manual | Correcto: lo que agrega la escuela no se retira |
| Reaplicaciones | Caso B, vueltas, secuencias aleatorias | Correcto |
| Registros anteriores (formato 44f8918 con `retenidos`) | Fixture generado con el código de 44f8918 | **Defecto corregido** (ver abajo) |

**Defecto encontrado y corregido.** Caso: A y B apuntan a D; A se revierte con el código de 44f8918 y D queda retenido por B; después se revierte B con el código vigente. El resultado era D presente con la clave `origenesContenido.D = []`, el mismo síntoma del caso B. La causa es que la reconstrucción de `propiedadActiva` descartaba toda retención de una operación revertida.

**Corrección.** Una retención antigua se reconoce solo si la cadena de dependencias no se cortó: una operación vigente del mismo espacio sigue apuntando al destino, su procedencia está registrada y el contenido retenido sigue presente. Sin esa continuidad, la retención queda como antecedente y no autoriza retiros. Esto también se verifica: si la escuela agrega D después de cortarse la cadena, D se conserva.

**Evidencia.**

- Fixture: `tests/fixtures/rehomologacion-registro-44f8918.json`, producido por el código de 44f8918.
- La regresión de compatibilidad falla en `3d25b7b` y pasa con la corrección.
- Resultado: 28/28 en `hallazgos-auditoria-pr84`, `rehomologacion-regresiones` y `rehomologacion-ciclos-auditoria`.
- La prueba nueva quedó incorporada al paso de regresiones de CI.

**Impacto en producción: nulo.** El formato 44f8918 solo existió en esta rama y ninguna escuela tiene la versión nueva habilitada.

## Bloque 2 · Pruebas de navegador: ejecución, corrección y cobertura

Ejecución sobre `d5bedd5`, en serie, con Chrome local, sin red externa y con Supabase simulado. Antes de corregir, 7 de las 20 pruebas fallaban:

| Prueba | Causa | Corrección |
|---|---|---|
| multipci-portal, v2-integrado-portal, v2-familia-portal (`portal-nativo-e2e.mjs`) | Hacían clic en `#historicalPciLink`, que en la portada está oculto (pertenece al panel lateral). El botón visible es `#homeHistoricalPciLink`. Nunca se habían ejecutado en CI después de 18c7b2f. | Clic sobre el botón visible; se verifica que ambos sean botones. |
| browser-smoke-v2 | La simulación de Google Fonts se aplicaba solo al contexto de escritorio; el móvil fallaba. | Simulación en ambos contextos. |
| pvf-media | Esperaba un borrador local antes de la primera edición. Desde 8a233b3 (ya en `main`), abrir un PCI no escribe. Esperaba además casillas manuales de articulación, retiradas: la articulación se deriva de la composición validada (`media-cierre.mjs`). | Se verifica que abrir y recargar no escriben, que el sobre local completo existe tras el primer cambio real (con el PVF prearmado) y que la articulación se deriva y se conserva al recargar. |
| browser-smoke, preview-pr47 | Obsoletas (editor y vista previa del portal anterior). | Se retiran del conjunto activo con una guardia: informan "NO EJECUTADA" salvo con `PCI_EJECUTAR_HISTORICAS=1`. No se borran: la protección de archivos históricos rechaza borrados. |

**Comprobaciones recuperadas en `portal-nativo-e2e.mjs`.** Se comparó con las pruebas anteriores y se recuperaron estas:

- Reabrir un PCI no crea revisión.
- Volver a la escuela no altera el mapa curricular.
- Cada PCI de Media trae solo su propio mapa.
- Descargar la FG anterior no escribe.
- El PCI de BA +15 recién creado abre su Desarrollo curricular y no altera Media.

**Cobertura de la creación de PCI.** Queda cubierta por `pci-nueva-escuela-browser.mjs`, `portal-nativo-e2e.mjs` y `hallazgos-pr84-browser.mjs` (N3):

- **Clave PCI:** con `?nuevo=1` no abre el formulario y el botón de alta queda deshabilitado. Puede editar.
- **DIR con la escuela retenida:** no puede crear.
- **DIR con la escuela habilitada:** `?nuevo=1` abre el formulario automáticamente, y no lo abre si ya existe un PCI. DIR no guarda el desarrollo.
- **Varias combinaciones en una misma escuela:** cuatro PCI (dos turnos, dos orientaciones y tres modalidades) conservan documentos independientes.

**CI.** Al trabajo `navegador-multi-pci` se agregaron:

- los tres escenarios del portal nativo;
- el primer ingreso (`pci-nueva-escuela-browser.mjs`);
- PVF Media (8 escenarios);
- el smoke v2.

Las capturas se conservan como artefacto. La regla de protección sigue pasando: se agregaron a la lista blanca solo las dos pruebas retiradas.

### Resultados efectivos (ejecutados en esta sesión sobre el código final)

**Pruebas unitarias y de integración**

| Conjunto | Pruebas | Pasan | Fallan | Omitidas |
|---|---|---|---|---|
| `node --test` (descubrimiento estándar) | 536 | 531 | 0 | 5 |
| Los 59 archivos `.test.js` y `.test.mjs` explícitos | 507 | 502 | 0 | 5 |
| Auditoría cruzada (`AUDITORIA_RAIZ`) | 5 | 5 | 0 | – |
| Rehomologación (`hallazgos-auditoria-pr84`, `rehomologacion-regresiones`, `rehomologacion-ciclos-auditoria`) | 28 | 28 | 0 | – |

Las 5 omitidas son la auditoría cruzada, que necesita `AUDITORIA_RAIZ` y se ejecuta aparte (fila 3).

**Pruebas de navegador** (corrida completa y local en serie): pasan las 18 activas.

- aplicacion-v2-admin
- aplicacion-v2
- aviso-aceptacion-v2
- browser-smoke-v2
- c1-dos-equipos
- hallazgos-pr84
- migracion-v2
- multipci-portal
- pci-nueva-escuela
- pvf-media (8 escenarios)
- v2-ba15-norma
- v2-familia-modalidades
- v2-familia-portal
- v2-integrado-portal
- v2-media-orientaciones
- v2-original-embebido
- v2-tecnica-norma
- vinculos-historicos

`browser-smoke` y `preview-pr47` informan "NO EJECUTADA" (retiradas), y no se cuentan como aprobadas.

**GitHub Actions**

- Ejecución 48424089193 (commit `3397f01`):
  - motor: OK;
  - navegador PR 84: OK;
  - navegador multi-PCI: falló solo en `browser-smoke-v2`, que lanzaba Chromium ignorando `CHROME_BIN`. Los tres escenarios del portal, el primer ingreso y PVF Media (8/8) pasaron en CI.
- Ejecución 48426044384 (commit `96d5ebc`): **éxito en los tres trabajos**: motor curricular y resguardo, navegador multi-PCI con portal nativo, primer ingreso, PVF Media y smoke, y navegador PR 84. Evidencia: https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48426044384
- Hasta `3d25b7b` CI daba verde sin ejecutar las pruebas reescritas del portal, que fallaban.

## Bloque 3 · Auditoría técnica: conservación, persistencia, concurrencia, permisos y estética

| Aspecto | Evidencia | Estado |
|---|---|---|
| Conservación de contenidos, planes, objetivos y asignaciones históricas | Selecciones históricas: 45 planes y 257 selecciones reales (`hallazgos-auditoria-pr84.test.mjs`). Editor histórico en Media, Técnica y BA +15 (`hallazgos-pr84-browser.mjs` N1). Partes históricas conservadas como propias. Original FG descargable y nunca escrito (`portal-nativo-e2e`, `pci-nueva-escuela`). | Cubierto |
| Persistencia | Guardado por revisión esperada en todos los escenarios de navegador. Abrir y recargar no escriben (PVF Media, portal nativo). Borrador local completo tras el primer cambio real. | Cubierto |
| Concurrencia | `c1-dos-equipos-browser` y `hallazgos-pr84-browser` (N4): ante dos sesiones, revisión vieja → 409; en guardado simultáneo gana una sola sesión, sin duplicados, y el cambio perdedor queda resguardado. Rehomologación atómica con instantánea (pruebas unitarias). | Cubierto |
| Permisos | Clave PCI: edita, no declara oferta. DIR: declara solo con la escuela habilitada y no guarda el desarrollo. Administración: rehomologación y recuperación (`pci-nueva-escuela`, `accesos-tres-claves`, `aplicacion-v2-admin`). La rama no modifica claves ni el cálculo de permisos: `datos-escuela.mjs` solo agrega la lectura `obtenerFuenteConciliacion`. | Cubierto |
| Estética y navegación | Sin cambios en CSS, HTML ni imágenes respecto de `main`. `vendor/`, `app.*` y `tecnica/app.html` intactos. El bloque de selecciones históricas usa las clases existentes del editor. | Sin cambios |
| Tablas curriculares | FG 678, Tutoría 43 y Técnica 82 entradas; 0 aprobadas; sin cambios desde `ee4b25b`. Ámbitos separados (FG, Tutoría y Técnica). Una parcial aislada no acredita cobertura completa. | Sin cambios |

### Incidencias residuales (no bloquean el cierre técnico; deben resolverse o aceptarse antes de habilitar)

1. **PCI duplicados.** Ni la base (`pci_workspace_create_pci_v2`; índice único sobre `school_id, orientation_id, process_id` con `process_id` aleatorio) ni la Edge Function impiden crear dos PCI con igual modalidad, orientación y turno. Cada uno queda independiente y no se pierde nada, pero puede crearse uno por error. Corregirlo requiere una migración o un cambio en la Edge Function desplegada, fuera del alcance autorizado. Se verificó con una consulta de solo lectura sobre la definición; no se leyeron datos ni claves.
2. **Escritura al volver desde Técnica y BA +15.** Al pasar por el panel del PCI se guardan `institutional.students` y `institutional.commissions` vacíos (una revisión adicional). No altera el mapa: la prueba lo verifica.
3. **`RELEASE_ENFORCED` cerrado por defecto** (cambio de fa6a9f9 en `pci-multipci`). Sin `PCI_RELEASE_ENFORCED`, las altas requieren modo piloto y origen sin cambios. La versión desplegada (v7) hacía lo contrario. Es coherente con que las escuelas todavía no estén habilitadas, pero el valor debe fijarse explícitamente al desplegar.
4. **Despliegue de la Edge Function requerido.** La conciliación usa la acción nueva `get-school-reconciliation-source`, que no existe en v7.
5. **Duplicación del simulador.** `hallazgos-pr84-browser.mjs` y `portal-nativo-e2e.mjs` simulan la API con formas distintas: documento V2, o unidad por `component/unit_kind/unit_id`. Ambas aceptan el contrato actual del cliente. Conviene unificarlas más adelante.

## Bloque 4 · Procedimiento de validación en un entorno aislado (antes de cualquier habilitación)

1. **Entorno.** Rama de Supabase (branching) o proyecto de prueba con el esquema de producción. Nunca el proyecto `agmebsotbuurbnldxewf`. Desplegar `pci-multipci` de esta rama con `PCI_RELEASE_ENFORCED=1`.
2. **Datos.** Copiar, anonimizadas, de 3 a 5 escuelas representativas:
   - Media con varias orientaciones y turnos;
   - Técnica;
   - BA +15;
   - una con trabajo histórico extenso (por ejemplo, la del caso Oxford).
   
   Registrar antes la huella SHA-256 de `pci_proposals.data` y de los snapshots.
3. **Frontend.** Publicar la rama en un sitio de vista previa que apunte al entorno aislado. No usar GitHub Pages de producción.
4. **Recorrido por escuela.**
   - Habilitar en modo piloto.
   - Crear los PCI con la clave DIR.
   - Incorporar la FG anterior.
   - Verificar el editor de planes: selecciones históricas visibles y conservadas.
   - Guardar con la clave PCI desde dos sesiones.
   - Descargar la FG anterior y comparar su huella.
5. **Homologación.** Cargar en el entorno aislado solo las equivalencias aprobadas por el equipo pedagógico. Ninguna se aprueba automáticamente. Aplicar la rehomologación y revertirla al menos una vez por escuela.
6. **Criterios de aceptación.**
   - Huellas del original idénticas.
   - Ningún plan pierde selecciones.
   - Ningún contenido parcial acredita cobertura completa.
   - Sin 409 sin resguardo.
   - Sin errores de consola.
   - Las capturas comparadas con la versión vigente no muestran cambios de estética.
7. **Evidencia.** Informe por escuela con revisiones, huellas, capturas y resultado. La habilitación institucional y la fusión quedan sujetas a aprobación posterior.

## Condiciones de liberación

- CI de la rama en verde, con los cuatro trabajos (motor, navegador multi-PCI, navegador PR 84 y protección).
- Validación aislada (bloque 4) completada sin incidencias bloqueantes.
- Decisión explícita sobre las incidencias residuales 1 a 3.
- Valor de `PCI_RELEASE_ENFORCED` definido y despliegue de `pci-multipci` coordinado con el frontend.
- Aprobación humana de las equivalencias que vayan a usarse.
- Autorización expresa para fusionar y desplegar.

## Bloque 5 · Corrección de los tres riesgos de pérdida residuales

### 1. Cambios en conflicto: resguardo en el servidor, no solo en el navegador

**Antes:** ante un 409, los cambios de quien perdía quedaban solo en el `localStorage` de su navegador. Si borraba el historial o cambiaba de computadora, se perdían.

**Ahora:**
- La cola de guardado entrega el último estado editado cuando detecta el conflicto, y también en cada edición posterior. El cliente lo sube como **unidad propia del mismo PCI** (`oferta/map`, `unit_id = resguardo-conflicto-v1/<id>`), con revisión esperada.
- No hace falta migración: se usa la misma función de guardado, y la base admite ese `unit_id`.
- **Nunca pisa la versión vigente.** El índice de resguardos de cada PCI es una unidad aparte.
- **Edge Function `pci-multipci`:** acciones `save-`, `list-` y `get-school-pci-conflict-backup`. Tienen el mismo alcance y permisos que el guardado normal: leer exige acceso al PCI y guardar exige permiso de edición. Admiten solo documentos del mismo PCI y nunca escriben en la unidad vigente.
- **Interfaz:** en el aviso existente y con las mismas clases, desde cualquier computadora se puede descargar o recuperar el cambio como revisión nueva. La versión vigente queda en el historial y el resguardo se conserva. Los textos evitan la palabra "versión" porque `ui-hide-version-labels.js` (vendor) la recorta.
- Si el servicio todavía no tiene estas acciones (v7), la aplicación sigue funcionando y no muestra el bloque.

**Pruebas:**
- `resguardo-conflicto-servidor.test.mjs` (6).
- En el navegador (`hallazgos-pr84`):
  - N4a: el cambio de la sesión que pierde queda en el servidor sin tocar lo vigente.
  - N4a': otra computadora, sin datos locales, lo ve y lo descarga.
  - N4c: se recupera como revisión nueva y la versión anterior queda en el historial.

### 2. PCI duplicados

- **Criterio (ajustado a pedido):** una escuela puede tener varios PCI de la misma orientación y turno cuando son divisiones o comisiones con propuestas distintas (por ejemplo, 1A y 1B Economía). Lo que los distingue es el nombre del PCI.
- **Edge Function:** responde 409 `PCI_DUPLICADO` solo si ya existe un PCI no archivado con igual modalidad, orientación o especialidad, turno **y nombre** (sin distinguir mayúsculas ni espacios). Lo hace antes del alta y también si la base rechaza un alta simultánea.
- **Migración preparada y NO aplicada:** `supabase/migrations/20261209233000_pci_unico_vigente_v1.sql`. Crea un índice único parcial (`school_id, model, orientation_id, shift_id` y el nombre normalizado, con `status <> 'archivado'`) y aborta si existieran duplicados. Consulta de solo lectura en producción con esa clave: **0 duplicados**.
- **Portada:** usa el mismo criterio que el servidor. Un nombre repetido se bloquea. Un segundo PCI de la misma orientación y turno con otro nombre pide confirmación: "¿Crear otro PCI para otra división o comisión…?".
- **Pruebas:**
  - `pci-duplicados.test.mjs` (2).
  - En el navegador (`pci-nueva-escuela`): una sesión DIR con la lista desactualizada intenta el mismo PCI que otra acaba de crear. El servidor lo rechaza, no se crea un segundo PCI y la sesión no se mueve. Con la lista al día, el formulario lo impide sin llamar al servidor. Con otro nombre ("… · 1B"), si no se confirma no se crea nada, y si se confirma queda un segundo PCI independiente.

### 3. Validación con datos reales en copia aislada (incluido Oxford)

**Método:**
- **Datos:** se leyeron en modo de solo consulta, con los textos largos reemplazados por su huella md5, sin `_meta` (datos personales) y sin guardarse en el repositorio. Se reconstruyeron localmente y se verificaron contra la base: Oxford (`school_id 1033`) coincide en 61 agrupamientos, 336 contenidos, 6 propios, 4 planes y la huella de cada contenido en su posición.
- **Scripts reutilizables, que reciben los datos desde fuera:**
  - `scripts/validar-conservacion-real.mjs`: migración Media en 3 orientaciones, aplicación, guardado de cada plan en el editor, rehomologación con aprobaciones simuladas solo en memoria, y reversión total.
  - `scripts/validar-navegador-real.mjs`: recorrido en la aplicación real con apertura, incorporación, guardado, editor de planes, recarga y original intacto.

**Resultados, Oxford (1033), en las tres orientaciones:**
- 61 agrupamientos: 25 con trabajo se incorporan y 36 vacíos se omiten. La regla de omisión es conservadora: cualquier texto en objetivo, síntesis, contexto o práctica, o un plan con desarrollo, impide omitir.
- 336 contenidos: 246 representados y 90 pendientes con su origen; ninguno sin explicar.
- 6 propios y 4 planes conservados.
- Los dos agrupamientos con id duplicado (`ciencias-naturales-laboratory-1`) se conservan. El id fuera de catálogo ("Nivel 4 - Cuarto Año") queda pendiente.
- Rehomologación: 87 operaciones aplicadas y revertidas.
- El original no cambió.
- En el navegador: 25 agrupamientos incorporados; guardar desde el editor no altera los planes; reabrir no escribe.

**Hallazgo corregido:** al revertir la rehomologación con datos reales quedaba una lista `homologacionesParciales: []` donde antes no existía. No era pérdida, pero la reversión no era exacta. Ahora la operación registra si creó la lista y la retira si queda vacía. Regresión en `rehomologacion-ciclos-auditoria.test.mjs`.

**Barrido agregado de las 114 escuelas con trabajo** (solo conteos):

| Patrón | Casos | Cobertura |
|---|---|---|
| Ids de agrupamiento duplicados | 15 casos en 10 escuelas | 2 están en el mismo nivel y ambos con trabajo, el caso de mayor riesgo. Se reprodujo en un fixture sintético (`tests/fixtures/legado-duplicado-mismo-nivel.mjs`): ambos agrupamientos, planes y propios se conservan en el motor y en el navegador. Corre en CI. |
| Ids fuera de la Matriz | 143 en 8 escuelas | 94 técnicos, 43 de Tutoría y 6 textos guardados como id. Quedan pendientes o en su ámbito. |
| Selecciones de plan fuera de los contenidos del agrupamiento | 2 de 257 | Las 257 selecciones reales ya están en el fixture de planes. |

**Alcance no cubierto:**
- No se ejecutó el recorrido completo con los documentos de las otras 113 escuelas: su lectura uno por uno excede este canal (3,4 MB).
- Técnica (7 escuelas) usa otro motor de incorporación y no se recorrió con datos reales.
- Para cubrir ambos casos, el procedimiento del bloque 4 corre estos mismos scripts en la copia aislada (rama de Supabase), sobre todas las escuelas.

## Bloque 6 · Auditoría cruzada de 9c7a36a (10 hallazgos)

Sin fusión, sin despliegue, sin migraciones aplicadas, sin escrituras en producción y sin aprobar equivalencias. En producción solo se hicieron consultas de lectura: el comportamiento de PostgreSQL con espacios y mayúsculas, y la copia de Oxford con los textos reemplazados por su huella md5.

**Prueba nueva sobre la función real.** `tests/edge-multipci-arnes.mjs` ejecuta en Node el código real de `supabase/functions/pci-multipci/index.ts`. Usa una base en memoria con guardado por revisión, fallas inyectadas, tokens firmados con una clave ficticia y el índice único simulado. Reemplaza las pruebas que solo leían el texto del código.

| # | Hallazgo | Corrección | Regresión |
|---|---|---|---|
| 1 | Resguardo guardado sin indexar; el reintento devolvía `stale_revision` | Si el reintento trae el mismo documento ya confirmado, el servidor responde éxito (`repetido`). La función repara el índice en cada guardado y en cada reintento, y ofrece una acción explícita de reparación (`index-school-pci-conflict-backup`). El cliente reintenta una vez sobre la revisión vigente, repara el índice hasta 3 veces y nunca da por perdido un resguardo ya guardado. | `pci-multipci-edge` (respuesta perdida, índice caído y reparado, reintento que repara, mismo id con otro contenido) y `resguardo-conflicto-servidor` (409, reparación, índice irreparable, revisión no esperada) |
| 2 | El índice descartaba lo anterior a los últimos 200 | El índice se divide en segmentos de 1000 y no descarta nada. La lista se pagina del más reciente al más antiguo (20 por defecto, 100 como máximo). La pantalla tiene un botón «Mostrar más resguardos». | Edge con 1001 resguardos recorridos por páginas, sin pérdidas ni repetidos; en el navegador, 11 resguardos recorridos con «Mostrar más» y la recuperación de uno que no está en la primera página |
| 3 | La recuperación informaba éxito antes del guardado remoto | Nueva función `aplicarConfirmado`: el mensaje de éxito solo aparece cuando el servidor confirma la revisión. | Navegador: recuperar con 409 forzado y sin red no informa éxito, no crea revisión, deja intacto lo vigente y el resguardo sigue en el servidor |
| 4 | La ruta genérica admitía ids de resguardo | `allowedUnit` rechaza todo `unit_id` que empiece con `resguardo-conflicto-`, en minúsculas o mayúsculas, también con los contratos anteriores. | Edge: lectura y escritura rechazadas (400); el resguardo queda intacto y las unidades comunes siguen funcionando |
| 5 | La normalización no era igual en JS y en PostgreSQL | Clave única en `src/aplicacion-v2/clave-pci.mjs`, copiada literal en la función. La migración usa `lower(btrim(regexp_replace(title,'[[:space:]]+',' ','g')))`. La especialidad técnica ya no colapsa espacios, igual que `orientation_id`. | Paridad literal; 16 casos con la salida real de PostgreSQL de producción (NBSP, U+0085, U+001C, U+FEFF, ẞ, Σ…); alta simultánea (23505 → `PCI_DUPLICADO`); `scripts/validar-indice-pci-postgres.mjs` sobre un PostgreSQL local aislado (aborto con duplicados, unicidad, divisiones, concurrencia real) |
| 6 | El validador de conservación aceptaba dos grupos en un mismo destino | Correspondencia uno a uno, original idéntico (`canon(grupoOriginal) === canon(g)`) y mismo id histórico. Un grupo sin espacio debe quedar conservado íntegro como pendiente o sin ubicar. Ningún destino puede quedar sin original. | Fixture `legado-gemelos-identicos` y alteraciones simuladas (quitar un destino, alterar el original, agregar un destino sin original): todas detectadas |
| 7 | El validador en navegador aceptaba selecciones ajenas cuando la cantidad era igual o mayor | Verificación compartida `scripts/lib/procedencia-planes.mjs`: cada id histórico está presente o representado por su destino exacto, y cada selección V2 proviene de ese plan. | `procedencia-planes.test.mjs` (igual cantidad con ids ajenos, cantidad mayor con un id ajeno, destino de otro origen) |
| 8 | La confirmación de división se podía saltear con una lista desactualizada | El servidor responde `PCI_DIVISION_REQUIERE_CONFIRMACION` si existe otra división vigente y no llega `confirmar_division: true`. El cliente muestra los PCI existentes y reintenta solo si se confirma. | Edge (lista vieja, valor que no es booleano, con confirmación); navegador: una sesión desactualizada recibe el pedido del servidor; si cancela no se crea nada y si confirma se crea |
| 9 | `creoListaParciales` perdía la propiedad de la lista o borraba una lista previa | Se registra la propiedad vigente en `rehomologacionV1.listasParciales[slot]`, no en el historial. Se retira la lista solo si quedó vacía y le pertenece, y en ese momento se consume la propiedad. Con registros anteriores, ante la duda la lista se conserva. | Revertir A, reaplicar A con B vigente y revertir ambas no deja `[]`; una lista vacía previa nunca se borra; compatibilidad (las dos primeras fallan con el código anterior) |
| 10 | Los scripts afirmaban verificaciones que no hacían | `validar-navegador-real`: descarga la FG desde la portada (`#homeHistoricalPciLink`) y la compara con el original y su huella; recorre 3 orientaciones; abre y guarda cada plan de cada agrupamiento; tras recargar, compara el estado completo con el documento del servidor. `validar-conservacion-real`: carga el contrato vigente con el mismo cargador que la aplicación (`cargarContratoEquivalenciasFg` + `filtrarContratoPorMotor`). | En CI el recorrido corre con dos fixtures sintéticos; `conservacion-real-script` verifica el contrato vigente |

**Ejecución con datos reales (Oxford, 1033, copia aislada fuera del repositorio, huella verificada contra la base):**
- Conservación en 3 orientaciones:
  - Contrato vigente: 0 aprobadas.
  - 25 agrupamientos con trabajo, cada uno con un único destino y su original íntegro.
  - 36 vacíos omitidos.
  - 336 contenidos: 246 representados y 90 pendientes.
  - 6 propios y 4 planes con procedencia exacta.
  - 87 operaciones de rehomologación aplicadas y revertidas.
- Navegador en 3 orientaciones:
  - FG descargada idéntica al original.
  - 25 agrupamientos verificados uno a uno.
  - 4 de 4 planes guardados en el editor sin cambios.
  - Estado restaurado idéntico al guardado; reabrir no escribe.

**Límites declarados:**
- El catálogo de cada orientación en el navegador es el del motor real. El validador de conservación usa el catálogo de referencia completo, el mismo que valida la tabla publicada.
- La comparación tras recargar ignora contenedores vacíos (`{}`, `[]`) que el motor inicializa al abrir, como `institutional.students`. No son contenido: cualquier dato distinto hace fallar la prueba.
- PostgreSQL local (16, sin la configuración regional de producción) no reproduce todas las conversiones de mayúsculas y espacios. Por eso la equivalencia carácter por carácter se verificó contra producción, en solo lectura. La migración sigue sin aplicar.

## Bloque 7 · Cierre independiente sobre 264bafe (sin liberación)

- H1/H2: con el índice auxiliar indisponible un resguardo confirmado podía no aparecer, y las altas concurrentes podían desplazar páginas. El listado usa la primera revisión de las unidades reales, con cursor estable. El índice segmentado conserva metadatos auxiliares. Ante contenido distinto con revisión obsoleta se crea otro identificador, sin rebasar el resguardo anterior.
- H8: dos altas iniciales distintas podían superar simultáneamente la comprobación previa. La nueva RPC serializa por oferta, comprueba la confirmación y reutiliza la RPC de alta existente sin cambiar su firma.
- La migración preparada, **NO APLICADA**, incluye las dos rutinas SECURITY INVOKER, de ejecución exclusiva por service_role, sin modificar permisos anteriores.
- Regresiones incorporadas al arnés Edge y al cliente. Pendiente certificar SQL aislado y CI; no se da todavía por cerrado.

- H5: se alineó también la limpieza de entrada, sin truncar títulos ni eliminar U+FEFF por el trim general de JS; el límite de longitud rechaza, no transforma.
- H6/H7/H10: los validadores distinguen los vacíos por la misma función del motor, no admiten destinos huérfanos, exigen campos íntegros de planes y verifican selecciones efectivamente asignadas. Se añade el modo Técnica con especialidad explícita, sin aplicar equivalencias de Media. Regresión sintética, no una escuela real.

### Matriz de la auditoría final sobre `264bafe`

| H | Dictamen sobre 264bafe | Evidencia y cierre de la observación |
|---|---|---|
| 1 | OBSERVADO | Índice irreparable podía dejar invisible un resguardo confirmado. Edge: listado autoritativo y confirmación de localización; cliente: nueva identidad ante conflicto distinto, sin sobreescritura. `55e687a`, `b0f38d9`, `5c9fdd3`, `c650ca2`. `pci-multipci-edge` y PostgreSQL aislado: pasó. |
| 2 | OBSERVADO | Desplazamiento de páginas ante altas intercaladas. Cursor estable de historial, sin límite total ni dependencia del índice auxiliar. Misma regresión Edge H1/H2; SQL real sintético con 1001 resguardos: pasó. |
| 3 | CERRADO | `src/aplicacion-v2/entrada.mjs:82-90,136-148` solo anuncia éxito si `aplicarConfirmado` devuelve guardado remoto. Trabajo navegador-homologacion-pr84 de 264bafe y de 6624396: éxito. |
| 4 | CERRADO | `allowedUnit`, `supabase/functions/pci-multipci/index.ts:123`: prefijo reservado, independiente de mayúsculas. Regresión Edge lectura/escritura: pasó. |
| 5 | OBSERVADO | Clave equivalente en casos verificados, pero la limpieza anterior truncaba títulos y eliminaba FEFF. `6624396`: limpieza compartida, rechazo de longitud; regresión Edge y PostgreSQL aislado: pasó. No se afirma equivalencia universal de collations no ensayadas. |
| 6 | OBSERVADO | Un destino sin grupoOriginal no entraba en el control de huérfanos; se omitían campos de trabajo. `ad31988` y `e49f8db`: multiplicidad de originales, uno a uno, criterio de vacío del motor y huérfanos. Mutaciones y fixtures: pasó. |
| 7 | OBSERVADO | Se aceptaba metadata de procedencia sin verificar asignación efectiva y no se cotejaban todos los campos del plan. `scripts/lib/procedencia-planes.mjs`, `tests/procedencia-planes.test.mjs`: pasado, incluyendo etapa/síntesis perdida y parte histórica sin convertirla en cobertura total. |
| 8 | OBSERVADO | Dos altas nuevas simultáneas podían superar el control previo. RPC de alta confirmada: bloqueo por oferta y control dentro de la transacción. PostgreSQL local 16 con concurrencia real y Edge: pasó. |
| 9 | CERRADO | `src/migracion/rehomologacion-v2.mjs:145,172,204-210,289,362`: propiedad vigente de la lista, compatibilidad conservadora. Regresiones revertir/reaplicar y lista vacía previa: pasaron. |
| 10 | OBSERVADO | El verificador de Media no podía certificar Técnica, y algunos campos no se comprobaban contra el original aplicado. Se agrega modo Técnica por especialidad explícita con catálogo propio y sin contrato de Media; conservación sintética pasó. Navegador reforzado en CI: resultado final pendiente al registrar este bloque. No equivale a validación institucional. |

### Evidencia ejecutada

- CI base `264bafe`: [48448136141](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48448136141), los tres trabajos en verde.
- CI `c650ca2`: [48483023072](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48483023072), los tres trabajos en verde.
- PostgreSQL 16 descartable, sin Supabase ni datos de escuelas: [48483158595](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48483158595), trabajo motor completado exitosamente. Log: **POSTGRES AISLADO OK: índice parcial, duplicados, divisiones, permisos de nuevas RPC, concurrencia, 1001 resguardos sin índice y paginación estable**.
- CI `e49f8db`: [48484102677](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48484102677), trabajo motor 367 pruebas superadas (7+6+65+191+93+5), cero fallas y validación PostgreSQL aislada exitosa. Los dos trabajos de navegador todavía en ejecución al registrar este bloque. La corrida anterior `ad31988` detectó un diagnóstico negativo distinto al esperado; se corrigió el orden del control en `e49f8db`, sin quitar la aserción.

### Bloque de datos reales y condiciones de liberación

**NO CERTIFICADO / NO AUTORIZADO PARA PUBLICAR.**
- Supabase de producción: solo consultas de lectura (definiciones de tablas y RPC, normalización, inventario agregado); sin aplicar migraciones, sin escrituras ni cambios de permisos.
- Verificación SQL ejecutada con esquema sintético local; no equivale a aplicar la migración en una rama Supabase con el esquema y datos reales.
- Se conserva la prueba Oxford del bloque 6 como antecedente; no se presenta como una nueva ejecución de las 114 escuelas.
- La rama Supabase aislada y la ejecución de los dos validadores sobre las 114 escuelas reales siguen pendientes. El conector no permite ejecutar Playwright junto a los documentos de la base en un entorno privado de este chat. No se cargará ningún documento real en GitHub público ni en sus logs.
- La consulta de solo lectura no encontró especialidades declaradas en los PCI vigentes de las siete escuelas técnicas. El validador exige una especialidad institucional verificada para cada una. El fixture de Computación es sintético y no se asigna a ninguna escuela.
- Para liberar: CI del commit integrado completa, validación real de conservación y navegador (114/114 con las 7 especialidades acreditadas), migración aplicada y probada únicamente en la rama aislada con comprobación de esquema y permisos, resultados documentados y aprobación explícita de Sebastián.
- La migración se debe aplicar antes de publicar la Edge que llama a las nuevas RPC. No se modifican los contratos de guardado vigentes, ni se aprueban equivalencias, ni se ejecuta ningún despliegue o fusión a main.

**Riesgos aceptados:** ninguno que habilite producción. Dictamen provisional: el PR queda en borrador, pendiente de las verificaciones anteriores.

## Bloque 8 · Fallo de Técnica en el navegador: causa y corrección

**Síntoma (CI [48484399563](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48484399563)):** en `scripts/validar-navegador-real.mjs:115`, `#v2MigrationAccept` existía pero no era visible.

**Causa 1 · Vista:** el aviso de incorporación se monta según el modelo (`runtime-v2.js`, `__PCI_INICIAR_APLICACION`):
- en Media, al inicio de cualquier vista;
- en Técnica y los demás modelos, dentro de «1 · Constructor curricular» (`#offer > .hero`).

El validador entraba con `view=desarrollo`, donde `#offer` está oculto (`display:none`). Ahora entra por la vista real donde cada modelo ofrece la incorporación y espera que el botón sea visible. No se fuerzan clics.

**Causa 2 · Defecto real:**
- Al abrir el Constructor de Técnica, el módulo de estudiantes y comisiones (vendor, derivado automático) crea `institutional.students` y `institutional.commissions` vacíos.
- El control «el mapa cambió mientras revisabas» los tomaba como cambio. Por eso **el primer clic de incorporación siempre se rechazaba** en Técnica: hacía falta un segundo clic.
- Corrección en `src/migracion/revision-aceptacion-v2.mjs`: la comparación ignora los contenedores vacíos recién creados. Cualquier dato real sigue invalidando la revisión, incluido vaciar una lista que tenía elementos.
- No se toca vendor, la estética ni la navegación.

**Regresión:** `tests/revision-aceptacion-v2.test.mjs`. Contenedores vacíos inicializados → se incorpora con el primer clic y se conservan. Un estudiante agregado → se exige revisar. Una lista vaciada → se exige revisar.

**Ejecución local:**
- 583 pruebas (578 superadas, 5 omitidas por diseño, 0 fallas).
- 20/20 pruebas de navegador.
- `validar-navegador-real` con los tres fixtures sintéticos (Media duplicado, gemelos, Técnica Computación): OK.

**Observación (sin cambios, por la restricción de navegación):** en Técnica la incorporación solo se ofrece desde «1 · Constructor curricular». Quien entra por «2 · Desarrollo curricular» no ve el aviso. No hay pérdida: el trabajo anterior sigue disponible y el aviso aparece en el Constructor.

**CI de `8ac2f1d`:** los cinco flujos en verde: Validar integración multi-PCI ([48526447719](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48526447719)), Motor V2 real por tres modalidades, Rescate constructor, Validar ajustes PCI y Verificar acceso seguro.

**Impedimentos pendientes de decisión humana (registrados el 2026-12-10):**
1. **Rama aislada de Supabase.**
   - La creación genera costo por hora y la herramienta la bloqueó sin autorización expresa. No se creó.
   - La rama nace sin datos de producción. Sirve para aplicar y probar la migración y las RPC sobre el esquema real, no para validar las escuelas.
2. **Validación de las 114 escuelas.**
   - Desde este entorno no hay un canal privado que traiga los documentos de producción sin pasarlos por la conversación. Oxford se trajo así, enmascarado, a un costo que no escala a 114.
   - Se requiere elegir un canal privado que no publique datos.
3. **Técnica.** Las siete escuelas técnicas no tienen especialidad declarada en sus PCI vigentes. Hace falta la especialidad institucional verificada de cada una; no se inventa.

## Bloque 9 · Validación con las escuelas reales sin rama de Supabase

**Decisiones de Sebastián (2026-12-10):**
- No se autoriza la rama de Supabase con costo.
- Las especialidades técnicas las define cada escuela al crear su PCI. Una escuela puede tener más de una especialidad.
- Para las 114 escuelas se usará un trabajo de GitHub con la clave cargada como secreto, desde el celular.

**Implementación:**
- `scripts/validar-escuelas-reales.mjs` lee `pci_proposals` con una sola consulta GET, sin escrituras.
- Para cada escuela con trabajo ejecuta los dos validadores en procesos hijos y publica solo «escuela N: OK / FALLA(categoría)» y conteos. Nunca publica nombres, objetivos, contenidos ni el texto de los errores.
- Las técnicas se informan como «pendiente de especialidad declarada por la escuela».
- Los documentos solo existen en un directorio temporal del equipo de ejecución y se borran al terminar.
- Flujo `.github/workflows/validar-escuelas-reales.yml`:
  - Permisos de solo lectura del repositorio y sin artefactos.
  - Se dispara al modificar `.github/validacion-real/solicitud.txt` en la rama del PR.
  - Falla con un aviso claro si falta el secreto `SUPABASE_SERVICE_ROLE_KEY_LECTURA`.
- Regresión `tests/validar-escuelas-reales.test.mjs`: en éxito publica solo el resultado y los conteos; en falla, la categoría genérica sin reenviar textos; el flujo no sube artefactos.
- Prueba local con Oxford y los fixtures:
  - 3 de 3 escuelas validables OK en conservación y navegador.
  - La técnica, pendiente.
  - La escuela vacía, excluida.

**Límite:** la clave service_role da acceso completo. El script solo la usa para leer, pero quien tenga permiso de escritura en el repositorio podría usarla en otro flujo. Se recomienda rotarla al terminar la validación.

**Primer barrido real (CI [48534751049](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48534751049)), solo lectura:**
- 235 filas de `pci_proposals`. 63 escuelas tienen trabajo según el criterio del motor (`agrupamientoVacio`), 6 de ellas técnicas.
  - Una consulta SQL independiente con el mismo criterio, campo por campo, también da 63.
  - La cifra «114» del Bloque 5 incluía escuelas con planes vacíos de plantilla. Esas escuelas no tienen trabajo que perder: el motor las omite y su original sigue en la base.
- Conservación: 57 de 57 escuelas validables OK.
- Navegador: 53 de 57 OK. Fallan 4 (1034, 1042, 1053 y 1061) con `TypeError` en `validar-navegador-real.mjs:164`, línea obtenida con la ubicación segura del barrido.

**Causa (reproducida con un caso sintético):**
- `permitido()` habilita Ciencias Naturales en los cuatrimestres 1 a 10 para todo Media. Pero la grilla real de algunas orientaciones, como Ciencias Naturales, no tiene ese laboratorio en 5.º año (`naturales-c9`/`c10`).
- La incorporación guardaba el trabajo en un espacio que la escuela **no puede ver ni editar**. No se borraba, pero quedaba oculto: pérdida práctica.
- El validador de conservación no podía detectarlo porque no conoce la grilla. El del navegador sí.

**Corrección:**
- `migrarLegadoFgAV2` recibe `slotsHabilitados` y `runtime-v2.js` le pasa la grilla real (`PCIPhase2V28.groups()`).
- Un agrupamiento destinado a un espacio inexistente de una fila presente queda **sin ubicar, con su original íntegro y visible** en el aviso.
- Las filas que aparecen recién al aplicar la incorporación, como socialB, no se bloquean.
- El validador del navegador exige que todo destino histórico sea un espacio visible (`espacio-no-visible`).

**Regresión:** `tests/slots-habilitados.test.mjs`.

**Ejecución local:**
- 590 pruebas (585 superadas, 5 omitidas por diseño, 0 fallas).
- 20/20 pruebas de navegador.
- Validador del navegador OK con los fixtures y con Oxford.

**Segundo barrido real (CI [48539891543](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48539891543)):** 52 de 57 OK en el navegador. En 5 escuelas (1034, 1042, 1043, 1062 y 1201) seguían ocultos los espacios `otros-c1…c9` («Otros formatos pedagógicos»).
- En V2 esa área no tiene fila fija: se crea como espacios institucionales (`otherSpace_*`). La excepción «fila ausente» los dejaba pasar.
- Corrección: solo se exceptúa la opción social (socialA/socialB), que la propia incorporación activa al aplicar. Toda otra fila debe existir en la grilla.
- Los agrupamientos de «Otros formatos» quedan sin ubicar, íntegros y visibles para que la escuela los recree como espacios institucionales. No se crean espacios automáticamente: eso ampliaría el alcance funcional.
- Regresiones agregadas en `slots-habilitados.test.mjs`.

## Bloque 10 · Resultado de la validación real y dictamen

**Barrido completo final:** CI [48543766298](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48543766298), sobre `9389d57`, solo lectura de producción.
- 235 filas leídas; 63 escuelas con trabajo.
- **57/57 escuelas validables sin pérdidas**, tanto en conservación como en navegador: incorporación, unicidad, original íntegro, procedencia de los planes, guardado de cada plan en el editor y restauración tras recargar.
- **6 escuelas técnicas pendientes:** la especialidad la declara cada escuela al crear su PCI y puede ser más de una. Su trabajo anterior sigue intacto en la base y se valida cuando exista el PCI con especialidad.
- En el registro público solo figuran números de escuela, resultados y conteos.

**CI de `9389d57`:** los 6 flujos en verde.
- El trabajo `navegador-homologacion-pr84` falló una vez por un tiempo de espera al abrir el tablero de un área y pasó al volver a correrlo ([48543769168](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48543769168)). Localmente pasó 3 de 3 veces.
- Antes ocurrió algo análogo en «Motor V2 real», también resuelto al volver a correrlo.
- Se registran como intermitencias de tiempo en CI, no como fallas funcionales.

**Defectos reales corregidos en esta etapa:**
1. Técnica: el primer clic de incorporación siempre se rechazaba (Bloque 8).
2. Trabajo incorporado en espacios que la grilla de la orientación no muestra: laboratorio de Ciencias Naturales de 5.º y «Otros formatos» (Bloque 9). Afectaba a 9 escuelas reales.

**Pendiente, sin bloquear la conservación:**
- No se creó la rama de Supabase (sin autorización de costo). La migración `20261209233000_pci_unico_vigente_v1.sql` y sus RPC están probadas en PostgreSQL 16 aislado (CI) y **no están aplicadas** en ningún Supabase. Debe aplicarse antes de publicar la Edge que la usa.
- Observaciones sin cambio por la restricción de navegación:
  - En Técnica, la incorporación solo se ofrece en «1 · Constructor curricular».
  - «Otros formatos» debe recrearse como espacios institucionales.
- La clave `validacionpr84` se usó solo para leer. Se recomienda borrarla en Supabase y quitar el secreto `SUPABASE_SERVICE_ROLE_KEY_LECTURA` de GitHub.

**Dictamen:** sin pérdidas comprobadas en las 57 escuelas validables con datos reales. El PR sigue en borrador. Fusión, despliegue y aplicación de la migración en producción: **solo con aprobación expresa de Sebastián**.

## Bloque 11 · Publicación sin coordinación de horario

**Condición informada por Sebastián:**
- El programador de Escuela de Maestros publica el repositorio en `escuelademaestros.edu.ar/pci` sin aviso previo, en cualquier momento.
- El cambio es para todos a la vez: la página anterior deja de estar disponible.
- Ambas versiones usan el mismo Supabase.

**Consecuencia:**
- La parte de Supabase debe quedar aplicada **antes** de la publicación: la migración y la función `pci-multipci`. Si no, la página nueva no encuentra las funciones que usa.
- Mientras tanto, la función nueva debe seguir sirviendo a la página anterior.

**Compatibilidad agregada:**
- La página nueva envía `protocolo_alta: 2`.
- Solo a ella se le exige confirmar «otra división» (`PCI_DIVISION_REQUIERE_CONFIRMACION`).
- La página anterior no sabe pedir esa confirmación, así que conserva el comportamiento previo.
- Los PCI duplicados siguen bloqueados para ambas: comprobación previa, RPC e índice único.
- Regresión en `pci-multipci-edge.test.mjs`.

**El trabajo en la página anterior no se pierde:** se guarda en `pci_proposals` mediante `pci-access`, que no cambia. La versión nueva solo lee esa tabla, y la incorporación toma su contenido vigente en el momento en que la escuela la acepta.

**Decisión pendiente:**
- Control de altas (`PCI_RELEASE_ENFORCED`): en este código queda activo salvo que el secreto valga `0`.
- Activo: solo las escuelas habilitadas como piloto desde el panel general, y sin cambios en su trabajo anterior desde la revisión, pueden crear PCI.
- En cualquier caso, crear PCI sigue reservado a la conducción (clave DIR) y a la administración.

## Bloque 12 · PDF del Mapa de la Oferta

- Botón «Imprimir Mapa de la Oferta» en «1 · Constructor curricular» → vista previa → Imprimir / Guardar como PDF.
- Verificado en Media (Oxford, Ciencias Sociales y Humanidades) y en Técnica (Computación, sintético): mapa completo en A4 apaisado, con título, niveles, cuatrimestres y todas las filas.
- **Defecto corregido:** el PDF agregaba 2 hojas en blanco al final. El resto de la página quedaba solo invisible y seguía ocupando lugar. Se agregó en `runtime-v2.js` una regla exclusivamente de impresión del mapa (`body.print-map-mode`), que no cambia la pantalla ni toca vendor. Ahora se imprime 1 hoja.
- Regresión: `validar-navegador-real` genera el PDF del mapa en cada recorrido y exige que no sobren hojas (`pdf-mapa`). Así también lo verifica el barrido de escuelas reales.
- BA +15 no se verificó en esta etapa.
- **Barrido real con PDF del mapa** (CI [48564660779](https://github.com/sebastiangiampani-create/Matriz-PCI-Completa/actions/runs/48564660779)):
  - 57/57 escuelas validables OK, con el PDF del Mapa de la Oferta en 1 hoja y sin hojas sobrantes en cada una.
  - Los 6 flujos de CI en verde.
  - Una corrida intermedia mostró una diferencia de `bagYear` (año seleccionado en el panel de contenidos, estado de pantalla, no contenido). Se debía a que el validador recargaba en el Constructor después del PDF. Ahora vuelve a la vista del recorrido.

## Bloque 13 · Control de altas apagado por defecto

- Decisión de Sebastián: la conducción de cada escuela (clave DIR) crea sus PCI, sin habilitación central.
- La carga del secreto `PCI_RELEASE_ENFORCED=0` desde el celular no pudo confirmarse. Por eso el valor por defecto vuelve a ser el previo a esta rama: el control solo se enciende con `PCI_RELEASE_ENFORCED='1'`. No hace falta configurar nada en Supabase.
- Crear PCI sigue reservado a la conducción y a la administración. Los duplicados siguen bloqueados por la comprobación previa, la RPC y el índice único.
- Regresión agregada en `pci-multipci-edge.test.mjs`: sin secreto o con `0`, crea; con `1`, aplica el control.

## Bloque 14 · Publicación en Supabase (autorizada por Sebastián, 2026-12-10)

1. **Respaldo:** `docs/respaldos/pci-multipci-v8-produccion-20261124.ts.txt` es una copia exacta de la función que estaba publicada (versión 8, del 24 de noviembre). Sirve para volver atrás si hiciera falta.
2. **Migración `pci_unico_vigente_v1`** aplicada en producción. Es el mismo SQL de `supabase/migrations/20261209233000_pci_unico_vigente_v1.sql`; solo se abreviaron los comentarios iniciales.
   - La comprobación previa no encontró duplicados.
   - Se creó el índice `pcis_unico_vigente_v1`.
   - Se crearon `pci_collab_list_conflict_backups_v1` y `pci_workspace_create_pci_confirmed_v1`, ejecutables solo por service_role.
   - Una prueba de lectura de la nueva función respondió bien.
   - Siguen los 7 PCI; no se modificaron filas.
3. **Función `pci-multipci`, versión 9:**
   - Publicada con el flujo `publicar-pci-multipci.yml` (Supabase CLI y `SUPABASE_ACCESS_TOKEN`), con `--no-verify-jwt` como la versión anterior.
   - Se descargó lo publicado y es **idéntico** al repositorio (sha256 `319840004caa…`).
   - El chequeo de salud devolvió `release_enforced:false`.
   - Conserva todas las acciones de la versión 8 y el mismo formato de guardado y lectura de documentos. Atiende también a la página anterior.
4. **No se tocaron:** `pci-access` (guardado de la versión anterior), `pci_proposals`, las claves ni los permisos.
5. Con esto, el programador puede publicar el sitio desde `main` en cualquier momento.

**Cómo volver atrás:** publicar el respaldo de la versión 8. La migración no requiere reversión para la versión anterior: solo agrega un índice y dos funciones.
