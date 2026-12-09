# Contrato de equivalencias FG Media · `pci-equivalencias-fg/1`

Rama de homologación: `homologacion/equivalencias-fg-20261209`. Rama de transferencia: `fix/continuidad-curricular-20261209`.

## Responsabilidades

| Rama | Rutas exclusivas |
|---|---|
| Homologación | `docs/CONTRATO-EQUIVALENCIAS.md`, `data/homologacion/`, `src/homologacion/`, `tests/homologacion-*.test.mjs` |
| Transferencia | `src/migracion/`, `src/aplicacion-v2/`, `supabase/`, Edge Functions, `docs/INTEGRACION-CONTRATO-TRANSFERENCIA.md` |

Ninguna rama modifica `main`, escribe en producción, cambia identificadores ni altera la estética.

## Archivos

| Archivo | Contenido |
|---|---|
| `data/homologacion/equivalencias-fg-v1.json` | Tabla de equivalencias de FG Media |
| `data/homologacion/inventario-uso-20261209.json` | Uso de cada contenido histórico por área del agrupamiento y año (cantidad de escuelas) |
| `data/homologacion/fuera-de-ambito-fg-media.json` | IDs de los catálogos de Técnica y Tutoría ubicados en matrices de Media |
| `src/homologacion/equivalencias.mjs` | Validador y adaptador |
| `src/homologacion/analisis.mjs` | Análisis estructural por identidad de oraciones y conjuntos de cobertura |
| `src/homologacion/propuestas-revisadas.mjs` | Propuestas de revisión curricular caso por caso |
| `src/homologacion/generar-tabla.mjs` | Generación de la tabla FG Media; nunca aprueba ni pisa entradas con intervención humana |
| `data/homologacion/equivalencias-tutoria-v1.json` | Tabla independiente de Tutoría (`pci-equivalencias-ambito/1`) |
| `data/homologacion/equivalencias-tecnica-v1.json` | Tabla independiente del banco técnico (`pci-equivalencias-ambito/1`) |
| `src/homologacion/equivalencias-ambitos.mjs` | Validador y adaptador de las tablas de Tutoría y Técnica |
| `src/homologacion/generar-tablas-ambito.mjs` | Generación de las tablas de Tutoría y Técnica |

## Estructura

```json
{
  "schema": "pci-equivalencias-fg/1",
  "ambito": "fg-media",
  "catalogoHistorico": { "version": "matriz-pci/1", "sha256": "<64 hex>" },
  "catalogoV2": { "version": "fg-sec-aprende-v2/1", "sha256": "<64 hex>" },
  "inventario": "data/homologacion/inventario-uso-20261209.json",
  "entradas": {
    "[\"Ciencias Naturales\",1,\"c188\"]": {
      "area": "Ciencias Naturales",
      "year": 1,
      "matrixId": "c188",
      "areasAgrupamiento": ["Ciencias Naturales"],
      "decision": "equivalente",
      "referenceIds": ["fgv103:…"],
      "fundamento": "Mismo saber y alcance en el diseño vigente.",
      "fuente": { "documento": "Diseño curricular…", "ubicacion": "p. 00" },
      "revision": { "estado": "aprobada", "equipo": "Equipo de Ciencias Naturales", "fecha": "2026-12-15" },
      "uso": { "escuelas": 21 },
      "historico": { "materia": "…", "eje": "…", "texto": "…" },
      "candidatos": [{ "id": "fgv103:…", "origen": "sugerencia-del-motor", "texto": "…" }],
      "estadoMotor": "proposed-single"
    }
  }
}
```

### Clave

`mappingKey(area, year, matrixId)` de `src/integracion-curricular/homologaciones.js`.

- `area`: área curricular **real** del contenido según el catálogo histórico. Si el ID no existe en el catálogo, el área del agrupamiento.
- `areasAgrupamiento`: áreas de los agrupamientos donde las escuelas lo ubicaron. Es informativo.
- `year`: año del agrupamiento donde se ubicó el contenido. El catálogo histórico no asigna año propio.

### Decisiones

| Decisión | Destinos | Tratamiento |
|---|---|---|
| `equivalente` | exactamente 1 | transfiere |
| `desagregado` | 2 o más | transfiere a todos |
| `equivalente-otro-anio` | 1 o más, con `anioDestino` | no entra en `approvedMappings`; se expone por separado |
| `equivalente-parcial` | 1 o más; `anioDestino` si es otro año; `destinosCompletos` opcional | **no acredita cobertura completa**; se expone por `equivalenciasParciales` |
| `sin-correspondencia` | ninguno | recuperable, con el original íntegro |
| `incompatible-estructural` | ninguno | recuperable, con el motivo |
| `dato-corrupto` | ninguno | se conserva el valor original para revisión |
| `pendiente` | ninguno | sin decisión |

### Cobertura parcial y conjuntos

`equivalente-parcial` se usa cuando el contenido V2 es más amplio que el histórico: todas las oraciones del histórico figuran en el destino, pero el destino agrega otras. Una escuela que trabajó ese contenido histórico no cubre por eso el destino completo.

- El motor no debe acreditar cobertura completa de esos destinos.
- Si `destinosCompletos` está presente, solo esos destinos se acreditan completos.
- `conjuntosDeCobertura(tabla, { matrixRows, v2FgRows })` devuelve los destinos que quedan completos cuando el **mismo PCI** tiene ubicados todos sus componentes históricos aprobados: `{ destino, anio, componentes: [claves], regla: "todos-los-componentes-en-el-mismo-pci" }`. Se calcula solo con entradas aprobadas.

### Estados de revisión

`pendiente`, `propuesta`, `aprobada`, `rechazada`. Solo `aprobada` tiene efecto en el motor. Las propuestas técnicas llevan `revision.autor` y no tienen efecto.

## Reglas

1. Solo `equivalente` y `desagregado` aprobados llegan al motor, mediante `aEquivalenciasAprobadas(tabla)`. Cada objeto incluye `status: "approved"`, `area`, `year`, `matrixId`, `referenceIds`, `referenceVersion`, `reason` (fundamento) y `reviewer` (equipo revisor).
2. Ninguna equivalencia se aprueba por similitud de texto. Los candidatos y el puntaje léxico solo ordenan la revisión.
3. Toda aprobación exige fundamento de 10 o más caracteres, fuente curricular, equipo revisor humano y fecha `AAAA-MM-DD`. Se rechazan las firmas de asistentes o procesos automáticos.
4. Cada aprobación transferible se contrasta con `matchMatrixToV2Fg`, la misma función del motor: mismo año, área, materia y versión. Un destino inválido anula la entrada completa.
5. Las huellas se calculan sobre los catálogos **completos** de `loadMatrixContents` y `loadV2Fg`. Un catálogo filtrado, como el del navegador para una orientación, no valida.
6. Serialización para la huella: filas ordenadas por `id` (comparación de cadenas `en`), claves de cada objeto ordenadas recursivamente, `JSON.stringify` sin espacios y SHA-256 hexadecimal en minúsculas sobre UTF-8 (`huellaCatalogo`).
7. Si cambia cualquiera de las dos huellas, la tabla completa queda inválida y requiere nueva revisión.
8. Las decisiones negativas (`sin-correspondencia`, `incompatible-estructural`, `dato-corrupto`) requieren revisión aprobada para bloquear la homologación automática. Salen por `contenidosNoTransferibles(tabla)`. El original se conserva siempre.
9. `equivalente-otro-anio` registra `anioDestino` explícito, distinto del año de ubicación. Cada destino debe ser de ese año, la misma área y la misma materia. Nunca se reutiliza una aprobación de otro año.
10. Un ID inexistente en el catálogo histórico solo admite `dato-corrupto` o `pendiente`.
11. Los catálogos de Media, Técnica, Tutoría y BA +15 son independientes. Esta tabla es solo `fg-media`.
12. El generador conserva siempre las entradas existentes y nunca aprueba.

## Interfaz

```js
import { validarTabla, aEquivalenciasAprobadas, contenidosNoTransferibles, equivalenciasOtroAnio }
  from '../homologacion/equivalencias.mjs';

await validarTabla(tabla, { matrixRows, v2FgRows });   // lanza error si es inválida
const approvedMappings = aEquivalenciasAprobadas(tabla);
const recuperables = contenidosNoTransferibles(tabla);
const otroAnio = equivalenciasOtroAnio(tabla);
const parciales = equivalenciasParciales(tabla);                 // nunca cobertura completa
const conjuntos = conjuntosDeCobertura(tabla, { matrixRows, v2FgRows });
```

Una decisión aprobada que el motor no reconozca debe bloquear la transferencia, nunca ignorarse en silencio.

`prepararContratoEquivalencias` (rama de transferencia) acepta este módulo como `adapter` sin cambios. Comprobado en `tests/homologacion-equivalencias.test.mjs` con la variable `CONTRATO_TRANSFERENCIA` apuntando al componente de esa rama.

## Análisis aplicado

Las propuestas surgen de **identidad de oraciones**, no de similitud. Una oración histórica se vincula con un destino solo si el destino contiene exactamente la misma oración (sin distinguir tildes, mayúsculas, puntuación ni espacios), en la misma área y materia, y en un único contenido de ese año.

- Se prefiere el año de ubicación histórica. Si no, debe existir un único año posible; si hay varios, la entrada queda pendiente.
- Las oraciones que terminan en «:» encabezan enumeraciones y no cuentan como contenido.
- La extracción del documento V2 a veces pegó al texto, sin punto, el encabezado del subeje o dos contenidos consecutivos. Se reconoce solo si el texto V2 se segmenta **exactamente** en oraciones y encabezados de la Matriz histórica de la misma materia.
- Los casos que este análisis no resuelve se revisan uno a uno en `src/homologacion/propuestas-revisadas.mjs`.
- Toda propuesta lleva `revision.estado: "propuesta"` y `revision.autor` que comienza con «Claude ·». No tiene efecto en el motor hasta la aprobación de un equipo humano.
- Cada una de las 568 propuestas de FG Media pasa la validación del motor si se aprueba tal como está.

## Estado de la tabla FG Media al 09/12/2026

| Área | equivalente | desagregado | otro año | parcial | incompatible | dato corrupto | pendiente | Total |
|---|---|---|---|---|---|---|---|---|
| Artes | 6 | 2 | 5 | 20 | 21 | 0 | 3 | 57 |
| Ciencias Naturales | 16 | 8 | 18 | 157 | 0 | 4 | 2 | 205 |
| Ciencias Sociales | 0 | 31 | 48 | 13 | 0 | 1 | 7 | 100 |
| Educación Física | 5 | 0 | 15 | 73 | 0 | 0 | 2 | 95 |
| Lengua y Literatura | 3 | 7 | 25 | 24 | 0 | 1 | 0 | 60 |
| Lenguas Adicionales | 3 | 19 | 32 | 19 | 0 | 0 | 14 | 87 |
| Matemática | 1 | 10 | 19 | 11 | 0 | 0 | 2 | 43 |
| Tecnologías | 7 | 0 | 0 | 24 | 0 | 0 | 0 | 31 |
| **Total** | **41** | **77** | **162** | **341** | **21** | **6** | **30** | **678** |

Ninguna entrada está aprobada. Las 648 propuestas pasan la validación del motor si se aprueban tal como están. Las 341 parciales (166 hacia otro año) suman 1.051 asignaciones; si se aprobaran todas, 80 destinos V2 podrían completarse por conjunto de componentes. Las 30 pendientes tienen una nota con la decisión que debe tomar el equipo (encabezados guardados como contenido, contenidos sin destino V2 y traslados entre materias).

### Criterio de año

Cuando el mismo texto figura en varios años del V2 y ninguno coincide con la ubicación histórica, se propone, en este orden: el año cuyo destino pertenece al mismo subeje que el contenido histórico; si no, el único año más próximo. Con empate, la entrada queda pendiente. El fundamento de cada propuesta indica el criterio usado.

## Tablas independientes de Tutoría y Técnica

Esquema `pci-equivalencias-ambito/1`: mismas decisiones, estados y reglas de aprobación humana. Cada tabla declara `catalogoHistorico` (propio del ámbito) y `catalogoDestino` (FG V2 completo), con sus huellas.

| Tabla | Entradas | Propuestas | Pendientes | Alcance |
|---|---|---|---|---|
| Tutoría | 43 | 22 (11 equivalentes, 10 a otro año, 1 parcial) | 21 | Tutoría de matrices de Media hacia Tutoría del catálogo FG V2 |
| Técnica | 82 | 2 parciales | 80 | Banco técnico ubicado en matrices de Media hacia FG V2 de Media |

- En Tutoría se marcan las ubicaciones fuera de los años que habilitaba el catálogo histórico (1.º y 2.º).
- En PCI de Técnica el motor conserva cada contenido por identidad de fila fuente (`tec-atom:<especialidad>:<id>:<año>`) y no usa esta tabla. Los 80 pendientes no tienen ninguna oración igual en FG Media: la ausencia de texto igual no prueba falta de correspondencia, y cada equipo decide.
- BA +15 no traslada históricos (regla vigente) y no tiene tabla.

## Regeneración

```bash
node src/homologacion/generar-tabla.mjs
node src/homologacion/generar-tablas-ambito.mjs
node --test tests/homologacion-equivalencias.test.mjs tests/homologacion-ambitos.test.mjs
```
