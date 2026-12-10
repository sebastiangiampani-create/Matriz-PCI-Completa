/**
 * Hallazgos de la auditoría cruzada del PR #84:
 * 1) conservación de selecciones históricas en planes, 2) rehomologación
 * posterior, 3) indicadores de conservación y cobertura, 4) edición de partes.
 * Usa los catálogos y tablas reales del repositorio. Las aprobaciones son una
 * simulación en memoria: la tabla publicada no se modifica.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMatrixContents, loadV2Fg } from '../src/integracion-curricular/catalogos.js';
import { mappingKey } from '../src/integracion-curricular/homologaciones.js';
import * as eq from '../src/homologacion/equivalencias.mjs';
import { prepararContratoEquivalencias } from '../src/migracion/contrato-equivalencias-v2.mjs';
import { migrarLegadoFgAV2, materiasMotorMedia } from '../src/migracion/legado-fg-a-v2.mjs';
import { aplicarMigracionEnEstadoV2 } from '../src/migracion/aplicar-en-v2.mjs';
import { conjuntosAcreditables } from '../src/migracion/partes-historicas-v2.mjs';
import { prepararRehomologacion, aplicarRehomologacion, revertirRehomologacion, canon } from '../src/migracion/rehomologacion-v2.mjs';
import { seleccionesHistoricas, combinarSeleccion, textoHistorico, htmlSeleccionesHistoricas, admitirEdicionParcial, REEMPLAZOS_EDITOR_PLANES } from '../src/aplicacion-v2/planes-historicos.mjs';

const RAIZ = new URL('../', import.meta.url);
const fetchFn = async url => { const t = readFileSync(new URL(url), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; };
const matrixRows = await loadMatrixContents({ fetchFn, base: new URL('data', RAIZ).href });
const v2FgRows = await loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', RAIZ).href });
const subjects = materiasMotorMedia(JSON.parse(readFileSync(new URL('vendor/pci-sec-aprende-v2/data/materias-v2.json', RAIZ), 'utf8')));
const TABLA = JSON.parse(readFileSync(new URL('data/homologacion/equivalencias-fg-v1.json', RAIZ), 'utf8'));
const FIXTURE = JSON.parse(readFileSync(new URL('tests/fixtures/planes-historicos-20261209.json', RAIZ), 'utf8'));
const ORI = 'Ciencias Sociales y Humanidades', FECHA = '2026-12-09T18:00:00.000Z';
const aprobar = claves => ({ ...structuredClone(TABLA), entradas: Object.fromEntries(Object.entries(TABLA.entradas).map(([k, e]) =>
  [k, claves.includes(k) ? { ...structuredClone(e), fuente: { documento: 'Simulación de prueba' }, revision: { estado: 'aprobada', equipo: 'Equipo de prueba', fecha: '2026-12-09' } } : e])) });
const contrato = tabla => prepararContratoEquivalencias({ tabla, matrixRows, v2FgRows, adapter: eq });
const migrar = (areas, c, model = 'media') => migrarLegadoFgAV2({ legacyState: { profile: 'comun', areas }, matrixRows, v2FgRows,
  model: { model, subjects: model === 'media' ? subjects : [] }, orientationId: ORI, ...(model === 'media' ? c : {}) });
const aplicar = (p, estado = { active: ORI, maps: {} }) => aplicarMigracionEnEstadoV2(estado, { ...p, fecha: FECHA });
const kA1 = mappingKey('Artes', 1, 'c1'), kA2 = mappingKey('Artes', 1, 'c2');
const taller = (items, planes) => ({ Artes: { groups: [{ id: 'artes-workshop-1', name: 'Taller', level: 1, startTerm: 1, endTerm: 1,
  items, customItems: [], plansBimestrales: planes }] } });
const editorGuarda = (grupo, plan) => combinarSeleccion({ anteriores: plan.contentIds, visibles: grupo.contents,
  marcadas: plan.contentIds.filter(id => grupo.contents.includes(id)),
  historicasVisibles: seleccionesHistoricas(grupo, plan), historicasMarcadas: seleccionesHistoricas(grupo, plan) });

// ── 1. Planes ───────────────────────────────────────────────────────────
test('Planes: los reemplazos del editor existen una sola vez en vendor y en los derivados de Técnica y BA +15', () => {
  for (const archivo of ['vendor/pci-sec-aprende-v2/src/v38-phase2-workspace.js', 'src/v2-familia/v38-phase2-workspace.js']) {
    const fuente = readFileSync(new URL(archivo, RAIZ), 'utf8');
    for (const [original] of REEMPLAZOS_EDITOR_PLANES) assert.equal(fuente.split(original).length, 2, archivo);
  }
});

test('Planes: guardar conserva selecciones históricas no visibles; solo se retiran si se destildan', () => {
  const g = { contents: ['fg-1', 'fg-2'] }, p = { contentIds: ['c9', 'fg-1', 'c7'] };
  assert.deepEqual(seleccionesHistoricas(g, p), ['c9', 'c7']);
  // Editor antiguo: solo casillas V2 → se perdían c9 y c7. Ahora, sin mostrarlas, se conservan.
  assert.deepEqual(combinarSeleccion({ anteriores: p.contentIds, visibles: ['fg-1', 'fg-2'], marcadas: ['fg-1', 'fg-2'] }), ['c9', 'fg-1', 'c7', 'fg-2']);
  // Mostradas y tildadas: se conservan; destildada explícitamente: se retira.
  assert.deepEqual(combinarSeleccion({ anteriores: p.contentIds, visibles: ['fg-1', 'fg-2'], marcadas: [], historicasVisibles: ['c9', 'c7'], historicasMarcadas: ['c7'] }), ['c7']);
});

test('Planes: se muestra el texto original con las clases existentes del editor', () => {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const grupo = { contents: [], grupoOriginal: { customItems: [{ id: 'custom-1', text: 'Saber propio' }] } };
  const resolver = id => textoHistorico(id, { grupo, catalogos: [{ etiqueta: 'Matriz PCI anterior', filas: matrixRows }] });
  const html = htmlSeleccionesHistoricas({ data: grupo }, { contentIds: ['c1', 'custom-1', 'x-desconocido'] }, true, esc, resolver);
  assert.match(html, /class="v38-pick-title">Selecciones históricas pendientes de homologación/);
  assert.match(html, /data-phist="c1" checked/);
  assert.ok(html.includes(esc(matrixRows.find(r => r.id === 'c1').text)));
  assert.ok(html.includes('Saber propio'));
  assert.ok(html.includes('Selección histórica x-desconocido'));
  assert.ok(!/style=/.test(html), 'sin estilos nuevos');
  assert.match(htmlSeleccionesHistoricas({ data: grupo }, { contentIds: ['c1'] }, false, esc, resolver), /checked disabled/);
});

test('Planes reales: las 257 selecciones de los 45 planes quedan representadas tras migrar y guardar', async () => {
  const c = await contrato(TABLA);
  const porEscuela = new Map();
  for (const g of FIXTURE.grupos) (porEscuela.get(g.e) || porEscuela.set(g.e, []).get(g.e)).push(g);
  let planes = 0, selecciones = 0, mapeadas = 0, historicas = 0;
  for (const grupos of porEscuela.values()) {
    const tecnica = grupos[0].p === 'tecnica';
    const areas = {};
    for (const g of grupos) (areas[g.a] ??= { groups: [] }).groups.push({ id: g.id, name: g.id, level: g.n, startTerm: g.s, endTerm: g.s,
      items: g.i, customItems: g.c.map(id => ({ id, text: 'Texto propio de prueba' })), plansBimestrales: g.pl.map(p => ({ number: p.n, contentIds: [...p.c] })) });
    const p = migrar(areas, c, tecnica ? 'tecnica' : 'media'), s = aplicar(p), m = s.maps[ORI];
    for (const g of grupos) {
      const ubicado = Object.entries(m.phase2V28.groups).find(([, x]) => x.legacyGroupId === g.id && x.grupoOriginal.level === g.n);
      const bloqueado = [...p.pendientes, ...p.sinUbicar].some(x => x.tipo === 'agrupamiento' && x.grupoOriginal?.id === g.id);
      for (const original of g.pl) {
        if (!original.c.length) continue;
        planes++; selecciones += original.c.length;
        if (!ubicado) { assert.ok(bloqueado, 'grupo sin ubicar ni conservar: ' + g.id); historicas += original.c.length; continue; }
        const [, grupo] = ubicado;
        const plan = grupo.plansBimestrales.find(x => Number(x.number) === original.n);
        const guardado = editorGuarda(grupo, plan);
        for (const id of original.c) {
          const destinos = Object.entries(grupo.origenesContenido || {}).filter(([, o]) => o.includes(id)).map(([d]) => d);
          const parte = (grupo.homologacionesParciales || []).find(x => x.matrixId === id);
          const representado = guardado.includes(id) || destinos.some(d => guardado.includes(d)) || (parte && guardado.includes(parte.id));
          assert.ok(representado, 'selección perdida: ' + g.e + '/' + g.id + '/' + id);
          if (guardado.includes(id)) historicas++; else mapeadas++;
        }
      }
    }
  }
  assert.equal(planes, 45);
  assert.equal(selecciones, 257);
  assert.equal(mapeadas + historicas, 257);
  assert.ok(historicas > 0, 'hay selecciones que solo se conservan como históricas');
});

// ── 2. Rehomologación ──────────────────────────────────────────────────
async function escenario() {
  const sin = await contrato(TABLA);
  const areas = taller(['c1', 'c2', 'c3'], [{ number: 1, objectives: 'Plan', contentIds: ['c1', 'c2', 'c3'] }, { number: 2, contentIds: ['c2'] }]);
  const s0 = aplicar(migrar(areas, sin));
  const con = await contrato(aprobar([kA1, kA2]));
  const propuesta = migrar(areas, con);
  return { areas, s0, con, propuesta };
}

test('Rehomologación: vista previa, aplicación atómica, planes remapeados y sin duplicados', async () => {
  const { s0, con, propuesta } = await escenario();
  const antes = canon(s0);
  const rev = prepararRehomologacion({ estado: s0, propuesta });
  assert.equal(canon(s0), antes, 'la vista previa no modifica el PCI');
  assert.equal(rev.operaciones.length, 2);
  const r = aplicarRehomologacion({ estado: s0, revision: rev, seleccion: rev.operaciones.map(o => o.id), fecha: FECHA });
  const m = r.estadoV2.maps[ORI], [slot, g] = Object.entries(m.phase2V28.groups)[0];
  assert.equal(g.homologacionesParciales.length, 2);
  assert.equal(new Set(g.contents).size, g.contents.length);
  const ids = g.homologacionesParciales.map(x => x.id);
  assert.deepEqual(g.plansBimestrales[0].contentIds, [...ids, 'c3'], 'c1 y c2 pasan a sus partes; c3 sigue como selección histórica');
  assert.deepEqual(g.plansBimestrales[1].contentIds, [ids[1]]);
  assert.equal(g.plansBimestrales[0].objectives, 'Plan');
  assert.equal(m.migracionLegado.fecha, s0.maps[ORI].migracionLegado.fecha, 'no se rehace la migración inicial');
  const grupos = [{ id: slot, area: 'Artes', year: 1, data: g, subjectIds: [...m.placements[slot]] }];
  assert.equal(conjuntosAcreditables({ mapa: m, grupos, universo: v2FgRows, contrato: con }).length, 1, 'cobertura conjunta disponible');
  // Idempotencia
  assert.equal(prepararRehomologacion({ estado: r.estadoV2, propuesta }).operaciones.length, 0);
  assert.throws(() => aplicarRehomologacion({ estado: r.estadoV2, revision: rev, seleccion: rev.operaciones.map(o => o.id), fecha: FECHA }), /cambió/);
});

test('Rehomologación: concurrencia y atomicidad', async () => {
  const { s0, propuesta } = await escenario();
  const rev = prepararRehomologacion({ estado: s0, propuesta });
  const otraPestana = structuredClone(s0);
  Object.values(otraPestana.maps[ORI].phase2V28.groups)[0].objectives = 'Cambio de otra persona';
  assert.throws(() => aplicarRehomologacion({ estado: otraPestana, revision: rev, seleccion: [rev.operaciones[0].id], fecha: FECHA }), /cambió desde la vista previa/);
  const roto = structuredClone(rev);
  roto.operaciones[1].fila.groupId = 'otro-espacio';
  const copia = canon(s0);
  assert.throws(() => aplicarRehomologacion({ estado: s0, revision: roto, seleccion: roto.operaciones.map(o => o.id), fecha: FECHA }), /no se aplicó nada/);
  assert.equal(canon(s0), copia, 'un fallo no deja cambios parciales');
});

test('Rehomologación: reversión solo si lo agregado sigue intacto', async () => {
  const { s0, propuesta } = await escenario();
  const rev = prepararRehomologacion({ estado: s0, propuesta });
  const r = aplicarRehomologacion({ estado: s0, revision: rev, seleccion: rev.operaciones.map(o => o.id), fecha: FECHA });
  const [op1, op2] = rev.operaciones.map(o => o.id);
  // op1 y op2 comparten el plan 1: op1 no se revierte sola mientras op2 siga aplicada.
  assert.deepEqual(revertirRehomologacion({ estado: r.estadoV2, ids: [op1], fecha: FECHA }).revertidas, []);
  assert.deepEqual(revertirRehomologacion({ estado: r.estadoV2, ids: [op2], fecha: FECHA }).revertidas, [op2]);
  const editado = structuredClone(r.estadoV2);
  Object.values(editado.maps[ORI].phase2V28.groups)[0].plansBimestrales[1].contentIds = [];
  const tras = revertirRehomologacion({ estado: editado, ids: [op2], fecha: FECHA });
  assert.deepEqual(tras.revertidas, []);
  assert.match(tras.rechazadas[0].motivo, /cambió después/);
  const total = revertirRehomologacion({ estado: r.estadoV2, ids: [op1, op2], fecha: FECHA });
  const g0 = Object.values(s0.maps[ORI].phase2V28.groups)[0], g1 = Object.values(total.estadoV2.maps[ORI].phase2V28.groups)[0];
  assert.deepEqual(g1.contents, g0.contents);
  assert.deepEqual(g1.plansBimestrales, g0.plansBimestrales);
  assert.deepEqual(total.estadoV2.maps[ORI].phase2V28.customContents, s0.maps[ORI].phase2V28.customContents);
  assert.equal(prepararRehomologacion({ estado: total.estadoV2, propuesta }).operaciones.length, 2, 'una operación revertida puede volver a ofrecerse');
});

test('Rehomologación: respeta cambios de la escuela y otros mapas', async () => {
  const k = Object.entries(TABLA.entradas).find(([, e]) => e.decision === 'equivalente' && e.area === 'Artes' && e.year === 1 && !e.anioDestino)?.[0];
  const e = TABLA.entradas[k];
  const areas = taller([e.matrixId], [{ number: 1, contentIds: [e.matrixId] }]);
  const s0 = aplicar(migrar(areas, await contrato(TABLA)));
  s0.maps['Otra orientación'] = { placements: {}, phase2V28: { groups: { x: { origen: 'pci-anterior', legacyGroupId: 'artes-workshop-1', contents: [], grupoOriginal: { items: [e.matrixId] } } } } };
  const propuesta = migrar(areas, await contrato(aprobar([k])));
  // La escuela ya había agregado el destino a mano: no se duplica.
  const g = Object.values(s0.maps[ORI].phase2V28.groups)[0];
  g.contents.push(e.referenceIds[0]);
  const rev = prepararRehomologacion({ estado: s0, propuesta });
  assert.equal(rev.operaciones.length, 1);
  assert.deepEqual(rev.operaciones[0].agregar, []);
  const r = aplicarRehomologacion({ estado: s0, revision: rev, seleccion: [rev.operaciones[0].id], fecha: FECHA });
  const g1 = Object.values(r.estadoV2.maps[ORI].phase2V28.groups)[0];
  assert.equal(g1.contents.filter(x => x === e.referenceIds[0]).length, 1);
  assert.deepEqual(g1.plansBimestrales[0].contentIds, [e.referenceIds[0]]);
  assert.deepEqual(r.estadoV2.maps['Otra orientación'], s0.maps['Otra orientación'], 'otro PCI/turno/orientación intacto');
  // Un destino que la escuela retiró después no se repone.
  const retiro = structuredClone(s0);
  const gr = Object.values(retiro.maps[ORI].phase2V28.groups)[0];
  gr.contents = gr.contents.filter(x => x !== e.referenceIds[0]);
  gr.origenesContenido = { [e.referenceIds[0]]: ['otro-origen'] };
  // Sin sustituto disponible no hay operación: el ID histórico sigue pendiente (regresión 2).
  const rev2 = prepararRehomologacion({ estado: retiro, propuesta });
  assert.equal(rev2.operaciones.length, 0);
  assert.match(rev2.observaciones.find(o => o.origen === e.matrixId).motivo, /retirado por la escuela/);
});

test('Rehomologación: Técnica y BA +15 no consumen la tabla FG de Media', async () => {
  const c = await contrato(aprobar([kA1]));
  for (const model of ['tecnica', 'ba15'])
    assert.throws(() => migrarLegadoFgAV2({ legacyState: { profile: 'comun', areas: taller(['c1'], []) }, matrixRows, v2FgRows,
      model: { model, subjects: [] }, orientationId: ORI, ...c }), /no se usan para Técnica ni BA \+15/);
  assert.throws(() => prepararRehomologacion({ estado: { active: ORI, maps: { [ORI]: { phase2V28: { groups: {} } } } }, propuesta: { groups: {} } }), /incorporación inicial/);
});

// ── 3. Indicadores ─────────────────────────────────────────────────────
test('Indicadores: completos, partes conservadas, no transferibles y pendientes por separado', async () => {
  const neg = Object.entries(TABLA.entradas).find(([, e]) => e.decision === 'incompatible-estructural')[0];
  const ne = TABLA.entradas[neg];
  const tabla = aprobar([kA1, neg]);
  const c = await contrato(tabla);
  const areas = { Artes: { groups: [
    { id: 'a1', name: 'T1', level: 1, startTerm: 1, endTerm: 1, items: ['c1', 'c3'], customItems: [], plansBimestrales: [] },
    { id: 'a3', name: 'T3', level: ne.year, startTerm: 2 * ne.year - 1, endTerm: 2 * ne.year - 1, items: [ne.matrixId], customItems: [], plansBimestrales: [] }] } };
  const p = migrar(areas, c);
  assert.equal(p.resumen.contenidosParcialesConservados, 1);
  assert.ok(p.resumen.contenidosPendientes >= 1, 'c3 sin aprobar sigue pendiente');
  assert.ok(!p.pendientes.some(x => x.matrixId === 'c1' && x.estado !== 'parcial'));
  assert.equal(p.resumen.contenidosDirectos, 0, 'una parte no es cobertura completa');
});

// ── 4. Edición de partes ───────────────────────────────────────────────
test('Edición de partes: se advierte solo si cambia el texto de una parte histórica', () => {
  const parte = { tipoOrigen: 'equivalente-parcial', text: 'Texturas táctiles.' };
  let pedidos = 0;
  const confirmar = r => () => { pedidos++; return r; };
  assert.equal(admitirEdicionParcial(parte, 'Texturas táctiles.', confirmar(false)), true);
  assert.equal(admitirEdicionParcial({ text: 'Propio' }, 'Otro', confirmar(false)), true);
  assert.equal(admitirEdicionParcial(parte, 'Texturas', confirmar(false)), false);
  assert.equal(admitirEdicionParcial(parte, 'Texturas', confirmar(true)), true);
  assert.equal(pedidos, 2);
});
