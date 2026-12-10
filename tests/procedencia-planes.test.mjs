// Auditoría cruzada de 9c7a36a, hallazgo 7: la validación en navegador aceptaba selecciones ajenas
// cuando el plan V2 tenía igual o mayor cantidad. Ahora se valida cada id y su procedencia exacta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { problemasProcedenciaPlan as p, problemasCamposPlan } from '../scripts/lib/procedencia-planes.mjs';

const plan = ids => ({ number: 1, contentIds: ids });
test('misma selección o representada por su destino exacto: sin problemas', () => {
  assert.deepEqual(p({ planOriginal: plan(['c1', 'c2']), planV2: plan(['c1', 'c2']) }), []);
  assert.deepEqual(p({ planOriginal: plan(['c1', 'c2']), planV2: plan(['v9', 'c2']), origenesContenido: { v9: ['c1'] } }), []);
  assert.deepEqual(p({ planOriginal: plan([]), planV2: plan([]) }), []);
});
test('igual cantidad pero ids ajenos: se rechaza', () => {
  const r = p({ planOriginal: plan(['c1', 'c2']), planV2: plan(['c7', 'c8']) });
  assert.ok(r.includes('falta la selección histórica c1') && r.includes('selección ajena c7'));
});
test('mayor cantidad con una selección ajena: se rechaza aunque estén todas las históricas', () => {
  assert.deepEqual(p({ planOriginal: plan(['c1']), planV2: plan(['c1', 'c99']) }), ['selección ajena c99']);
});
test('destino cuyo origen es otro contenido (de otro plan) no acredita la selección', () => {
  assert.deepEqual(p({ planOriginal: plan(['c1']), planV2: plan(['v9']), origenesContenido: { v9: ['c5'] } }), ['falta la selección histórica c1', 'selección ajena v9']);
});
test('plan sin destino', () => assert.deepEqual(p({ planOriginal: plan(['c1']), planV2: null }), ['plan 1 sin destino']));
test('ambos validadores usan la verificación exacta y ya no aceptan por cantidad', () => {
  for (const f of ['scripts/validar-navegador-real.mjs', 'scripts/validar-conservacion-real.mjs']) {
    const t = readFileSync(f, 'utf8');
    assert.match(t, /problemasProcedenciaPlan\(\{ planOriginal: pl, planV2: pv/, f);
    assert.doesNotMatch(t, /contentIds\.length >=/, f);
  }
});

test('un destino que solo existe en metadata no acredita una selección; una parte asignada conserva su origen', () => {
  assert.deepEqual(p({planOriginal:plan(['c1']),planV2:plan(['v9']),origenesContenido:{v9:['c1']},contenidosAsignados:[]}), ['falta la selección histórica c1','selección ajena v9']);
  assert.deepEqual(p({planOriginal:plan(['c1']),planV2:plan(['parte']),contenidosAsignados:['parte'],partes:[{id:'parte',matrixId:'c1'}]}),[]);
});
test('no basta con conservar objetivos: la pérdida de una etapa o síntesis falla', () => {
  const original={number:1,contentIds:['c1'],objectives:'o',synopsis:'s',stages:{inicio:{texto:'t'}}};
  assert.deepEqual(problemasCamposPlan(original,{...original,contentIds:['v1'],extra:true}),[]);
  assert.deepEqual(problemasCamposPlan(original,{...original,synopsis:'',stages:{inicio:{}}}),['synopsis','stages.inicio.texto']);
});
