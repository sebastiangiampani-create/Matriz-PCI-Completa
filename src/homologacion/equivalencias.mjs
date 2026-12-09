/**
 * Contrato común de equivalencias FG Media (pci-equivalencias-fg/1).
 * Ver docs/CONTRATO-EQUIVALENCIAS.md.
 *
 * Este módulo valida la tabla y la traduce al formato que ya consume el
 * motor (approvedMappings). No guarda, no aprueba, no usa similitud léxica
 * y no modifica identificadores. Funciona en navegador y en Node 22.
 */
import { mappingKey } from '../integracion-curricular/homologaciones.js';
import { matchMatrixToV2Fg } from '../integracion-curricular/catalogos.js';
import { conjuntosPorOraciones } from './analisis.mjs';

export const ESQUEMA = 'pci-equivalencias-fg/1';
export const AMBITO = 'fg-media';
export const VERSION_CATALOGO_HISTORICO = 'matriz-pci/1';
export const VERSION_CATALOGO_V2 = 'fg-sec-aprende-v2/1';
export const DECISIONES_TRANSFERIBLES = Object.freeze(['equivalente', 'desagregado']);
export const DECISIONES_NO_TRANSFERIBLES = Object.freeze(['sin-correspondencia', 'incompatible-estructural', 'dato-corrupto']);
export const DECISIONES = Object.freeze([...DECISIONES_TRANSFERIBLES, 'equivalente-otro-anio',
  'equivalente-parcial', ...DECISIONES_NO_TRANSFERIBLES, 'pendiente']);
export const ESTADOS_REVISION = Object.freeze(['pendiente', 'propuesta', 'aprobada', 'rechazada']);

const objeto = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const lista = v => Array.isArray(v) ? v : [];
const texto = v => typeof v === 'string' ? v.trim() : '';
const copiar = v => JSON.parse(JSON.stringify(v));
const norm = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS_MATERIA = new Map([
  ['lengua adicional', 'lenguas adicionales'],
  ['formacion etica ciudadana', 'formacion etica y ciudadana'],
  ['tecnologia de la informacion', 'tecnologias de la informacion'],
  ['educacion artistica artes visuales', 'artes visuales']
]);
const claveMateria = v => ALIAS_MATERIA.get(norm(v)) || norm(v);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
// Una aprobación pedagógica la firma un equipo humano, nunca un asistente o proceso.
const REVISOR_AUTOMATICO = /\b(claude|chatgpt|gpt|openai|anthropic|ia|ai|bot|script|autom[aá]tic[oa]s?)\b/i;

function falla(clave, mensaje) {
  throw new Error('Tabla de equivalencias inválida' + (clave ? ' [' + clave + ']' : '') + ': ' + mensaje);
}

/** Serialización determinista: filas ordenadas por id y claves ordenadas. */
export function canonico(filas) {
  const ordenar = dato => Array.isArray(dato) ? dato.map(ordenar)
    : objeto(dato) ? Object.fromEntries(Object.keys(dato).sort().map(k => [k, ordenar(dato[k])])) : dato;
  if (!Array.isArray(filas)) throw new TypeError('El catálogo debe ser una lista.');
  const copia = JSON.parse(JSON.stringify(filas));
  copia.sort((a, b) => String(a?.id).localeCompare(String(b?.id), 'en'));
  return JSON.stringify(ordenar(copia));
}

/** SHA-256 hexadecimal de la serialización canónica del catálogo COMPLETO. */
export async function huellaCatalogo(filas) {
  const datos = new TextEncoder().encode(canonico(filas));
  const resumen = await globalThis.crypto.subtle.digest('SHA-256', datos);
  return [...new Uint8Array(resumen)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const claveEquivalencia = (area, year, matrixId) => mappingKey(area, year, matrixId);

function aprobada(entrada) {
  return entrada?.revision?.estado === 'aprobada';
}

/** Objeto approvedMappings para una entrada transferible aprobada. */
function aMapeo(entrada) {
  return {
    area: entrada.area, year: entrada.year, matrixId: entrada.matrixId, status: 'approved',
    referenceIds: [...entrada.referenceIds], referenceVersion: VERSION_CATALOGO_V2,
    reason: texto(entrada.fundamento), reviewer: texto(entrada.revision.equipo),
    approvedAt: entrada.revision.fecha
  };
}

function validarEncabezado(tabla) {
  if (!objeto(tabla) || tabla.schema !== ESQUEMA) falla(null, 'esquema distinto de ' + ESQUEMA);
  if (tabla.ambito !== AMBITO) falla(null, 'ámbito distinto de ' + AMBITO + '; Técnica, Tutoría y BA +15 usan tablas propias');
  if (!objeto(tabla.catalogoHistorico) || tabla.catalogoHistorico.version !== VERSION_CATALOGO_HISTORICO ||
    !/^[a-f0-9]{64}$/.test(String(tabla.catalogoHistorico.sha256 || '')))
    falla(null, 'catálogo histórico sin versión o huella válida');
  if (!objeto(tabla.catalogoV2) || tabla.catalogoV2.version !== VERSION_CATALOGO_V2 ||
    !/^[a-f0-9]{64}$/.test(String(tabla.catalogoV2.sha256 || '')))
    falla(null, 'catálogo V2 sin versión o huella válida');
  if (!objeto(tabla.entradas)) falla(null, 'faltan las entradas');
}

function validarEntrada(clave, e, { historico, v2 }) {
  if (!objeto(e)) falla(clave, 'entrada sin estructura');
  if (['__proto__', 'constructor', 'prototype'].includes(clave)) falla(clave, 'clave reservada');
  if (!texto(e.area)) falla(clave, 'falta el área');
  if (!Number.isInteger(e.year) || e.year < 1 || e.year > 5) falla(clave, 'año fuera de 1 a 5');
  if (typeof e.matrixId !== 'string' || !e.matrixId) falla(clave, 'falta el ID histórico');
  if (claveEquivalencia(e.area, e.year, e.matrixId) !== clave) falla(clave, 'la clave no coincide con área, año e ID');
  if (!DECISIONES.includes(e.decision)) falla(clave, 'decisión desconocida: ' + e.decision);
  if (!objeto(e.revision) || !ESTADOS_REVISION.includes(e.revision.estado)) falla(clave, 'estado de revisión desconocido');
  if (!Array.isArray(e.referenceIds) || e.referenceIds.some(id => typeof id !== 'string' || !id.trim()) ||
    new Set(e.referenceIds).size !== e.referenceIds.length) falla(clave, 'referenceIds inválidos o repetidos');
  if (e.areasAgrupamiento !== undefined && (!Array.isArray(e.areasAgrupamiento) ||
    e.areasAgrupamiento.some(a => !texto(a)))) falla(clave, 'áreas de agrupamiento inválidas');

  const original = historico.get(e.matrixId);
  // La clave usa el área curricular REAL del contenido, no la del agrupamiento.
  if (original && norm(original.area) !== norm(e.area))
    falla(clave, 'el área de la clave debe ser la del contenido histórico (' + original.area + ')');
  if (!original && !['dato-corrupto', 'pendiente'].includes(e.decision))
    falla(clave, 'un ID inexistente en el catálogo histórico solo admite dato-corrupto o pendiente');

  if (e.decision === 'equivalente' && e.referenceIds.length !== 1)
    falla(clave, 'equivalente requiere exactamente un destino');
  if (e.decision === 'desagregado' && e.referenceIds.length < 2) falla(clave, 'desagregado requiere dos o más destinos');
  if (e.decision === 'equivalente-otro-anio') {
    if (!Number.isInteger(e.anioDestino) || e.anioDestino < 1 || e.anioDestino > 5 || e.anioDestino === e.year)
      falla(clave, 'equivalente-otro-anio requiere anioDestino explícito y distinto del año de ubicación');
    if (!e.referenceIds.length) falla(clave, 'equivalente-otro-anio requiere destinos');
  } else if (e.decision === 'equivalente-parcial') {
    if (!e.referenceIds.length) falla(clave, 'equivalente-parcial requiere destinos');
    if (e.anioDestino !== undefined && (!Number.isInteger(e.anioDestino) || e.anioDestino < 1 ||
      e.anioDestino > 5 || e.anioDestino === e.year))
      falla(clave, 'anioDestino de equivalente-parcial debe omitirse o ser otro año de 1 a 5');
    if (e.destinosCompletos !== undefined && (!Array.isArray(e.destinosCompletos) ||
      e.destinosCompletos.some(id => !e.referenceIds.includes(id)) ||
      e.destinosCompletos.length >= e.referenceIds.length))
      falla(clave, 'destinosCompletos debe ser un subconjunto propio de los destinos');
  } else if (e.anioDestino !== undefined) falla(clave, 'anioDestino solo corresponde a equivalente-otro-anio o equivalente-parcial');
  if (e.destinosCompletos !== undefined && e.decision !== 'equivalente-parcial')
    falla(clave, 'destinosCompletos solo corresponde a equivalente-parcial');
  if (DECISIONES_NO_TRANSFERIBLES.includes(e.decision) && e.referenceIds.length)
    falla(clave, 'una decisión no transferible no lleva destinos');

  if (e.revision.estado === 'aprobada') {
    if (e.decision === 'pendiente') falla(clave, 'una decisión pendiente no puede estar aprobada');
    if (texto(e.fundamento).length < 10) falla(clave, 'la aprobación requiere fundamento pedagógico');
    if (!objeto(e.fuente) || !texto(e.fuente.documento)) falla(clave, 'la aprobación requiere fuente curricular');
    if (!texto(e.revision.equipo)) falla(clave, 'la aprobación requiere equipo revisor');
    if (REVISOR_AUTOMATICO.test(e.revision.equipo)) falla(clave, 'la aprobación debe firmarla un equipo humano');
    if (!FECHA.test(String(e.revision.fecha || '')) || !Number.isFinite(Date.parse(e.revision.fecha)))
      falla(clave, 'la aprobación requiere fecha AAAA-MM-DD');
    if (DECISIONES_TRANSFERIBLES.includes(e.decision)) {
      // Misma regla que aplica el motor: año, área, materia y versión.
      const r = matchMatrixToV2Fg({ matrixRows: [...historico.values()], v2FgRows: [...v2.values()],
        contentId: e.matrixId, level: e.year, area: e.area, approvedMappings: { [clave]: aMapeo(e) } });
      if (r.status !== 'matched' || r.approved !== true) falla(clave, 'el motor rechaza los destinos aprobados');
    }
    if (e.decision === 'equivalente-otro-anio' || e.decision === 'equivalente-parcial') {
      const anio = e.anioDestino ?? e.year;
      for (const id of e.referenceIds) {
        const ref = v2.get(id);
        if (!ref || ref.year !== anio || norm(ref.area) !== norm(e.area) ||
          claveMateria(ref.subject) !== claveMateria(original.subject))
          falla(clave, 'destino ' + id + ' no corresponde al año de destino, área y materia');
      }
    }
  } else if (e.revision.estado === 'propuesta') {
    if (e.decision === 'pendiente') falla(clave, 'una propuesta debe indicar la decisión propuesta');
    if (texto(e.fundamento).length < 10) falla(clave, 'la propuesta requiere fundamento');
  }
  for (const id of e.referenceIds) if (!v2.has(id)) falla(clave, 'destino inexistente en el catálogo V2: ' + id);
}

/**
 * Valida la tabla contra los catálogos COMPLETOS (loadMatrixContents y loadV2Fg).
 * Lanza un error ante cualquier inconsistencia. Devuelve un resumen.
 */
export async function validarTabla(tabla, { matrixRows, v2FgRows } = {}) {
  validarEncabezado(tabla);
  if (!Array.isArray(matrixRows) || !matrixRows.length || !Array.isArray(v2FgRows) || !v2FgRows.length)
    falla(null, 'se requieren ambos catálogos completos');
  const [hHistorico, hV2] = await Promise.all([huellaCatalogo(matrixRows), huellaCatalogo(v2FgRows)]);
  if (hHistorico !== tabla.catalogoHistorico.sha256)
    falla(null, 'el catálogo histórico cambió; la tabla debe revisarse de nuevo');
  if (hV2 !== tabla.catalogoV2.sha256)
    falla(null, 'el catálogo V2 cambió o está filtrado; la tabla debe revisarse de nuevo');
  const historico = new Map(matrixRows.map(r => [String(r.id), r]));
  const v2 = new Map(v2FgRows.map(r => [String(r.id), r]));
  for (const [clave, e] of Object.entries(tabla.entradas)) validarEntrada(clave, e, { historico, v2 });
  return { ok: true, resumen: resumenTabla(tabla) };
}

/** approvedMappings del motor: solo equivalente y desagregado aprobados. */
export function aEquivalenciasAprobadas(tabla) {
  validarEncabezado(tabla);
  const salida = {};
  for (const [clave, e] of Object.entries(tabla.entradas))
    if (aprobada(e) && DECISIONES_TRANSFERIBLES.includes(e.decision)) salida[clave] = aMapeo(e);
  return salida;
}

/** Decisiones negativas aprobadas: el motor las conserva como recuperables. */
export function contenidosNoTransferibles(tabla) {
  validarEncabezado(tabla);
  return Object.values(tabla.entradas)
    .filter(e => aprobada(e) && DECISIONES_NO_TRANSFERIBLES.includes(e.decision)).map(copiar);
}

/** Equivalencias aprobadas hacia contenidos de otro año. No entran en approvedMappings. */
export function equivalenciasOtroAnio(tabla) {
  validarEncabezado(tabla);
  return Object.values(tabla.entradas)
    .filter(e => aprobada(e) && e.decision === 'equivalente-otro-anio').map(copiar);
}

/**
 * Equivalencias aprobadas que NO acreditan cobertura completa del destino:
 * el destino V2 es más amplio que el contenido histórico. No entran en
 * approvedMappings. Si se indica destinosCompletos, solo esos se acreditan.
 */
export function equivalenciasParciales(tabla) {
  validarEncabezado(tabla);
  return Object.values(tabla.entradas)
    .filter(e => aprobada(e) && e.decision === 'equivalente-parcial').map(copiar);
}

/**
 * Destinos V2 que se acreditan completos solo si el mismo PCI tiene ubicados
 * TODOS sus componentes históricos aprobados como equivalente-parcial.
 */
export function conjuntosDeCobertura(tabla, { matrixRows, v2FgRows } = {}) {
  validarEncabezado(tabla);
  if (!Array.isArray(matrixRows) || !Array.isArray(v2FgRows)) falla(null, 'se requieren ambos catálogos completos');
  const parciales = Object.entries(tabla.entradas).filter(([, e]) => aprobada(e) && e.decision === 'equivalente-parcial');
  return conjuntosPorOraciones(parciales, matrixRows, v2FgRows);
}

export function resumenTabla(tabla) {
  const porDecision = {}, porEstado = {}, porArea = {};
  for (const e of Object.values(tabla.entradas || {})) {
    porDecision[e.decision] = (porDecision[e.decision] || 0) + 1;
    porEstado[e.revision?.estado] = (porEstado[e.revision?.estado] || 0) + 1;
    const a = (porArea[e.area] ??= { entradas: 0, aprobadas: 0, propuestas: 0, pendientes: 0 });
    a.entradas++;
    if (e.revision?.estado === 'aprobada') a.aprobadas++;
    else if (e.revision?.estado === 'propuesta') a.propuestas++;
    else a.pendientes++;
  }
  return { entradas: Object.keys(tabla.entradas || {}).length, porDecision, porEstado, porArea };
}
