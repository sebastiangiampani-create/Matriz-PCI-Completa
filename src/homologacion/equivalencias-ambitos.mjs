/**
 * Tablas de equivalencias independientes de FG Media: Tutoría y Técnica.
 * Esquema pci-equivalencias-ambito/1. Mismas decisiones, estados y reglas de
 * aprobación humana que pci-equivalencias-fg/1 (docs/CONTRATO-EQUIVALENCIAS.md).
 *
 * El catálogo histórico de cada ámbito es propio (data/tutoria.json o el banco
 * atómico de tecnica/data). El destino es el catálogo FG V2 de Media completo.
 * Ninguna función guarda, aprueba ni usa similitud léxica.
 */
import { mappingKey } from '../integracion-curricular/homologaciones.js';
import { huellaCatalogo } from './equivalencias.mjs';
import { norm, claveMateria } from './analisis.mjs';

export const ESQUEMA_AMBITO = 'pci-equivalencias-ambito/1';
export const AMBITOS = Object.freeze({
  tutoria: { historico: 'tutoria/1', destino: 'fg-sec-aprende-v2/1', areaDestino: 'Otros formatos pedagógicos' },
  tecnica: { historico: 'tecnica-banco-atomico/1', destino: 'fg-sec-aprende-v2/1', areaDestino: null }
});
const DECISIONES = new Set(['equivalente', 'desagregado', 'equivalente-otro-anio', 'equivalente-parcial',
  'sin-correspondencia', 'incompatible-estructural', 'dato-corrupto', 'pendiente']);
const NEGATIVAS = new Set(['sin-correspondencia', 'incompatible-estructural', 'dato-corrupto']);
const TRANSFERIBLES = new Set(['equivalente', 'desagregado']);
const ESTADOS = new Set(['pendiente', 'propuesta', 'aprobada', 'rechazada']);
const REVISOR_AUTOMATICO = /\b(claude|chatgpt|gpt|openai|anthropic|ia|ai|bot|script|autom[aá]tic[oa]s?)\b/i;
const objeto = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const texto = v => typeof v === 'string' ? v.trim() : '';
const copiar = v => JSON.parse(JSON.stringify(v));
const falla = (clave, m) => { throw new Error('Tabla de ámbito inválida' + (clave ? ' [' + clave + ']' : '') + ': ' + m); };

function encabezado(tabla) {
  if (!objeto(tabla) || tabla.schema !== ESQUEMA_AMBITO) falla(null, 'esquema distinto de ' + ESQUEMA_AMBITO);
  const def = AMBITOS[tabla.ambito];
  if (!def) falla(null, 'ámbito desconocido; FG Media usa pci-equivalencias-fg/1');
  if (tabla.catalogoHistorico?.version !== def.historico || !/^[a-f0-9]{64}$/.test(String(tabla.catalogoHistorico?.sha256 || '')))
    falla(null, 'catálogo histórico sin versión o huella válida');
  if (tabla.catalogoDestino?.version !== def.destino || !/^[a-f0-9]{64}$/.test(String(tabla.catalogoDestino?.sha256 || '')))
    falla(null, 'catálogo de destino sin versión o huella válida');
  if (!objeto(tabla.entradas)) falla(null, 'faltan las entradas');
  return def;
}

export async function validarTablaAmbito(tabla, { historicoRows, destinoRows } = {}) {
  const def = encabezado(tabla);
  if (!Array.isArray(historicoRows) || !historicoRows.length || !Array.isArray(destinoRows) || !destinoRows.length)
    falla(null, 'se requieren ambos catálogos completos');
  if (await huellaCatalogo(historicoRows) !== tabla.catalogoHistorico.sha256) falla(null, 'el catálogo histórico cambió');
  if (await huellaCatalogo(destinoRows) !== tabla.catalogoDestino.sha256) falla(null, 'el catálogo de destino cambió o está filtrado');
  const historico = new Map(historicoRows.map(r => [String(r.id), r]));
  const destino = new Map(destinoRows.map(r => [String(r.id), r]));
  for (const [clave, e] of Object.entries(tabla.entradas)) {
    if (!objeto(e) || mappingKey(e.area, e.year, e.matrixId) !== clave) falla(clave, 'la clave no coincide con área, año e ID');
    if (!Number.isInteger(e.year) || e.year < 1 || e.year > 6) falla(clave, 'año fuera de rango');
    if (!DECISIONES.has(e.decision)) falla(clave, 'decisión desconocida');
    if (!objeto(e.revision) || !ESTADOS.has(e.revision.estado)) falla(clave, 'estado de revisión desconocido');
    if (!Array.isArray(e.referenceIds) || new Set(e.referenceIds).size !== e.referenceIds.length) falla(clave, 'destinos inválidos');
    const original = historico.get(e.matrixId);
    if (!original) falla(clave, 'el ID no pertenece al catálogo histórico del ámbito');
    if (norm(original.area) !== norm(e.area)) falla(clave, 'el área de la clave debe ser la del contenido histórico');
    if (NEGATIVAS.has(e.decision) && e.referenceIds.length) falla(clave, 'una decisión no transferible no lleva destinos');
    if (e.decision === 'equivalente' && e.referenceIds.length !== 1) falla(clave, 'equivalente requiere un destino');
    if (e.decision === 'desagregado' && e.referenceIds.length < 2) falla(clave, 'desagregado requiere dos o más destinos');
    if (['equivalente-otro-anio', 'equivalente-parcial'].includes(e.decision) && !e.referenceIds.length) falla(clave, 'faltan destinos');
    if (e.decision === 'equivalente-otro-anio' && (!Number.isInteger(e.anioDestino) || e.anioDestino === e.year))
      falla(clave, 'equivalente-otro-anio requiere anioDestino explícito y distinto');
    if (e.anioDestino !== undefined && !['equivalente-otro-anio', 'equivalente-parcial'].includes(e.decision))
      falla(clave, 'anioDestino no corresponde a esta decisión');
    for (const id of e.referenceIds) if (!destino.has(id)) falla(clave, 'destino inexistente: ' + id);
    if (e.revision.estado === 'propuesta' && (e.decision === 'pendiente' || texto(e.fundamento).length < 10))
      falla(clave, 'una propuesta requiere decisión y fundamento');
    if (e.revision.estado === 'aprobada') {
      if (e.decision === 'pendiente') falla(clave, 'una decisión pendiente no puede estar aprobada');
      if (texto(e.fundamento).length < 10 || !texto(e.fuente?.documento)) falla(clave, 'la aprobación requiere fundamento y fuente');
      if (!texto(e.revision.equipo) || REVISOR_AUTOMATICO.test(e.revision.equipo)) falla(clave, 'la aprobación debe firmarla un equipo humano');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.revision.fecha || ''))) falla(clave, 'la aprobación requiere fecha AAAA-MM-DD');
      const anio = e.anioDestino ?? e.year;
      for (const id of e.referenceIds) {
        const r = destino.get(id);
        const areaOk = def.areaDestino ? norm(r.area) === norm(def.areaDestino) : norm(r.area) === norm(original.area);
        if (r.year !== anio || !areaOk || claveMateria(r.subject) !== claveMateria(original.subject))
          falla(clave, 'destino ' + id + ' no coincide en año, área o materia');
      }
    }
  }
  return { ok: true, entradas: Object.keys(tabla.entradas).length };
}

const aprobada = e => e?.revision?.estado === 'aprobada';
/** Mismo formato que approvedMappings; referenceVersion es la del catálogo de destino. */
export function aEquivalenciasAprobadasAmbito(tabla) {
  encabezado(tabla);
  return Object.fromEntries(Object.entries(tabla.entradas).filter(([, e]) => aprobada(e) && TRANSFERIBLES.has(e.decision))
    .map(([k, e]) => [k, { area: e.area, year: e.year, matrixId: e.matrixId, status: 'approved',
      referenceIds: [...e.referenceIds], referenceVersion: tabla.catalogoDestino.version,
      reason: texto(e.fundamento), reviewer: texto(e.revision.equipo), ambito: tabla.ambito }]));
}
export function contenidosNoTransferiblesAmbito(tabla) {
  encabezado(tabla);
  return Object.values(tabla.entradas).filter(e => aprobada(e) && NEGATIVAS.has(e.decision)).map(copiar);
}
export function equivalenciasOtroAnioAmbito(tabla) {
  encabezado(tabla);
  return Object.values(tabla.entradas).filter(e => aprobada(e) && e.decision === 'equivalente-otro-anio').map(copiar);
}
export function equivalenciasParcialesAmbito(tabla) {
  encabezado(tabla);
  return Object.values(tabla.entradas).filter(e => aprobada(e) && e.decision === 'equivalente-parcial').map(copiar);
}
