/**
 * Validación de conservación con datos reales, en copia aislada y local.
 *
 * Uso: node scripts/validar-conservacion-real.mjs <modulo.mjs> [más módulos…]
 * Cada módulo exporta `legado` (pci_proposals.data de una escuela; los textos
 * largos pueden venir como huellas). Los datos reales NUNCA se guardan en el
 * repositorio: el script solo lee la ruta indicada e informa conteos.
 *
 * Recorre: migración Media con el contrato curricular vigente, cargado igual
 * que en la aplicación (cargarContratoEquivalenciasFg + filtrarContratoPorMotor
 * sobre la tabla publicada), en varias
 * orientaciones → aplicación al estado V2 → guardado simulado de cada plan en
 * el editor → rehomologación con aprobaciones simuladas SOLO en memoria →
 * reversión total. Verifica que nada del trabajo anterior se pierda.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const RAIZ = new URL('../', import.meta.url);
const { problemasProcedenciaPlan, problemasCamposPlan } = await import(new URL('scripts/lib/procedencia-planes.mjs', RAIZ));
const { loadMatrixContents, loadV2Fg } = await import(new URL('src/integracion-curricular/catalogos.js', RAIZ));
const { mappingKey } = await import(new URL('src/integracion-curricular/homologaciones.js', RAIZ));
const eq = await import(new URL('src/homologacion/equivalencias.mjs', RAIZ));
const { prepararContratoEquivalencias, cargarContratoEquivalenciasFg, filtrarContratoPorMotor } = await import(new URL('src/migracion/contrato-equivalencias-v2.mjs', RAIZ));
const { migrarLegadoFgAV2, materiasMotorMedia, agrupamientoVacio } = await import(new URL('src/migracion/legado-fg-a-v2.mjs', RAIZ));
const { aplicarMigracionEnEstadoV2 } = await import(new URL('src/migracion/aplicar-en-v2.mjs', RAIZ));
const { prepararRehomologacion, aplicarRehomologacion, revertirRehomologacion, canon } = await import(new URL('src/migracion/rehomologacion-v2.mjs', RAIZ));
const { seleccionesHistoricas, combinarSeleccion } = await import(new URL('src/aplicacion-v2/planes-historicos.mjs', RAIZ));

// Solo para las pruebas de la propia validación: altera en memoria el resultado de la
// migración para comprobar que el validador detecta pérdidas. Nunca se usa con datos reales.
const MUTAR = process.env.PCI_VALIDACION_MUTAR ? (await import(pathToFileURL(process.env.PCI_VALIDACION_MUTAR).href)).mutar : null;
const fetchFn = async url => { const t = readFileSync(new URL(url), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; };
const matrixRows = await loadMatrixContents({ fetchFn, base: new URL('data', RAIZ).href });
const v2FgRows = await loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', RAIZ).href });
const subjects = materiasMotorMedia(JSON.parse(readFileSync(new URL('vendor/pci-sec-aprende-v2/data/materias-v2.json', RAIZ), 'utf8')));
const TABLA = JSON.parse(readFileSync(new URL('data/homologacion/equivalencias-fg-v1.json', RAIZ), 'utf8'));
const tablaHuella = createHash('sha256').update(readFileSync(new URL('data/homologacion/equivalencias-fg-v1.json', RAIZ))).digest('hex');
const ORIENTACIONES = ['Ciencias Sociales y Humanidades', 'Economía y Administración', 'Ciencias Naturales'];
const FECHA = '2026-12-09T18:00:00.000Z';
const texto = v => typeof v === 'string' ? v.trim() : '';
const { findSpecialty } = await import(new URL('src/tecnica/pautas-pci-20261005.mjs', RAIZ));
const { loadTechnicalV2Profile } = await import(new URL('src/v2-familia/catalogos-modalidad.mjs', RAIZ));

/** Contrato vigente: mismo cargador que la aplicación (tabla publicada y ámbitos), filtrado por el motor. */
const contratoPublicado = async legado => filtrarContratoPorMotor(
  await cargarContratoEquivalenciasFg({ matrixRows, legacyState: legado, fetchFn, base: RAIZ }), v2FgRows);

/** Aprobaciones simuladas SOLO en memoria (nunca se escriben en la tabla publicada). */
async function contratoSimulado(legado) {
  const claves = new Set();
  for (const [area, a] of Object.entries(legado.areas)) for (const g of a.groups || []) for (const id of g.items || []) claves.add(mappingKey(area, g.level, id));
  const tabla = { ...structuredClone(TABLA), entradas: Object.fromEntries(Object.entries(TABLA.entradas).map(([k, e]) =>
    [k, claves.has(k) && e.revision?.estado === 'propuesta' ? { ...structuredClone(e), fuente: { documento: 'Simulación local de validación' },
      revision: { estado: 'aprobada', equipo: 'Simulación local (no publicada)', fecha: '2026-12-09' } } : e])) };
  const vigente = await cargarContratoEquivalenciasFg({ matrixRows, legacyState: legado, fetchFn, base: RAIZ });
  const simulado = await prepararContratoEquivalencias({ tabla, matrixRows, v2FgRows, adapter: eq });
  return filtrarContratoPorMotor({ ...simulado, historicosAmbito: vigente.historicosAmbito, decisionesAmbito: vigente.decisionesAmbito }, v2FgRows);
}

async function validar(legado, orientacion, perfilTecnico = null) {
  const original = canon(legado);
  const r = { orientacion, modalidad: perfilTecnico ? 'tecnica' : 'media', grupos: 0, vaciosOmitidos: 0, migrados: 0, conservadosSinUbicar: 0, items: 0, itemsRepresentados: 0, itemsPendientes: 0, itemsOtroAnio: 0,
    propios: 0, planes: 0, selecciones: 0, idsDuplicados: [], idsFueraDeCatalogo: 0, rehomologacion: null };
  const migrar = extra => migrarLegadoFgAV2({ legacyState: { profile: 'comun', ...structuredClone(legado) }, matrixRows,
    v2FgRows: perfilTecnico ? perfilTecnico.contents.fg : v2FgRows,
    model: { model: perfilTecnico ? 'tecnica' : 'media', subjects: perfilTecnico ? perfilTecnico.subjects : subjects }, orientationId: orientacion, ...extra });
  const contrato = perfilTecnico ? {} : await contratoPublicado(legado);
  r.contratoVigente = { aprobadas: Object.keys(contrato.approvedMappings || {}).length, decisionesAmbito: Object.keys(contrato.decisionesAmbito || {}).length,
    ambito: perfilTecnico ? 'Técnica (sin contrato de Media)' : 'Media' };
  const p = migrar(contrato);
  if (MUTAR) MUTAR(p);
  const v2 = Object.entries(p.groups);
  // Antes de atribuir contenidos, exigir multiplicidad de originales íntegros.
  // Dos originales gemelos pueden vivir en áreas diferentes. Si uno se altera,
  // el otro no debe ocultar la pérdida ni atribuir sus pendientes al primero.
  const copias = new Map();
  for (const g of [...v2.map(([,g]) => g.grupoOriginal), ...[...p.pendientes,...p.sinUbicar].filter(x => x.tipo === 'agrupamiento').map(x => x.grupoOriginal)]) {
    if (g === undefined) continue;
    const k = canon(g); copias.set(k,(copias.get(k)||0)+1);
  }
  for (const [area,a] of Object.entries(legado.areas)) for (const g of a.groups || []) {
    if (agrupamientoVacio(g)) continue;
    const k = canon(g), n = copias.get(k)||0;
    assert.ok(n > 0, `${area}/${g.id}: agrupamiento con trabajo sin destino V2 ni original conservado`);
    copias.set(k,n-1);
  }
  const usadosBloqueados = new Set(), usadosVacios = new Set();
  const usados = new Set(); // correspondencia uno a uno: un destino V2 no puede justificar dos agrupamientos
  const vistos = new Map(), catalogo = new Set(matrixRows.map(x => x.id));

  for (const [area, a] of Object.entries(legado.areas)) for (const g of a.groups || []) {
    r.grupos++;
    vistos.set(g.id, (vistos.get(g.id) || 0) + 1);
    const items = g.items || [], propios = g.customItems || [], planes = g.plansBimestrales || [];
    r.items += items.length; r.propios += propios.length; r.planes += planes.length;
    r.idsFueraDeCatalogo += items.filter(id => !catalogo.has(id)).length;
    const conTrabajo = !agrupamientoVacio(g);
    // El original de cada agrupamiento se conserva íntegro (se compara por contenido, no por id: hay ids duplicados).
    // Destino: copia íntegra del original (igualdad exacta), mismo id histórico y no usado por otro agrupamiento.
    const destino = v2.filter(([slot, x]) => !usados.has(slot) && x.legacyGroupId === String(g.id ?? '') && canon(x.grupoOriginal) === canon(g));
    if (!conTrabajo) {
      const omitido = p.omitidosVacios.find(o => !usadosVacios.has(o) && o.grupoId === String(g.id ?? '') && o.area === area && o.nivel === (g.level ?? null));
      assert.ok(omitido || destino.length, `${area}/${g.id}: grupo vacío ni omitido ni migrado`);
      if (destino.length) usados.add(destino[0][0]); else { usadosVacios.add(omitido); r.vaciosOmitidos++; }
      continue;
    }
    if (!destino.length) {
      // Sin espacio V2: debe quedar conservado íntegro (pendiente o sin ubicar), también uno a uno.
      const resguardo = [...(p.pendientes || []), ...(p.sinUbicar || [])].find(x => x.tipo === 'agrupamiento' && x.area === area &&
        !usadosBloqueados.has(x) && canon(x.grupoOriginal) === canon(g));
      assert.ok(resguardo, `${area}/${g.id} (${g.name}): agrupamiento con trabajo sin destino V2 ni original conservado`);
      usadosBloqueados.add(resguardo); r.conservadosSinUbicar++;
      continue;
    }
    r.migrados++;
    const [slot, gv] = destino[0];
    usados.add(slot);
    // Textos del agrupamiento.
    for (const [campo, v2campo] of [['objective', 'objectives'], ['synopsis', 'synopsis'], ['context', 'context']])
      if (texto(g[campo])) assert.ok(texto(gv[v2campo]) === texto(g[campo]) || texto(gv.grupoOriginal?.[campo]) === texto(g[campo]), `${slot}: ${campo} conservado`);
    // Contenidos: representados, pendientes con su origen, o de otro año; y siempre en el original.
    assert.deepEqual(gv.grupoOriginal.items, items, `${slot}: lista original de contenidos íntegra`);
    const origenes = new Set(Object.entries(gv.origenesContenido || {}).filter(([destino]) => gv.contents.includes(destino)).flatMap(([, ids]) => ids));
    for (const id of new Set(items)) {
      if (origenes.has(id)) r.itemsRepresentados++;
      else if (p.pendientes.some(x => x.tipo === 'contenido' && x.slot === slot && x.area === area && x.grupoId === String(g.id ?? '') && x.matrixId === id)) r.itemsPendientes++;
      else if ((gv.contenidosOtroAnio || []).some(x => x.matrixId === id)) r.itemsOtroAnio++;
      else assert.fail(`${slot}: el contenido ${id} no quedó representado, pendiente ni de otro año`);
    }
    // Propios: conservados en el original del agrupamiento.
    assert.deepEqual(gv.grupoOriginal.customItems || [], propios, `${slot}: contenidos propios íntegros`);
    // Planes: mismos números, objetivos y selecciones (las históricas incluidas).
    for (const pl of planes) {
      const pv = (gv.plansBimestrales || []).find(x => x.number === pl.number);
      assert.ok(pv, `${slot}: plan ${pl.number} conservado`);
      assert.deepEqual(problemasCamposPlan(pl, pv), [], `${slot}: campos históricos del plan ${pl.number}`);
      assert.deepEqual(problemasProcedenciaPlan({ planOriginal: pl, planV2: pv, origenesContenido: gv.origenesContenido }), [], `${slot}: procedencia exacta del plan ${pl.number}`);
      r.selecciones += (pl.contentIds || []).length;
    }
  }
  // Ningún destino V2 de trabajo histórico queda sin agrupamiento original que lo justifique.
  const huerfanos = v2.filter(([slot, x]) => x.origen === 'pci-anterior' && !usados.has(slot)).map(([slot]) => slot);
  assert.deepEqual(huerfanos, [], 'cada destino histórico corresponde a un único agrupamiento original');
  r.idsDuplicados = [...vistos].filter(([, n]) => n > 1).map(([id]) => id);

  // Aplicación al estado V2 y guardado simulado de cada plan en el editor.
  const estado = aplicarMigracionEnEstadoV2({ active: orientacion, maps: {} }, { ...p, fecha: FECHA });
  const mapa = estado.maps[orientacion];
  for (const [slot, g] of Object.entries(mapa.phase2V28.groups)) {
    assert.equal(canon(g.grupoOriginal), canon(p.groups[slot].grupoOriginal), `${slot}: original aplicado íntegro`);
    for (const pl of g.grupoOriginal.plansBimestrales || []) {
      const pv = (g.plansBimestrales || []).find(x => x.number === pl.number);
      assert.deepEqual(problemasCamposPlan(pl,pv), [], `${slot}: campos originales aplicados`);
      assert.deepEqual(problemasProcedenciaPlan({ planOriginal: pl, planV2: pv, origenesContenido: g.origenesContenido, contenidosAsignados: g.contents, partes: g.homologacionesParciales }), [], `${slot}: selección aplicada con procedencia real`);
    }
    for (const pl of g.plansBimestrales || []) {
    const hist = seleccionesHistoricas(g, pl);
    const guardado = combinarSeleccion({ anteriores: pl.contentIds, visibles: g.contents, marcadas: pl.contentIds.filter(id => g.contents.includes(id)),
      historicasVisibles: hist, historicasMarcadas: hist });
    assert.deepEqual([...guardado].sort(), [...pl.contentIds].sort(), 'guardar sin cambios conserva todas las selecciones');
  }

  }
  // Simular aprobaciones solo en Media. Técnica nunca consume el contrato Media.
  if (!perfilTecnico) {
  const propuesta = migrar(await contratoSimulado(legado));
  const rev = prepararRehomologacion({ estado, propuesta });
  if (rev.operaciones.length) {
    const ap = aplicarRehomologacion({ estado, revision: rev, seleccion: rev.operaciones.map(o => o.id), fecha: FECHA }).estadoV2;
    const gAp = Object.values(ap.maps[orientacion].phase2V28.groups);
    for (const g of gAp) assert.equal(new Set(g.contents).size, g.contents.length, 'sin duplicados tras rehomologar');
    const vuelta = revertirRehomologacion({ estado: ap, ids: rev.operaciones.map(o => o.id), fecha: FECHA });
    assert.deepEqual(vuelta.rechazadas, [], 'la reversión total es posible');
    const limpio = s => { const c = structuredClone(s); delete c.maps[orientacion].rehomologacionV1; return canon(c); };
    if (limpio(vuelta.estadoV2) !== limpio(estado) && process.env.DIAG) {
      const A = JSON.parse(limpio(estado)), B = JSON.parse(limpio(vuelta.estadoV2)), dif = [];
      const walk = (x, y, ruta) => { if (JSON.stringify(x) === JSON.stringify(y) || dif.length > 15) return;
        if (x && y && typeof x === 'object' && typeof y === 'object') for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], ruta + '.' + k);
        else dif.push(ruta + ': ' + JSON.stringify(x)?.slice(0, 160) + ' → ' + JSON.stringify(y)?.slice(0, 160)); };
      walk(A, B, 'estado'); console.error('DIAG', JSON.stringify(dif, null, 1));
    }
    assert.equal(limpio(vuelta.estadoV2), limpio(estado), 'revertir todo devuelve el estado incorporado');
  }
  r.rehomologacion = { operaciones: rev.operaciones.length, observaciones: rev.observaciones.length };
  }
  assert.equal(canon(legado), original, 'el original no se modifica');
  r.resumenMigracion = p.resumen;
  return r;
}

const rutas = process.argv.slice(2);
if (!rutas.length) { console.error('Indicá al menos un módulo con `legado`.'); process.exit(2); }
const informe = { fecha: new Date().toISOString(), tablaFgSha256: tablaHuella, escuelas: [] };
for (const ruta of rutas) {
  const { legado, escuela, especialidad } = await import(pathToFileURL(ruta).href);
  if (legado.profile === 'tecnica') {
    const esp = findSpecialty(especialidad);
    assert.ok(esp, 'Técnica exige exportar especialidad institucional verificada; no se infiere ni se convierte a Media');
    const fetchAnterior = globalThis.fetch;
    let perfil;
    try {
      globalThis.fetch = async input => {
        const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, RAIZ);
        assert.ok(url.protocol === 'file:' && url.href.startsWith(RAIZ.href), 'validación local: no se permite acceso externo');
        try { return new Response(readFileSync(url)); } catch (e) { if (e.code === 'ENOENT') return new Response('',{status:404}); throw e; }
      };
      perfil = await loadTechnicalV2Profile(esp.id);
    } finally { globalThis.fetch = fetchAnterior; }
    informe.escuelas.push({ escuela: escuela ?? ruta.split('/').pop(), ...(await validar(legado, perfil.track, perfil)) });
  } else {
    for (const o of ORIENTACIONES) informe.escuelas.push({ escuela: escuela ?? ruta.split('/').pop(), ...(await validar(legado, o)) });
  }
}
assert.equal(createHash('sha256').update(readFileSync(new URL('data/homologacion/equivalencias-fg-v1.json', RAIZ))).digest('hex'), tablaHuella, 'tabla publicada intacta');
console.log(JSON.stringify(informe, null, 1));
console.log('CONSERVACIÓN CON DATOS REALES OK: ' + informe.escuelas.length + ' recorridos');
