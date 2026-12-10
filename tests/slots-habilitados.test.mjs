// Barrido real (PR #84): en orientaciones cuya grilla no tiene un espacio (p. ej. Ciencias Naturales de 5.º),
// la incorporación guardaba trabajo en un espacio invisible. Ahora queda sin ubicar, íntegro y visible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrarLegadoFgAV2, materiasMotorMedia } from '../src/migracion/legado-fg-a-v2.mjs';
const RAIZ = new URL('../', import.meta.url);
const MOTOR_MEDIA = materiasMotorMedia(JSON.parse(readFileSync(new URL('vendor/pci-sec-aprende-v2/data/materias-v2.json', RAIZ), 'utf8')));
const matrixRows = [{ id: 'c1', area: 'Ciencias Naturales', subject: 'Biología', axis: 'Vida', text: 'Contenido sintético 1' },
  { id: 'c2', area: 'Ciencias Naturales', subject: 'Química', axis: 'Materia', text: 'Contenido sintético 2' }];
const v2FgRows = [];
const lab = (n, t, items) => ({ id: 'ciencias-naturales-laboratory-' + n, kind: 'laboratory', name: 'Laboratorio ' + n, type: 'Obligatorio', level: Math.ceil(t / 2),
  startTerm: t, endTerm: t, duration: 'quarterly', items, customItems: [], objective: 'Objetivo', plansBimestrales: [{ number: 1, name: 'Plan', contentIds: items.slice(0, 1), objectives: 'x' }] });
const legado = { areas: { 'Ciencias Naturales': { groups: [lab(1, 1, ['c1']), lab(9, 9, ['c1', 'c2'])] } } };
const base = { legacyState: legado, matrixRows, v2FgRows, model: { model: 'media', subjects: MOTOR_MEDIA }, orientationId: 'ciencias_naturales' };
const grillaSinC9 = Array.from({ length: 8 }, (_, i) => 'naturales-c' + (i + 1)).concat(['lengua-n1', 'matematica-n1']);

test('sin grilla: comportamiento anterior (compatibilidad)', () => {
  const p = migrarLegadoFgAV2(base);
  assert.ok(p.groups['naturales-c9']);
});

test('con grilla sin el espacio: queda sin ubicar con su original íntegro, nunca oculto', () => {
  const p = migrarLegadoFgAV2({ ...base, slotsHabilitados: grillaSinC9 });
  assert.equal(p.groups['naturales-c9'], undefined, 'no se escribe en un espacio invisible');
  assert.ok(p.groups['naturales-c1'], 'los espacios visibles se incorporan igual');
  const s = p.sinUbicar.find(x => x.tipo === 'agrupamiento' && x.grupoOriginal?.id === 'ciencias-naturales-laboratory-9');
  assert.ok(s, 'conservado como sin ubicar');
  assert.match(s.motivo, /no existe en la grilla de esta orientación/);
  assert.deepEqual(s.grupoOriginal, legado.areas['Ciencias Naturales'].groups[1], 'original íntegro');
});

test('fila sin espacio fijo en V2 («Otros formatos»): sin ubicar, íntegro y visible', () => {
  const otros = { id: 'otros-1', kind: 'workshop', name: 'Otro formato', level: 1, startTerm: 1, endTerm: 1, duration: 'quarterly', items: ['c1'], customItems: [], objective: 'x' };
  const p = migrarLegadoFgAV2({ ...base, legacyState: { areas: { 'Otros formatos pedagógicos': { groups: [otros] } } }, slotsHabilitados: grillaSinC9 });
  assert.equal(Object.keys(p.groups).filter(k => k.startsWith('otros-')).length, 0);
  const s = p.sinUbicar.find(x => x.tipo === 'agrupamiento' && x.grupoOriginal?.id === 'otros-1');
  assert.ok(s); assert.deepEqual(s.grupoOriginal, otros);
});

test('la opción social (socialA/socialB) no se bloquea aunque la grilla todavía no la muestre', () => {
  const soc = (id, t) => ({ id, kind: 'laboratory', name: id, level: 3, startTerm: t, endTerm: t, duration: 'quarterly', items: ['c1'], customItems: [], objective: 'x' });
  const p = migrarLegadoFgAV2({ ...base, legacyState: { areas: { 'Ciencias Sociales': { groups: [soc('s5', 5)] } } }, slotsHabilitados: ['lengua-n1'] });
  assert.ok(Object.keys(p.groups).some(k => /^social[AB]-c5$/.test(k)), 'la opción social se incorpora');
});

test('la aplicación pasa la grilla real de la orientación', () => {
  assert.match(readFileSync(new URL('src/aplicacion-v2/runtime-v2.js', RAIZ), 'utf8'), /slotsHabilitados:window\.PCIPhase2V28\.groups\(\)\.map\(g=>g\.id\)/);
});
