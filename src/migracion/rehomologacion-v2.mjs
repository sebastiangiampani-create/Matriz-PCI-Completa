/**
 * Rehomologación posterior: aplica a un PCI ya migrado las equivalencias que
 * los equipos aprobaron DESPUÉS de su incorporación inicial.
 *
 * - No vuelve a ejecutar la migración ni toca el marcador migracionLegado.
 * - Parte de grupoOriginal de cada agrupamiento incorporado y de la propuesta
 *   calculada con la tabla vigente (migrarLegadoFgAV2 con el contrato nuevo).
 * - Solo agrega: asignaciones V2, partes históricas conservadas y el reemplazo
 *   del ID histórico en los planes que todavía lo seleccionan.
 * - Respeta lo que la escuela cambió después: un destino retirado no se
 *   repone, un destino ya presente no se duplica, un plan que no selecciona el
 *   ID histórico no se toca.
 * - Vista previa → aplicación atómica con control de concurrencia → registro
 *   de operaciones → reversión por operación si nada cambió después.
 */
import { materializarPartesHistoricas } from './partes-historicas-v2.mjs';

const obj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const arr = x => Array.isArray(x) ? x : [];
const clone = x => structuredClone(x);
const ord = x => Array.isArray(x) ? x.map(ord) : obj(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, ord(x[k])])) : x;
export const canon = x => JSON.stringify(ord(x));
const unicos = ids => [...new Set(ids.map(String))];
export const ESQUEMA_REHOMOLOGACION = 'pci-rehomologacion/1';

function mapaActivo(estado) {
  const mapa = estado?.maps?.[estado?.active];
  if (!obj(mapa) || !obj(mapa.phase2V28?.groups)) throw Error('PCI sin desarrollo V2 válido; no se rehomologa.');
  if (!obj(mapa.migracionLegado)) throw Error('El PCI no tiene una incorporación inicial registrada.');
  return mapa;
}

/** Ubica en la propuesta el grupo con el mismo origen histórico y el mismo espacio. */
function grupoPropuesto(propuesta, slot, grupo) {
  const mismo = g => g && String(g.legacyGroupId) === String(grupo.legacyGroupId) &&
    canon(g.grupoOriginal) === canon(grupo.grupoOriginal);
  const directo = propuesta?.groups?.[slot];
  if (mismo(directo)) return { g: directo, trasladado: false };
  const otros = Object.entries(propuesta?.groups || {}).filter(([, g]) => mismo(g));
  return otros.length ? { g: null, trasladado: true } : { g: null, trasladado: false };
}

/** Orígenes ya representados en el grupo (transferidos o conservados como parte). */
function origenesRepresentados(grupo) {
  const s = new Set();
  for (const ids of Object.values(grupo.origenesContenido || {})) for (const id of arr(ids)) s.add(String(id));
  for (const p of arr(grupo.homologacionesParciales)) s.add(String(p.matrixId));
  return s;
}

const huella = x => canon(x);

/**
 * Vista previa. `propuesta` es el resultado de migrarLegadoFgAV2 con la tabla
 * vigente sobre la misma fuente histórica del PCI. No modifica `estado`.
 */
export function prepararRehomologacion({ estado, propuesta, slotPermitido = () => true }) {
  const mapa = mapaActivo(estado);
  if (!obj(propuesta?.groups)) throw Error('Falta la propuesta calculada con la tabla vigente.');
  const ledger = mapa.rehomologacionV1?.acciones || {};
  const customs = arr(mapa.phase2V28.customContents);
  const operaciones = [], observaciones = [];

  for (const [slot, grupo] of Object.entries(mapa.phase2V28.groups)) {
    if (grupo?.origen !== 'pci-anterior' || grupo.legacyGroupId == null || !obj(grupo.grupoOriginal)) continue;
    if (!Array.isArray(grupo.contents)) { observaciones.push({ slot, motivo: 'Asignaciones con estructura desconocida' }); continue; }
    const ubicado = grupoPropuesto(propuesta, slot, grupo), propuesto = ubicado.g;
    if (!propuesto) {
      observaciones.push({ slot, motivo: ubicado.trasladado ? 'La tabla vigente ubica este agrupamiento en otro espacio; revisar el traslado'
        : 'La tabla vigente no ubica este agrupamiento' }); continue;
    }
    // Filas propias que materializaría la tabla vigente para este espacio.
    const filas = [];
    try { materializarPartesHistoricas({ ...clone(propuesto), contents: [] }, slot, filas); }
    catch (e) { observaciones.push({ slot, motivo: 'Partes históricas sin procedencia válida: ' + String(e.message || e) }); continue; }
    const representados = origenesRepresentados(grupo);
    const items = unicos(arr(grupo.grupoOriginal.items));
    for (const origen of items) {
      if (representados.has(origen)) continue;
      const destinosCompletos = Object.entries(propuesto.origenesContenido || {})
        .filter(([, ids]) => arr(ids).map(String).includes(origen)).map(([id]) => id);
      const parte = arr(propuesto.homologacionesParciales).find(p => String(p.matrixId) === origen) || null;
      if (!destinosCompletos.length && !parte) continue; // Sigue pendiente: sin decisión aprobada nueva.
      const decision = { destinos: destinosCompletos.sort(), parte: parte ? { key: parte.key, referencias: parte.referenciasParciales } : null };
      const id = JSON.stringify(['rehomologacion', slot, origen, huella(decision)]);
      const previa = ledger[id];
      if (previa && !previa.revertida) { observaciones.push({ slot, origen, motivo: 'Ya rehomologado' }); continue; }
      if (!slotPermitido(slot)) { observaciones.push({ slot, origen, motivo: 'Espacio no disponible para edición' }); continue; }
      // Cambios de la escuela: un destino que el PCI conoció y retiró no se repone.
      const retirados = destinosCompletos.filter(d => !grupo.contents.includes(d) && Object.hasOwn(grupo.origenesContenido || {}, d));
      const agregar = destinosCompletos.filter(d => !grupo.contents.includes(d) && !retirados.includes(d));
      let fila = null;
      if (parte) {
        const candidata = filas.find(c => c.id === parte.id) || null;
        if (customs.some(c => c.id === parte.id) || grupo.contents.includes(parte.id)) {
          observaciones.push({ slot, origen, motivo: 'Ya existe una parte histórica con el mismo identificador' }); continue;
        }
        fila = candidata;
      }
      const nuevosIds = [...agregar, ...destinosCompletos.filter(d => grupo.contents.includes(d)), ...(parte ? [parte.id] : [])];
      const planes = arr(grupo.plansBimestrales).map((plan, indice) => {
        const antes = arr(plan?.contentIds).map(String);
        if (!antes.includes(origen)) return null;
        const despues = unicos(antes.flatMap(x => x === origen ? nuevosIds : [x]));
        return { indice, numero: plan?.number ?? indice + 1, antes, despues };
      }).filter(Boolean);
      operaciones.push({ id, slot, origen, destinosCompletos, agregar, retirados, nuevos: nuevosIds, parte: parte ? clone(parte) : null, fila: fila ? clone(fila) : null, planes,
        etiqueta: (parte ? 'Conservar parte histórica ' : 'Incorporar ') + origen + ' → ' + [...agregar, ...(parte ? [parte.id] : [])].join(', ') });
    }
  }
  return { schema: ESQUEMA_REHOMOLOGACION, operaciones, observaciones, snapshot: canon(estado),
    resumen: { operaciones: operaciones.length, planesAfectados: operaciones.reduce((n, o) => n + o.planes.length, 0), observaciones: observaciones.length } };
}

/**
 * Aplicación atómica: todas las operaciones elegidas o ninguna. Falla si el
 * PCI cambió desde la vista previa (otra pestaña, otra persona o un guardado).
 */
export function aplicarRehomologacion({ estado, revision, seleccion, fecha }) {
  if (revision?.schema !== ESQUEMA_REHOMOLOGACION) throw Error('Vista previa inválida; volvé a prepararla.');
  if (revision.snapshot !== canon(estado)) throw Error('El PCI cambió desde la vista previa. Volvé a revisar; no se aplicó nada.');
  if (typeof fecha !== 'string' || !Number.isFinite(Date.parse(fecha))) throw Error('Falta la fecha de la operación.');
  const ids = new Set(arr(seleccion).map(String));
  const ops = revision.operaciones.filter(o => ids.has(o.id));
  if (!ids.size || ops.length !== ids.size) throw Error('Selección de rehomologación inválida.');
  const siguiente = clone(estado), mapa = mapaActivo(siguiente);
  mapa.phase2V28.customContents ??= [];
  mapa.rehomologacionV1 ??= { version: 1, acciones: {} };
  const ledger = mapa.rehomologacionV1.acciones;
  for (const op of ops) {
    const g = mapa.phase2V28.groups[op.slot];
    if (!g || !Array.isArray(g.contents)) throw Error('El espacio ' + op.slot + ' cambió; no se aplicó nada.');
    if (ledger[op.id] && !ledger[op.id].revertida) throw Error('Operación ya aplicada; no se aplicó nada.');
    for (const d of op.agregar) if (!g.contents.includes(d)) g.contents.push(d);
    g.origenesContenido ??= {};
    for (const d of op.destinosCompletos) {
      if (op.retirados.includes(d)) continue;
      g.origenesContenido[d] ??= [];
      if (!g.origenesContenido[d].includes(op.origen)) g.origenesContenido[d].push(op.origen);
    }
    if (op.parte) {
      if (!op.fila || op.fila.id !== op.parte.id || op.fila.groupId !== op.slot ||
        mapa.phase2V28.customContents.some(c => c.id === op.fila.id) || g.contents.includes(op.fila.id))
        throw Error('Parte histórica inconsistente para ' + op.origen + '; no se aplicó nada.');
      mapa.phase2V28.customContents.push(clone(op.fila));
      g.contents.push(op.fila.id);
      g.homologacionesParciales ??= [];
      g.homologacionesParciales.push(clone(op.parte));
    }
    // La vista previa garantiza el estado de partida; varias operaciones pueden
    // tocar el mismo plan, así que el reemplazo se hace sobre el plan vigente.
    const planes = [];
    for (const pl of op.planes) {
      const plan = g.plansBimestrales?.[pl.indice];
      const antes = arr(plan?.contentIds).map(String);
      if (!plan || !antes.includes(op.origen)) throw Error('Un plan de ' + op.slot + ' cambió; no se aplicó nada.');
      const despues = unicos(antes.flatMap(x => x === op.origen ? op.nuevos : [x]));
      plan.contentIds = despues;
      planes.push({ indice: pl.indice, numero: pl.numero, antes, despues });
    }
    ledger[op.id] = { fecha, orden: Object.keys(ledger).length, slot: op.slot, origen: op.origen, agregados: [...op.agregar],
      destinos: [...op.destinosCompletos], parte: op.parte ? op.parte.id : null, planes, revertida: false };
  }
  return { estadoV2: siguiente, aplicadas: ops.length };
}

/**
 * Reversión de operaciones registradas. Solo se revierte si lo agregado sigue
 * intacto (la escuela no lo usó ni lo editó); si no, se informa y no se toca.
 */
export function revertirRehomologacion({ estado, ids, fecha }) {
  const siguiente = clone(estado), mapa = mapaActivo(siguiente);
  const ledger = mapa.rehomologacionV1?.acciones || {};
  const revertidas = [], rechazadas = [];
  // Se revierte en orden inverso a la aplicación: cada plan vuelve paso a paso.
  const ordenados = arr(ids).map(String).sort((a, b) => (ledger[b]?.orden ?? -1) - (ledger[a]?.orden ?? -1));
  for (const id of ordenados) {
    const op = ledger[id], g = op && mapa.phase2V28.groups[op.slot];
    if (!op || op.revertida || !g) { rechazadas.push({ id, motivo: 'Operación inexistente o ya revertida' }); continue; }
    const planesIntactos = op.planes.every(pl => canon(arr(g.plansBimestrales?.[pl.indice]?.contentIds).map(String)) === canon(pl.despues));
    const fila = op.parte ? arr(mapa.phase2V28.customContents).find(c => c.id === op.parte) : null;
    const parteIntacta = !op.parte || (fila && g.contents.includes(op.parte));
    if (!planesIntactos || !parteIntacta || op.agregados.some(d => !g.contents.includes(d))) {
      rechazadas.push({ id, motivo: 'El PCI se modificó después; revertir requiere revisión manual' }); continue;
    }
    for (const pl of op.planes) g.plansBimestrales[pl.indice].contentIds = [...pl.antes];
    g.contents = g.contents.filter(d => !op.agregados.includes(d) && d !== op.parte);
    for (const d of op.destinos) {
      if (!g.origenesContenido?.[d]) continue;
      g.origenesContenido[d] = g.origenesContenido[d].filter(o => o !== op.origen);
      if (!g.origenesContenido[d].length && op.agregados.includes(d)) delete g.origenesContenido[d];
    }
    if (op.parte) {
      mapa.phase2V28.customContents = mapa.phase2V28.customContents.filter(c => c.id !== op.parte);
      g.homologacionesParciales = arr(g.homologacionesParciales).filter(p => p.id !== op.parte);
    }
    op.revertida = true; op.fechaReversion = fecha;
    revertidas.push(id);
  }
  return { estadoV2: siguiente, revertidas, rechazadas };
}
