/**
 * Regresiones de la auditoría cruzada independiente del commit 9101cb7
 * sobre src/migracion/rehomologacion-v2.mjs:
 * 1) dos orígenes hacia un mismo destino: revertir uno no retira el destino;
 * 2) destino retirado por la escuela sin sustituto: el ID histórico sigue pendiente;
 * 3) parte histórica editada por la escuela: la reversión no la elimina;
 * 4) contenido homologado usado en otro plan vigente: la reversión no deja huérfanos.
 * Estados sintéticos en memoria; no se lee ni escribe ninguna base.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepararRehomologacion, aplicarRehomologacion, revertirRehomologacion, canon } from '../src/migracion/rehomologacion-v2.mjs';
import { idParcialHistorico } from '../src/migracion/partes-historicas-v2.mjs';

const ORI = 'Ciencias Sociales y Humanidades', FECHA = '2026-12-09T18:00:00.000Z', S = 'slot-artes-1', L = 'legacy-artes-1';
const original = items => ({ id: L, level: 1, items });

function estado({ items, planes, contents = [], origenesContenido = {}, otros = {} }) {
  return { active: ORI, maps: { [ORI]: { migracionLegado: { fecha: '2026-12-01T00:00:00.000Z' }, placements: { [S]: ['artes'] },
    phase2V28: { customContents: [], groups: { [S]: { origen: 'pci-anterior', legacyGroupId: L, grupoOriginal: original(items),
      contents: [...contents], origenesContenido: structuredClone(origenesContenido),
      plansBimestrales: planes.map((c, i) => ({ number: i + 1, objectives: 'Plan ' + (i + 1), contentIds: [...c] })) }, ...otros } } } } };
}
const propuesta = ({ items, origenesContenido = {}, partes = [] }) => ({ groups: { [S]: { origen: 'pci-anterior', legacyGroupId: L,
  grupoOriginal: original(items), contents: Object.keys(origenesContenido), origenesContenido, homologacionesParciales: partes } } });
const parte = matrixId => ({ id: idParcialHistorico(S, L, matrixId), key: 'Artes|1|' + matrixId, matrixId, textoOriginal: 'Texto histórico de ' + matrixId,
  referenciasParciales: ['fg-ref-1'], areaAgrupamiento: 'Artes', contenidoOriginal: { subject: 'Artes', axis: 'Eje' } });
const todo = (s, p) => {
  const rev = prepararRehomologacion({ estado: s, propuesta: p });
  return { rev, r: aplicarRehomologacion({ estado: s, revision: rev, seleccion: rev.operaciones.map(o => o.id), fecha: FECHA }) };
};
const grupo = s => s.maps[ORI].phase2V28.groups[S];
const opDe = (rev, origen) => rev.operaciones.find(o => o.origen === origen).id;

// ── 1. Destino compartido ────────────────────────────────────────────────
test('Regresión 1: dos orígenes hacia un mismo destino; revertir uno conserva el destino', () => {
  const s0 = estado({ items: ['h1', 'h2'], planes: [['h1'], ['h2']] });
  const { rev, r } = todo(s0, propuesta({ items: ['h1', 'h2'], origenesContenido: { D: ['h1', 'h2'] } }));
  const acciones = r.estadoV2.maps[ORI].rehomologacionV1.acciones;
  assert.deepEqual(acciones[opDe(rev, 'h1')].incorporados, ['D'], 'la primera operación incorporó D');
  assert.deepEqual(acciones[opDe(rev, 'h2')].incorporados, [], 'la segunda solo depende de D');
  assert.deepEqual(grupo(r.estadoV2).contents, ['D']);

  for (const orden of [['h1', 'h2'], ['h2', 'h1']]) {
    const a = revertirRehomologacion({ estado: r.estadoV2, ids: [opDe(rev, orden[0])], fecha: FECHA });
    assert.deepEqual(a.revertidas, [opDe(rev, orden[0])], orden.join('→'));
    const g = grupo(a.estadoV2);
    assert.deepEqual(g.contents, ['D'], 'D sigue: la otra homologación está vigente (' + orden.join('→') + ')');
    assert.deepEqual(g.origenesContenido.D, [orden[1]]);
    const b = revertirRehomologacion({ estado: a.estadoV2, ids: [opDe(rev, orden[1])], fecha: FECHA });
    assert.deepEqual(b.revertidas, [opDe(rev, orden[1])]);
    const gf = grupo(b.estadoV2), g0 = grupo(s0);
    assert.deepEqual(gf.contents, g0.contents, 'al revertir la última dependencia se retira D');
    assert.deepEqual(gf.origenesContenido, g0.origenesContenido, 'sin claves residuales que parezcan retiros de la escuela');
    assert.deepEqual(gf.plansBimestrales, g0.plansBimestrales);
    assert.equal(prepararRehomologacion({ estado: b.estadoV2, propuesta: propuesta({ items: ['h1', 'h2'], origenesContenido: { D: ['h1', 'h2'] } }) }).operaciones.length, 2,
      'tras revertir todo, ambas pueden volver a ofrecerse');
  }
});

test('Regresión 1b: un destino que la escuela ya tenía nunca se retira al revertir', () => {
  const s0 = estado({ items: ['h1'], planes: [['h1']], contents: ['D'] });
  const { rev, r } = todo(s0, propuesta({ items: ['h1'], origenesContenido: { D: ['h1'] } }));
  const b = revertirRehomologacion({ estado: r.estadoV2, ids: [rev.operaciones[0].id], fecha: FECHA });
  assert.deepEqual(grupo(b.estadoV2).contents, ['D']);
  assert.deepEqual(grupo(b.estadoV2).origenesContenido, {});
  assert.deepEqual(grupo(b.estadoV2).plansBimestrales, grupo(s0).plansBimestrales);
});

// ── 2. Destino retirado sin sustituto ────────────────────────────────────
test('Regresión 2: destino retirado por la escuela y sin sustituto: el ID histórico queda pendiente', () => {
  const s0 = estado({ items: ['h1'], planes: [['h1', 'x']], origenesContenido: { D: ['otro'] } });
  const rev = prepararRehomologacion({ estado: s0, propuesta: propuesta({ items: ['h1'], origenesContenido: { D: ['h1'] } }) });
  assert.equal(rev.operaciones.length, 0, 'no hay operación que borre el ID histórico');
  assert.match(rev.observaciones[0].motivo, /retirado por la escuela.*pendiente/);
  assert.deepEqual(grupo(s0).plansBimestrales[0].contentIds, ['h1', 'x']);
  // Defensa en la aplicación: una vista previa adulterada sin destinos no se aplica.
  const falsa = { ...rev, operaciones: [{ id: 'op', slot: S, origen: 'h1', destinosCompletos: ['D'], agregar: [], retirados: ['D'], nuevos: [], parte: null, fila: null, planes: [{ indice: 0, numero: 1 }] }] };
  assert.throws(() => aplicarRehomologacion({ estado: s0, revision: falsa, seleccion: ['op'], fecha: FECHA }), /sin destino disponible/);
});

test('Regresión 2b: si la escuela retiró uno de varios destinos, el ID histórico se conserva junto al sustituto', () => {
  const s0 = estado({ items: ['h1'], planes: [['h1']], origenesContenido: { D1: ['otro'] } });
  const p = propuesta({ items: ['h1'], origenesContenido: { D1: ['h1'], D2: ['h1'] } });
  const { rev, r } = todo(s0, p);
  assert.equal(rev.operaciones.length, 1);
  assert.deepEqual(rev.operaciones[0].retirados, ['D1']);
  const g = grupo(r.estadoV2);
  assert.deepEqual(g.contents, ['D2'], 'D1 no se repone');
  assert.deepEqual(g.plansBimestrales[0].contentIds, ['h1', 'D2'], 'h1 sigue como pendiente');
  assert.equal(prepararRehomologacion({ estado: r.estadoV2, propuesta: p }).operaciones.length, 0, 'idempotente');
  const b = revertirRehomologacion({ estado: r.estadoV2, ids: [rev.operaciones[0].id], fecha: FECHA });
  assert.deepEqual(grupo(b.estadoV2), grupo(s0));
});

// ── 3. Parte histórica editada ───────────────────────────────────────────
test('Regresión 3: la reversión no elimina una parte histórica editada por la escuela', () => {
  const s0 = estado({ items: ['h1'], planes: [['h1']] });
  const { rev, r } = todo(s0, propuesta({ items: ['h1'], partes: [parte('h1')] }));
  const id = rev.operaciones[0].id, pid = parte('h1').id;
  const edicion = [
    ['texto', s => { s.maps[ORI].phase2V28.customContents[0].text = 'Texto reescrito por la escuela'; }],
    ['eje', s => { s.maps[ORI].phase2V28.customContents[0].axis = 'Eje editado'; }],
    ['referencias', s => { s.maps[ORI].phase2V28.customContents[0].partialReferenceIds.push('fg-ref-2'); }],
    ['procedencia', s => { grupo(s).homologacionesParciales[0].textoOriginal = 'Otro texto'; }]
  ];
  for (const [nombre, editar] of edicion) {
    const s = structuredClone(r.estadoV2); editar(s);
    const t = revertirRehomologacion({ estado: s, ids: [id], fecha: FECHA });
    assert.deepEqual(t.revertidas, [], nombre);
    assert.match(t.rechazadas[0].motivo, /editó la parte histórica/, nombre);
    assert.deepEqual(t.estadoV2, s, 'nada cambia: ' + nombre);
    assert.ok(t.estadoV2.maps[ORI].phase2V28.customContents.some(c => c.id === pid));
  }
  const intacta = revertirRehomologacion({ estado: r.estadoV2, ids: [id], fecha: FECHA });
  assert.deepEqual(intacta.revertidas, [id], 'sin edición, se revierte');
  assert.deepEqual(intacta.estadoV2.maps[ORI].phase2V28.customContents, []);
  assert.deepEqual(grupo(intacta.estadoV2).plansBimestrales, grupo(s0).plansBimestrales);
});

// ── 4. Uso posterior en otro plan ────────────────────────────────────────
test('Regresión 4: la reversión no retira contenidos que la escuela usa en otro plan vigente', () => {
  const s0 = estado({ items: ['h1'], planes: [['h1'], []] });
  const { rev, r } = todo(s0, propuesta({ items: ['h1'], origenesContenido: { D: ['h1'] } }));
  const id = rev.operaciones[0].id;
  // Plan existente no registrado en la operación.
  const s1 = structuredClone(r.estadoV2); grupo(s1).plansBimestrales[1].contentIds = ['D'];
  // Plan nuevo creado después.
  const s2 = structuredClone(r.estadoV2); grupo(s2).plansBimestrales.push({ number: 3, contentIds: ['D'] });
  for (const [nombre, s] of [['plan existente', s1], ['plan nuevo', s2]]) {
    const t = revertirRehomologacion({ estado: s, ids: [id], fecha: FECHA });
    assert.deepEqual(t.revertidas, [], nombre);
    assert.match(t.rechazadas[0].motivo, /otro plan vigente.*huérfana/, nombre);
    assert.deepEqual(t.estadoV2, s, 'nada cambia: ' + nombre);
    for (const plan of grupo(t.estadoV2).plansBimestrales) for (const x of plan.contentIds)
      assert.ok(grupo(t.estadoV2).contents.includes(x) || ['h1'].includes(x), 'sin referencias huérfanas');
  }
});

test('Regresión 4b: una parte histórica usada en otro plan u otro espacio no se elimina', () => {
  const otro = { 'slot-otro': { contents: [], plansBimestrales: [{ number: 1, contentIds: [] }] } };
  const s0 = estado({ items: ['h1'], planes: [['h1'], []], otros: otro });
  const { rev, r } = todo(s0, propuesta({ items: ['h1'], partes: [parte('h1')] }));
  const id = rev.operaciones[0].id, pid = parte('h1').id;
  const mismoGrupo = structuredClone(r.estadoV2); grupo(mismoGrupo).plansBimestrales[1].contentIds = [pid];
  const otroEspacio = structuredClone(r.estadoV2);
  otroEspacio.maps[ORI].phase2V28.groups['slot-otro'].contents.push(pid);
  otroEspacio.maps[ORI].phase2V28.groups['slot-otro'].plansBimestrales[0].contentIds = [pid];
  for (const s of [mismoGrupo, otroEspacio]) {
    const t = revertirRehomologacion({ estado: s, ids: [id], fecha: FECHA });
    assert.deepEqual(t.revertidas, []);
    assert.match(t.rechazadas[0].motivo, /se usa en un plan o espacio vigente/);
    assert.equal(canon(t.estadoV2), canon(s));
  }
});

// ── Hallazgo de la prueba de navegador: reaplicar tras revertir ─────────
test('Regresión 5: aplicar, revertir y reaplicar conserva un orden único y la reversión vuelve a funcionar', () => {
  const s0 = estado({ items: ['h1', 'h2'], planes: [['h1', 'h2'], ['h2']] });
  const p = propuesta({ items: ['h1', 'h2'], partes: [parte('h1'), parte('h2')] });
  let { rev, r } = todo(s0, p);
  const ids = rev.operaciones.map(o => o.id);
  let b = revertirRehomologacion({ estado: r.estadoV2, ids, fecha: FECHA });
  assert.deepEqual(b.revertidas.length, 2);
  ({ rev, r } = todo(b.estadoV2, p));
  const acciones = r.estadoV2.maps[ORI].rehomologacionV1.acciones;
  const ordenes = Object.values(acciones).map(e => e.orden);
  assert.equal(new Set(ordenes).size, ordenes.length, 'órdenes únicos');
  assert.ok(Object.values(acciones).every(e => e.historial?.length === 1 && e.historial[0].revertida), 'se conserva la entrada anterior');
  b = revertirRehomologacion({ estado: r.estadoV2, ids, fecha: FECHA });
  assert.deepEqual(b.rechazadas, []);
  assert.deepEqual(grupo(b.estadoV2).plansBimestrales, grupo(s0).plansBimestrales);
  assert.deepEqual(b.estadoV2.maps[ORI].phase2V28.customContents, []);
});


// Ciclo de vida de propiedad de destinos compartidos.
const compartido = () => {
  const items = ['h1', 'h2'];
  return { s0: estado({ items, planes: [['h1'], ['h2']] }),
    p: propuesta({ items, origenesContenido: { D: items } }) };
};
function aplicarOrigen(s, p, origen) {
  const rev = prepararRehomologacion({ estado: s, propuesta: p });
  return aplicarRehomologacion({ estado: s, revision: rev, seleccion: [opDe(rev, origen)], fecha: FECHA }).estadoV2;
}
function revertirOrigenes(s, origenes) {
  const acciones = s.maps[ORI].rehomologacionV1.acciones;
  const ids = Object.entries(acciones).filter(([, a]) => !a.revertida && origenes.includes(a.origen)).map(([id]) => id);
  const r = revertirRehomologacion({ estado: s, ids, fecha: FECHA });
  assert.deepEqual(r.rechazadas, []);
  assert.equal(r.revertidas.length, ids.length);
  return r.estadoV2;
}
test('Regresión 6: una retención extinguida no elimina una asignación manual posterior', () => {
  const { s0, p } = compartido();
  let s = todo(s0, p).r.estadoV2;
  s = revertirOrigenes(s, ['h1']);
  s = revertirOrigenes(s, ['h2']);
  assert.deepEqual(grupo(s), grupo(s0));
  grupo(s).contents.push('D');
  const antes = structuredClone(grupo(s));
  s = aplicarOrigen(s, p, 'h2');
  s = revertirOrigenes(s, ['h2']);
  assert.deepEqual(grupo(s), antes, 'la retención anterior no autoriza a quitar D');
});
test('Regresión 7: reaplicar al creador de un destino retenido no pierde su propiedad vigente', () => {
  const { s0, p } = compartido();
  let s = todo(s0, p).r.estadoV2;
  s = revertirOrigenes(s, ['h1']);
  s = aplicarOrigen(s, p, 'h1');
  s = revertirOrigenes(s, ['h1', 'h2']);
  assert.deepEqual(grupo(s), grupo(s0), 'sin destino ni clave residual');
});
test('Regresión 8: ciclos alternados de propiedad, retención, reaplicación y asignación manual', () => {
  const { s0, p } = compartido();
  let s = s0;
  for (let i = 0; i < 6; i++) {
    const primero = i % 2 ? 'h2' : 'h1';
    const segundo = primero === 'h1' ? 'h2' : 'h1';
    s = aplicarOrigen(s, p, primero);
    s = aplicarOrigen(s, p, segundo);
    s = revertirOrigenes(s, [primero]);
    assert.deepEqual(grupo(s).contents, ['D']);
    s = aplicarOrigen(s, p, primero);
    s = revertirOrigenes(s, [segundo]);
    assert.deepEqual(grupo(s).contents, ['D']);
    s = revertirOrigenes(s, [primero]);
    assert.deepEqual(grupo(s), grupo(s0));
    assert.deepEqual(s.maps[ORI].rehomologacionV1.propiedadActiva, {});
    assert.ok(Object.values(s.maps[ORI].rehomologacionV1.acciones).every(a => a.revertida));
  }
  grupo(s).contents.push('D');
  const manual = structuredClone(grupo(s));
  s = aplicarOrigen(s, p, 'h1');
  s = aplicarOrigen(s, p, 'h2');
  s = revertirOrigenes(s, ['h1', 'h2']);
  assert.deepEqual(grupo(s), manual);
});
