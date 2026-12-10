/**
 * El validador de conservación con datos reales funciona sobre un caso
 * sintético del patrón más riesgoso detectado en producción (id duplicado en
 * el mismo nivel). Los datos reales se validan localmente con el mismo script.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('validar-conservacion-real: id duplicado en el mismo nivel conserva ambos agrupamientos, planes y propios', () => {
  const salida = execFileSync(process.execPath, ['scripts/validar-conservacion-real.mjs', 'tests/fixtures/legado-duplicado-mismo-nivel.mjs'], { encoding: 'utf8' });
  assert.match(salida, /CONSERVACIÓN CON DATOS REALES OK: 3 recorridos/);
  const informe = JSON.parse(salida.slice(0, salida.lastIndexOf('CONSERVACIÓN')).trim());
  for (const r of informe.escuelas) {
    assert.equal(r.migrados, 2); assert.equal(r.vaciosOmitidos, 0);
    assert.equal(r.planes, 2); assert.equal(r.propios, 2);
    assert.equal(r.itemsRepresentados + r.itemsPendientes + r.itemsOtroAnio, 4, 'cada contenido queda representado o pendiente');
    assert.deepEqual(r.idsDuplicados, ['ciencias-naturales-laboratory-1']);
  }
});

// Auditoría cruzada de 9c7a36a, hallazgos 6 y 10.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const correr = (fixture, mutacion) => spawnSync(process.execPath, ['scripts/validar-conservacion-real.mjs', 'tests/fixtures/' + fixture],
  { encoding: 'utf8', env: { ...process.env, ...(mutacion ? { PCI_VALIDACION_MUTAR: 'tests/fixtures/mutaciones/' + mutacion + '.mjs' } : {}) } });

test('validar-conservacion-real: usa el contrato curricular vigente (mismo cargador que la aplicación)', () => {
  const r = correr('legado-duplicado-mismo-nivel.mjs');
  assert.equal(r.status, 0, r.stderr);
  const informe = JSON.parse(r.stdout.slice(0, r.stdout.lastIndexOf('CONSERVACIÓN')).trim());
  for (const e of informe.escuelas) assert.ok(e.contratoVigente && Number.isInteger(e.contratoVigente.aprobadas), 'informa el contrato cargado');
  const fuente = readFileSync('scripts/validar-conservacion-real.mjs', 'utf8');
  assert.match(fuente, /cargarContratoEquivalenciasFg\(\{ matrixRows, legacyState: legado, fetchFn, base: RAIZ \}\), v2FgRows\)/);
  assert.match(fuente, /const p = migrar\(contrato\);/);
});

test('validar-conservacion-real: dos agrupamientos idénticos necesitan dos destinos (uno a uno)', () => {
  const ok = correr('legado-gemelos-identicos.mjs');
  assert.equal(ok.status, 0, ok.stderr);
  const perdido = correr('legado-gemelos-identicos.mjs', 'quitar-un-destino');
  assert.notEqual(perdido.status, 0, 'perder uno de los dos destinos se detecta');
  assert.match(perdido.stderr, /sin destino V2 ni original conservado/);
});

test('validar-conservacion-real: exige el original íntegro y rechaza destinos sin agrupamiento original', () => {
  for (const fixture of ['legado-duplicado-mismo-nivel.mjs', 'legado-gemelos-identicos.mjs']) {
    const alterado = correr(fixture, 'original-alterado');
    assert.notEqual(alterado.status, 0, fixture + ': original alterado detectado');
    assert.match(alterado.stderr, /sin destino V2 ni original conservado/);
    const huerfano = correr(fixture, 'destino-sin-original');
    assert.notEqual(huerfano.status, 0, fixture + ': destino sin original detectado');
    assert.match(huerfano.stderr, /cada destino histórico corresponde a un único agrupamiento original/);
  }
});

test('un destino sin grupoOriginal no puede ocultarse del inventario', () => {
  const r = correr('legado-duplicado-mismo-nivel.mjs','destino-sin-grupo-original');
  assert.notEqual(r.status,0);
  assert.match(r.stderr,/cada destino histórico corresponde a un único agrupamiento original/);
});
test('Técnica usa su catálogo propio, sin reutilizar el contrato de Media', () => {
  const r = correr('legado-tecnica-sintetico.mjs');
  assert.equal(r.status,0,r.stderr);
  const informe = JSON.parse(r.stdout.slice(0,r.stdout.lastIndexOf('CONSERVACIÓN')).trim());
  assert.equal(informe.escuelas.length,1);
  assert.equal(informe.escuelas[0].modalidad,'tecnica');
  assert.equal(informe.escuelas[0].rehomologacion,null);
  assert.equal(informe.escuelas[0].migrados + informe.escuelas[0].conservadosSinUbicar,2);
});
