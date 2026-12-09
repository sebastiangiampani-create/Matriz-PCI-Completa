/**
 * Auditoría cruzada de la transferencia (rama de continuidad) con la tabla real.
 * Uso: AUDITORIA_RAIZ=/ruta/al/checkout/del/PR node --test tests/homologacion-auditoria-cruzada.test.mjs
 * Sin AUDITORIA_RAIZ, o si la rama auditada no tiene los módulos, las pruebas se omiten.
 * No usa red ni datos institucionales: la fuente histórica es sintética, con IDs del catálogo real.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const RAIZ = process.env.AUDITORIA_RAIZ ? pathToFileURL(process.env.AUDITORIA_RAIZ.replace(/\/?$/, '/')) : null;
const disponible = RAIZ && existsSync(new URL('src/migracion/partes-historicas-v2.mjs', RAIZ));
const omitir = disponible ? false : 'Definí AUDITORIA_RAIZ con un checkout de la rama de continuidad.';
const cargar = ruta => import(new URL(ruta, RAIZ).href);
const fetchFn = async url => {
  const contenido = readFileSync(new URL(url), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(contenido), text: async () => contenido };
};

let ctx;
async function preparar() {
  if (ctx) return ctx;
  const [eq, cat, hom, contrato, legado, aplicar, partes, conc] = await Promise.all([
    cargar('src/homologacion/equivalencias.mjs'), cargar('src/integracion-curricular/catalogos.js'),
    cargar('src/integracion-curricular/homologaciones.js'), cargar('src/migracion/contrato-equivalencias-v2.mjs'),
    cargar('src/migracion/legado-fg-a-v2.mjs'), cargar('src/migracion/aplicar-en-v2.mjs'),
    cargar('src/migracion/partes-historicas-v2.mjs'), cargar('src/migracion/conciliacion-legado-v2.mjs')]);
  const matrixRows = await cat.loadMatrixContents({ fetchFn, base: new URL('data', RAIZ).href });
  const v2FgRows = await cat.loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', RAIZ).href });
  const tabla = JSON.parse(readFileSync(new URL('data/homologacion/equivalencias-fg-v1.json', RAIZ), 'utf8'));
  const subjects = legado.materiasMotorMedia(JSON.parse(readFileSync(new URL('vendor/pci-sec-aprende-v2/data/materias-v2.json', RAIZ), 'utf8')));
  // Simulación de aprobación humana SOLO en memoria, para auditar el motor.
  const aprobar = (claves) => ({ ...structuredClone(tabla), entradas: Object.fromEntries(Object.entries(tabla.entradas).map(([k, e]) =>
    [k, claves(k, e) ? { ...structuredClone(e), fuente: { documento: 'Simulación de auditoría' },
      revision: { estado: 'aprobada', equipo: 'Equipo de auditoría', fecha: '2026-12-09' } } : e])) });
  const contratoDe = t => contrato.prepararContratoEquivalencias({ tabla: t, matrixRows, v2FgRows, adapter: eq });
  const migrar = (areas, c) => legado.migrarLegadoFgAV2({ legacyState: { profile: 'comun', areas }, matrixRows, v2FgRows,
    model: { model: 'media', subjects }, orientationId: 'Ciencias Sociales y Humanidades', ...c });
  const aplicarEn = (p, estado = { active: 'Ciencias Sociales y Humanidades', maps: {} }) =>
    aplicar.aplicarMigracionEnEstadoV2(estado, { ...p, fecha: '2026-12-09T18:00:00Z' });
  ctx = { eq, hom, conc, partes, matrixRows, v2FgRows, tabla, aprobar, contratoDe, migrar, aplicarEn };
  return ctx;
}
const v2Ids = c => new Set(c.v2FgRows.map(r => r.id));

/** Invariantes de conservación sobre un estado aplicado. */
function invariantes(c, p, estado, legacy) {
  const m = estado.maps[estado.active], custom = new Map(m.phase2V28.customContents.map(x => [x.id, x]));
  assert.equal(custom.size, m.phase2V28.customContents.length, 'IDs de contenidos propios únicos');
  const oficiales = v2Ids(c), huerfanasEnPlanes = [];
  for (const [slot, g] of Object.entries(m.phase2V28.groups)) {
    assert.equal(new Set(g.contents).size, g.contents.length, 'sin asignaciones duplicadas en ' + slot);
    for (const id of g.contents) assert.ok(oficiales.has(id) || custom.get(id)?.groupId === slot, 'asignación sin destino: ' + id);
    // Ningún destino V2 se acredita sólo por una parte histórica.
    const parciales = new Map((g.homologacionesParciales || []).map(x => [x.matrixId, x]));
    for (const [id, origenes] of Object.entries(g.origenesContenido || {}))
      assert.ok(origenes.some(o => !parciales.has(o) || parciales.get(o).destinosCompletos.includes(id)), 'cobertura completa indebida: ' + id);
    for (const plan of g.plansBimestrales || []) for (const id of plan.contentIds || [])
      if (!g.contents.includes(id)) huerfanasEnPlanes.push({ slot, id });
  }
  // Cada asignación histórica queda clasificada en exactamente una categoría.
  let total = 0;
  for (const [area, b] of Object.entries(legacy)) for (const gr of b.groups) {
    const slot = Object.entries(p.groups).find(([, x]) => x.legacyGroupId === String(gr.id) && x.grupoOriginal.level === gr.level)?.[0];
    for (const id of new Set(gr.items)) {
      total++;
      const g = slot && m.phase2V28.groups[slot];
      const transferido = g && Object.values(g.origenesContenido || {}).some(o => o.includes(id));
      const parcial = g && (g.homologacionesParciales || []).some(x => x.matrixId === id);
      const pendiente = p.pendientes.some(x => x.tipo === 'contenido' && x.matrixId === id && x.grupoId === String(gr.id) && x.estado !== 'parcial');
      const bloqueado = [...p.pendientes, ...p.sinUbicar].some(x => x.tipo === 'agrupamiento' && x.grupoOriginal?.id === gr.id);
      assert.ok(transferido || parcial || pendiente || bloqueado, 'contenido sin clasificar: ' + area + '/' + gr.id + '/' + id);
      if (parcial) assert.ok(custom.has((g.homologacionesParciales.find(x => x.matrixId === id)).id), 'parte sin fila propia: ' + id);
    }
  }
  return { total, huerfanasEnPlanes };
}

test('Con todas las propuestas aprobadas (simulación), cada asignación de una matriz realista queda clasificada y sin cobertura indebida', { skip: omitir }, async t => {
  const c = await preparar();
  const contrato = await c.contratoDe(c.aprobar((k, e) => e.revision.estado === 'propuesta'));
  // Matriz sintética con IDs reales: una entrada por cada área y año del inventario, con planes que seleccionan todo.
  const inventario = JSON.parse(readFileSync(new URL('data/homologacion/inventario-uso-20261209.json', RAIZ), 'utf8')).filas
    .filter(f => /^c\d+$/.test(f.matrixId));
  const areas = {};
  for (const f of inventario) {
    const grupos = ((areas[f.areaAgrupamiento] ??= { groups: [] }).groups);
    let g = grupos.find(x => x.level === f.year);
    if (!g) grupos.push(g = { id: 'aud-' + f.areaAgrupamiento.normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase() + '-' + f.year, name: 'Auditoría ' + f.year, level: f.year, startTerm: 2 * f.year - 1, endTerm: 2 * f.year - 1, items: [], customItems: [],
      plansBimestrales: [{ number: 1, objectives: 'Plan de auditoría', contentIds: [] }] });
    g.items.push(f.matrixId);
    g.plansBimestrales[0].contentIds.push(f.matrixId);
  }
  const p = c.migrar(areas, contrato);
  const s = c.aplicarEn(p);
  const { total, huerfanasEnPlanes } = invariantes(c, p, s, areas);
  assert.ok(total > 1500);
  assert.ok(p.resumen.contenidosParciales > 0);
  // Hallazgo: los planes conservan IDs históricos no resueltos fuera de contents.
  // El editor de planes solo guarda casillas marcadas de contents: al guardar el plan esas selecciones se pierden.
  t.diagnostic('Selecciones de plan fuera del espacio: ' + huerfanasEnPlanes.length + ' de ' + total + ' (' + [...new Set(huerfanasEnPlanes.map(x => x.id))].slice(0, 5).join(', ') + ')');
  assert.ok(huerfanasEnPlanes.every(x => !x.id.startsWith('custom:parcial:')), 'ninguna parte histórica queda huérfana en planes');
});

test('Cobertura conjunta real: Artes 1.º «Texturas visuales/ópticas. Texturas táctiles.» solo con sus dos componentes', { skip: omitir }, async () => {
  const c = await preparar();
  const k1 = c.hom.mappingKey('Artes', 1, 'c1'), k2 = c.hom.mappingKey('Artes', 1, 'c2');
  const contrato = await c.contratoDe(c.aprobar(k => k === k1 || k === k2));
  const destino = c.tabla.entradas[k1].referenceIds[0];
  assert.ok(contrato.conjuntosDeCobertura.some(x => x.destino === destino));
  const areas = { Artes: { groups: [{ id: 'a1', name: 'Taller', level: 1, startTerm: 1, endTerm: 1, items: ['c1', 'c2'], customItems: [], plansBimestrales: [] }] } };
  const p = c.migrar(areas, contrato), s = c.aplicarEn(p), m = s.maps[s.active];
  const [slot, g] = Object.entries(m.phase2V28.groups)[0];
  assert.ok(!g.contents.includes(destino), 'el destino no se agrega como asignación oficial');
  const grupos = [{ id: slot, area: 'Artes', year: 1, data: g, subjectIds: [...m.placements[slot]] }];
  assert.deepEqual(c.partes.conjuntosAcreditables({ mapa: m, grupos, universo: c.v2FgRows, contrato }), [destino]);
  const solo = structuredClone(s), ms = solo.maps[solo.active], gs = ms.phase2V28.groups[slot];
  gs.contents = gs.contents.slice(0, 1);
  assert.deepEqual(c.partes.conjuntosAcreditables({ mapa: ms, grupos: [{ ...grupos[0], data: gs }], universo: c.v2FgRows, contrato }), []);
});

test('Una parte de otro año se conserva y no acredita cobertura en el año de ubicación', { skip: omitir }, async () => {
  const c = await preparar();
  const [k, e] = Object.entries(c.tabla.entradas).find(([, e]) => e.decision === 'equivalente-parcial' && e.anioDestino && /^c\d+$/.test(e.matrixId));
  const contrato = await c.contratoDe(c.aprobar(x => x === k));
  const areas = { [e.areasAgrupamiento[0]]: { groups: [{ id: 'x', name: 'X', level: e.year, startTerm: 2 * e.year - 1, endTerm: 2 * e.year - 1, items: [e.matrixId], customItems: [], plansBimestrales: [] }] } };
  const p = c.migrar(areas, contrato), s = c.aplicarEn(p);
  invariantes(c, p, s, areas);
  const g = Object.values(s.maps[s.active].phase2V28.groups)[0];
  assert.ok(g.contents.every(id => id.startsWith('custom:parcial:')));
});

test('HALLAZGO · Una aprobación posterior a la migración no llega al PCI ya migrado', { skip: omitir }, async () => {
  const c = await preparar();
  const k1 = c.hom.mappingKey('Artes', 1, 'c1');
  const areas = { Artes: { groups: [{ id: 'a1', name: 'Taller', level: 1, startTerm: 1, endTerm: 1, items: ['c1'], customItems: [], plansBimestrales: [{ number: 1, objectives: 'O', contentIds: ['c1'] }] }] } };
  const sinAprobar = await c.contratoDe(c.tabla);
  const s1 = c.aplicarEn(c.migrar(areas, sinAprobar));
  const conAprobacion = await c.contratoDe(c.aprobar(k => k === k1));
  const p2 = c.migrar(areas, conAprobacion);
  assert.equal(p2.resumen.contenidosParciales, 1, 'con la tabla nueva la parte se conservaría');
  assert.deepEqual(c.aplicarEn(p2, s1), s1, 'el marcador impide aplicarla');
  const rev = c.conc.prepararConciliacion({ base: { profile: 'comun', areas }, vigente: { profile: 'comun', areas }, links: null,
    pci: { pci_id: 'p', model: 'comun' }, pcis: [{ pci_id: 'p', model: 'comun' }], estado: s1, propuesta: p2, sourceUpdatedAt: '2026-12-09T18:00:00Z' });
  assert.equal(rev.operations.length, 0, 'sin cambios de origen, la conciliación tampoco la ofrece');
  const g = Object.values(s1.maps[s1.active].phase2V28.groups)[0];
  assert.deepEqual(g.plansBimestrales[0].contentIds, ['c1'], 'el plan sigue apuntando a un ID histórico fuera del espacio');
  assert.ok(!g.contents.includes('c1'));
});

test('Conciliación: una parte agregada en origen se incorpora una sola vez y sin huérfanos', { skip: omitir }, async () => {
  const c = await preparar();
  const k1 = c.hom.mappingKey('Artes', 1, 'c1'), k2 = c.hom.mappingKey('Artes', 1, 'c2');
  const contrato = await c.contratoDe(c.aprobar(k => k === k1 || k === k2));
  const grupo = items => ({ Artes: { groups: [{ id: 'a1', name: 'Taller', level: 1, startTerm: 1, endTerm: 1, items, customItems: [], plansBimestrales: [] }] } });
  const base = { profile: 'comun', areas: grupo(['c1']) }, vigente = { profile: 'comun', areas: grupo(['c1', 'c2']) };
  const s1 = c.aplicarEn(c.migrar(base.areas, contrato));
  const p2 = c.migrar(vigente.areas, contrato);
  const args = { base, vigente, links: null, pci: { pci_id: 'p', model: 'comun' }, pcis: [{ pci_id: 'p', model: 'comun' }], propuesta: p2, sourceUpdatedAt: '2026-12-09T19:00:00Z' };
  const rev = c.conc.prepararConciliacion({ ...args, estado: s1 });
  const ops = rev.operations.filter(o => o.type === 'parcial');
  assert.equal(ops.length, 1);
  const r = c.conc.aplicarConciliacion({ estado: s1, revision: rev, selectedIds: ops.map(o => o.id), sourceUpdatedAt: args.sourceUpdatedAt, vigente, links: null });
  invariantes(c, p2, r.estadoV2, vigente.areas);
  const rev2 = c.conc.prepararConciliacion({ ...args, estado: r.estadoV2 });
  assert.equal(rev2.operations.filter(o => o.type === 'parcial').length, 0, 'no se repite');
  assert.throws(() => c.conc.aplicarConciliacion({ estado: r.estadoV2, revision: rev, selectedIds: ops.map(o => o.id), sourceUpdatedAt: args.sourceUpdatedAt, vigente, links: null }));
});
