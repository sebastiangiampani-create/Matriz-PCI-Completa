/**
 * Auditoría independiente (Claude) de propiedadActiva, commit a7ab7e4.
 * Contrasta la implementación con invariantes del ciclo de vida de un destino
 * compartido: casos A y B, cinco vueltas con altas y bajas de la escuela y
 * 300 secuencias pseudoaleatorias (semilla fija) de aplicar y revertir.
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

// ── Segunda auditoría de 44f8918: ciclo de vida de destinos compartidos ──
const DOS = () => propuesta({ items: ['h1', 'h2'], origenesContenido: { D: ['h1', 'h2'] } });
const aplicarOrigenes = (s, origenes) => {
  const rev = prepararRehomologacion({ estado: s, propuesta: DOS() });
  const sel = rev.operaciones.filter(o => origenes.includes(o.origen)).map(o => o.id);
  assert.equal(sel.length, origenes.length, 'operaciones disponibles: ' + origenes);
  return aplicarRehomologacion({ estado: s, revision: rev, seleccion: sel, fecha: FECHA }).estadoV2;
};
const idOp = (s, origen) => Object.entries(s.maps[ORI].rehomologacionV1.acciones).find(([, e]) => e.origen === origen)[0];
const revertirOrigenes = (s, origenes) => {
  const r = revertirRehomologacion({ estado: s, ids: origenes.map(o => idOp(s, o)), fecha: FECHA });
  assert.deepEqual(r.rechazadas, [], 'reversión aceptada: ' + origenes);
  return r.estadoV2;
};

test('Auditoría independiente · caso A: una retención extinguida no autoriza a retirar un destino que la escuela agregó después', () => {
  let s = estado({ items: ['h1', 'h2'], planes: [] });
  s = aplicarOrigenes(s, ['h1', 'h2']);
  s = revertirOrigenes(s, ['h1']);
  s = revertirOrigenes(s, ['h2']);
  assert.deepEqual(grupo(s).contents, []);
  grupo(s).contents.push('D'); // La escuela agrega D a mano.
  s = aplicarOrigenes(s, ['h2']);
  s = revertirOrigenes(s, ['h2']);
  assert.deepEqual(grupo(s).contents, ['D'], 'D es de la escuela y se conserva');
  assert.deepEqual(grupo(s).origenesContenido, {}, 'sin claves de procedencia vacías');
});

test('Auditoría independiente · caso B: reaplicar mientras otra homologación sigue vigente y revertir ambas no deja claves vacías', () => {
  for (const orden of [['h1', 'h2'], ['h2', 'h1'], ['ambas']]) {
    let s = estado({ items: ['h1', 'h2'], planes: [] });
    const g0 = structuredClone(grupo(s));
    s = aplicarOrigenes(s, ['h1', 'h2']);
    s = revertirOrigenes(s, ['h1']);
    s = aplicarOrigenes(s, ['h1']);
    s = orden[0] === 'ambas' ? revertirOrigenes(s, ['h1', 'h2']) : revertirOrigenes(revertirOrigenes(s, [orden[0]]), [orden[1]]);
    assert.deepEqual(grupo(s).contents, g0.contents, 'D retirado · ' + orden);
    assert.deepEqual(grupo(s).origenesContenido, g0.origenesContenido, 'sin clave vacía · ' + orden);
  }
});

// ── Ciclos consecutivos ──────────────────────────────────────────────────
const TRES = () => propuesta({ items: ['h1', 'h2', 'h3'], origenesContenido: { D: ['h1', 'h2', 'h3'] } });
/** Invariantes del ciclo de vida sobre el destino compartido D. */
function invariantes(s, escuelaTieneD, paso) {
  const g = grupo(s), m = s.maps[ORI], ledger = m.rehomologacionV1?.acciones || {};
  const vigentes = Object.values(ledger).filter(e => !e.revertida && e.destinos.includes('D')).map(e => e.origen).sort();
  const prop = m.rehomologacionV1?.propiedadActiva?.[JSON.stringify([S, 'D'])];
  assert.equal(new Set(g.contents).size, g.contents.length, paso + ': sin duplicados');
  assert.equal(g.contents.includes('D'), vigentes.length > 0 || escuelaTieneD, paso + ': D presente si hay dependencias o es de la escuela');
  if (vigentes.length) assert.deepEqual([...g.origenesContenido.D].sort(), vigentes, paso + ': procedencia = dependencias vigentes');
  else assert.ok(!Object.hasOwn(g.origenesContenido || {}, 'D'), paso + ': sin clave vacía ni huérfana');
  assert.equal(!!prop, vigentes.length > 0, paso + ': propiedad vigente solo con dependencias');
  if (prop) assert.equal(prop.contenido, !escuelaTieneD, paso + ': la propiedad del contenido no se atribuye a la escuela ni al revés');
  for (const plan of g.plansBimestrales) for (const x of plan.contentIds)
    assert.ok(g.contents.includes(x) || ['h1', 'h2', 'h3'].includes(x), paso + ': sin referencias huérfanas en planes');
}
const aplicarDe = (s, origenes) => {
  const rev = prepararRehomologacion({ estado: s, propuesta: TRES() });
  const sel = rev.operaciones.filter(o => origenes.includes(o.origen)).map(o => o.id);
  return sel.length ? aplicarRehomologacion({ estado: s, revision: rev, seleccion: sel, fecha: FECHA }).estadoV2 : s;
};
const vigentesDe = s => Object.entries(s.maps[ORI].rehomologacionV1?.acciones || {}).filter(([, e]) => !e.revertida);

test('Ciclos: cinco vueltas de aplicar, revertir parcial, reaplicar y revertir todo, con altas y bajas de la escuela', () => {
  const s0 = estado({ items: ['h1', 'h2', 'h3'], planes: [['h1'], ['h2'], ['h3']] });
  let s = s0, escuela = false;
  for (let vuelta = 1; vuelta <= 5; vuelta++) {
    const paso = n => 'vuelta ' + vuelta + ' · ' + n;
    s = aplicarDe(s, ['h1', 'h2']); invariantes(s, escuela, paso('aplica h1 h2'));
    s = revertirOrigenes(s, ['h1']); invariantes(s, escuela, paso('revierte h1'));
    s = aplicarDe(s, ['h1', 'h3']); invariantes(s, escuela, paso('reaplica h1 y aplica h3'));
    s = revertirOrigenes(s, ['h2']); invariantes(s, escuela, paso('revierte h2'));
    s = revertirRehomologacion({ estado: s, ids: vigentesDe(s).map(([id]) => id), fecha: FECHA }).estadoV2;
    invariantes(s, escuela, paso('revierte todo'));
    assert.deepEqual(grupo(s).plansBimestrales, grupo(s0).plansBimestrales, paso('planes restaurados'));
    // Alterna: la escuela agrega D a mano, o lo quita si era suyo.
    if (escuela) grupo(s).contents = grupo(s).contents.filter(x => x !== 'D'); else grupo(s).contents.push('D');
    escuela = !escuela;
    invariantes(s, escuela, paso('cambio de la escuela'));
  }
});

test('Ciclos: 300 secuencias pseudoaleatorias de aplicar y revertir mantienen las invariantes y vuelven al estado inicial', () => {
  let semilla = 84;
  const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
  const subconjunto = xs => xs.filter(() => azar() < 0.5);
  for (let n = 0; n < 300; n++) {
    const escuela = azar() < 0.3;
    const s0 = estado({ items: ['h1', 'h2', 'h3'], planes: [['h1', 'h2'], ['h3'], []], contents: escuela ? ['D'] : [] });
    let s = s0;
    for (let paso = 0; paso < 10; paso++) {
      const etiqueta = 'secuencia ' + n + ' paso ' + paso;
      if (azar() < 0.5) s = aplicarDe(s, subconjunto(['h1', 'h2', 'h3']));
      else {
        const ids = subconjunto(vigentesDe(s).map(([id]) => id));
        // Una reversión parcial puede rechazarse (plan compartido con una operación posterior): nunca deja cambios a medias.
        if (ids.length) s = revertirRehomologacion({ estado: s, ids, fecha: FECHA }).estadoV2;
      }
      invariantes(s, escuela, etiqueta);
    }
    const final = revertirRehomologacion({ estado: s, ids: vigentesDe(s).map(([id]) => id), fecha: FECHA });
    assert.deepEqual(final.rechazadas, [], 'secuencia ' + n + ': revertir todo junto siempre es posible');
    invariantes(final.estadoV2, escuela, 'secuencia ' + n + ' final');
    assert.deepEqual(grupo(final.estadoV2).contents, grupo(s0).contents, 'secuencia ' + n + ': contenidos iniciales');
    assert.deepEqual(grupo(final.estadoV2).origenesContenido, grupo(s0).origenesContenido, 'secuencia ' + n + ': procedencia inicial');
    assert.deepEqual(grupo(final.estadoV2).plansBimestrales, grupo(s0).plansBimestrales, 'secuencia ' + n + ': planes iniciales');
    assert.deepEqual(Object.keys(final.estadoV2.maps[ORI].rehomologacionV1?.propiedadActiva ?? {}), [], 'secuencia ' + n + ': sin propiedad residual');
  }
});

// ── Compatibilidad con registros del formato 44f8918 (retenidos) ────────
import { readFileSync } from 'node:fs';
const registro = JSON.parse(readFileSync(new URL('./fixtures/rehomologacion-registro-44f8918.json', import.meta.url), 'utf8'));

test('Compatibilidad 44f8918: una retención con dependencia vigente continua se reconoce y la última reversión no deja clave vacía', () => {
  const s = registro.retencionVigente;
  assert.ok(Object.values(s.maps[ORI].rehomologacionV1.acciones).some(e => e.revertida && e.retenidos?.contenidos?.includes('D')), 'fixture con retención');
  const r = revertirRehomologacion({ estado: s, ids: [idOp(s, 'h2')], fecha: FECHA });
  assert.deepEqual(r.rechazadas, []);
  assert.deepEqual(grupo(r.estadoV2).contents, []);
  assert.deepEqual(grupo(r.estadoV2).origenesContenido, {});
  assert.deepEqual(grupo(r.estadoV2).plansBimestrales.map(p => p.contentIds), [['h1'], ['h2']]);
});

test('Compatibilidad 44f8918: una retención con la cadena cortada es solo antecedente y no autoriza retirar lo que agregó la escuela', () => {
  let s = registro.cadenaCortada;
  const rev = prepararRehomologacion({ estado: s, propuesta: registro.propuesta });
  const op = rev.operaciones.find(o => o.origen === 'h2');
  s = aplicarRehomologacion({ estado: s, revision: rev, seleccion: [op.id], fecha: FECHA }).estadoV2;
  const r = revertirRehomologacion({ estado: s, ids: [op.id], fecha: FECHA });
  assert.deepEqual(r.rechazadas, []);
  assert.deepEqual(grupo(r.estadoV2).contents, ['D'], 'D es de la escuela');
  assert.deepEqual(grupo(r.estadoV2).origenesContenido, {});
});

// ── Hallazgo con datos reales (Oxford, copia local): reversión exacta de la lista de partes ──
test('Datos reales: revertir una parte histórica no deja una lista homologacionesParciales vacía que antes no existía', () => {
  const s0 = estado({ items: ['h1', 'h2'], planes: [['h1', 'h2']] });
  assert.equal(Object.hasOwn(grupo(s0), 'homologacionesParciales'), false);
  const { rev, r } = todo(s0, propuesta({ items: ['h1', 'h2'], partes: [parte('h1'), parte('h2')] }));
  assert.equal(grupo(r.estadoV2).homologacionesParciales.length, 2);
  const b = revertirRehomologacion({ estado: r.estadoV2, ids: rev.operaciones.map(o => o.id), fecha: FECHA });
  assert.deepEqual(b.rechazadas, []);
  assert.equal(Object.hasOwn(grupo(b.estadoV2), 'homologacionesParciales'), false, 'el espacio vuelve a su forma previa');
  const limpio = s => { const c = structuredClone(s); delete c.maps[ORI].rehomologacionV1; return canon(c); };
  assert.equal(limpio(b.estadoV2), limpio(s0), 'reversión exacta');
});

// ── Auditoría cruzada de 9c7a36a, hallazgo 9: propiedad vigente de la lista de partes ──
// Sin planes que usen h1/h2: así cada parte se revierte en cualquier orden.
const PARTES = () => propuesta({ items: ['h1', 'h2'], partes: [parte('h1'), parte('h2')] });
const aplicarPartes = (s, origenes) => {
  const rev = prepararRehomologacion({ estado: s, propuesta: PARTES() });
  const sel = rev.operaciones.filter(o => origenes.includes(o.origen)).map(o => o.id);
  assert.equal(sel.length, origenes.length, 'operaciones disponibles: ' + origenes);
  return aplicarRehomologacion({ estado: s, revision: rev, seleccion: sel, fecha: FECHA }).estadoV2;
};
const limpioP = s => { const c = structuredClone(s); delete c.maps[ORI].rehomologacionV1; return canon(c); };

test('Hallazgo 9: revertir A, reaplicar A con B vigente y revertir ambas no deja una lista [] que antes no existía', () => {
  const s0 = estado({ items: ['h1', 'h2'], planes: [[]] });
  let s = aplicarPartes(s0, ['h1', 'h2']);                     // A crea la lista; B la comparte
  s = revertirOrigenes(s, ['h1']);                              // queda la parte de B
  assert.equal(grupo(s).homologacionesParciales.length, 1);
  s = aplicarPartes(s, ['h1']);                                 // A se reaplica sobre una lista existente
  s = revertirOrigenes(s, ['h1', 'h2']);
  assert.equal(Object.hasOwn(grupo(s), 'homologacionesParciales'), false, 'la lista creada por la rehomologación se retira');
  assert.equal(limpioP(s), limpioP(s0), 'reversión exacta');
  assert.deepEqual(s.maps[ORI].rehomologacionV1.listasParciales, {}, 'la propiedad se consumió');
});

test('Hallazgo 9: una lista vacía previa de la escuela nunca se elimina (ni con marcas históricas de otra vuelta)', () => {
  const s0 = estado({ items: ['h1', 'h2'], planes: [[]] });
  grupo(s0).homologacionesParciales = [];
  let s = aplicarPartes(s0, ['h1']);
  s = revertirOrigenes(s, ['h1']);
  assert.deepEqual(grupo(s).homologacionesParciales, [], 'la lista previa se conserva');
  assert.equal(limpioP(s), limpioP(s0));
  // Otra vuelta: una lista creada por la rehomologación, retirada, y luego la escuela crea su propia lista vacía.
  let t = aplicarPartes(estado({ items: ['h1', 'h2'], planes: [[]] }), ['h1']);
  t = revertirOrigenes(t, ['h1']);
  assert.equal(Object.hasOwn(grupo(t), 'homologacionesParciales'), false);
  grupo(t).homologacionesParciales = [];                        // la escuela la crea después
  t = aplicarPartes(t, ['h2']);
  t = revertirOrigenes(t, ['h2']);
  assert.deepEqual(grupo(t).homologacionesParciales, [], 'el historial (creoListaParciales de la vuelta anterior) no autoriza borrarla');
});

test('Hallazgo 9: compatibilidad con registros anteriores sin listasParciales: ante la duda la lista se conserva', () => {
  const s0 = estado({ items: ['h1', 'h2'], planes: [[]] });
  let s = aplicarPartes(s0, ['h1', 'h2']);
  delete s.maps[ORI].rehomologacionV1.listasParciales;          // registro con formato previo
  const r = revertirRehomologacion({ estado: s, ids: [idOp(s, 'h1'), idOp(s, 'h2')], fecha: FECHA });
  assert.deepEqual(r.rechazadas, []);
  assert.equal(Object.hasOwn(grupo(r.estadoV2), 'homologacionesParciales'), false, 'operación vigente que la creó: se reconoce');
  // Cadena de reaplicación previa (la operación vigente no la creó): se conserva vacía, sin pérdida.
  let t = aplicarPartes(s0, ['h1', 'h2']);
  t = revertirOrigenes(t, ['h1']); t = aplicarPartes(t, ['h1']);
  const acciones = t.maps[ORI].rehomologacionV1.acciones;
  for (const e of Object.values(acciones)) { e.creoListaParciales = false; delete e.historial; }
  delete t.maps[ORI].rehomologacionV1.listasParciales;
  const u = revertirRehomologacion({ estado: t, ids: [idOp(t, 'h1'), idOp(t, 'h2')], fecha: FECHA });
  assert.deepEqual(u.rechazadas, []);
  assert.deepEqual(grupo(u.estadoV2).homologacionesParciales, [], 'sin evidencia de propiedad vigente, no se borra');
});
