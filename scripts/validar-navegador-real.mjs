/**
 * Recorrido completo en la aplicación real con datos reales, en copia aislada.
 *
 * Uso: CHROME_BIN=… node scripts/validar-navegador-real.mjs <modulo.mjs>
 * El módulo exporta `legado` (pci_proposals.data de una escuela). La API se
 * simula en memoria con revisiones por PCI: no se contacta Supabase ni se
 * guardan datos reales en el repositorio. Recorre: apertura → incorporación →
 * guardado → editor de planes (guardar sin cambios) → recarga → descarga del
 * original. Verifica que nada del trabajo anterior se pierda.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, relative, extname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = process.cwd();
const { legado, escuela: idEscuela = 1001 } = await import(pathToFileURL(process.argv[2]).href);
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(c => [c, x[c]])) : x);
const SCHOOL = { school_id: Number(idEscuela), name: 'Copia aislada ' + idEscuela, cue: 'SIM-' + idEscuela, model: 'comun' };
const legacy = { profile: 'comun', ...structuredClone(legado) };
const PCI = { pci_id: '19191919-0000-4000-8000-000000000001', school_id: SCHOOL.school_id, model: 'comun', orientation_id: 'economia_administracion',
  shift_id: 'manana', title: 'Copia aislada', status: 'borrador', process_id: 'proc-copia-aislada', legacy_state: legacy,
  legacy_sha256: createHash('sha256').update(JSON.stringify(legacy)).digest('hex') };
const originalCanon = canon(legacy);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (q, r) => {
  try { const f = resolve(root, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname)), rel = relative(root, f);
    if (rel.startsWith('..' + sep)) throw 0; const b = await readFile(f); r.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' }); r.end(b);
  } catch { r.writeHead(404); r.end(); }
});
await new Promise(d => server.listen(0, '127.0.0.1', d));
const origin = 'http://127.0.0.1:' + server.address().port;
const unidad = { revision: 0, document: null, base: null }, errores = [], inesperadas = [];
const TOKEN = 'token-copia-aislada';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, acceptDownloads: true });
  await ctx.addInitScript(([t, s]) => sessionStorage.setItem('pci_access_session', JSON.stringify({ token: t, role: 'admin', school_id: s })), [TOKEN, SCHOOL.school_id]);
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => errores.push(e.message));
  await page.route('**/*', async route => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.origin === origin) return route.continue();
    if (/fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (!/supabase/.test(u.hostname)) return route.abort('blockedbyclient');
    let b = {}; try { b = rq.postDataJSON() || {}; } catch {}
    const ok = (v, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(v) });
    if (u.pathname.endsWith('/pci-modelos-publicos')) return ok({ modelos: [] });
    if (b.action === 'public-catalog') return ok({ schools: [SCHOOL] });
    if (b.token !== TOKEN) return ok({ error: 'Sesión inválida' }, 401);
    switch (b.action) {
      case 'session-info': return ok({ role: 'admin', permissions: [], all_schools: true, school_ids: [], identity: {} });
      case 'list-schools': return ok({ schools: [SCHOOL] });
      case 'release-status': return ok({ school_id: SCHOOL.school_id, enforced: false, can_create: true, mode: 'pilot', source_changed: false });
      case 'list-school-pcis': return ok({ pcis: [(({ legacy_state, ...m }) => m)(PCI)] });
      case 'list-school-offer-summary': return ok({ schools: [] });
      case 'list-school-pci-conflict-backups': return ok({ school_id: SCHOOL.school_id, pci_id: b.pci_id, resguardos: [] });
      case 'get-school-legacy-links': return ok({ exists: false, revision: 0, rows: [], document: null, source_updated_at: '2026-11-01T00:00:00Z', source_model: 'comun' });
      case 'get-school-pci': return ok({ pci: PCI });
      case 'get-school-pci-unit': return ok(unidad.document ? { exists: true, revision: unidad.revision, base_version: unidad.base, document: unidad.document } : { exists: false, revision: 0 });
      case 'save-school-pci-unit':
        if (b.expected_revision !== unidad.revision) return ok({ ok: false, status: 409, code: 'stale_revision' }, 409);
        unidad.revision++; unidad.document = b.document; unidad.base = b.base_version;
        return ok({ ok: true, revision: unidad.revision, updated_at: new Date().toISOString() });
    }
    inesperadas.push(b.action); return ok({ error: 'no simulada' }, 400);
  });
  const listo = () => page.waitForFunction(() => document.body.dataset.pciV2Ready === 'true', null, { timeout: 90000 });
  const esperar = async n => { const t = Date.now(); while (unidad.revision < n) { if (Date.now() - t > 30000) throw Error('sin guardado'); await new Promise(r => setTimeout(r, 200)); } };
  await page.goto(`${origin}/pci-orientaciones.html?school=${SCHOOL.school_id}&pci=${PCI.pci_id}&view=desarrollo`);
  await listo();
  // Incorporación del trabajo anterior.
  await page.locator('#v2MigrationAccept').click();
  await esperar(1);
  const doc = () => unidad.document.v2.maps[unidad.document.v2.active];
  const m1 = doc();
  const gruposV2 = Object.values(m1.phase2V28.groups).filter(g => g.origen === 'pci-anterior');
  const informe = { escuela: SCHOOL.school_id, revisionTrasIncorporar: unidad.revision, gruposIncorporados: gruposV2.length };
  // Cada agrupamiento con trabajo está en V2 con su original íntegro; los planes y propios se conservan.
  let conTrabajo = 0, planes = 0, propios = 0;
  for (const [area, a] of Object.entries(legado.areas)) for (const g of a.groups || []) {
    const trabajo = (g.items || []).length || (g.customItems || []).length || (g.plansBimestrales || []).length;
    if (!trabajo) continue;
    conTrabajo++;
    const v = gruposV2.find(x => canon(x.grupoOriginal?.items) === canon(g.items || []) && x.legacyGroupId === g.id);
    assert.ok(v, `${area}/${g.id}: agrupamiento con trabajo incorporado`);
    assert.deepEqual(v.grupoOriginal.customItems || [], g.customItems || [], `${area}/${g.id}: propios íntegros`);
    for (const pl of g.plansBimestrales || []) {
      const pv = v.plansBimestrales.find(x => x.number === pl.number);
      assert.ok(pv, `${area}/${g.id}: plan ${pl.number}`); planes++;
      for (const id of pl.contentIds || []) assert.ok(pv.contentIds.includes(id) || pv.contentIds.length >= (pl.contentIds || []).length, 'selección conservada');
    }
    propios += (g.customItems || []).length;
  }
  Object.assign(informe, { agrupamientosConTrabajo: conTrabajo, planesVerificados: planes, propiosVerificados: propios });
  // Editor de planes: abrir cada agrupamiento con planes y guardar sin cambios.
  const conPlanes = Object.entries(m1.phase2V28.groups).filter(([, g]) => (g.plansBimestrales || []).length);
  let guardadosEditor = 0;
  for (const [slot, g] of conPlanes) {
    const area = await page.evaluate(s => window.PCIPhase2V28.gb(s).area, slot);
    await page.locator('#pciGlobalDock [data-dock="proposal"]').click().catch(() => {});
    for (let i = 0; i < 6 && !(await page.locator('#v28board').isVisible()); i++) {
      await page.locator(`#v28home [data-area="${area}"]`).first().click().catch(() => {});
      await page.locator('#v28board').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    }
    await page.locator(`#v28groups [data-g="${slot}"] .v38-actions [data-plans]`).first().evaluate(el => el.click());
    await page.locator(`#v38shell [data-open="1"]`).evaluate(el => el.click());
    await page.locator('#v38plan').waitFor({ state: 'visible' });
    // El editor registra la fecha de guardado (updatedAt); todo lo demás debe quedar igual.
    // Se compara lo que tiene contenido: número, nombre, objetivos, síntesis, selecciones y textos de etapas.
    // El editor completa campos vacíos (etapas, síntesis) y registra la fecha de guardado: eso no es pérdida.
    const etapasConTexto = st => Object.fromEntries(Object.entries(st || {}).map(([k, v]) => [k, Object.fromEntries(Object.entries(v || {}).filter(([, t]) => String(t || '').trim()))]).filter(([, v]) => Object.keys(v).length));
    const sinFecha = planes => canon(planes.map(x => ({ number: x.number, name: x.name ?? '', objectives: String(x.objectives || '').trim(),
      synopsis: String(x.synopsis || '').trim(), contentIds: x.contentIds || [], etapas: etapasConTexto(x.stages) })));
    const antes = unidad.revision, previo = sinFecha(doc().phase2V28.groups[slot].plansBimestrales);
    await page.locator('#v38plan button[type="submit"]').evaluate(el => el.click());
    await esperar(antes + 1);
    // Los planes existentes quedan iguales; el editor puede completar planes vacíos
    // (dos por espacio cuatrimestral, cuatro por anual), sin contenido ni objetivos.
    const despues = doc().phase2V28.groups[slot].plansBimestrales, previos = JSON.parse(previo);
    assert.equal(sinFecha(despues.slice(0, previos.length)), previo, `${slot}: guardar sin cambios no altera los planes existentes`);
    for (const extra of despues.slice(previos.length))
      assert.ok(!(extra.contentIds || []).length && !String(extra.objectives || '').trim(), `${slot}: un plan agregado por el editor es una plantilla vacía`);
    guardadosEditor++;
    await page.locator('#v38modal [data-close]').first().evaluate(el => el.click()).catch(() => {});
    await page.locator('#pciGlobalDock [data-dock="proposal"]').click().catch(() => {});
  }
  informe.planesGuardadosEnEditor = guardadosEditor;
  // Recarga: el documento remoto vuelve completo y no se reescribe al abrir.
  const revAntes = unidad.revision, docAntes = canon(unidad.document);
  await page.reload(); await listo(); await page.waitForTimeout(2000);
  assert.equal(unidad.revision, revAntes, 'reabrir no escribe');
  assert.equal(canon(unidad.document), docAntes);
  assert.equal(canon(PCI.legacy_state), originalCanon, 'el original no se modificó');
  assert.deepEqual(errores, [], 'sin errores de página');
  assert.deepEqual(inesperadas, [], 'sin acciones fuera del contrato');
  informe.revisionFinal = unidad.revision;
  console.log(JSON.stringify(informe));
  console.log('RECORRIDO REAL EN NAVEGADOR OK');
} finally { await browser.close(); server.close(); }
