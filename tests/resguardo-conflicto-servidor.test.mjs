/**
 * Resguardo en servidor de cambios en conflicto (409).
 * - La cola entrega el último estado editado al detectar el conflicto y en
 *   cada edición posterior, sin reintentar el guardado sobre la versión vigente.
 * - El cliente guarda el resguardo como unidad separada, con permisos de
 *   edición, revisión esperada e identidad del PCI; lista y recupera.
 * - La Edge Function nunca usa la unidad vigente para el resguardo.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearColaGuardadoV2 } from '../src/aplicacion-v2/persistencia-cola.mjs';
import { crearClienteEscuela } from '../src/aplicacion-v2/datos-escuela.mjs';

const UUID1 = '00000000-0000-4000-8000-000000000001';
const BACKUP = '11111111-2222-4333-8444-555555555555';
const context = () => ({ school: { id: 1017, name: 'Escuela simulada' }, pci: {
  school_id: 1017, pci_id: UUID1, orientation_id: 'comunicacion', shift_id: 'manana', model: 'comun',
  process_id: 'pci-' + UUID1, legacy_sha256: 'a'.repeat(64), status: 'borrador',
  legacy_state: { schoolName: 'Escuela simulada', profile: 'comun', areas: {} } } });
const state = marca => ({ school: 'Escuela simulada', active: 'Comunicación', selected: ['Comunicación'],
  maps: { 'Comunicación': { placements: {}, phase2V28: { groups: {} }, marca } } });
function memoryStorage(initial = {}) {
  const e = new Map(Object.entries(initial));
  return { getItem: k => e.has(k) ? e.get(k) : null, setItem: (k, v) => e.set(k, String(v)), removeItem: k => e.delete(k) };
}
async function cliente(role, handle) {
  const calls = [];
  const c = crearClienteEscuela({ storage: memoryStorage({ pci_access_session: JSON.stringify({ token: 't', role, school_id: 1017, name: 'Escuela simulada' }) }),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body); calls.push(body);
      const r = body.action === 'session-info' ? { role, permissions: [], school_ids: [], all_schools: false } : await handle(body);
      return new Response(JSON.stringify(r.__status ? r.body : r), { status: r.__status || 200, headers: { 'Content-Type': 'application/json' } });
    } });
  await c.validarSesion();
  return { c, calls };
}

test('cola: ante un 409 entrega el último estado para resguardarlo y no reintenta sobre lo vigente', async () => {
  const remotos = [], resguardos = [];
  let liberar;
  const bloqueo = new Promise(r => { liberar = r; });
  const cola = crearColaGuardadoV2({ revisionInicial: 4, guardarLocal: () => {},
    guardarRemoto: async (estado, revision) => { remotos.push({ estado, revision }); await bloqueo;
      throw Object.assign(new Error('Revisión anterior'), { status: 409, code: 'stale_revision' }); },
    alConflicto: estado => { resguardos.push(estado); } });
  const p1 = cola.guardar(state('primera'));
  const p2 = cola.guardar(state('segunda')); // llega mientras se escribe la primera
  liberar();
  await assert.rejects(p1, { status: 409 }); await assert.rejects(p2, { status: 409 });
  assert.equal(remotos.length, 1, 'no se reintenta silenciosamente');
  assert.deepEqual(resguardos.map(e => e.maps['Comunicación'].marca), ['segunda'], 'se resguarda la edición más reciente');
  await assert.rejects(cola.guardar(state('tercera')), { status: 409 });
  assert.equal(remotos.length, 1);
  assert.deepEqual(resguardos.map(e => e.maps['Comunicación'].marca), ['segunda', 'tercera'], 'cada edición posterior también se resguarda');
});

test('cola: un fallo del resguardo no rompe la cola ni el guardado local', async () => {
  const locales = [];
  const cola = crearColaGuardadoV2({ guardarLocal: e => locales.push(e),
    guardarRemoto: async () => { throw Object.assign(new Error('x'), { status: 409 }); },
    alConflicto: () => { throw new Error('sin red'); } });
  await assert.rejects(cola.guardar(state('a')), { status: 409 });
  await assert.rejects(cola.guardar(state('b')), { status: 409 });
  assert.equal(locales.length, 2, 'el borrador local se sigue guardando');
});

test('cliente: guarda el resguardo como unidad separada con identidad, revisión y documento completo', async () => {
  const { c, calls } = await cliente('editor', b => b.action === 'save-school-pci-conflict-backup'
    ? { ok: true, revision: b.expected_revision + 1, backup_id: b.backup_id } : {});
  const r = await c.guardarResguardoConflicto(context(), state('mio'), { backup_id: BACKUP, expected_revision: 0, base_revision: 7 });
  assert.equal(r.revision, 1);
  const body = calls.find(x => x.action === 'save-school-pci-conflict-backup');
  assert.equal(body.school_id, 1017); assert.equal(body.pci_id, UUID1); assert.equal(body.backup_id, BACKUP);
  assert.equal(body.expected_revision, 0); assert.equal(body.base_revision, 7);
  assert.equal(body.component, undefined, 'el cliente no elige la unidad: la define el servidor');
  assert.equal(body.document.pciId, UUID1); assert.equal(body.document.v2.maps['Comunicación'].marca, 'mio');
  await assert.rejects(() => c.guardarResguardoConflicto(context(), state('x'), { backup_id: 'no-uuid' }), { code: 'RESGUARDO_INVALIDO' });
});

test('cliente: sin permiso de edición no se resguarda; con lectura se lista y se recupera validando el PCI', async () => {
  const doc = { schema: 'v2-original-embedded-v1', schoolId: 1017, pciId: UUID1, model: 'comun', orientationId: 'comunicacion',
    shiftId: 'manana', processId: 'pci-' + UUID1, legacySha256: 'a'.repeat(64), v2: state('recuperable') };
  const { c, calls } = await cliente('school_admin', b => {
    if (b.action === 'list-school-pci-conflict-backups') return { school_id: 1017, pci_id: UUID1, resguardos: [{ backup_id: BACKUP, fecha: '2026-12-09T20:00:00Z' }, { backup_id: 'malo' }] };
    if (b.action === 'get-school-pci-conflict-backup') return { school_id: 1017, pci_id: UUID1, backup_id: BACKUP, revision: 2, document: doc };
    return {};
  });
  await assert.rejects(() => c.guardarResguardoConflicto(context(), state('x'), { backup_id: BACKUP }), { code: 'SIN_PERMISO' });
  assert.ok(!calls.some(x => x.action === 'save-school-pci-conflict-backup'));
  assert.deepEqual((await c.listarResguardosConflicto(context())).map(r => r.backup_id), [BACKUP], 'se descartan entradas inválidas');
  const r = await c.obtenerResguardoConflicto(context(), BACKUP);
  assert.equal(r.document.v2.maps['Comunicación'].marca, 'recuperable');
});

test('cliente: un resguardo de otro PCI se rechaza', async () => {
  const { c } = await cliente('editor', () => ({ school_id: 1017, pci_id: '00000000-0000-4000-8000-000000000009', document: {} }));
  await assert.rejects(() => c.obtenerResguardoConflicto(context(), BACKUP), { code: 'RESPUESTA_INVALIDA' });
});

test('Edge Function: el resguardo usa una unidad propia, mismo alcance y nunca la unidad vigente', () => {
  const ts = readFileSync(new URL('../supabase/functions/pci-multipci/index.ts', import.meta.url), 'utf8');
  const i = ts.indexOf("'save-school-pci-conflict-backup','list-school-pci-conflict-backups','get-school-pci-conflict-backup'");
  assert.ok(i > 0, 'acciones declaradas');
  const bloque = ts.slice(i, ts.indexOf("if(action==='get-school-pci-unit'||action==='save-school-pci-unit')", i));
  assert.match(bloque, /authorizedPci\(s,body,saving\)/, 'mismo alcance; guardar exige permiso de edición');
  assert.match(bloque, /'resguardo-conflicto-v1\/'\+body\.backup_id/, 'unit_id propio del resguardo');
  assert.match(bloque, /documentIsScoped\(p,scoped\)/, 'documento del mismo PCI');
  assert.match(bloque, /p_expected_revision:expected/, 'revisión esperada');
  assert.doesNotMatch(bloque, /mapa-original-v2-v1|mapa-v2-familia-/, 'nunca escribe en la unidad vigente');
  assert.match(bloque, /\['borrador','en_revision'\]\.includes\(p\.status\)/, 'PCI cerrado no admite resguardos');
});
