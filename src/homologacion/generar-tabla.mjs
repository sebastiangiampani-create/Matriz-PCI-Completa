/**
 * Genera o actualiza data/homologacion/equivalencias-fg-v1.json a partir del
 * inventario de uso. Conserva sin cambios toda entrada con intervención humana (aprobada,
 * rechazada o propuesta sin autoría automática). Recalcula las propuestas
 * técnicas de Claude. Nunca aprueba.
 *
 * Uso: node src/homologacion/generar-tabla.mjs
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrarLegadoFgAV2, materiasMotorMedia } from '../migracion/legado-fg-a-v2.mjs';
import { loadMatrixContents, loadV2Fg } from '../integracion-curricular/catalogos.js';
import {
  ESQUEMA, AMBITO, VERSION_CATALOGO_HISTORICO, VERSION_CATALOGO_V2,
  huellaCatalogo, claveEquivalencia, validarTabla, resumenTabla
} from './equivalencias.mjs';
import { analizarPorOraciones, propuestaPorOraciones, oracionesDeContenido } from './analisis.mjs';
import { PROPUESTAS_REVISADAS } from './propuestas-revisadas.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const TABLA = RAIZ + 'data/homologacion/equivalencias-fg-v1.json';
const FUERA = RAIZ + 'data/homologacion/fuera-de-ambito-fg-media.json';
const INVENTARIO = RAIZ + 'data/homologacion/inventario-uso-20261209.json';
const norm = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const materia = v => ({ 'lengua adicional': 'lenguas adicionales' }[norm(v)] || norm(v));
const fetchFn = async url => {
  const ruta = fileURLToPath(url);
  const contenido = readFileSync(ruta, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(contenido), text: async () => contenido };
};

const matrixRows = await loadMatrixContents({ fetchFn, base: new URL('data', 'file://' + RAIZ).href });
const v2FgRows = await loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', 'file://' + RAIZ).href });
const subjects = materiasMotorMedia(JSON.parse(readFileSync(RAIZ + 'vendor/pci-sec-aprende-v2/data/materias-v2.json', 'utf8')));
const historico = new Map(matrixRows.map(r => [r.id, r]));
const v2 = new Map(v2FgRows.map(r => [r.id, r]));
const inventario = JSON.parse(readFileSync(INVENTARIO, 'utf8'));
const previa = existsSync(TABLA) ? JSON.parse(readFileSync(TABLA, 'utf8')) : null;

const grupos = new Map();
for (const f of inventario.filas) {
  const k = f.areaAgrupamiento + '|' + f.year;
  if (!grupos.has(k)) grupos.set(k, []);
  grupos.get(k).push(f);
}

const entradas = {}, fueraDeAmbito = [];
for (const filas of grupos.values()) {
  const { areaAgrupamiento, year } = filas[0];
  const propias = filas.filter(f => historico.has(f.matrixId) || !/^(tec-|tutoria-)/.test(f.matrixId));
  for (const f of filas.filter(x => !propias.includes(x)))
    fueraDeAmbito.push({ ...f, catalogo: f.matrixId.startsWith('tec-') ? 'tecnica' : 'tutoria' });
  if (!propias.length) continue;
  const legado = { areas: { [areaAgrupamiento]: { groups: [{ id: 'inventario', name: 'inventario', level: year,
    startTerm: 2 * year - 1, endTerm: 2 * year - 1, items: propias.map(f => f.matrixId), customItems: [], plansBimestrales: [] }] } } };
  const p = migrarLegadoFgAV2({ legacyState: legado, matrixRows, v2FgRows, model: { model: 'media', subjects },
    orientationId: 'Ciencias Sociales y Humanidades' });
  const grupo = Object.values(p.groups)[0];
  const bloqueo = [...p.pendientes, ...p.sinUbicar].find(x => x.tipo === 'agrupamiento');
  for (const f of propias) {
    const original = historico.get(f.matrixId) || null;
    if (!bloqueo && grupo && Object.values(grupo.origenesContenido).some(ids => ids.includes(f.matrixId))) continue;
    const area = original?.area || areaAgrupamiento;
    const clave = claveEquivalencia(area, year, f.matrixId);
    const pendiente = p.pendientes.find(x => x.tipo === 'contenido' && x.matrixId === f.matrixId);
    const previo = entradas[clave];
    if (previo) {
      previo.uso.escuelas += f.escuelas;
      if (!previo.areasAgrupamiento.includes(areaAgrupamiento)) previo.areasAgrupamiento.push(areaAgrupamiento);
      continue;
    }
    const e = {
      area, year, matrixId: f.matrixId, areasAgrupamiento: [areaAgrupamiento],
      decision: 'pendiente', referenceIds: [], fundamento: '', fuente: null,
      revision: { estado: 'pendiente' },
      uso: { escuelas: f.escuelas },
      historico: original ? { materia: original.subject, eje: original.axis, texto: original.text } : null,
      candidatos: [], estadoMotor: pendiente?.estado || (bloqueo ? 'agrupamiento-sin-ubicar' : 'sin-clasificar')
    };
    for (const r of pendiente?.referenciasSugeridas || [])
      e.candidatos.push({ id: r.id, origen: 'sugerencia-del-motor', texto: v2.get(r.id)?.text || r.text || '' });
    if (!original) {
      e.decision = 'dato-corrupto';
      e.fundamento = /capaz de|objetivos?/i.test(f.matrixId)
        ? 'El valor guardado como ID es un texto de objetivos de aprendizaje redactado por la escuela, no un contenido del catálogo. Se conserva íntegro para recuperarlo como texto institucional.'
        : 'El valor guardado como ID es texto de la interfaz o un rótulo, no un contenido del catálogo. Se conserva íntegro para su revisión.';
      e.revision = { estado: 'propuesta', autor: 'Claude · análisis técnico; requiere aprobación del equipo' };
    } else if (bloqueo) {
      e.decision = 'incompatible-estructural';
      e.fundamento = 'El diseño de Media no tiene un espacio de ' + areaAgrupamiento + ' en ' + year + '.º año (' + bloqueo.motivo + '). El contenido se conserva como recuperable.';
      e.revision = { estado: 'propuesta', autor: 'Claude · análisis técnico; requiere aprobación del equipo' };
    } else {
      if (!oracionesDeContenido(original.text).length)
        e.analisis = { tipo: 'solo-encabezado', nota: 'El contenido histórico es solo el encabezado de una enumeración; su alcance depende de los contenidos que la escuela ubicó debajo. Requiere decisión del equipo.' };
      const analisis = analizarPorOraciones(original, v2FgRows, year, matrixRows);
      if (analisis?.ambiguo) e.analisis = { tipo: 'oraciones-en-varios-anios', anios: analisis.anios };
      const propuesta = propuestaPorOraciones(original, analisis, year, v2);
      if (propuesta) {
        for (const id of propuesta.referenceIds) if (!e.candidatos.some(c => c.id === id))
          e.candidatos.push({ id, origen: 'identidad-de-oraciones', texto: v2.get(id).text });
        Object.assign(e, propuesta);
        e.revision = { estado: 'propuesta', autor: 'Claude · análisis estructural; requiere aprobación del equipo' };
      }
    }
    const revisada = PROPUESTAS_REVISADAS[clave];
    if (revisada?.decision === 'pendiente' && e.revision.estado === 'pendiente') {
      e.analisis = { ...(e.analisis || {}), nota: revisada.nota };
    } else if (revisada && e.revision.estado === 'pendiente') {
      for (const id of revisada.referenceIds || []) if (!e.candidatos.some(c => c.id === id))
        e.candidatos.push({ id, origen: 'revision-curricular', texto: v2.get(id)?.text || '' });
      Object.assign(e, revisada);
      e.revision = { estado: 'propuesta', autor: 'Claude · revisión curricular; requiere aprobación del equipo' };
    }
    entradas[clave] = e;
  }
}

// Prevalecen las entradas con intervención humana (aprobadas, rechazadas o
// propuestas sin autoría automática). Las propuestas técnicas se recalculan.
const humana = e => ['aprobada', 'rechazada'].includes(e?.revision?.estado) ||
  (e?.revision?.estado === 'propuesta' && !/^Claude\b/.test(String(e.revision.autor || '')));
const conservadas = Object.fromEntries(Object.entries(previa?.entradas || {}).filter(([, e]) => humana(e)));
const finales = { ...entradas, ...conservadas };
const ordenadas = Object.fromEntries(Object.entries(finales).sort(([, a], [, b]) =>
  a.area.localeCompare(b.area, 'es') || a.year - b.year || String(a.matrixId).localeCompare(String(b.matrixId), 'es', { numeric: true })));
const tabla = {
  schema: ESQUEMA, ambito: AMBITO,
  catalogoHistorico: { version: VERSION_CATALOGO_HISTORICO, sha256: await huellaCatalogo(matrixRows) },
  catalogoV2: { version: VERSION_CATALOGO_V2, sha256: await huellaCatalogo(v2FgRows) },
  inventario: 'data/homologacion/inventario-uso-20261209.json',
  entradas: ordenadas
};
if (previa && (previa.catalogoHistorico?.sha256 !== tabla.catalogoHistorico.sha256 || previa.catalogoV2?.sha256 !== tabla.catalogoV2.sha256))
  throw new Error('Los catálogos cambiaron respecto de la tabla existente: revisar antes de regenerar.');
await validarTabla(tabla, { matrixRows, v2FgRows });
writeFileSync(TABLA, JSON.stringify(tabla, null, 1) + '\n');
writeFileSync(FUERA, JSON.stringify({ schema: 'pci-fuera-de-ambito-fg-media/1', fecha: inventario.fecha,
  nota: 'IDs de otros catálogos ubicados en matrices de Media. Se homologan en tablas propias (Técnica, Tutoría).',
  filas: fueraDeAmbito }, null, 1) + '\n');
console.log(JSON.stringify(resumenTabla(tabla)));
console.log('fuera de ámbito', fueraDeAmbito.length);
