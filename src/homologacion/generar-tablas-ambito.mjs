/**
 * Genera data/homologacion/equivalencias-tutoria-v1.json y
 * data/homologacion/equivalencias-tecnica-v1.json a partir de los contenidos
 * de esos catálogos ubicados en matrices de Media (fuera-de-ambito-fg-media.json).
 * Conserva las entradas con intervención humana. Nunca aprueba.
 *
 * Uso: node src/homologacion/generar-tablas-ambito.mjs
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadV2Fg } from '../integracion-curricular/catalogos.js';
import { mappingKey } from '../integracion-curricular/homologaciones.js';
import { cargarBancoAtomicoTecnica } from '../tecnica/contenidos-atomicos-2026.mjs';
import { huellaCatalogo } from './equivalencias.mjs';
import { analizarPorOraciones, propuestaPorOraciones, oracionesDeContenido } from './analisis.mjs';
import { ESQUEMA_AMBITO, AMBITOS, validarTablaAmbito } from './equivalencias-ambitos.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const leer = ruta => JSON.parse(readFileSync(RAIZ + ruta, 'utf8'));
const fetchFn = async url => {
  const ruta = String(url).startsWith('file:') ? fileURLToPath(url) : RAIZ + String(url);
  const contenido = readFileSync(ruta, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(contenido), text: async () => contenido };
};
const destinoRows = await loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', 'file://' + RAIZ).href });
const destino = new Map(destinoRows.map(r => [r.id, r]));
const fuera = leer('data/homologacion/fuera-de-ambito-fg-media.json');
const catalogos = {
  tutoria: leer('data/tutoria.json'),
  tecnica: await cargarBancoAtomicoTecnica({ fetcher: fetchFn, base: 'tecnica/data/' })
};
const AUTOR = 'Claude · análisis estructural; requiere aprobación del equipo';
const humana = e => ['aprobada', 'rechazada'].includes(e?.revision?.estado) ||
  (e?.revision?.estado === 'propuesta' && !/^Claude\b/.test(String(e.revision.autor || '')));

for (const ambito of ['tutoria', 'tecnica']) {
  const def = AMBITOS[ambito], historicoRows = catalogos[ambito];
  const historico = new Map(historicoRows.map(r => [r.id, r]));
  // Para el análisis, el contenido histórico se ubica en el área del destino.
  const comoDestino = r => def.areaDestino ? { ...r, area: def.areaDestino } : r;
  const indice = historicoRows.map(comoDestino);
  const archivo = 'data/homologacion/equivalencias-' + ambito + '-v1.json';
  const previa = existsSync(RAIZ + archivo) ? leer(archivo) : null;
  const entradas = {};
  for (const f of fuera.filas.filter(x => x.catalogo === ambito)) {
    const original = historico.get(f.matrixId);
    if (!original) throw new Error('ID fuera del catálogo ' + ambito + ': ' + f.matrixId);
    const clave = mappingKey(original.area, f.year, f.matrixId);
    if (entradas[clave]) { entradas[clave].uso.escuelas += f.escuelas; continue; }
    const e = {
      area: original.area, year: f.year, matrixId: f.matrixId, areasAgrupamiento: [f.areaAgrupamiento],
      decision: 'pendiente', referenceIds: [], fundamento: '', fuente: null, revision: { estado: 'pendiente' },
      uso: { escuelas: f.escuelas },
      historico: { materia: original.subject, eje: original.axis, texto: original.text,
        ...(original.allowedLevels ? { aniosPermitidos: original.allowedLevels } : {}) },
      candidatos: []
    };
    if (!oracionesDeContenido(original.text).length)
      e.analisis = { tipo: 'solo-encabezado', nota: 'El contenido histórico es solo el encabezado de una enumeración. Requiere decisión del equipo.' };
    const analisis = analizarPorOraciones(comoDestino(original), destinoRows, f.year, indice);
    if (analisis?.ambiguo) e.analisis = { tipo: 'oraciones-en-varios-anios', anios: analisis.anios,
      nota: 'El mismo texto figura en varios años del destino y la ubicación histórica no coincide con ninguno. El equipo debe elegir el año.' };
    const propuesta = propuestaPorOraciones(comoDestino(original), analisis, f.year, destino);
    if (propuesta || (analisis && !analisis.ambiguo && analisis.identico)) {
      const p = propuesta || { decision: 'equivalente', referenceIds: analisis.destinos.map(d => d.id),
        fundamento: 'El contenido del catálogo de ' + (ambito === 'tutoria' ? 'Tutoría' : 'Técnica') + ' tiene texto idéntico en el catálogo FG V2 del mismo año, área y materia.' };
      Object.assign(e, p);
      for (const id of e.referenceIds) e.candidatos.push({ id, origen: 'identidad-de-oraciones', texto: destino.get(id).text });
      e.revision = { estado: 'propuesta', autor: AUTOR };
    }
    if (ambito === 'tecnica' && e.decision === 'pendiente' && !e.analisis)
      e.analisis = { tipo: 'sin-identidad-en-fg-media', nota: 'Ninguna oración coincide con FG V2 de Media en la misma materia. La ausencia de texto igual no prueba falta de correspondencia: el equipo decide entre una equivalencia fundamentada y sin-correspondencia (recuperable). En un PCI de Técnica el contenido se conserva por identidad de fila fuente.' };
    if (ambito === 'tutoria' && e.decision === 'pendiente' && !e.analisis)
      e.analisis = { tipo: 'sin-identidad-en-tutoria-v2', nota: 'Formulación breve, del tipo título de subeje, sin texto igual en la Tutoría del V2. El equipo decide si corresponde a uno o varios contenidos V2 del mismo eje o si es sin-correspondencia.' };
    if (ambito === 'tutoria' && original.allowedLevels && !original.allowedLevels.includes(f.year))
      e.analisis = { ...(e.analisis || {}), fueraDeAniosPermitidos: true,
        nota: [e.analisis?.nota, 'El catálogo histórico de Tutoría lo habilitaba solo en ' + original.allowedLevels.join(' y ') + '.º año.'].filter(Boolean).join(' ') };
    entradas[clave] = e;
  }
  const conservadas = Object.fromEntries(Object.entries(previa?.entradas || {}).filter(([, e]) => humana(e)));
  const tabla = {
    schema: ESQUEMA_AMBITO, ambito,
    catalogoHistorico: { version: def.historico, sha256: await huellaCatalogo(historicoRows),
      fuente: ambito === 'tutoria' ? 'data/tutoria.json' : 'tecnica/data (BANCOS_ATOMICOS_TECNICA)' },
    catalogoDestino: { version: def.destino, sha256: await huellaCatalogo(destinoRows) },
    alcance: ambito === 'tutoria'
      ? 'Contenidos de Tutoría ubicados en Otros formatos pedagógicos de matrices de Media, hacia la Tutoría del catálogo FG V2.'
      : 'Contenidos del banco técnico ubicados en matrices de Media, hacia FG V2 de Media. En PCI de Técnica el motor conserva la identidad por fila fuente (tec-atom:<especialidad>:<id>:<año>) y no usa esta tabla.',
    entradas: Object.fromEntries(Object.entries({ ...entradas, ...conservadas })
      .sort(([, a], [, b]) => a.area.localeCompare(b.area, 'es') || a.year - b.year || a.matrixId.localeCompare(b.matrixId, 'es', { numeric: true })))
  };
  await validarTablaAmbito(tabla, { historicoRows, destinoRows });
  writeFileSync(RAIZ + archivo, JSON.stringify(tabla, null, 1) + '\n');
  const c = {};
  for (const e of Object.values(tabla.entradas)) c[e.decision] = (c[e.decision] || 0) + 1;
  console.log(ambito, Object.keys(tabla.entradas).length, JSON.stringify(c));
}
