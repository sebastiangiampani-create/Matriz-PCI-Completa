/**
 * Capturas reales de la aplicación para el manual de usuario.
 * Sirve el repositorio localmente y simula la API con una escuela de demostración
 * (todos los textos ficticios). No contacta Supabase.
 *
 * Uso: CHROME_BIN=… node scripts/manual/capturas-manual.mjs <escuela-demo.mjs> <carpeta-salida>
 */
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, relative, extname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = process.cwd();
const { legado, escuela: SID } = await import(pathToFileURL(resolve(process.argv[2])).href);
const OUT = resolve(process.argv[3] || 'manual-capturas');
await mkdir(OUT, { recursive: true });
const SCHOOL = { school_id: SID, name: legado.schoolName, cue: 'DEMO-001', model: 'comun' };
const legacy = { profile: 'comun', ...structuredClone(legado) };
const sha = createHash('sha256').update(JSON.stringify(legacy)).digest('hex');
const pid = n => `17771777-0000-4000-8000-00000000000${n}`;
const PCIS = [
  { pci_id: pid(1), school_id: SID, model: 'comun', orientation_id: 'ciencias_sociales_humanidades', shift_id: 'manana', title: '1A · Ciencias Sociales y Humanidades', status: 'borrador', process_id: 'demo-1', legacy_state: legacy, legacy_sha256: sha },
  { pci_id: pid(2), school_id: SID, model: 'comun', orientation_id: 'economia_administracion', shift_id: 'tarde', title: '1B · Economía y Administración', status: 'borrador', process_id: 'demo-2', legacy_state: legacy, legacy_sha256: sha },
];
const unidades = new Map(PCIS.map(p => [p.pci_id, { revision: 0, document: null, base: null }]));
const resguardos = [];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.woff2': 'font/woff2' };
const server = createServer(async (q, r) => {
  try { const f = resolve(root, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname)), rel = relative(root, f);
    if (rel.startsWith('..' + sep)) throw 0; const b = await readFile(f); r.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' }); r.end(b);
  } catch { r.writeHead(404); r.end(); }
});
await new Promise(d => server.listen(0, '127.0.0.1', d));
const origin = 'http://127.0.0.1:' + server.address().port;
// Filas de asignación del trabajo anterior, como las calcula la Edge Function.
const filas = Object.entries(legacy.areas).flatMap(([area, a]) => (a.groups || []).map(g => ({ area, id: g.id, name: g.name,
  contents: (g.items || []).length, plans: (g.plansBimestrales || []).length, hasWork: (g.items || []).length > 0 || !!String(g.objective || '').trim() })));
const meta = p => (({ legacy_state, ...m }) => m)(p);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
const hechas = [], fallas = [];
async function contexto(rol) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  if (rol === 'dir') await ctx.addInitScript(([id, n]) => sessionStorage.setItem('pci_school_admin_session', JSON.stringify({ token: 'tok-dir', role: 'school_admin', school_id: id, name: n })), [SID, SCHOOL.name]);
  if (rol === 'pci') await ctx.addInitScript(([id, n]) => sessionStorage.setItem('pci_access_session', JSON.stringify({ token: 'tok-pci', role: 'editor', school_id: id, name: n })), [SID, SCHOOL.name]);
  await ctx.route('**/*', async route => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.origin === origin) return route.continue();
    if (/fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (!/supabase/.test(u.hostname)) return route.abort('blockedbyclient');
    let b = {}; try { b = rq.postDataJSON() || {}; } catch {}
    const ok = (v, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(v) });
    if (u.pathname.endsWith('/pci-modelos-publicos')) return ok({ modelos: [] });
    if (b.action === 'public-catalog') return ok({ schools: [SCHOOL] });
    const role = b.token === 'tok-dir' ? 'school_admin' : b.token === 'tok-pci' ? 'editor' : null;
    if (!role) return ok({ error: 'Sesión inválida' }, 401);
    const p = PCIS.find(x => x.pci_id === b.pci_id), x = unidades.get(b.pci_id);
    switch (b.action) {
      case 'session-info': return ok({ role, permissions: [], school_id: SID, identity: { first_name: 'Equipo', last_name: 'Demostración' } });
      case 'release-status': return ok({ school_id: SID, enforced: false, can_create: true, mode: 'pilot', source_changed: false });
      case 'list-school-pcis': return ok({ pcis: PCIS.map(meta) });
      case 'list-school-offer-summary': return ok({ schools: [] });
      case 'list-school-pci-conflict-backups': return ok({ school_id: SID, pci_id: b.pci_id, total: resguardos.length, resguardos: resguardos.slice(0, b.limit || 20), siguiente: null });
      case 'get-school-legacy-links': return ok({ exists: false, revision: 0, rows: filas, document: null, source_updated_at: '2026-12-01T12:00:00Z', source_model: 'comun' });
      case 'get-school-pci': return p ? ok({ pci: p }) : ok({ error: 'PCI inexistente' }, 404);
      case 'get-school-pci-unit': return ok(x?.document ? { exists: true, revision: x.revision, base_version: x.base, document: x.document } : { exists: false, revision: 0 });
      case 'save-school-pci-unit':
        if (!x || b.expected_revision !== x.revision) return ok({ ok: false, status: 409, code: 'stale_revision', current_revision: x?.revision ?? 0 }, 409);
        x.revision++; x.document = b.document; x.base = b.base_version;
        return ok({ ok: true, revision: x.revision, updated_at: new Date().toISOString() });
    }
    return ok({ error: 'no simulada' }, 400);
  });
  const page = await ctx.newPage();
  page.on('dialog', d => d.dismiss());
  return { ctx, page };
}
const listo = page => page.waitForFunction(() => document.body.dataset.pciV2Ready === 'true', null, { timeout: 90000 });
async function foto(nombre, fn) {
  try { await fn(); hechas.push(nombre); } catch (e) { fallas.push(nombre + ': ' + String(e.message).split('\n')[0]); }
}
const shot = (page, nombre, loc, extra = {}) => (loc ? page.locator(loc).first().screenshot({ path: `${OUT}/${nombre}.png`, ...extra }) : page.screenshot({ path: `${OUT}/${nombre}.png`, ...extra }));
try {
  // 1 · Portada
  { const { ctx, page } = await contexto(null);
    await foto('01-portada', async () => { await page.goto(origin + '/index.html'); await page.waitForTimeout(1500); await shot(page, '01-portada', null, { clip: { x: 0, y: 0, width: 1440, height: 900 } }); });
    await foto('02-nueva-actualizacion', async () => { await shot(page, '02-nueva-actualizacion', '#pciUpdateNotice'); });
    await foto('03-acceso-pci', async () => { await shot(page, '03-acceso-pci', '#schoolForm'); });
    await ctx.close(); }
  // 2 · Panel institucional DIR
  { const { ctx, page } = await contexto('dir');
    await page.goto(`${origin}/pci-orientaciones.html?school=${SID}&from=panel-escuela`);
    await page.locator('#schoolPciCards .school-offer-card').first().waitFor({ timeout: 30000 }); await page.waitForTimeout(800);
    await foto('10-organizacion', async () => { await shot(page, '10-organizacion', null, { fullPage: false }); });
    await foto('11-tarjetas-pci', async () => { await shot(page, '11-tarjetas-pci', '#schoolPciCards'); });
    await foto('12-trabajo-anterior', async () => {
      const a = await page.locator('#historicalPciHelp').evaluate(el => el.closest('section,div.card,div').getBoundingClientRect().toJSON());
      const b = await page.locator('#historicAssignmentSection').boundingBox();
      await page.screenshot({ path: `${OUT}/12-trabajo-anterior.png`, clip: { x: Math.min(a.x, b.x) - 8, y: a.y - 8, width: Math.max(a.width, b.width) + 16, height: b.y + b.height - a.y + 16 } }); });
    await foto('13-agregar-pci', async () => {
      await page.locator('#btnAddPci').click(); await page.locator('#formCreatePci').waitFor({ state: 'visible' });
      await page.selectOption('#pciModel', 'comun').catch(() => {}); await page.selectOption('#orientation', 'ciencias_sociales_humanidades').catch(() => {});
      await page.selectOption('#pciShift', 'manana').catch(() => {}); await page.fill('#pciTitleInput', '1C · Ciencias Sociales y Humanidades');
      await shot(page, '13-agregar-pci', '#formCreatePci'); await page.locator('#cancelPci').click().catch(() => {}); });
    await foto('14-asignar-trabajo', async () => {
      await page.locator('#historicAssignmentSection').scrollIntoViewIfNeeded(); await shot(page, '14-asignar-trabajo', '#historicAssignmentSection');
      await page.locator('#editHistoricLinks').click(); await page.locator('#historicAssignmentEditor').waitFor({ state: 'visible', timeout: 10000 }); await page.waitForTimeout(500);
      await shot(page, '15-asignar-editor', '#historicAssignmentEditor'); });
    await ctx.close(); }
  // 3 · PCI: incorporación, mapa, PDF y desarrollo
  { const { ctx, page } = await contexto('pci');
    const P = PCIS[0];
    await page.goto(`${origin}/pci-orientaciones.html?school=${SID}&pci=${P.pci_id}&view=oferta`); await listo(page); await page.waitForTimeout(1500);
    await foto('20-aviso-incorporar', async () => { await page.locator('#v2MigrationNotice').waitFor({ state: 'visible', timeout: 20000 }); await shot(page, '20-aviso-incorporar', '#v2MigrationNotice'); });
    await foto('21-aviso-detalle', async () => {
      await page.locator('#v2MigrationNotice summary').first().click();
      await page.waitForTimeout(400); await shot(page, '21-aviso-detalle', '#v2MigrationNotice'); });
    await foto('22-incorporado', async () => {
      await page.locator('#v2MigrationAccept').click(); await page.waitForFunction(() => /se incorporó/i.test(document.querySelector('#v2MigrationNotice')?.innerText || ''), null, { timeout: 30000 });
      await shot(page, '22-incorporado', '#v2MigrationNotice'); });
    await foto('23-mapa-oferta', async () => { await page.locator('#offer').scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await shot(page, '23-mapa-oferta', null); });
    await foto('24-matriz', async () => { await shot(page, '24-matriz', '#offer .matrix-toolbar'); });
    await foto('25-pdf-mapa', async () => {
      await page.locator('#offer [data-map-print]').first().click(); await page.locator('#mapPrintModal.open').waitFor({ timeout: 10000 }); await page.waitForTimeout(500);
      await shot(page, '25-pdf-mapa', '#mapPrintModal .map-print-box', { }); await page.locator('#mapPrintModal [data-close-map-print]').click(); });
    // Desarrollo curricular
    await page.goto(`${origin}/pci-orientaciones.html?school=${SID}&pci=${P.pci_id}&view=desarrollo`); await listo(page); await page.waitForTimeout(1500);
    await foto('30-desarrollo-areas', async () => { await page.locator('#v28home').scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await shot(page, '30-desarrollo-areas', '#v28home'); });
    await foto('31-area-espacios', async () => {
      await page.locator('#v28home [data-area="Ciencias Sociales"]').first().click(); await page.locator('#v28board').waitFor({ state: 'visible', timeout: 15000 }); await page.waitForTimeout(800);
      await shot(page, '31-area-espacios', null); });
    await foto('32-planes', async () => {
      const slot = await page.evaluate(() => { const e = window.PCIAplicacionV2.snapshot(); return Object.entries(e.maps[e.active].phase2V28.groups)
        .find(([k, g]) => (g.plansBimestrales || []).length && window.PCIPhase2V28.gb(k)?.area === 'Ciencias Sociales')?.[0]; });
      if (!slot) throw Error('sin espacio con planes en Ciencias Sociales');
      await page.locator(`#v28groups [data-g="${slot}"] .v38-actions [data-plans]`).first().evaluate(el => el.click());
      await page.locator('#v38shell').waitFor({ state: 'visible', timeout: 10000 }); await page.waitForTimeout(500);
      await shot(page, '32-planes', '#v38modal .v38-box, #v38modal > div, #v38shell');
      await page.locator('#v38shell [data-open="1"]').evaluate(el => el.click()); await page.locator('#v38plan').waitFor({ state: 'visible' }); await page.waitForTimeout(500);
      await shot(page, '33-plan-editor', '#v38plan'); });
    await foto('34-guardado', async () => { await shot(page, '34-guardado', 'header, .site-top, #pciV2Header', {}); });
    await ctx.close(); }
} finally { await browser.close(); server.close(); }
console.log(JSON.stringify({ hechas, fallas }, null, 1));
