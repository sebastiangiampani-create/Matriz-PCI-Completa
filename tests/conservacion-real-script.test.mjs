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
