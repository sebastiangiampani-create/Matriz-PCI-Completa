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
| `src/homologacion/generar-tabla.mjs` | Generación y actualización de la tabla; nunca aprueba ni pisa entradas existentes |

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
| `sin-correspondencia` | ninguno | recuperable, con el original íntegro |
| `incompatible-estructural` | ninguno | recuperable, con el motivo |
| `dato-corrupto` | ninguno | se conserva el valor original para revisión |
| `pendiente` | ninguno | sin decisión |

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
```

`prepararContratoEquivalencias` (rama de transferencia) acepta este módulo como `adapter` sin cambios. Comprobado en `tests/homologacion-equivalencias.test.mjs` con la variable `CONTRATO_TRANSFERENCIA` apuntando al componente de esa rama.

## Estado de la tabla al 09/12/2026

| Concepto | Cantidad |
|---|---|
| Entradas (área real · año · contenido) | 678 |
| Contenidos históricos distintos | 366 |
| Propuestas técnicas sin aprobar | 221 (194 `equivalente` por inclusión literal, 21 `incompatible-estructural`, 6 `dato-corrupto`) |
| Pendientes de análisis | 457 |
| Aprobadas | 0 |
| Fuera de ámbito (Técnica 82, Tutoría 43) | 125 |

Las 194 propuestas por inclusión literal corresponden a contenidos históricos que el diseño nuevo integró en un contenido más amplio (por ejemplo, "Texturas táctiles." dentro de "Texturas visuales/ópticas. Texturas táctiles."). Cada una indica `alcance: "destino-mas-amplio"`. El equipo de área define si el contenido histórico basta para dar por trabajado el destino o si la cobertura es parcial.

## Regeneración

```bash
node src/homologacion/generar-tabla.mjs
node --test tests/homologacion-equivalencias.test.mjs
```
