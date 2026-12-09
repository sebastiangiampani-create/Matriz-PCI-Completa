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
