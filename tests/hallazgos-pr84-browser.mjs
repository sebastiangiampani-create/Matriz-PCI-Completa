/**
 * Auditoría cruzada del PR #84 en el navegador, sobre la aplicación real
 * (pci-orientaciones.html → entrada.mjs → cargador.mjs) y datos 100 % simulados:
 *  N1  Editor de planes con selecciones históricas: Media, Técnica y BA +15.
 *  N2  Rehomologación desde la interfaz: aplicar y revertir, con guardado.
 *  N3  Aislamiento entre PCI de una misma escuela (turnos, orientaciones, modalidades).
 *  N4  Concurrencia real de guardado entre dos sesiones (revisión esperada / 409).
 * La API se simula con revisiones por PCI, igual que el contrato de la Edge Function.
 * La tabla de equivalencias publicada no se modifica: las aprobaciones de N2–N4
 * se sirven solo a este navegador. Sin Supabase, sin credenciales reales.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, extname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mappingKey } from '../src/integracion-curricular/homologaciones.js';
import { loadMatrixContents } from '../src/integracion-curricular/catalogos.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = process.cwd();
const out = resolve(process.env.PCI_PR84_ARTIFACTS || 'test-artifacts/hallazgos-pr84');
await mkdir(out, { recursive: true });
const sha = v => createHash('sha256').update(v).digest('hex');
const copy = v => structuredClone(v);
const TABLA_RUTA = 'data/homologacion/equivalencias-fg-v1.json';
const TABLA = JSON.parse(await readFile(resolve(root, TABLA_RUTA), 'utf8'));
const tablaAntes = sha(JSON.stringify(TABLA));
const protegidos = execFileSync('git', ['ls-files', '-z', '--', 'vendor/', 'data/homologacion/'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const huellas = async () => Object.fromEntries(await Promise.all(protegidos.map(async p => [p, sha(await readFile(resolve(root, p)))])));
const protegidosAntes = await huellas();
const leerLocal = async url => { const t = await readFile(new URL(url), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; };
const MATRIZ = await loadMatrixContents({ fetchFn: leerLocal, base: new URL('data', 'file://' + root + '/').href });
const textoMatriz = id => MATRIZ.find(r => r.id === id).text;

// ── Datos simulados ──────────────────────────────────────────────────────
const SCHOOL = { school_id: 1884, name: 'Escuela simulada · Auditoría PR 84', cue: 'SIM-1884', model: 'comun' };
const TOKEN = 'token-simulado-pr84';
const kA1 = mappingKey('Artes', 1, 'c1'), kA2 = mappingKey('Artes', 1, 'c2');
const aprobar = claves => ({ ...copy(TABLA), entradas: Object.fromEntries(Object.entries(TABLA.entradas).map(([k, e]) =>
  [k, claves.includes(k) ? { ...copy(e), fuente: { documento: 'Simulación de prueba en navegador' },
    revision: { estado: 'aprobada', equipo: 'Equipo de prueba', fecha: '2026-12-09' } } : e])) });
const legadoArtes = () => ({ profile: 'comun', areas: { Artes: { groups: [{ id: 'artes-taller-1', name: 'Taller de Artes', level: 1,
  startTerm: 1, endTerm: 1, items: ['c1', 'c2', 'c3'], customItems: [],
  plansBimestrales: [{ number: 1, name: 'Plan histórico', objectives: 'Objetivo histórico', contentIds: ['c1', 'c2', 'c3'] },
    { number: 2, name: 'Plan histórico 2', contentIds: ['c2'] }] }] } } });
const pci = (n, model, orientation_id, shift_id, title, legacy) => ({ pci_id: `18841884-0000-4000-8000-00000000000${n}`,
  school_id: SCHOOL.school_id, model, orientation_id, shift_id, title, status: 'borrador', process_id: 'proc-sim-pr84-' + n,
  legacy_state: legacy, legacy_sha256: sha(JSON.stringify(legacy)) });
const PCIS = [
  pci(1, 'comun', 'economia_administracion', 'manana', 'Economía · Turno mañana', legadoArtes()),
  pci(2, 'comun', 'turismo', 'tarde', 'Turismo · Turno tarde', legadoArtes()),
  { ...pci(3, 'tecnica', 'tecnica_computacion', 'tarde', 'Computación · Turno tarde', { profile: 'tecnica', areas: {} }), specialty_name: 'Computación' },
  pci(4, 'ba15', 'economia_administracion', 'noche', 'BA +15 · Turno noche', { profile: 'comun', areas: {} })
];
const [P1, P2, P3, P4] = PCIS;

// ── Servidor estático local ──────────────────────────────────────────────
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.csv': 'text/csv', '.woff2': 'font/woff2' };
const server = createServer(async (q, r) => {
  try {
    const p = new URL(q.url, 'http://x').pathname, f = resolve(root, '.' + decodeURIComponent(p)), rel = relative(root, f);
    if (rel === '..' || rel.startsWith('..' + sep)) throw 0;
    const b = await readFile(f); r.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); r.end(b);
  } catch { r.writeHead(404); r.end(); }
});
await new Promise(d => server.listen(0, '127.0.0.1', d));
const origin = 'http://127.0.0.1:' + server.address().port;

// ── API simulada con revisiones por PCI ──────────────────────────────────
let forzar409 = false;
const unidades = new Map(); // pci_id → { revision, document, history }
const resguardos = new Map(); // pci_id → { indice: [], items: Map(backup_id → { revision, document }) }
const resguardosDe = id => resguardos.get(id) || resguardos.set(id, { indice: [], items: new Map() }).get(id);
let tablaServida = null; // null = tabla publicada
const report = { fecha: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  escenarios: {}, guardados: [], accionesInesperadas: [], erroresPagina: [] };
const unidad = id => unidades.get(id) || unidades.set(id, { revision: 0, document: null, history: [] }).get(id);
const sesion = { role: 'admin', username: 'admin_sim_pr84', permissions: [], all_schools: true, school_ids: [],
  identity: { first_name: 'Auditoría', last_name: 'Simulada', email: 'auditoria@escuela.example' } };

async function abrir(ctx, nombre, p, vista = 'desarrollo', { red = () => true } = {}) {
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => report.erroresPagina.push({ sesion: nombre, error: e.message }));
  await page.route('**/*', async route => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.origin === origin) {
      if (u.pathname === '/' + TABLA_RUTA && tablaServida)
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(tablaServida) });
      return route.continue();
    }
    if (/fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (!/supabase/.test(u.hostname)) return route.abort('blockedbyclient');
    let b = null; try { b = rq.postDataJSON(); } catch {}
    const ok = (v, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(v) });
    if (u.pathname.endsWith('/pci-access')) {
      if (b?.action === 'public-catalog') return ok({ schools: [SCHOOL] });
      if (b?.token === TOKEN && b?.action === 'session-info') return ok(sesion);
      if (b?.token === TOKEN && b?.action === 'list-schools') return ok({ schools: [SCHOOL] });
    }
    if (u.pathname.endsWith('/pci-modelos-publicos')) return ok({ modelos: [] });
    if (b?.token !== TOKEN) return ok({ error: 'Sesión inválida' }, 401);
    const meta = x => (({ legacy_state, ...m }) => m)(x);
    const p = PCIS.find(x => x.pci_id === b.pci_id);
    if (b.action === 'save-school-pci-unit' && !red()) return route.abort('internetdisconnected');
    if (b.action === 'save-school-pci-unit' && forzar409) {
      // Otra persona guardó justo antes: el servidor rechaza sin escribir.
      report.guardados.push({ sesion: nombre, pci_id: b.pci_id, esperada: b.expected_revision, vigente: unidad(b.pci_id).revision, resultado: 409, forzado: true });
      return ok({ ok: false, status: 409, code: 'stale_revision', current_revision: unidad(b.pci_id).revision }, 409);
    }
    switch (b.action) {
      case 'session-info': return ok(sesion);
      case 'list-schools': return ok({ schools: [SCHOOL] });
      case 'release-status': return ok({ school_id: SCHOOL.school_id, enforced: false, can_create: true, mode: 'pilot', source_changed: false });
      case 'list-school-pcis': return ok({ pcis: PCIS.map(meta) });
      case 'list-school-offer-summary': return ok({ schools: [] });
      case 'get-school-legacy-links': return ok({ exists: false, revision: 0, rows: [], document: null, source_updated_at: '2026-11-01T00:00:00Z', source_model: 'comun' });
      case 'get-school-pci': return p ? ok({ pci: p }) : ok({ error: 'PCI inexistente' }, 404);
      case 'get-school-pci-unit': {
        const x = unidad(b.pci_id);
        return ok(x.document ? { exists: true, revision: x.revision, base_version: x.base_version || 'v2-original-embedded-v1', document: x.document } : { exists: false, revision: 0 });
      }
      case 'save-school-pci-conflict-backup': {
        // Mismo contrato que la Edge Function: unidad propia, revisión esperada, índice por PCI.
        const r = resguardosDe(b.pci_id), it = r.items.get(b.backup_id), vigente = it?.revision || 0;
        report.guardados.push({ sesion: nombre, pci_id: b.pci_id, resguardo: b.backup_id, esperada: b.expected_revision, vigente });
        if (b.document?.pciId !== b.pci_id) return ok({ error: 'Documento ajeno' }, 400);
        const indexar = () => { if (!r.indice.some(x => x.backup_id === b.backup_id)) r.indice.push({ backup_id: b.backup_id, fecha: new Date().toISOString(), actor: nombre, revision_base: b.base_revision }); return true; };
        if (b.expected_revision !== vigente) {
          // Reintento tras respuesta perdida (mismo documento ya confirmado) → éxito idempotente.
          if (it && b.expected_revision === vigente - 1 && JSON.stringify(it.document) === JSON.stringify(b.document))
            return ok({ ok: true, revision: vigente, backup_id: b.backup_id, repetido: true, indexado: indexar() });
          if (it) indexar();
          return ok({ ok: false, status: 409, code: 'stale_revision', current_revision: vigente, backup_id: b.backup_id }, 409);
        }
        r.items.set(b.backup_id, { revision: vigente + 1, document: copy(b.document) });
        return ok({ ok: true, revision: vigente + 1, backup_id: b.backup_id, indexado: indexar() });
      }
      case 'list-school-pci-conflict-backups':
      {
        // Mismo contrato que la Edge Function: paginado del más reciente al más antiguo.
        const lista = [...resguardosDe(b.pci_id).indice].reverse(), desde = Number(b.cursor) || 0, limite = Math.min(100, Math.max(1, Number(b.limit) || 20));
        return ok({ school_id: SCHOOL.school_id, pci_id: b.pci_id, total: lista.length, resguardos: lista.slice(desde, desde + limite), siguiente: desde + limite < lista.length ? desde + limite : null });
      }
      case 'get-school-pci-conflict-backup': {
        const it = resguardosDe(b.pci_id).items.get(b.backup_id);
        return it ? ok({ school_id: SCHOOL.school_id, pci_id: b.pci_id, backup_id: b.backup_id, revision: it.revision, document: it.document }) : ok({ error: 'Resguardo inexistente' }, 404);
      }
      case 'save-school-pci-unit': {
        const x = unidad(b.pci_id);
        const registro = { sesion: nombre, pci_id: b.pci_id, esperada: b.expected_revision, vigente: x.revision };
        report.guardados.push(registro);
        // Compare-and-set atómico: el mismo contrato que la Edge Function.
        if (b.expected_revision !== x.revision) { registro.resultado = 409; return ok({ ok: false, status: 409, code: 'stale_revision', current_revision: x.revision }, 409); }
        x.revision++; x.document = b.document; x.base_version = b.base_version; x.history.push({ revision: x.revision, sesion: nombre, document: copy(b.document) });
        registro.resultado = 200;
        return ok({ ok: true, revision: x.revision, updated_at: new Date().toISOString() });
      }
    }
    report.accionesInesperadas.push({ sesion: nombre, action: b.action });
    return ok({ error: 'Operación no simulada: ' + b.action }, 400);
  });
  await page.goto(`${origin}/pci-orientaciones.html?school=${SCHOOL.school_id}&pci=${p.pci_id}&view=${vista}`);
  await page.waitForFunction(() => document.body.dataset.pciV2Ready === 'true' || /No se pudo abrir/.test(document.body.innerText), null, { timeout: 90000 });
  const texto = await page.evaluate(() => document.body.innerText);
  assert.ok(!/No se pudo abrir/.test(texto), nombre + ': el PCI no abrió · ' + texto.replace(/\s+/g, ' ').slice(0, 400));
  await page.waitForTimeout(1500);
  return page;
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN });
const contexto = async () => {
  const c = await browser.newContext({ viewport: { width: 1440, height: 980 } });
  await c.addInitScript(([t, s]) => sessionStorage.setItem('pci_access_session', JSON.stringify({ token: t, role: 'admin', school_id: s })), [TOKEN, SCHOOL.school_id]);
  return c;
};
const estado = page => page.evaluate(() => PCIAplicacionV2.snapshot());
const mapa = s => s.maps[s.active];
const docMapa = id => { const d = unidad(id).document?.v2; return d ? d.maps[d.active] : null; };
const esperarRevision = async (id, n, ms = 20000) => {
  const t = Date.now(); while (unidad(id).revision < n) { if (Date.now() - t > ms) throw Error('Sin guardado remoto de ' + id + ' (revisión ' + unidad(id).revision + ' < ' + n + ')'); await new Promise(r => setTimeout(r, 200)); }
};
const grupoHistorico = m => Object.entries(m.phase2V28.groups).find(([, g]) => g.legacyGroupId === 'artes-taller-1');

async function abrirPlan(page, slot, n = 1) {
  const area = await page.evaluate(s => window.PCIPhase2V28.gb(s).area, slot);
  await page.locator('#pciGlobalDock [data-dock="proposal"]').click();
  await page.locator('#v28home').waitFor({ state: 'visible' });
  // La portada de áreas puede pintarse antes de quedar interactiva: se reintenta el clic.
  for (let i = 0; i < 6 && !(await page.locator('#v28board').isVisible()); i++) {
    await page.locator(`#v28home [data-area="${area}"]`).first().click().catch(() => {});
    await page.locator('#v28board').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
  }
  try { await page.locator('#v28board').waitFor({ state: 'visible', timeout: 15000 }); }
  catch (e) {
    await page.screenshot({ path: resolve(out, 'fallo-abrir-plan.png'), fullPage: false });
    console.error('DIAG abrirPlan', JSON.stringify(await page.evaluate(a => ({ area: a, home: document.querySelector('#v28home')?.hidden,
      areas: [...document.querySelectorAll('#v28home [data-area]')].map(x => x.dataset.area + ':' + (x.offsetParent !== null)),
      modal: document.querySelector('#v38modal')?.hidden, texto: document.body.innerText.slice(0, 300) }), area)));
    throw e;
  }
  const card = page.locator(`#v28groups [data-g="${slot}"]`);
  await card.waitFor({ state: 'attached' });
  await card.locator('.v38-actions [data-plans]').first().evaluate(el => el.click());
  await page.locator('#v38modal:not([hidden])').waitFor();
  await page.locator(`#v38shell [data-open="${n}"]`).evaluate(el => el.click());
  await page.locator('#v38plan').waitFor({ state: 'visible' });
}
const guardarPlan = page => page.locator('#v38plan button[type="submit"]').evaluate(el => el.click());
const cerrar = async page => { await page.locator('#v38modal [data-close]').first().evaluate(el => el.click()).catch(() => {}); };

let fallo = null;
try {
  // ── N2 (parte 1) · Incorporación inicial con la tabla publicada ─────────
  const ctxA = await contexto();
  let a = await abrir(ctxA, 'A', P1);
  await a.locator('#v2MigrationAccept').click();
  await esperarRevision(P1.pci_id, 1);
  const tras = docMapa(P1.pci_id);
  assert.ok(tras.migracionLegado, 'incorporación registrada');
  const [slot, g0] = grupoHistorico(tras);
  report.escenarios.incorporacion = { slot, contenidos: g0.contents, planes: g0.plansBimestrales.map(p => p.contentIds) };
  console.log('INCORPORACION', JSON.stringify(report.escenarios.incorporacion));
  assert.deepEqual(g0.plansBimestrales.map(p => p.contentIds), [['c1', 'c2', 'c3'], ['c2']], 'sin aprobaciones, el plan conserva los IDs históricos');

  // ── N1 · Media: editor de planes con selecciones históricas ─────────────
  await a.reload(); await a.waitForFunction(() => document.body.dataset.pciV2Ready === 'true', null, { timeout: 90000 });
  await abrirPlan(a, slot, 1);
  const bloque = a.locator('#v38plan .v38-pick-title', { hasText: 'Selecciones históricas pendientes de homologación' });
  assert.equal(await bloque.count(), 1, 'N1 Media: bloque de selecciones históricas visible');
  const casillas = await a.locator('#v38plan [data-phist]').evaluateAll(xs => xs.map(x => ({ id: x.dataset.phist, checked: x.checked, texto: x.closest('label')?.innerText || '' })));
  assert.deepEqual(casillas.map(c => c.id), ['c1', 'c2', 'c3']);
  assert.ok(casillas.every(c => c.checked), 'tildadas por defecto');
  for (const c of casillas) assert.ok(c.texto.includes(textoMatriz(c.id).slice(0, 40)), 'texto original visible para ' + c.id);
  await a.screenshot({ path: resolve(out, 'n1-media-editor-historicas.png'), fullPage: false });
  // Guardar sin tocar nada: se conservan.
  await a.locator('#v38plan [data-pfield="objectives"]').fill('Objetivo editado en la auditoría');
  await guardarPlan(a);
  await esperarRevision(P1.pci_id, 2);
  let gs = docMapa(P1.pci_id).phase2V28.groups[slot];
  assert.deepEqual(gs.plansBimestrales[0].contentIds, ['c1', 'c2', 'c3'], 'N1 Media: guardar conserva las selecciones históricas');
  assert.equal(gs.plansBimestrales[0].objectives, 'Objetivo editado en la auditoría');
  // Destildar una: solo esa se retira.
  await cerrar(a); await abrirPlan(a, slot, 1);
  await a.locator('#v38plan [data-phist="c3"]').uncheck();
  await guardarPlan(a);
  await esperarRevision(P1.pci_id, 3);
  gs = docMapa(P1.pci_id).phase2V28.groups[slot];
  assert.deepEqual(gs.plansBimestrales[0].contentIds, ['c1', 'c2'], 'N1 Media: se retira solo la destildada');
  assert.deepEqual(gs.plansBimestrales[1].contentIds, ['c2'], 'N1 Media: el otro plan no cambia');
  report.escenarios.n1Media = { casillas: casillas.map(c => c.id), trasGuardar: ['c1', 'c2', 'c3'], trasDestildar: gs.plansBimestrales[0].contentIds };
  await cerrar(a);

  // ── N2 · Rehomologación desde la interfaz ───────────────────────────────
  tablaServida = aprobar([kA1, kA2]);
  await a.reload(); await a.waitForFunction(() => document.body.dataset.pciV2Ready === 'true', null, { timeout: 90000 });
  const seccion = a.locator('#v2Rehomologacion');
  await seccion.waitFor({ state: 'attached', timeout: 30000 });
  await seccion.evaluate(d => { d.open = true; });
  const ops = a.locator('#v2Rehomologacion input[data-rehom]');
  assert.equal(await ops.count(), 2, 'N2: dos equivalencias aprobadas disponibles');
  await a.screenshot({ path: resolve(out, 'n2-rehomologacion-vista-previa.png'), fullPage: false });
  const revAntes = unidad(P1.pci_id).revision, antesN2 = copy(docMapa(P1.pci_id));
  for (const op of await ops.all()) await op.check();
  await a.locator('#v2RehomologacionAplicar').click();
  await esperarRevision(P1.pci_id, revAntes + 1);
  let m2 = docMapa(P1.pci_id), g2 = m2.phase2V28.groups[slot];
  const partes = g2.homologacionesParciales.map(x => x.id);
  assert.equal(partes.length, 2, 'N2: dos partes históricas conservadas');
  assert.equal(new Set(g2.contents).size, g2.contents.length, 'N2: sin duplicados');
  assert.deepEqual(g2.plansBimestrales[0].contentIds, partes, 'N2: plan 1 remapeado a las partes');
  assert.deepEqual(g2.plansBimestrales[1].contentIds, [partes[1]], 'N2: plan 2 remapeado');
  assert.equal(g2.plansBimestrales[0].objectives, 'Objetivo editado en la auditoría', 'N2: el trabajo de la escuela se conserva');
  assert.deepEqual(m2.migracionLegado, antesN2.migracionLegado, 'N2: no se repite la incorporación inicial');
  assert.equal(Object.values(m2.rehomologacionV1.acciones).length, 2, 'N2: registro de operaciones');
  // Idempotencia en la interfaz: tras aplicar no se ofrecen de nuevo.
  await a.waitForTimeout(1000);
  assert.equal(await a.locator('#v2Rehomologacion input[data-rehom]').count(), 0, 'N2: no se vuelven a ofrecer');
  await a.screenshot({ path: resolve(out, 'n2-rehomologacion-aplicada.png'), fullPage: false });
  // Revertir desde la interfaz.
  await a.locator('#v2Rehomologacion').evaluate(d => { d.open = true; });
  const rev = a.locator('#v2Rehomologacion input[data-revertir]');
  assert.equal(await rev.count(), 2);
  for (const op of await rev.all()) await op.check();
  const revAplicada = unidad(P1.pci_id).revision;
  await a.locator('#v2RehomologacionRevertir').click();
  await esperarRevision(P1.pci_id, revAplicada + 1);
  m2 = docMapa(P1.pci_id); g2 = m2.phase2V28.groups[slot];
  assert.deepEqual(g2.plansBimestrales, antesN2.phase2V28.groups[slot].plansBimestrales, 'N2: la reversión restaura los planes');
  assert.deepEqual(g2.contents, antesN2.phase2V28.groups[slot].contents);
  assert.deepEqual(m2.phase2V28.customContents, antesN2.phase2V28.customContents);
  assert.ok(Object.values(m2.rehomologacionV1.acciones).every(x => x.revertida));
  report.escenarios.n2 = { partes, revisiones: [revAntes, revAplicada, unidad(P1.pci_id).revision] };

  // ── N4 · Concurrencia real entre dos sesiones ───────────────────────────
  const listo = pg => pg.waitForFunction(() => document.body.dataset.pciV2Ready === 'true', null, { timeout: 90000 });
  const abrirRehom = async pg => { const sec = pg.locator('#v2Rehomologacion'); await sec.waitFor({ state: 'attached', timeout: 30000 }); await sec.evaluate(d => { d.open = true; }); };
  const ctxB = await contexto();
  await a.reload(); await listo(a);
  let b = await abrir(ctxB, 'B', P1);
  const r0 = unidad(P1.pci_id).revision;
  // 4a · A aplica; B, abierta antes, guarda un cambio sobre la revisión vieja.
  await abrirRehom(a);
  for (const op of await a.locator('#v2Rehomologacion input[data-rehom]').all()) await op.check();
  await a.locator('#v2RehomologacionAplicar').click();
  await esperarRevision(P1.pci_id, r0 + 1);
  const conA = copy(unidad(P1.pci_id).document);
  await abrirPlan(b, slot, 2);
  await b.locator('#v38plan [data-pfield="objectives"]').fill('Cambio de la sesión B sobre una revisión vieja');
  await guardarPlan(b);
  const t0 = Date.now();
  while (!report.guardados.some(x => x.sesion === 'B' && x.resultado === 409) && Date.now() - t0 < 20000) await new Promise(r => setTimeout(r, 200));
  assert.ok(report.guardados.some(x => x.sesion === 'B' && x.resultado === 409), 'N4a: el servidor rechaza el guardado sobre una revisión vieja');
  await b.waitForTimeout(1500);
  assert.equal(unidad(P1.pci_id).revision, r0 + 1, 'N4a: B no crea una revisión');
  assert.deepEqual(unidad(P1.pci_id).document, conA, 'N4a: la rehomologación de A no se pisa');
  // El cambio de B también queda en el servidor, en una unidad separada que no pisa lo vigente.
  const TEXTO_B = 'Cambio de la sesión B sobre una revisión vieja';
  const t2 = Date.now();
  const resguardoB = () => [...resguardosDe(P1.pci_id).items.entries()].find(([, v]) => JSON.stringify(v.document).includes(TEXTO_B));
  while (!resguardoB() && Date.now() - t2 < 20000) await new Promise(r => setTimeout(r, 200));
  assert.ok(resguardoB(), 'N4a: el cambio de B queda resguardado en el servidor');
  assert.deepEqual(unidad(P1.pci_id).document, conA, 'N4a: el resguardo no toca la versión vigente');
  assert.match(await b.locator('#pciV2DraftStatus').innerText(), /resguardados en el servidor/, 'N4a: B recibe el aviso del resguardo en servidor');
  const localB = await b.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pci-aplicacion-v2-')).map(k => localStorage.getItem(k)).join(' '));
  assert.ok(localB.includes('Cambio de la sesión B sobre una revisión vieja'), 'N4a: el cambio de B queda resguardado en su navegador');
  await cerrar(b);
  await b.reload(); await listo(b);
  const sB = await estado(b);
  assert.equal(mapa(sB).phase2V28.groups[slot].homologacionesParciales.length, 2, 'N4a: al reabrir, B ve la versión vigente de A');
  const ofrecida = await b.locator('button.pci-v2-resguardo').count();
  report.escenarios.n4a = { revisionInicial: r0, guardadosB: report.guardados.filter(x => x.sesion === 'B'), resguardoOfrecido: ofrecida };
  assert.ok(ofrecida > 0, 'N4a: B recibe la opción de recuperar sus cambios no confirmados');
  await b.screenshot({ path: resolve(out, 'n4a-sesion-b-conflicto.png'), fullPage: false });

  // 4a' · Otra computadora (sin datos locales) ve el resguardo del servidor y lo descarga.
  const ctxC = await contexto();
  const pc = await abrir(ctxC, 'C-otra-computadora', P1);
  const idB = resguardoB()[0];
  const descargarB = pc.locator(`button.pci-v2-resguardo-servidor-descargar[data-resguardo="${idB}"]`);
  await descargarB.waitFor({ timeout: 15000 });
  assert.equal(await pc.evaluate(() => Object.keys(localStorage).filter(k => k.includes('borrador')).length), 0, 'N4a\': sin borrador local en la otra computadora');
  const [descargaB] = await Promise.all([pc.waitForEvent('download'), descargarB.click()]);
  const contenidoB = await readFile(await descargaB.path(), 'utf8');
  assert.ok(contenidoB.includes(TEXTO_B), 'N4a\': la descarga desde otra computadora contiene el cambio de B');
  assert.equal(await pc.locator(`button.pci-v2-resguardo-servidor-recuperar[data-resguardo="${idB}"]`).count(), 1, 'N4a\': con permiso de edición se ofrece recuperar');
  await pc.screenshot({ path: resolve(out, 'n4a-otra-computadora-resguardo-servidor.png'), fullPage: false });
  await ctxC.close();
  report.escenarios.n4aServidor = { resguardo: idB, descargadoDesdeOtraComputadora: true };

  // 4b · Ambas aplican la misma rehomologación al mismo tiempo.
  await abrirRehom(a);
  for (const op of await a.locator('#v2Rehomologacion input[data-revertir]').all()) await op.check();
  const r1 = unidad(P1.pci_id).revision;
  await a.locator('#v2RehomologacionRevertir').click();
  await esperarRevision(P1.pci_id, r1 + 1);
  await ctxB.close();
  const ctxB2 = await contexto(); b = await abrir(ctxB2, 'B2', P1);
  await a.reload(); await listo(a);
  await abrirRehom(a); await abrirRehom(b);
  for (const pg of [a, b]) for (const op of await pg.locator('#v2Rehomologacion input[data-rehom]').all()) await op.check();
  const r2 = unidad(P1.pci_id).revision, nGuardados = report.guardados.length;
  await Promise.all([a.locator('#v2RehomologacionAplicar').click(), b.locator('#v2RehomologacionAplicar').click()]);
  const t1 = Date.now();
  while (report.guardados.slice(nGuardados).filter(x => x.esperada === r2).length < 2 && Date.now() - t1 < 25000) await new Promise(r => setTimeout(r, 200));
  const simultaneos = report.guardados.slice(nGuardados).filter(x => x.esperada === r2);
  assert.equal(simultaneos.length, 2, 'N4b: ambas sesiones intentan guardar');
  assert.deepEqual(simultaneos.map(x => x.resultado).sort(), [200, 409], 'N4b: exactamente una gana; la otra recibe 409');
  await a.waitForTimeout(2000);
  const gF = docMapa(P1.pci_id).phase2V28.groups[slot];
  assert.equal(gF.homologacionesParciales.length, 2, 'N4b: sin partes duplicadas');
  assert.equal(new Set(gF.contents).size, gF.contents.length);
  assert.equal(docMapa(P1.pci_id).phase2V28.customContents.filter(c => c.tipoOrigen === 'equivalente-parcial').length, 2);
  report.escenarios.n4b = { revision: r2, guardados: simultaneos };
  assert.ok(resguardosDe(P1.pci_id).items.size >= 2, 'N4b: la sesión que perdió también quedó resguardada en el servidor');

  // 4c' · Recuperar con el servidor rechazando (409) o sin conexión: nunca se informa éxito.
  // (Auditoría cruzada de 9c7a36a, hallazgo 3.)
  for (const falla of ['409', 'red']) {
    const ctxE = await contexto();
    let conRed = true;
    const pe = await abrir(ctxE, 'E-recuperar-' + falla, P1, 'desarrollo', { red: () => conRed });
    const recuperarE = pe.locator(`button.pci-v2-resguardo-servidor-recuperar[data-resguardo="${idB}"]`);
    await recuperarE.waitFor({ timeout: 15000 });
    const rE = unidad(P1.pci_id).revision, vigenteE = JSON.stringify(unidad(P1.pci_id).document);
    if (falla === '409') forzar409 = true; else conRed = false;
    await recuperarE.click();
    const bloqueE = pe.locator('p.pci-v2-resguardo-servidor');
    await pe.waitForFunction(() => /No se pudo recuperar|Resguardo recuperado/.test(document.querySelector('p.pci-v2-resguardo-servidor')?.innerText || ''), null, { timeout: 20000 });
    const textoE = await bloqueE.innerText();
    forzar409 = false; conRed = true;
    assert.match(textoE, /No se pudo recuperar: el servidor no confirmó el guardado/, `N4c' (${falla}): se informa que no se confirmó`);
    assert.doesNotMatch(textoE, /Resguardo recuperado/, `N4c' (${falla}): nunca se informa éxito sin confirmación`);
    assert.equal(unidad(P1.pci_id).revision, rE, `N4c' (${falla}): no se creó una revisión`);
    assert.equal(JSON.stringify(unidad(P1.pci_id).document), vigenteE, `N4c' (${falla}): lo vigente queda intacto`);
    assert.ok(resguardosDe(P1.pci_id).items.has(idB), `N4c' (${falla}): el resguardo sigue en el servidor`);
    await pe.screenshot({ path: resolve(out, 'n4c-recuperar-falla-' + falla + '.png'), fullPage: false });
    report.escenarios['n4cFalla' + falla] = { mensaje: textoE.replace(/\s+/g, ' ').slice(-200) };
    await ctxE.close();
  }

  // 4c'' · Más de 5 resguardos: «Mostrar más» trae las páginas siguientes sin perder ninguno.
  {
    const r = resguardosDe(P1.pci_id);
    const extra = Array.from({ length: 7 }, (_, i) => `18840000-0000-4000-8000-${String(900000000000 + i)}`);
    for (const id of extra) { r.items.set(id, { revision: 1, document: copy(unidad(P1.pci_id).document) }); r.indice.push({ backup_id: id, fecha: new Date().toISOString(), actor: 'sim' }); }
    const ctxF = await contexto();
    const pf = await abrir(ctxF, 'F-paginas', P1);
    await pf.locator('p.pci-v2-resguardo-servidor').waitFor({ timeout: 15000 });
    const ids = async () => pf.locator('button.pci-v2-resguardo-servidor-descargar').evaluateAll(b => b.map(x => x.dataset.resguardo));
    assert.equal((await ids()).length, 5, "N4c'': primera página de 5");
    assert.match(await pf.locator('p.pci-v2-resguardo-servidor').innerText(), new RegExp('\\(' + r.indice.length + '\\)'), "N4c'': se informa el total");
    while (await pf.locator('button.pci-v2-resguardo-servidor-mas:not([hidden])').count()) {
      const n = (await ids()).length;
      await pf.locator('button.pci-v2-resguardo-servidor-mas').click();
      await pf.waitForFunction(n => document.querySelectorAll('button.pci-v2-resguardo-servidor-descargar').length > n, n, { timeout: 10000 });
    }
    const todos = await ids();
    assert.equal(todos.length, r.indice.length, "N4c'': se recorren todos los resguardos");
    assert.equal(new Set(todos).size, todos.length, "N4c'': sin repetidos");
    assert.ok(todos.includes(idB), "N4c'': el resguardo de B sigue accesible");
    report.escenarios.n4cPaginas = { total: r.indice.length, mostrados: todos.length };
    await ctxF.close();
  }

  // 4c · Recuperar desde otra computadora el resguardo de B como versión nueva.
  const ctxD = await contexto();
  const pd = await abrir(ctxD, 'D-otra-computadora', P1);
  const recuperar = pd.locator(`button.pci-v2-resguardo-servidor-recuperar[data-resguardo="${idB}"]`);
  await pd.locator('p.pci-v2-resguardo-servidor').waitFor({ timeout: 15000 });
  // El resguardo de B ya no está en la primera página (hay otros más recientes): «Mostrar más» hasta encontrarlo.
  while (!(await recuperar.count()) && await pd.locator('button.pci-v2-resguardo-servidor-mas:not([hidden])').count()) {
    const n = await pd.locator('button.pci-v2-resguardo-servidor-recuperar').count();
    await pd.locator('button.pci-v2-resguardo-servidor-mas').click();
    await pd.waitForFunction(n => document.querySelectorAll('button.pci-v2-resguardo-servidor-recuperar').length > n, n, { timeout: 10000 });
  }
  await recuperar.waitFor({ timeout: 15000 });
  const rAntes = unidad(P1.pci_id).revision, vigenteAntes = copy(unidad(P1.pci_id).document);
  await recuperar.click();
  await esperarRevision(P1.pci_id, rAntes + 1);
  assert.ok(JSON.stringify(unidad(P1.pci_id).document).includes(TEXTO_B), 'N4c: el cambio de B se recupera como versión nueva');
  assert.ok(unidad(P1.pci_id).history.some(h => JSON.stringify(h.document) === JSON.stringify(vigenteAntes)), 'N4c: la versión anterior queda en el historial');
  assert.ok(resguardosDe(P1.pci_id).items.has(idB), 'N4c: el resguardo se conserva en el servidor');
  await ctxD.close();
  report.escenarios.n4c = { revisionAntes: rAntes, revisionDespues: unidad(P1.pci_id).revision };
  await ctxB2.close();

  // ── N3 · Aislamiento entre PCI de la misma escuela ──────────────────────
  assert.ok(report.guardados.every(x => x.pci_id === P1.pci_id), 'N3: todo lo anterior guardó solo en el PCI 1');
  const p1Canon = JSON.stringify(unidad(P1.pci_id).document);
  tablaServida = null; // El PCI 2 se incorpora con la tabla publicada (0 aprobadas).
  const c = await abrir(ctxA, 'A-P2', P2);
  await c.locator('#v2MigrationAccept').click();
  await esperarRevision(P2.pci_id, 1);
  assert.equal(JSON.stringify(unidad(P1.pci_id).document), p1Canon, 'N3: incorporar el PCI 2 no altera el PCI 1');
  tablaServida = aprobar([kA1, kA2]);
  await c.reload(); await listo(c); await abrirRehom(c);
  for (const op of await c.locator('#v2Rehomologacion input[data-rehom]').all()) await op.check();
  await c.locator('#v2RehomologacionAplicar').click();
  await esperarRevision(P2.pci_id, 2);
  const d2 = unidad(P2.pci_id).document.v2;
  assert.notEqual(d2.active, unidad(P1.pci_id).document.v2.active, 'N3: cada PCI con su propia orientación');
  assert.equal(Object.keys(d2.maps).length, 1, 'N3: el documento del PCI 2 no incluye mapas de otro PCI');
  assert.equal(JSON.stringify(unidad(P1.pci_id).document), p1Canon, 'N3: operar el PCI 2 (otro turno y orientación) no altera el PCI 1');
  const [slot2, gP2] = grupoHistorico(d2.maps[d2.active]);
  assert.equal(gP2.homologacionesParciales.length, 2);
  assert.ok(gP2.homologacionesParciales.every(x => x.id.includes(encodeURIComponent(slot2))), 'N3: partes propias del espacio del PCI 2');
  report.escenarios.n3 = { p1: unidad(P1.pci_id).document.v2.active, p2: d2.active };
  await c.close();

  // ── N1 · Técnica y BA +15: editor con selecciones históricas ────────────
  const historicas = { [P3.pci_id]: ['c1', 'tec-ciencias-naturales-0002', 'tutoria-001'], [P4.pci_id]: ['c1', 'tutoria-001'] };
  const textos = { c1: textoMatriz('c1'), 'tec-ciencias-naturales-0002': 'Caracterización de los seres vivos.', 'tutoria-001': 'El propio rendimiento e intereses' };
  const antesModalidades = { p1: JSON.stringify(unidad(P1.pci_id).document), p2: JSON.stringify(unidad(P2.pci_id).document) };
  for (const P of [P3, P4]) {
    const nombre = P.model;
    let pg = await abrir(ctxA, 'A-' + nombre, P);
    await pg.locator('#pciGlobalDock [data-dock="proposal"]').click().catch(() => {});
    for (let i = 0; i < 6 && !(await pg.locator('#v28board').isVisible()); i++) {
      await pg.locator('#v28home [data-area]').first().click().catch(() => {});
      await pg.locator('#v28board').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    }
    await pg.locator('#v28board').waitFor({ state: 'visible' });
    const tarjeta = pg.locator('#v28groups [data-g]').first();
    const slotM = await tarjeta.getAttribute('data-g');
    await tarjeta.evaluate(el => el.click());
    await pg.locator('#v28list [data-c]').first().evaluate(el => el.click());
    await pg.locator('#v28assign').evaluate(el => el.click());
    await pg.waitForFunction(id => window.PCIPhase2V28.gb(id)?.data?.contents?.length > 0, slotM);
    await tarjeta.locator('.v38-actions [data-plans]').first().evaluate(el => el.click());
    await pg.locator('#v38shell [data-open="1"]').evaluate(el => el.click());
    await pg.locator('#v38plan').waitFor({ state: 'visible' });
    await pg.locator('#v38plan [data-pfield="objectives"]').fill('Plan de ' + nombre);
    await guardarPlan(pg);
    await esperarRevision(P.pci_id, 1);
    // Simula un PCI incorporado con selecciones históricas aún sin homologar.
    const x = unidad(P.pci_id), m = x.document.v2.maps[x.document.v2.active];
    const plan = m.phase2V28.groups[slotM].plansBimestrales[0];
    const propias = [...plan.contentIds];
    plan.contentIds = [...propias, ...historicas[P.pci_id]];
    x.revision++;
    await pg.close();
    pg = await abrir(ctxA, 'A-' + nombre + '-2', P);
    await abrirPlan(pg, slotM, 1);
    const cs = await pg.locator('#v38plan [data-phist]').evaluateAll(xs => xs.map(x => ({ id: x.dataset.phist, checked: x.checked, texto: x.closest('label')?.innerText || '' })));
    assert.deepEqual(cs.map(c => c.id), historicas[P.pci_id], 'N1 ' + nombre + ': selecciones históricas visibles');
    for (const c of cs) {
      assert.ok(c.checked);
      assert.ok(c.texto.includes(textos[c.id].slice(0, 30)), 'N1 ' + nombre + ': texto original de ' + c.id);
    }
    await pg.screenshot({ path: resolve(out, `n1-${nombre}-editor-historicas.png`), fullPage: false });
    const rx = unidad(P.pci_id).revision;
    await guardarPlan(pg);
    await esperarRevision(P.pci_id, rx + 1);
    const tras1 = unidad(P.pci_id).document.v2;
    assert.deepEqual(tras1.maps[tras1.active].phase2V28.groups[slotM].plansBimestrales[0].contentIds, [...propias, ...historicas[P.pci_id]], 'N1 ' + nombre + ': guardar conserva');
    await cerrar(pg); await abrirPlan(pg, slotM, 1);
    await pg.locator('#v38plan [data-phist="c1"]').uncheck();
    await guardarPlan(pg);
    await esperarRevision(P.pci_id, rx + 2);
    const tras2 = unidad(P.pci_id).document.v2;
    assert.deepEqual(tras2.maps[tras2.active].phase2V28.groups[slotM].plansBimestrales[0].contentIds, [...propias, ...historicas[P.pci_id].filter(i => i !== 'c1')], 'N1 ' + nombre + ': destildar retira solo esa');
    report.escenarios['n1' + nombre] = { slot: slotM, propias, historicas: historicas[P.pci_id] };
    await pg.close();
  }
  assert.equal(JSON.stringify(unidad(P1.pci_id).document), antesModalidades.p1, 'N3: Técnica y BA +15 no alteran Media mañana');
  assert.equal(JSON.stringify(unidad(P2.pci_id).document), antesModalidades.p2, 'N3: Técnica y BA +15 no alteran Media tarde');

  // ── Invariantes ─────────────────────────────────────────────────────────
  assert.deepEqual(report.erroresPagina, [], 'sin excepciones de página');
  assert.deepEqual(await huellas(), protegidosAntes, 'vendor y tablas de homologación intactos');
  assert.equal(sha(JSON.stringify(JSON.parse(await readFile(resolve(root, TABLA_RUTA), 'utf8')))), tablaAntes);
  console.log('HALLAZGOS PR84 NAVEGADOR OK: ' + Object.keys(report.escenarios).join(', '));
} catch (e) { fallo = e; }
finally {
  await writeFile(resolve(out, 'resultado.json'), JSON.stringify(report, null, 2));
  await browser.close(); server.close();
}
if (fallo) throw fallo;
