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
 *   ID histórico no se toca. Si la escuela retiró algún destino, el ID
 *   histórico se conserva en el plan como pendiente; si no queda ningún
 *   sustituto disponible, no se propone la operación.
 * - Vista previa → aplicación atómica con control de concurrencia → registro
 *   de las incorporaciones efectivas y de la huella completa de cada parte →
 *   reversión por operación solo si nada que dependa de ella cambió después.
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

/** Reemplaza el origen por sus destinos; si `conservar`, el ID histórico sigue como pendiente. */
const reemplazar = (antes, origen, nuevos, conservar) =>
  unicos(antes.flatMap(x => x === origen ? [...(conservar ? [origen] : []), ...nuevos] : [x]));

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
      if (!nuevosIds.length) {
        // La escuela retiró el destino y no hay sustituto: el ID histórico queda pendiente.
        observaciones.push({ slot, origen, motivo: 'El destino fue retirado por la escuela y no hay sustituto disponible; el contenido histórico sigue pendiente' });
        continue;
      }
      const conservaOrigen = retirados.length > 0;
      const planes = arr(grupo.plansBimestrales).map((plan, indice) => {
        const antes = arr(plan?.contentIds).map(String);
        if (!antes.includes(origen)) return null;
        const despues = reemplazar(antes, origen, nuevosIds, conservaOrigen);
        return { indice, numero: plan?.number ?? indice + 1, antes, despues };
      }).filter(Boolean);
      operaciones.push({ id, slot, origen, destinosCompletos, agregar, retirados, conservaOrigen, nuevos: nuevosIds, parte: parte ? clone(parte) : null, fila: fila ? clone(fila) : null, planes,
        etiqueta: (parte ? 'Conservar parte histórica ' : 'Incorporar ') + origen + ' → ' + [...agregar, ...(parte ? [parte.id] : [])].join(', ') +
          (conservaOrigen ? ' (se conserva el ID histórico como pendiente: la escuela retiró ' + retirados.join(', ') + ')' : '') });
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
  const propiedad = propiedadActiva(mapa);
  const listas = listasParcialesPropias(mapa);
  for (const op of ops) {
    const g = mapa.phase2V28.groups[op.slot];
    if (!g || !Array.isArray(g.contents)) throw Error('El espacio ' + op.slot + ' cambió; no se aplicó nada.');
    if (ledger[op.id] && !ledger[op.id].revertida) throw Error('Operación ya aplicada; no se aplicó nada.');
    if (!arr(op.nuevos).length) throw Error('Operación sin destino disponible para ' + op.origen + '; no se aplicó nada.');
    // Solo se registra lo que esta operación incorporó de verdad: si otra
    // operación ya agregó el mismo destino, la dependencia queda compartida.
    const incorporados = [], clavesCreadas = [];
    let creoListaParciales = false;
    for (const d of op.agregar) if (!g.contents.includes(d)) { g.contents.push(d); incorporados.push(d); }
    g.origenesContenido ??= {};
    for (const d of op.destinosCompletos) {
      if (op.retirados.includes(d)) continue;
      if (!Object.hasOwn(g.origenesContenido, d)) { g.origenesContenido[d] = []; clavesCreadas.push(d); }
      if (!g.origenesContenido[d].includes(op.origen)) g.origenesContenido[d].push(op.origen);
    }
    for (const d of incorporados) registrarPropiedad(propiedad, op.slot, d, 'contenido');
    for (const d of clavesCreadas) registrarPropiedad(propiedad, op.slot, d, 'clave');
    if (op.parte) {
      if (!op.fila || op.fila.id !== op.parte.id || op.fila.groupId !== op.slot ||
        mapa.phase2V28.customContents.some(c => c.id === op.fila.id) || g.contents.includes(op.fila.id))
        throw Error('Parte histórica inconsistente para ' + op.origen + '; no se aplicó nada.');
      mapa.phase2V28.customContents.push(clone(op.fila));
      g.contents.push(op.fila.id);
      // Propiedad VIGENTE de la lista (no historial): si no existía, la crea la
      // rehomologación y le pertenece mientras exista; una lista previa nunca.
      if (!Array.isArray(g.homologacionesParciales)) { g.homologacionesParciales = []; creoListaParciales = true; listas[op.slot] = true; }
      g.homologacionesParciales.push(clone(op.parte));
    }
    // La vista previa garantiza el estado de partida; varias operaciones pueden
    // tocar el mismo plan, así que el reemplazo se hace sobre el plan vigente.
    const planes = [];
    for (const pl of op.planes) {
      const plan = g.plansBimestrales?.[pl.indice];
      const antes = arr(plan?.contentIds).map(String);
      if (!plan || !antes.includes(op.origen)) throw Error('Un plan de ' + op.slot + ' cambió; no se aplicó nada.');
      const despues = reemplazar(antes, op.origen, op.nuevos, !!op.conservaOrigen);
      plan.contentIds = despues;
      planes.push({ indice: pl.indice, numero: pl.numero, antes, despues });
    }
    // Orden único y creciente: una operación revertida y reaplicada no comparte
    // su número con otra, y la reversión inversa sigue siendo exacta.
    const orden = Math.max(-1, ...Object.values(ledger).map(e => Number(e.orden) || 0)) + 1;
    const anterior = ledger[op.id] ? (({ historial, ...e }) => e)(ledger[op.id]) : null;
    ledger[op.id] = { fecha, orden, slot: op.slot, origen: op.origen, agregados: [...op.agregar],
      incorporados, clavesCreadas, destinos: op.destinosCompletos.filter(d => !op.retirados.includes(d)),
      conservaOrigen: !!op.conservaOrigen, parte: op.parte ? op.parte.id : null, creoListaParciales,
      huellaFila: op.parte ? huella(op.fila) : null, huellaParte: op.parte ? huella(op.parte) : null,
      planes, retenidos: { contenidos: [], claves: [] }, revertida: false,
      ...(anterior ? { historial: [...arr(ledger[op.id].historial), anterior] } : {}) };
  }
  return { estadoV2: siguiente, aplicadas: ops.length };
}

/** Listas homologacionesParciales creadas por rehomologaciones y vigentes, por espacio.
 * Compatibilidad conservadora con registros anteriores (solo creoListaParciales en
 * el historial): se reconoce únicamente si una operación vigente del espacio la creó
 * y la lista sigue existiendo; ante la duda, la lista se conserva. */
function listasParcialesPropias(mapa) {
  const libro = mapa.rehomologacionV1;
  if (obj(libro.listasParciales)) return libro.listasParciales;
  const listas = {};
  for (const op of Object.values(libro.acciones || {}))
    if (!op.revertida && op.creoListaParciales === true && Array.isArray(mapa.phase2V28.groups[op.slot]?.homologacionesParciales)) listas[op.slot] = true;
  libro.listasParciales = listas;
  return listas;
}

/** IDs usados por todos los planes vigentes de un grupo (con planes simulados opcionales). */
function idsEnPlanes(g, reemplazos = new Map()) {
  const s = new Set();
  arr(g?.plansBimestrales).forEach((plan, i) => {
    for (const id of reemplazos.has(i) ? reemplazos.get(i) : arr(plan?.contentIds)) s.add(String(id));
  });
  return s;
}

/** Propiedad vigente independiente del historial de operaciones.
 * Una incorporación efectiva abre una generación de propiedad. Mientras
 * subsistan dependencias, la propiedad continúa aunque se revierta o reaplique
 * la operación que la creó. Al retirar la última dependencia se consume.
 * Los registros históricos de retenciones nunca autorizan nuevas eliminaciones.
 */
const clavePropiedad = (slot, destino) => JSON.stringify([slot, destino]);
function registrarPropiedad(propiedad, slot, destino, tipo) {
  const key = clavePropiedad(slot, destino);
  propiedad[key] ??= { slot, destino, contenido: false, clave: false };
  propiedad[key][tipo] = true;
}
function propiedadActiva(mapa) {
  const libro = mapa.rehomologacionV1;
  if (obj(libro.propiedadActiva)) return libro.propiedadActiva;
  // Compatibilidad conservadora con borradores anteriores: reconstruir solo
  // propiedad de operaciones vigentes y comprobables. Nunca atribuir propiedad
  // a retenciones históricas ambiguas de operaciones ya revertidas.
  const propiedad = {};
  for (const op of Object.values(libro.acciones || {})) {
    if (op.revertida) continue;
    const g = mapa.phase2V28.groups[op.slot];
    if (!g) continue;
    for (const d of arr(op.incorporados)) {
      if (arr(g.contents).includes(d) && arr(g.origenesContenido?.[d]).includes(op.origen))
        registrarPropiedad(propiedad, op.slot, d, 'contenido');
    }
    for (const d of arr(op.clavesCreadas)) {
      if (arr(g.origenesContenido?.[d]).includes(op.origen))
        registrarPropiedad(propiedad, op.slot, d, 'clave');
    }
  }
  // Retenciones de registros anteriores (formato 44f8918): solo se reconocen si
  // la cadena de dependencias no se cortó, es decir, si una operación vigente
  // del mismo espacio sigue apuntando al destino y su procedencia está registrada
  // y el contenido retenido sigue presente. Sin esa continuidad, son antecedentes.
  for (const op of Object.values(libro.acciones || {})) {
    if (!op.revertida || !obj(op.retenidos)) continue;
    const g = mapa.phase2V28.groups[op.slot];
    if (!g) continue;
    const continua = d => Object.values(libro.acciones || {}).some(v => !v.revertida && v.slot === op.slot &&
      arr(v.destinos).includes(d) && arr(g.origenesContenido?.[d]).includes(v.origen));
    for (const d of arr(op.retenidos.contenidos))
      if (arr(g.contents).includes(d) && continua(d)) registrarPropiedad(propiedad, op.slot, d, 'contenido');
    for (const d of arr(op.retenidos.claves))
      if (Object.hasOwn(g.origenesContenido || {}, d) && continua(d)) registrarPropiedad(propiedad, op.slot, d, 'clave');
  }
  libro.propiedadActiva = propiedad;
  return propiedad;
}

/**
 * Reversión de operaciones registradas. Se revierte solo si:
 * - los planes registrados siguen como los dejó la operación;
 * - lo incorporado sigue presente y cada parte conserva su huella completa;
 * - ningún plan vigente (de cualquier espacio) usa lo que se retiraría.
 * Un destino que otra homologación vigente también usa se conserva.
 * Cada operación se evalúa entera antes de tocar nada.
 */
export function revertirRehomologacion({ estado, ids, fecha }) {
  const siguiente = clone(estado), mapa = mapaActivo(siguiente);
  const ledger = mapa.rehomologacionV1?.acciones || {};
  const grupos = mapa.phase2V28.groups;
  // No modificar el libro si todas las reversiones son rechazadas.
  const libro = mapa.rehomologacionV1;
  const propiedad = libro ? (obj(libro.propiedadActiva) ? libro.propiedadActiva : propiedadActiva({ ...mapa, rehomologacionV1: { ...libro } })) : {};
  const listas = libro ? (obj(libro.listasParciales) ? { ...libro.listasParciales } : listasParcialesPropias({ ...mapa, rehomologacionV1: { ...libro } })) : {};
  const revertidas = [], rechazadas = [];
  // Se revierte en orden inverso a la aplicación: cada plan vuelve paso a paso.
  const ordenados = [...new Set(arr(ids).map(String))].sort((a, b) => (ledger[b]?.orden ?? -1) - (ledger[a]?.orden ?? -1));
  for (const id of ordenados) {
    const op = ledger[id], g = op && grupos[op.slot];
    if (!op || op.revertida || !g || !Array.isArray(g.contents)) { rechazadas.push({ id, motivo: 'Operación inexistente o ya revertida' }); continue; }
    const rechazar = motivo => rechazadas.push({ id, motivo });
    const incorporados = arr(op.incorporados ?? op.agregados);
    // 1. Planes registrados intactos.
    if (!op.planes.every(pl => canon(arr(g.plansBimestrales?.[pl.indice]?.contentIds).map(String)) === canon(pl.despues))) {
      rechazar('Un plan registrado cambió después; revertir requiere revisión manual'); continue;
    }
    // 2. Lo incorporado sigue presente.
    if (incorporados.some(d => !g.contents.includes(d))) { rechazar('La escuela retiró un contenido incorporado; revertir requiere revisión manual'); continue; }
    // 3. Huella completa de la parte histórica (texto, metadatos y procedencia).
    let fila = null;
    if (op.parte) {
      fila = arr(mapa.phase2V28.customContents).find(c => c.id === op.parte) || null;
      const entrada = arr(g.homologacionesParciales).find(p => p.id === op.parte) || null;
      if (!fila || !entrada || !g.contents.includes(op.parte)) { rechazar('La parte histórica ya no está completa; revertir requiere revisión manual'); continue; }
      if (!op.huellaFila || huella(fila) !== op.huellaFila || huella(entrada) !== op.huellaParte) {
        rechazar('La escuela editó la parte histórica después; no se elimina'); continue;
      }
    }
    // 4. Qué se retiraría, sobre los planes ya restaurados.
    const restaurados = new Map(op.planes.map(pl => [pl.indice, pl.antes]));
    const usadosGrupo = idsEnPlanes(g, restaurados);
    const quitarContenido = [], quitarClave = [], retenerContenido = [], retenerClave = [];
    for (const d of op.destinos) {
      const restantes = arr(g.origenesContenido?.[d]).filter(o => o !== op.origen);
      const vigente = propiedad[clavePropiedad(op.slot, d)];
      const propioC = vigente?.contenido === true;
      const propioK = vigente?.clave === true;
      if (restantes.length) {
        // Otra homologación vigente depende del destino: se conserva.
        if (propioC) retenerContenido.push(d);
        if (propioK) retenerClave.push(d);
        continue;
      }
      if (propioC && g.contents.includes(d)) quitarContenido.push(d);
      if (propioK) quitarClave.push(d);
    }
    const usado = quitarContenido.filter(d => usadosGrupo.has(d));
    if (usado.length) { rechazar('La escuela usa ' + usado.join(', ') + ' en otro plan vigente; retirarlo dejaría una referencia huérfana'); continue; }
    if (op.parte) {
      const enOtros = Object.entries(grupos).filter(([slot, otro]) => slot !== op.slot &&
        (arr(otro?.contents).includes(op.parte) || idsEnPlanes(otro).has(op.parte))).map(([slot]) => slot);
      if (usadosGrupo.has(op.parte) || enOtros.length) {
        rechazar('La parte histórica se usa en un plan o espacio vigente' + (enOtros.length ? ' (' + enOtros.join(', ') + ')' : '') + '; no se elimina'); continue;
      }
    }
    // 5. Aplicar la reversión de esta operación.
    for (const pl of op.planes) g.plansBimestrales[pl.indice].contentIds = [...pl.antes];
    for (const d of op.destinos) {
      if (!Array.isArray(g.origenesContenido?.[d])) continue;
      g.origenesContenido[d] = g.origenesContenido[d].filter(o => o !== op.origen);
    }
    g.contents = g.contents.filter(d => !quitarContenido.includes(d) && d !== op.parte);
    for (const d of quitarClave) if (!arr(g.origenesContenido?.[d]).length) delete g.origenesContenido[d];
    if (op.parte) {
      mapa.phase2V28.customContents = mapa.phase2V28.customContents.filter(c => c.id !== op.parte);
      g.homologacionesParciales = arr(g.homologacionesParciales).filter(p => p.id !== op.parte);
      // Si la lista vigente pertenece a una rehomologación y quedó vacía, se retira
      // (el espacio vuelve a su forma previa) y se consume esa propiedad.
      if (!g.homologacionesParciales.length && listas[op.slot] === true) { delete g.homologacionesParciales; delete listas[op.slot]; }
    }
    // Consumir la propiedad cuando se extingue la última dependencia.
    // El historial conserva la retención, pero no autoriza retiros futuros.
    for (const d of op.destinos) {
      if (!arr(g.origenesContenido?.[d]).length) delete propiedad[clavePropiedad(op.slot, d)];
    }
    libro.propiedadActiva = propiedad;
    libro.listasParciales = listas;
    op.retenidos = { contenidos: retenerContenido, claves: retenerClave };
    op.revertida = true; op.fechaReversion = fecha;
    revertidas.push(id);
  }
  return { estadoV2: siguiente, revertidas, rechazadas };
}
