import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMatrixContents, loadV2Fg } from '../src/integracion-curricular/catalogos.js';
import { mappingKey } from '../src/integracion-curricular/homologaciones.js';
import * as eq from '../src/homologacion/equivalencias.mjs';

const fetchFn = async url => {
  const contenido = readFileSync(new URL(url), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(contenido), text: async () => contenido };
};
const RAIZ = new URL('../', import.meta.url);
const matrixRows = await loadMatrixContents({ fetchFn, base: new URL('data', RAIZ).href });
const v2FgRows = await loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', RAIZ).href });
const TABLA = JSON.parse(readFileSync(new URL('data/homologacion/equivalencias-fg-v1.json', RAIZ), 'utf8'));
const copia = v => structuredClone(v);
const ctx = { matrixRows, v2FgRows };

// Un caso real del catálogo: contenido histórico y destino V2 de texto idéntico.
const original = matrixRows.find(m => v2FgRows.some(r => r.year === 1 && r.area === m.area && r.text === m.text));
const destino = v2FgRows.find(r => r.year === 1 && r.area === original.area && r.text === original.text);
const otroDestino = v2FgRows.find(r => r.year === 2 && r.area === original.area && r.subject === destino.subject);
const clave = mappingKey(original.area, 1, original.matrixId ?? original.id);
const aprobada = (extra = {}) => ({
  area: original.area, year: 1, matrixId: original.id, decision: 'equivalente', referenceIds: [destino.id],
  fundamento: 'Mismo saber y alcance en el diseño vigente.', fuente: { documento: 'Diseño curricular NES', ubicacion: 'p. 1' },
  revision: { estado: 'aprobada', equipo: 'Equipo de área', fecha: '2026-12-15' }, ...extra
});
const con = (entradas, base = TABLA) => ({ ...copia(base), entradas });

test('La tabla publicada es válida contra los catálogos completos y no contiene aprobaciones', async () => {
  const r = await eq.validarTabla(TABLA, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.resumen.porEstado.aprobada, undefined);
  assert.deepEqual(eq.aEquivalenciasAprobadas(TABLA), {});
  assert.deepEqual(eq.contenidosNoTransferibles(TABLA), []);
});

test('Huella determinista: no depende del orden de filas ni de claves', async () => {
  const mezcla = [...v2FgRows].reverse().map(r => Object.fromEntries(Object.entries(r).reverse()));
  assert.equal(await eq.huellaCatalogo(mezcla), await eq.huellaCatalogo(v2FgRows));
  assert.equal(await eq.huellaCatalogo(v2FgRows), TABLA.catalogoV2.sha256);
});

test('Un catálogo filtrado (como el del navegador) invalida la tabla', async () => {
  const filtrado = v2FgRows.filter(r => !(r.area === 'Ciencias Naturales' && r.year === 5));
  await assert.rejects(eq.validarTabla(TABLA, { matrixRows, v2FgRows: filtrado }), /catálogo V2 cambió o está filtrado/);
});

test('El adaptador emite reason y reviewer, y el motor acepta la aprobación', async () => {
  const t = con({ [clave]: aprobada() });
  await eq.validarTabla(t, ctx);
  const m = eq.aEquivalenciasAprobadas(t)[clave];
  assert.equal(m.status, 'approved');
  assert.equal(m.reason, 'Mismo saber y alcance en el diseño vigente.');
  assert.equal(m.reviewer, 'Equipo de área');
  assert.equal(m.referenceVersion, 'fg-sec-aprende-v2/1');
  assert.deepEqual(m.referenceIds, [destino.id]);
});

test('Aprobación sin fundamento, fuente, equipo o fecha se rechaza', async () => {
  for (const extra of [{ fundamento: '' }, { fuente: null },
    { revision: { estado: 'aprobada', equipo: '', fecha: '2026-12-15' } },
    { revision: { estado: 'aprobada', equipo: 'Equipo', fecha: '15/12/2026' } }])
    await assert.rejects(eq.validarTabla(con({ [clave]: aprobada(extra) }), ctx));
});

test('Una aprobación firmada por un asistente o proceso automático se rechaza', async () => {
  for (const equipo of ['Claude', 'ChatGPT', 'Proceso automático', 'IA'])
    await assert.rejects(eq.validarTabla(con({ [clave]: aprobada({ revision: { estado: 'aprobada', equipo, fecha: '2026-12-15' } }) }), ctx),
      /equipo humano/);
});

test('Un destino de otro año dentro de equivalente se rechaza', async () => {
  await assert.rejects(eq.validarTabla(con({ [clave]: aprobada({ referenceIds: [otroDestino.id] }) }), ctx), /motor rechaza/);
});

test('equivalente-otro-anio exige anioDestino explícito y no entra en approvedMappings', async () => {
  const base = aprobada({ decision: 'equivalente-otro-anio', referenceIds: [otroDestino.id] });
  await assert.rejects(eq.validarTabla(con({ [clave]: base }), ctx), /anioDestino/);
  await assert.rejects(eq.validarTabla(con({ [clave]: { ...base, anioDestino: 1 } }), ctx), /anioDestino/);
  await assert.rejects(eq.validarTabla(con({ [clave]: { ...base, anioDestino: 3 } }), ctx), /año de destino/);
  const t = con({ [clave]: { ...base, anioDestino: 2 } });
  await eq.validarTabla(t, ctx);
  assert.deepEqual(eq.aEquivalenciasAprobadas(t), {});
  assert.equal(eq.equivalenciasOtroAnio(t)[0].anioDestino, 2);
});

test('La clave usa el área real del contenido, no la del agrupamiento', async () => {
  const otraArea = original.area === 'Matemática' ? 'Artes' : 'Matemática';
  const e = aprobada({ area: otraArea, areasAgrupamiento: [otraArea] });
  await assert.rejects(eq.validarTabla(con({ [mappingKey(otraArea, 1, original.id)]: e }), ctx), /área de la clave/);
  const ok = aprobada({ areasAgrupamiento: ['Otros formatos pedagógicos'] });
  await eq.validarTabla(con({ [clave]: ok }), ctx);
});

test('Decisiones negativas: sin destinos, solo aprobadas salen como no transferibles', async () => {
  const neg = aprobada({ decision: 'sin-correspondencia', referenceIds: [] });
  await assert.rejects(eq.validarTabla(con({ [clave]: { ...neg, referenceIds: [destino.id] } }), ctx), /no lleva destinos/);
  const t = con({ [clave]: neg, [mappingKey(original.area, 2, original.id)]: { ...neg, year: 2, revision: { estado: 'propuesta' }, fundamento: 'Propuesta sin aprobar aún.' } });
  await eq.validarTabla(t, ctx);
  const salida = eq.contenidosNoTransferibles(t);
  assert.equal(salida.length, 1);
  assert.equal(salida[0].decision, 'sin-correspondencia');
});

test('Un ID inexistente solo admite dato-corrupto o pendiente', async () => {
  const e = { area: 'Lengua y Literatura', year: 4, matrixId: 'Nivel 4 - Cuarto Año', decision: 'sin-correspondencia', referenceIds: [],
    fundamento: 'Rótulo guardado como contenido.', fuente: { documento: 'Inventario' }, revision: { estado: 'aprobada', equipo: 'Equipo de Lengua', fecha: '2026-12-15' } };
  const k = mappingKey(e.area, e.year, e.matrixId);
  await assert.rejects(eq.validarTabla(con({ [k]: e }), ctx), /dato-corrupto o pendiente/);
  await eq.validarTabla(con({ [k]: { ...e, decision: 'dato-corrupto' } }), ctx);
});

test('Técnica, Tutoría y BA +15 no se mezclan con la tabla de FG Media', async () => {
  await assert.rejects(eq.validarTabla({ ...copia(TABLA), ambito: 'tecnica' }, ctx), /ámbito/);
  const ids = Object.values(TABLA.entradas).map(e => e.matrixId);
  assert.ok(!ids.some(id => /^(tec-|tutoria-)/.test(id)));
});

test('Integración con el componente de transferencia (rama de continuidad), si está disponible', async t => {
  let contrato;
  try { contrato = await import(process.env.CONTRATO_TRANSFERENCIA || '../src/migracion/contrato-equivalencias-v2.mjs'); }
  catch { t.skip('Componente de transferencia no presente en esta rama.'); return; }
  const tabla = con({ ...copia(TABLA.entradas), [clave]: aprobada(),
    [mappingKey(original.area, 2, original.id)]: aprobada({ year: 2, decision: 'sin-correspondencia', referenceIds: [] }) });
  const r = await contrato.prepararContratoEquivalencias({ tabla, matrixRows, v2FgRows, adapter: eq });
  assert.deepEqual(Object.keys(r.approvedMappings), [clave]);
  assert.deepEqual(Object.keys(r.decisionesNoTransferibles), [mappingKey(original.area, 2, original.id)]);
});

test('equivalente-parcial nunca acredita cobertura completa y se expone aparte', async () => {
  const base = Object.values(TABLA.entradas).find(e => e.decision === 'equivalente-parcial' && !e.anioDestino);
  const k = mappingKey(base.area, base.year, base.matrixId);
  const e = { ...copia(base), fuente: { documento: 'Diseño curricular' }, fundamento: 'Destino más amplio que el contenido histórico.',
    revision: { estado: 'aprobada', equipo: 'Equipo de área', fecha: '2026-12-15' } };
  const t = con({ [k]: e });
  await eq.validarTabla(t, ctx);
  assert.deepEqual(eq.aEquivalenciasAprobadas(t), {});
  assert.equal(eq.equivalenciasParciales(t).length, 1);
  await assert.rejects(eq.validarTabla(con({ [k]: { ...e, destinosCompletos: [...e.referenceIds] } }), ctx), /subconjunto propio/);
});

test('Conjunto de cobertura: el destino se completa solo con todos sus componentes aprobados', async () => {
  const destino = v2FgRows.find(r => r.text === 'Texturas visuales/ópticas. Texturas táctiles.');
  const partes = ['c1', 'c2'].map(id => {
    const clave = mappingKey('Artes', 1, id);
    return [clave, { ...copia(TABLA.entradas[clave]), fuente: { documento: 'Diseño curricular' },
      revision: { estado: 'aprobada', equipo: 'Equipo de Artes', fecha: '2026-12-15' } }];
  });
  assert.ok(partes.every(([, e]) => e.decision === 'equivalente-parcial' && e.referenceIds[0] === destino.id));
  const solo = con(Object.fromEntries(partes.slice(0, 1)));
  assert.deepEqual(eq.conjuntosDeCobertura(solo, ctx), []);
  const ambos = con(Object.fromEntries(partes));
  const conjuntos = eq.conjuntosDeCobertura(ambos, ctx);
  assert.equal(conjuntos.length, 1);
  assert.equal(conjuntos[0].destino, destino.id);
  assert.deepEqual(conjuntos[0].componentes, partes.map(([k]) => k).sort());
});

test('Las propuestas del análisis no se apoyan en encabezados de enumeración ni en similitud', () => {
  for (const e of Object.values(TABLA.entradas)) {
    if (e.revision.estado !== 'propuesta' || !e.historico) continue;
    assert.ok(e.fundamento.length >= 10, 'propuesta sin fundamento: ' + e.matrixId);
    assert.ok(/^Claude · /.test(e.revision.autor), 'autoría técnica explícita');
  }
  const encabezados = Object.values(TABLA.entradas).filter(e => e.analisis?.tipo === 'solo-encabezado');
  // Un encabezado nunca acredita un destino completo: queda pendiente o como parte.
  assert.ok(encabezados.length && encabezados.every(e => ['pendiente', 'equivalente-parcial'].includes(e.decision)));
});
