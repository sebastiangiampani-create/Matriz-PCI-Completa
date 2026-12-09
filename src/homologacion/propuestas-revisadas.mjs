/**
 * Propuestas de revisión curricular caso por caso, para entradas que el
 * análisis estructural no resuelve. Son PROPUESTAS: no tienen efecto en el
 * motor hasta que el equipo de área las apruebe en la tabla.
 * Clave: mappingKey(área real, año de ubicación, ID histórico).
 */
import { mappingKey } from '../integracion-curricular/homologaciones.js';

const N = 'Ciencias Naturales';
const fuenteNES = { documento: 'Catálogo FG Secundaria Aprende V2 (fg-sec-aprende-v2/1) cotejado con la Matriz PCI histórica' };
const propuestas = {};
const agregar = (area, years, matrixId, datos) => {
  for (const year of years) {
    const destinoAnio = datos.anio;
    const otro = destinoAnio !== year;
    const p = { ...datos.base, fuente: fuenteNES };
    if (otro && p.decision !== 'pendiente') {
      p.decision = p.decision === 'equivalente-parcial' ? 'equivalente-parcial' : 'equivalente-otro-anio';
      p.anioDestino = destinoAnio;
      p.fundamento = p.fundamento + ' En la ubicación histórica (' + year + '.º) corresponde al contenido V2 de ' + destinoAnio + '.º año.';
    }
    propuestas[mappingKey(area, year, matrixId)] = p;
  }
};

// Ciencias Naturales · Química 5.º: el V2 separó en tres contenidos las tres oraciones del histórico.
agregar(N, [1, 3, 5], 'c1091', { anio: 5, base: {
  decision: 'desagregado',
  referenceIds: ['fgv103:f2bb6f9f1254e2c1', 'fgv103:d058ff0a1e819f03', 'fgv103:138c860f6253bf58'],
  fundamento: 'Las tres oraciones del contenido histórico son, cada una, un contenido V2 de Química (historia de la química, modelo atómico actual, tabla periódica y distribución electrónica). Se descarta el contenido V2 ampliado sobre la historia de la química (alquimistas, Lavoisier), que excede el alcance histórico.'
} });

// Diferencias de digitalización del documento fuente, sin cambio de saber.
agregar(N, [3, 5], 'c1085', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:65d770b7e4d45394'],
  fundamento: 'Mismo contenido: expresiones físicas de la concentración (% m/m, % m/V, % V/V, ppm). El texto V2 difiere solo por errores de digitalización del documento («% mN», «% VN»).'
} });
agregar(N, [3, 5], 'c1098', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:c766d347aebfa638'],
  fundamento: 'Mismo contenido: fuerzas intermoleculares de London, dipolo-dipolo y puente de hidrógeno. Solo difiere la separación de «dipolo dipolo».'
} });
agregar(N, [5], 'c1140', { anio: 5, base: {
  decision: 'equivalente', referenceIds: ['fgv103:a7e5698d2466f341'],
  fundamento: 'Mismo contenido: procesos químicos naturales y antropogénicos con incidencia ambiental (óxidos de azufre y nitrógeno, lluvia ácida, CFC y capa de ozono). El texto histórico tiene errores de digitalización en las fórmulas (SO2, NOx, CO2).'
} });

// Sin propuesta: requiere decisión del equipo de área.
agregar(N, [1, 4], 'c630', { anio: 0, base: {
  decision: 'pendiente', referenceIds: [],
  nota: 'Sin equivalente directo. En el V2, Física de 4.º conserva solo el encabezado «Energía potencial gravitatoria» y Físico-Química de 3.º trae «Campo gravitatorio como interacción a distancia», de otra materia. El equipo debe decidir entre sin-correspondencia o un traslado entre materias, que el contrato vigente no admite.'
} });

export const PROPUESTAS_REVISADAS = Object.freeze(propuestas);
