import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadV2Fg } from '../src/integracion-curricular/catalogos.js';
import { mappingKey } from '../src/integracion-curricular/homologaciones.js';
import { cargarBancoAtomicoTecnica } from '../src/tecnica/contenidos-atomicos-2026.mjs';
import * as am from '../src/homologacion/equivalencias-ambitos.mjs';

const RAIZ = new URL('../', import.meta.url);
const fetchFn = async url => {
  const destino = String(url).startsWith('file:') ? new URL(url) : new URL(String(url), RAIZ);
  const contenido = readFileSync(destino, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(contenido), text: async () => contenido };
};
const destinoRows = await loadV2Fg({ fetchFn, base: new URL('data/integracion-curricular/referencia-v2', RAIZ).href });
const catalogos = {
  tutoria: JSON.parse(readFileSync(new URL('data/tutoria.json', RAIZ), 'utf8')),
  tecnica: await cargarBancoAtomicoTecnica({ fetcher: fetchFn, base: 'tecnica/data/' })
};
const tabla = a => JSON.parse(readFileSync(new URL('data/homologacion/equivalencias-' + a + '-v1.json', RAIZ), 'utf8'));
const aprobar = e => ({ ...structuredClone(e), fuente: { documento: 'Diseño curricular' },
  revision: { estado: 'aprobada', equipo: 'Equipo de Tutoría', fecha: '2026-12-15' } });

for (const a of ['tutoria', 'tecnica']) {
  test('Tabla de ' + a + ': válida, independiente de FG Media y sin aprobaciones', async () => {
    const t = tabla(a);
    assert.equal(t.schema, 'pci-equivalencias-ambito/1');
    assert.equal(t.ambito, a);
    assert.equal((await am.validarTablaAmbito(t, { historicoRows: catalogos[a], destinoRows })).ok, true);
    assert.deepEqual(am.aEquivalenciasAprobadasAmbito(t), {});
    assert.ok(Object.values(t.entradas).every(e => e.revision.estado !== 'aprobada'));
  });
}

test('Cada propuesta de Tutoría sería aceptable si un equipo humano la aprueba', async () => {
  const t = tabla('tutoria');
  for (const [k, e] of Object.entries(t.entradas).filter(([, e]) => e.revision.estado === 'propuesta'))
    await am.validarTablaAmbito({ ...t, entradas: { [k]: aprobar(e) } }, { historicoRows: catalogos.tutoria, destinoRows });
});

test('Aprobación automática, catálogo cambiado o ámbito cruzado se rechazan', async () => {
  const t = tabla('tutoria');
  const [k, e] = Object.entries(t.entradas).find(([, e]) => e.decision === 'equivalente');
  const firmada = { ...aprobar(e), revision: { estado: 'aprobada', equipo: 'Claude', fecha: '2026-12-15' } };
  await assert.rejects(am.validarTablaAmbito({ ...t, entradas: { [k]: firmada } }, { historicoRows: catalogos.tutoria, destinoRows }), /equipo humano/);
  await assert.rejects(am.validarTablaAmbito(t, { historicoRows: catalogos.tutoria.slice(1), destinoRows }), /histórico cambió/);
  await assert.rejects(am.validarTablaAmbito(t, { historicoRows: catalogos.tecnica, destinoRows }), /histórico cambió/);
  const mapa = am.aEquivalenciasAprobadasAmbito({ ...t, entradas: { [k]: aprobar(e) } });
  assert.equal(mapa[k].ambito, 'tutoria');
  assert.equal(mapa[k].reviewer, 'Equipo de Tutoría');
  assert.equal(mapa[k].referenceVersion, 'fg-sec-aprende-v2/1');
  assert.equal(mappingKey(e.area, e.year, e.matrixId), k);
});
