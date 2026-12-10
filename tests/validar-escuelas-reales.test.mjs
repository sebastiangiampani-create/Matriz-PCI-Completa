// El barrido real corre en registros que pueden ser públicos: nunca debe reenviar
// textos de los validadores (nombres de agrupamientos, objetivos, contenidos).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'origen-'));
const origen = join(dir, 'origen.mjs');
writeFileSync(origen, `
import { legado as dup } from '${resolve('tests/fixtures/legado-duplicado-mismo-nivel.mjs')}';
import { legado as tec } from '${resolve('tests/fixtures/legado-tecnica-sintetico.mjs')}';
export const escuelas = [{ school_id: 1999, data: { ...dup, _meta: { cue: 'secreto' } } }, { school_id: 9999, data: tec },
  { school_id: 1500, data: { areas: { Artes: { groups: [{ id: 'vacio', items: [] }] } } } }];`);
const correr = env => spawnSync(process.execPath, ['scripts/validar-escuelas-reales.mjs'], { encoding: 'utf8',
  env: { ...process.env, PCI_ORIGEN_LOCAL: origen, PCI_SIN_NAVEGADOR: '1', ...env } });
const textos = legado => Object.values(legado.areas).flatMap(a => a.groups.flatMap(g => [g.name, g.objective, ...(g.customItems || []).map(c => c.text),
  ...(g.plansBimestrales || []).flatMap(p => [p.name, p.objectives])])).filter(t => typeof t === 'string' && t.trim().length > 3);

test('éxito: solo número de escuela, OK y conteos; técnica pendiente; vacías fuera', () => {
  const r = correr({});
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /escuela 1999: conservación OK · navegador NO-EJECUTADO/);
  assert.match(r.stdout, /escuela 9999: técnica · pendiente de especialidad/);
  assert.doesNotMatch(r.stdout, /escuela 1500/);
  assert.match(r.stdout, /"conTrabajo":2,"tecnicasPendientes":1,"conservacionOk":1/);
});

test('falla: categoría genérica, sin reenviar nombres, objetivos ni contenidos', async () => {
  const r = correr({ PCI_VALIDACION_MUTAR: 'tests/fixtures/mutaciones/quitar-un-destino.mjs' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /escuela 1999: conservación FALLA\(agrupamiento-sin-destino · AssertionError en validar-conservacion-real\.mjs:\d+/);
  const { legado } = await import(resolve('tests/fixtures/legado-duplicado-mismo-nivel.mjs'));
  for (const t of textos(legado)) assert.ok(!(r.stdout + r.stderr).includes(t), 'no se publica: ' + t);
  assert.ok(!(r.stdout + r.stderr).includes('secreto'));
});

test('el flujo de GitHub solo lee, no sube artefactos y exige la clave', () => {
  const y = readFileSync('.github/workflows/validar-escuelas-reales.yml', 'utf8');
  assert.match(y, /permissions:\n  contents: read/);
  assert.doesNotMatch(y, /upload-artifact|deploy|apply_migration|supabase (db|functions)/i);
  assert.match(y, /FALTA LA CLAVE/);
  const s = readFileSync('scripts/validar-escuelas-reales.mjs', 'utf8');
  assert.doesNotMatch(s, /method: '(POST|PATCH|PUT|DELETE)'/);
  assert.match(s, /method: 'GET'/);
});
