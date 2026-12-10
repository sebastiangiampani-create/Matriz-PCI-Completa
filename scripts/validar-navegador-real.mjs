/**
 * Recorrido completo en la aplicación real con datos reales, en copia aislada.
 *
 * Uso: CHROME_BIN=… node scripts/validar-navegador-real.mjs <modulo.mjs>
 * El módulo exporta `legado` (pci_proposals.data de una escuela). La API se
 * simula en memoria con revisiones por PCI: no se contacta Supabase ni se
 * guardan datos reales en el repositorio.
 *
 * Recorre, en el navegador y para TRES orientaciones (un PCI por cada una):
 *  1. Portada de la escuela → descarga de la FG anterior (#homeHistoricalPciLink):
 *     el archivo contiene exactamente el original y su huella; no escribe.
 *  2. Apertura de cada PCI → incorporación → guardado confirmado.
 *  3. Cada agrupamiento con trabajo tiene un único destino con su original íntegro
 *     (o queda conservado íntegro como pendiente/sin ubicar), y cada selección de
 *     cada plan conserva su procedencia exacta (sin selecciones ajenas).
 *  4. Editor: se abre y se guarda sin cambios CADA plan de CADA agrupamiento.
 *  5. Recarga: no escribe y el estado restaurado coincide por completo con el
 *     documento guardado en el servidor.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, relative, extname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { problemasProcedenciaPlan, problemasCamposPlan } from './lib/procedencia-planes.mjs';
import { agrupamientoVacio } from '../src/migracion/legado-fg-a-v2.mjs';
import { findSpecialty } from '../src/tecnica/pautas-pci-20261005.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = process.cwd();
const { legado, escuela: idEscuela = 1001, especialidad } = await import(pathToFileURL(resolve(process.argv[2])).href);
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(c => [c, x[c]])) : x);
const tecnica = legado.profile === 'tecnica';
const esp = tecnica ? findSpecialty(especialidad) : null;
if (tecnica) assert.ok(esp, 'Técnica exige exportar especialidad institucional verificada');
const SCHOOL = { school_id: Number(idEscuela), name: 'Copia aislada ' + idEscuela, cue: 'SIM-' + idEscuela, model: tecnica ? 'tecnica' : 'comun' };
const legacy = { profile: 'comun', ...structuredClone(legado) };
const legacySha = createHash('sha256').update(JSON.stringify(legacy)).digest('hex');
const ORIENTACIONES = tecnica ? ['tecnica_'+createHash('sha256').update(esp.name.trim().toLowerCase()).digest('hex').slice(0,16)] : ['ciencias_sociales_humanidades', 'economia_administracion', 'ciencias_naturales'];
const PCIS = ORIENTACIONES.map((orientation_id, i) => ({ pci_id: `19191919-0000-4000-8000-00000000000${i + 1}`, school_id: SCHOOL.school_id, model: SCHOOL.model,
  ...(tecnica ? { specialty_name: esp.name, specialty_id: esp.id } : {}), orientation_id, shift_id: 'manana', title: 'Copia aislada ' + (i + 1), status: 'borrador', process_id: 'proc-copia-aislada-' + (i + 1),
  legacy_state: legacy, legacy_sha256: legacySha }));
const originalCanon = canon(legacy);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (q, r) => {
  try { const f = resolve(root, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname)), rel = relative(root, f);
    if (rel.startsWith('..' + sep)) throw 0; const b = await readFile(f); r.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' }); r.end(b);
  } catch { r.writeHead(404); r.end(); }
});
await new Promise(d => server.listen(0, '127.0.0.1', d));
const origin = 'http://127.0.0.1:' + server.address().port;
const unidades = new Map(PCIS.map(p => [p.pci_id, { revision: 0, document: null, base: null }]));
const errores = [], inesperadas = [], escrituras = [];
const TOKEN = 'token-copia-aislada';
const meta = p => (({ legacy_state, ...m }) => m)(p);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
const informe = { escuela: SCHOOL.school_id, orientaciones: [] };
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, acceptDownloads: true });
  await ctx.addInitScript(([t, s]) => sessionStorage.setItem('pci_access_session', JSON.stringify({ token: t, role: 'admin', school_id: s })), [TOKEN, SCHOOL.school_id]);
  await ctx.route('**/*', async route => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.origin === origin) return route.continue();
    if (/fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (!/supabase/.test(u.hostname)) return route.abort('blockedbyclient');
    let b = {}; try { b = rq.postDataJSON() || {}; } catch {}
    const ok = (v, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(v) });
    if (u.pathname.endsWith('/pci-modelos-publicos')) return ok({ modelos: [] });
    if (b.action === 'public-catalog') return ok({ schools: [SCHOOL] });
    if (b.token !== TOKEN) return ok({ error: 'Sesión inválida' }, 401);
    const p = PCIS.find(x => x.pci_id === b.pci_id), x = unidades.get(b.pci_id);
    switch (b.action) {
      case 'session-info': return ok({ role: 'admin', permissions: [], all_schools: true, school_ids: [], identity: {} });
      case 'list-schools': return ok({ schools: [SCHOOL] });
      case 'release-status': return ok({ school_id: SCHOOL.school_id, enforced: false, can_create: true, mode: 'pilot', source_changed: false });
      case 'list-school-pcis': return ok({ pcis: PCIS.map(meta) });
      case 'list-school-offer-summary': return ok({ schools: [] });
      case 'list-school-pci-conflict-backups': return ok({ school_id: SCHOOL.school_id, pci_id: b.pci_id, total: 0, resguardos: [], siguiente: null });
      case 'get-school-legacy-links': return ok({ exists: false, revision: 0, rows: [], document: null, source_updated_at: '2026-11-01T00:00:00Z', source_model: SCHOOL.model });
      case 'get-school-pci': return p ? ok({ pci: p }) : ok({ error: 'PCI inexistente' }, 404);
      case 'get-school-pci-unit': return ok(x?.document ? { exists: true, revision: x.revision, base_version: x.base, document: x.document } : { exists: false, revision: 0 });
      case 'save-school-pci-unit':
        escrituras.push(b.pci_id);
        if (!x || b.expected_revision !== x.revision) return ok({ ok: false, status: 409, code: 'stale_revision', current_revision: x?.revision ?? 0 }, 409);
        x.revision++; x.document = b.document; x.base = b.base_version;
        return ok({ ok: true, revision: x.revision, updated_at: new Date().toISOString() });
    }
    inesperadas.push(b.action); return ok({ error: 'no simulada' }, 400);
  });
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => errores.push(e.message));
  const listo = () => page.waitForFunction(() => document.body.dataset.pciV2Ready === 'true', null, { timeout: 90000 });

  // 1 · Portada de la escuela: descarga de la FG anterior.
  await page.goto(`${origin}/pci-orientaciones.html?school=${SCHOOL.school_id}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#schoolPciCards .school-offer-card').first().waitFor({ timeout: 30000 });
  const [descarga] = await Promise.all([page.waitForEvent('download'), page.locator('#homeHistoricalPciLink').click()]);
  const archivo = JSON.parse(await readFile(await descarga.path(), 'utf8'));
  assert.equal(canon(archivo.original_state), originalCanon, 'la FG anterior descargada es exactamente el original');
  assert.equal(archivo.source_sha256, legacySha, 'con su huella');
  assert.equal(archivo.school_id, SCHOOL.school_id);
  assert.equal(escrituras.length, 0, 'descargar no escribe');
  informe.descargaFg = { bytes: JSON.stringify(archivo.original_state).length, huella: archivo.source_sha256 };

  for (const PCI of PCIS) {
    const unidad = unidades.get(PCI.pci_id);
    const esperar = async n => { const t = Date.now(); while (unidad.revision < n) { if (Date.now() - t > 30000) throw Error('sin guardado'); await new Promise(r => setTimeout(r, 200)); } };
    const doc = () => unidad.document.v2.maps[unidad.document.v2.active];
    // 2 · Apertura e incorporación.
    // La aplicación monta el aviso de incorporación según el modelo (runtime-v2.js, __PCI_INICIAR_APLICACION):
    // en Media, al inicio de cualquier vista; en Técnica (y demás modelos), dentro de «1 · Constructor curricular»
    // (#offer). Se entra por la vista real donde ese modelo lo ofrece, sin forzar clics sobre elementos ocultos.
    const vista = tecnica ? 'oferta' : 'desarrollo';
    await page.goto(`${origin}/pci-orientaciones.html?school=${SCHOOL.school_id}&pci=${PCI.pci_id}&view=${vista}`);
    await listo();
    await page.locator('#v2MigrationAccept').waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('#v2MigrationAccept').click();
    await esperar(1);
    // 2b · PDF del Mapa de la Oferta (vista «1 · Constructor curricular»): completo y sin hojas en blanco.
    if (PCI === PCIS[0]) {
      await page.goto(`${origin}/pci-orientaciones.html?school=${SCHOOL.school_id}&pci=${PCI.pci_id}&view=oferta`);
      await listo();
      await page.locator('#offer [data-map-print]').first().click();
      await page.locator('#mapPrintModal.open').waitFor({ timeout: 15000 });
      const alto = await page.evaluate(() => document.querySelector('#mapPrintPreview .map-print-sheet').getBoundingClientRect().height);
      await page.evaluate(() => document.body.classList.add('print-map-mode'));
      await page.emulateMedia({ media: 'print' });
      const pdf = await page.pdf({ format: 'A4', landscape: true, printBackground: true, ...(process.env.PCI_PDF_DIR ? { path: `${process.env.PCI_PDF_DIR}/mapa-${SCHOOL.school_id}.pdf` } : {}) });
      await page.emulateMedia({ media: 'screen' });
      await page.evaluate(() => { document.body.classList.remove('print-map-mode'); document.querySelector('#mapPrintModal')?.classList.remove('open'); });
      const hojas = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
      const esperadas = Math.max(1, Math.ceil(alto * 0.68 / 717));
      assert.ok(hojas >= 1 && hojas <= esperadas, `pdf-mapa: ${hojas} hojas para un mapa que ocupa ${esperadas}`);
      informe.pdfMapa = { hojas, esperadas, bytes: pdf.length };
      // Volver a la vista del recorrido: la recarga final se compara en la misma vista que usa la escuela.
      await page.goto(`${origin}/pci-orientaciones.html?school=${SCHOOL.school_id}&pci=${PCI.pci_id}&view=${vista}`);
      await listo();
    }
    const m1 = doc();
    const r = { orientacion: PCI.orientation_id, activa: unidad.document.v2.active, revisionTrasIncorporar: unidad.revision };
    // 3 · Correspondencia uno a uno con original íntegro y procedencia exacta de cada selección.
    const destinos = Object.entries(m1.phase2V28.groups).filter(([, g]) => g.origen === 'pci-anterior');
    const registro = m1.migracionLegado?.registroHomologacion || {};
    const bloqueados = [...(registro.pendientes || []), ...(registro.sinUbicar || [])].filter(x => x.tipo === 'agrupamiento');
    const usados = new Set(), usadosBloq = new Set();
    let conTrabajo = 0, planes = 0, selecciones = 0, propios = 0, sinUbicar = 0;
    for (const [area, a] of Object.entries(legado.areas)) for (const g of a.groups || []) {
      const trabajo = !agrupamientoVacio(g);
      const hit = destinos.find(([slot, x]) => !usados.has(slot) && x.legacyGroupId === String(g.id ?? '') && canon(x.grupoOriginal) === canon(g));
      if (hit) usados.add(hit[0]);
      if (!trabajo) continue;
      conTrabajo++;
      if (!hit) {
        const b = bloqueados.find(x => !usadosBloq.has(x) && x.area === area && canon(x.grupoOriginal) === canon(g));
        assert.ok(b, `${area}/${g.id}: agrupamiento con trabajo sin destino único ni original conservado`);
        usadosBloq.add(b); sinUbicar++; continue;
      }
      const [slot, v] = hit;
      propios += (g.customItems || []).length;
      for (const pl of g.plansBimestrales || []) {
        const pv = (v.plansBimestrales || []).find(x => x.number === pl.number);
        assert.ok(pv, `${slot}: plan ${pl.number}`); planes++;
        assert.deepEqual(problemasCamposPlan(pl,pv), [], `${slot}: campos históricos del plan ${pl.number}`);
        const problemas = problemasProcedenciaPlan({ planOriginal: pl, planV2: pv, origenesContenido: v.origenesContenido, contenidosAsignados: v.contents, partes: v.homologacionesParciales });
        assert.deepEqual(problemas, [], `${slot}: procedencia exacta de las selecciones del plan ${pl.number}`);
        const historicos = new Set((pl.contentIds || []).map(String));
        selecciones += historicos.size;
      }
    }
    // Todo destino histórico debe ser un espacio visible y editable en la grilla de la orientación.
    const visibles = new Set(await page.evaluate(() => window.PCIPhase2V28.groups().map(g => g.id)));
    const ocultos = destinos.map(([slot]) => slot).filter(slot => !visibles.has(slot));
    assert.deepEqual(ocultos, [], `espacio-no-visible: trabajo incorporado en espacios que la grilla no muestra [espacios ${ocultos.join(',')}] [orientacion ${PCI.orientation_id}]`);
    const huerfanos = destinos.filter(([slot]) => !usados.has(slot)).map(([slot]) => slot);
    assert.deepEqual(huerfanos, [], 'cada destino histórico corresponde a un único agrupamiento original');
    Object.assign(r, { agrupamientosConTrabajo: conTrabajo, conservadosSinUbicar: sinUbicar, planesVerificados: planes, seleccionesVerificadas: selecciones, propiosVerificados: propios });

    // 4 · Editor: abrir y guardar sin cambios cada plan de cada agrupamiento.
    const etapasConTexto = st => Object.fromEntries(Object.entries(st || {}).map(([k, v]) => [k, Object.fromEntries(Object.entries(v || {}).filter(([, t]) => String(t || '').trim()))]).filter(([, v]) => Object.keys(v).length));
    const sinFecha = pl => canon({ number: pl.number, name: pl.name ?? '', objectives: String(pl.objectives || '').trim(), synopsis: String(pl.synopsis || '').trim(),
      contentIds: pl.contentIds || [], etapas: etapasConTexto(pl.stages) });
    let guardadosEditor = 0;
    const conPlanes = Object.entries(m1.phase2V28.groups).filter(([, g]) => (g.plansBimestrales || []).length);
    for (const [slot, g0] of conPlanes) for (const numero of g0.plansBimestrales.map(x => x.number)) {
      const area = await page.evaluate(s => window.PCIPhase2V28.gb(s).area, slot);
      // Volver a la portada de áreas y entrar en el área del espacio (puede ser otra que la anterior).
      const tarjeta = page.locator(`#v28groups [data-g="${slot}"]`);
      for (let i = 0; i < 8 && !(await page.locator('#v28board').isVisible() && await tarjeta.count()); i++) {
        await page.locator('#pciGlobalDock [data-dock="proposal"]').click().catch(() => {});
        await page.locator('#v28home').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
        await page.locator(`#v28home [data-area="${area}"]`).first().click().catch(() => {});
        await page.locator('#v28board').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      }
      await page.locator(`#v28groups [data-g="${slot}"] .v38-actions [data-plans]`).first().evaluate(el => el.click());
      await page.locator(`#v38shell [data-open="${numero}"]`).evaluate(el => el.click());
      await page.locator('#v38plan').waitFor({ state: 'visible' });
      const antes = unidad.revision, otros = doc().phase2V28.groups[slot].plansBimestrales.filter(x => x.number !== numero).map(sinFecha);
      const previo = sinFecha(doc().phase2V28.groups[slot].plansBimestrales.find(x => x.number === numero));
      await page.locator('#v38plan button[type="submit"]').evaluate(el => el.click());
      await esperar(antes + 1);
      const despues = doc().phase2V28.groups[slot].plansBimestrales;
      assert.equal(sinFecha(despues.find(x => x.number === numero)), previo, `${slot}: guardar sin cambios el plan ${numero} no lo altera`);
      // Los demás planes existentes no cambian; el editor puede agregar plantillas vacías.
      for (const o of otros) assert.ok(despues.map(sinFecha).includes(o), `${slot}: guardar el plan ${numero} no altera otro plan`);
      for (const extra of despues.filter(x => !g0.plansBimestrales.some(y => y.number === x.number)))
        assert.ok(!(extra.contentIds || []).length && !String(extra.objectives || '').trim(), `${slot}: un plan agregado por el editor es una plantilla vacía`);
      guardadosEditor++;
      await page.locator('#v38modal [data-close]').first().evaluate(el => el.click()).catch(() => {});
    }
    const planesTotales = conPlanes.reduce((n, [, g]) => n + g.plansBimestrales.length, 0);
    assert.equal(guardadosEditor, planesTotales, 'se guardaron en el editor todos los planes de todos los agrupamientos');
    r.planesGuardadosEnEditor = guardadosEditor;

    // 5 · Recarga: no escribe y el estado restaurado coincide con el documento del servidor.
    const revAntes = unidad.revision, docAntes = canon(unidad.document);
    await page.reload(); await listo(); await page.waitForTimeout(2000);
    assert.equal(unidad.revision, revAntes, 'reabrir no escribe');
    assert.equal(canon(unidad.document), docAntes);
    // El motor puede inicializar contenedores vacíos ({} o []) después de abrir (p. ej. institutional.students):
    // no son contenido. Se comparan ambos lados sin contenedores vacíos; cualquier dato distinto falla.
    const podar = v => Array.isArray(v) ? v.map(podar) : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, podar(x)]).filter(([, x]) => !(x && typeof x === 'object' && !Object.keys(x).length))) : v;
    const restaurado = podar(await page.evaluate(() => PCIAplicacionV2.snapshot())), guardado = podar(unidad.document.v2);
    if (canon(restaurado) !== canon(guardado)) {
      const dif = [], rutas = [], walk = (x, y, ruta, gen) => { if (canon(x) === canon(y) || dif.length > 10) return;
        if (x && y && typeof x === 'object' && typeof y === 'object') for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], ruta + '.' + k, gen + '.' + (/^[A-Za-z_][\w-]{0,40}$/.test(k) && !/\s/.test(k) ? k : '*'));
        else { dif.push(ruta + ': ' + JSON.stringify(x)?.slice(0, 120) + ' ≠ ' + JSON.stringify(y)?.slice(0, 120)); rutas.push(gen + (x === undefined ? '(solo-guardado)' : y === undefined ? '(solo-restaurado)' : '(distinto)')); } };
      walk(restaurado, guardado, 'estado', 'estado');
      // [rutas …] solo lleva nombres de campo genéricos (los nombres libres se reemplazan por *), nunca valores.
      assert.fail('el estado restaurado tras recargar difiere del guardado: ' + dif.join(' | ') + ' [rutas ' + [...new Set(rutas)].join(',') + ']');
    }
    r.restauracionCompleta = true; r.revisionFinal = unidad.revision;
    informe.orientaciones.push(r);
  }
  assert.equal(new Set(informe.orientaciones.map(x => x.activa)).size, PCIS.length, 'todos los destinos distintos');
  assert.equal(canon(legacy), originalCanon, 'el original no se modificó');
  assert.deepEqual(errores, [], 'sin errores de página');
  assert.deepEqual(inesperadas, [], 'sin acciones fuera del contrato');
  console.log(JSON.stringify(informe));
  console.log('RECORRIDO REAL EN NAVEGADOR OK');
} finally { await browser.close(); server.close(); }
