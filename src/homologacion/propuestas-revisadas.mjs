/**
 * Propuestas de revisión curricular caso por caso, para entradas que el
 * análisis estructural no resuelve. Son PROPUESTAS: no tienen efecto en el
 * motor hasta que el equipo de área las apruebe en la tabla.
 * Clave: mappingKey(área real, año de ubicación, ID histórico).
 */
import { mappingKey } from '../integracion-curricular/homologaciones.js';

const fuente = { documento: 'Catálogo FG Secundaria Aprende V2 (fg-sec-aprende-v2/1) cotejado con la Matriz PCI histórica' };
const propuestas = {};
const DIGITALIZACION = ' El texto difiere solo por errores de digitalización del documento fuente.';

/**
 * Registra la propuesta para cada año de ubicación. Si el año de ubicación
 * difiere del año del destino, la decisión pasa a equivalente-otro-anio
 * (o conserva equivalente-parcial con anioDestino).
 */
function agregar(area, years, matrixId, { anio, base }) {
  for (const year of years) {
    const p = { ...base, fuente };
    if (p.decision !== 'pendiente' && anio !== year) {
      if (p.decision !== 'equivalente-parcial') p.decision = 'equivalente-otro-anio';
      p.anioDestino = anio;
      p.fundamento = p.fundamento + ' En la ubicación histórica (' + year + '.º) corresponde al contenido V2 de ' + anio + '.º año.';
    }
    propuestas[mappingKey(area, year, matrixId)] = p;
  }
}
const sinPropuesta = (area, years, matrixId, nota) =>
  agregar(area, years, matrixId, { anio: 0, base: { decision: 'pendiente', referenceIds: [], nota } });

// ── Ciencias Naturales ────────────────────────────────────────────────
agregar('Ciencias Naturales', [1, 3, 5], 'c1091', { anio: 5, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:f2bb6f9f1254e2c1', 'fgv103:d058ff0a1e819f03', 'fgv103:138c860f6253bf58'],
  fundamento: 'Las tres oraciones del contenido histórico son, cada una, un contenido V2 de Química (historia de la química, modelo atómico actual, tabla periódica y distribución electrónica). Se descarta el contenido V2 ampliado sobre la historia de la química (alquimistas, Lavoisier), que excede el alcance histórico.'
} });
agregar('Ciencias Naturales', [3, 5], 'c1085', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:65d770b7e4d45394'],
  fundamento: 'Mismo contenido: expresiones físicas de la concentración (% m/m, % m/V, % V/V, ppm).' + DIGITALIZACION
} });
agregar('Ciencias Naturales', [3, 5], 'c1098', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:c766d347aebfa638'],
  fundamento: 'Mismo contenido: fuerzas intermoleculares de London, dipolo-dipolo y puente de hidrógeno. Solo difiere la separación de «dipolo dipolo».'
} });
agregar('Ciencias Naturales', [5], 'c1140', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:a7e5698d2466f341'],
  fundamento: 'Mismo contenido: procesos químicos naturales y antropogénicos con incidencia ambiental (óxidos de azufre y nitrógeno, lluvia ácida, CFC y capa de ozono).' + DIGITALIZACION
} });
agregar('Ciencias Naturales', [2, 3], 'c673', { anio: 3, base: {
  decision: 'equivalente-parcial', referenceIds: ['fgv103:c7a6b876bacfe1d6'],
  fundamento: 'El contenido histórico es el encabezado «Propiedades fisicoquímicas del agua:», que en el V2 de Físico-Química 3.º introduce «Densidad». Por sí solo no acredita el destino: la cobertura completa depende de «Densidad.» (c674).'
} });
agregar('Ciencias Naturales', [3, 5], 'c669', { anio: 3, base: {
  decision: 'equivalente-parcial', referenceIds: ['fgv103:837b7e2ce3aef089'],
  fundamento: 'El contenido histórico es el encabezado «Reacciones químicas involucradas en procesos del ambiente:», incluido al final del contenido V2 de Físico-Química 3.º junto con la noción de reacción química. No acredita el destino completo.'
} });
sinPropuesta('Ciencias Naturales', [1, 4], 'c630',
  'Sin equivalente directo. En el V2, Física de 4.º conserva solo el encabezado «Energía potencial gravitatoria» y Físico-Química de 3.º trae «Campo gravitatorio como interacción a distancia», de otra materia. El equipo debe decidir entre sin-correspondencia o un traslado entre materias, que el contrato vigente no admite.');

// ── Artes ─────────────────────────────────────────────────────────────
agregar('Artes', [1], 'c63', { anio: 4, base: {
  decision: 'equivalente', referenceIds: ['fgv103:576c6edf6686f3af'],
  fundamento: 'Mismo contenido de Artes Visuales (Apreciación): el/la artista latinoamericano/a y el compromiso político-social. Solo difiere la separación de «político social».'
} });
agregar('Artes', [1], 'c75', { anio: 1, base: {
  decision: 'equivalente', referenceIds: ['fgv103:555be62dc7534f42'],
  fundamento: 'Mismo contenido de Música: posibilidades de los recursos vocales, tonales y de percusión corporal de los géneros abordados. «fonales» en el histórico es un error de digitalización de «tonales».'
} });
sinPropuesta('Artes', [1], 'c73',
  'El texto histórico es el subeje V2 «Acceso a la práctica instrumental…», que en el V2 agrupa contenidos de Música de 1.º y no es un contenido en sí. El equipo debe decidir qué contenidos del subeje representa o declararlo sin-correspondencia.');
sinPropuesta('Artes', [1, 2], 'c86',
  'El texto histórico es el subeje V2 «Acceso a la práctica instrumental…», que agrupa contenidos de Música y no es un contenido en sí. Requiere decisión del equipo.');

// ── Ciencias Sociales ─────────────────────────────────────────────────
agregar('Ciencias Sociales', [1, 2, 4, 5], 'c612', { anio: 5, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:e413252be2460fe7', 'fgv103:e526fe8d347f99df', 'fgv103:7cf25ac4c44d079e'],
  fundamento: 'Filosofía 5.º, subeje «La existencia humana»: el V2 separó el contenido histórico en tres contenidos (lo humano y sus concepciones; la dimensión corpórea; la reflexión sobre la propia existencia).'
} });
agregar('Ciencias Sociales', [1, 2, 3, 5], 'c613', { anio: 5, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:77b382d789afad9c', 'fgv103:be9238c29307fa16', 'fgv103:d9d3707e14fa472c'],
  fundamento: 'Filosofía 5.º, subeje «El conocimiento y la ciencia»: el V2 separó el contenido histórico en tres contenidos (posibilidad, fuentes y alcances; distintas concepciones; verdad, conocimiento y enfoques epistemológicos).'
} });
agregar('Ciencias Sociales', [1, 2], 'c811', { anio: 1, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:21db9c92fea8c4b7', 'fgv103:d3a2b71fc662d3a3'],
  fundamento: 'Historia 1.º, «Los Estados en la Tardo Antigüedad»: el V2 separó el contenido en el Imperio romano de Oriente y los reinos romano-germánicos, y el imperio carolingio.'
} });
agregar('Ciencias Sociales', [4, 5], 'c802', { anio: 4, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:4a555a430cd4818d', 'fgv103:e181e9c8ec62d435', 'fgv103:823ca34b3e59c809'],
  fundamento: 'Geografía 4.º, «Espacios urbanos y procesos productivos en la Argentina»: el V2 separó los grandes aglomerados, las ciudades intermedias y las ciudades pequeñas y pueblos.' + DIGITALIZACION
} });
sinPropuesta('Ciencias Sociales', [1, 2], 'c734',
  'El V2 de Formación Ética y Ciudadana 2.º formula una expectativa de logro afín («Utiliza herramientas vinculadas a la negociación y el diálogo…»), pero no incluye la mediación ni tiene la forma de contenido. Requiere decisión del equipo.');
sinPropuesta('Ciencias Sociales', [1, 3], 'c735',
  'Sin contenido V2 sobre convivencia y conflicto en el grupo de pares, la escuela y la comunidad. Candidato a sin-correspondencia (recuperable).');
sinPropuesta('Ciencias Sociales', [2, 3, 4], 'c757',
  'Sin contenido V2 sobre marcadores identitarios y representaciones de la niñez y la adolescencia. Candidato a sin-correspondencia (recuperable).');

// ── Educación Física ──────────────────────────────────────────────────
agregar('Educación Física', [5], 'c567', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:c7f139d0bd263f14'],
  fundamento: 'Mismo contenido de Deportes abiertos: principios tácticos de conservación, progresión y finalización.' + DIGITALIZACION
} });
agregar('Educación Física', [4], 'c567', { anio: 4, base: {
  decision: 'equivalente-parcial', referenceIds: ['fgv103:8462a616bdb5d92c'],
  fundamento: 'En 4.º el V2 agrega a los principios tácticos de conservación, progresión y finalización los principios tácticos defensivos. Cobertura parcial.'
} });
sinPropuesta('Educación Física', [1], 'c445',
  'El texto histórico «El cuerpo y el medio social» es un subnúcleo que en el V2 encabeza varios contenidos; no es un contenido en sí. Requiere decisión del equipo.');
sinPropuesta('Educación Física', [1], 'c500',
  'El V2 solo trae «Reglas, normas y valores. Juego limpio.» en 4.º y 5.º, con alcance mayor. Requiere decisión del equipo sobre año y cobertura.');

// ── Lengua y Literatura ───────────────────────────────────────────────
agregar('Lengua y Literatura', [1, 2, 3, 4], 'c880', { anio: 2, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:bcb0add34eec93da', 'fgv103:ce31836ce5a997e7'],
  fundamento: 'Contextos de estudio, 2.º: el contenido histórico une, sin punto, dos contenidos V2: lectura y comentario de textos expositivos, y producción de escritos personales de trabajo para registrar información.'
} });
agregar('Lengua y Literatura', [1, 2, 3, 4], 'c897', { anio: 3, base: {
  decision: 'equivalente', referenceIds: ['fgv103:9691883a244be698'],
  fundamento: 'Contextos de estudio, 3.º: el V2 tomó la primera parte del texto histórico como subeje («Producción de breves escritos de trabajo personales para reelaborar información») y dejó como contenido la enumeración (esquemas, redes conceptuales, cuadros y resúmenes).'
} });
agregar('Lengua y Literatura', [2, 3, 4], 'c903', { anio: 4, base: {
  decision: 'equivalente', referenceIds: ['fgv103:f70ae985279ba043'],
  fundamento: 'Literatura, 4.º: mismo contenido y mismo subeje que el histórico (énfasis en literatura latinoamericana).' + DIGITALIZACION
} });
agregar('Lengua y Literatura', [5], 'c903', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:6410348bd765d172'],
  fundamento: 'Literatura, 5.º: el V2 repite el mismo contenido con énfasis en literatura argentina; el histórico indicaba énfasis latinoamericano. El equipo confirma si el cambio de corpus afecta la equivalencia.' + DIGITALIZACION
} });

// ── Lenguas Adicionales ───────────────────────────────────────────────
sinPropuesta('Lenguas Adicionales', [1, 2, 4, 5], 'c930',
  'El V2 conserva los géneros textuales («diálogos, monólogos, presentaciones con apoyo visual») pero no la oración «Producción oral de textos descriptivos y directivos». Requiere decisión del equipo.');
for (const [id, years] of [['c933', [1, 4]], ['c950', [1, 2]], ['c967', [1, 3]], ['c985', [1, 4]], ['c1003', [1, 5]]])
  sinPropuesta('Lenguas Adicionales', years, id,
    '«Aspectos lingüísticos» es el encabezado de un eje de reflexión sobre el lenguaje y no un contenido. Su alcance depende de lo que la escuela trabajó debajo.');

// ── Matemática ────────────────────────────────────────────────────────
agregar('Matemática', [4, 5], 'c1061', { anio: 4, base: {
  decision: 'equivalente', referenceIds: ['fgv103:fba4c1882eb3b08d'],
  fundamento: 'Funciones y álgebra, 4.º: modelización con funciones y = k/g(x) con g(x) lineal y asíntotas; mismo contenido.' + DIGITALIZACION
} });
sinPropuesta('Matemática', [3, 4], 'c1059',
  'Sin contenido V2 de factorización y teorema del resto. Candidato a sin-correspondencia (recuperable).');

export const PROPUESTAS_REVISADAS = Object.freeze(propuestas);
